import type { DeepCheckResult, Severity } from '@shared/types'
import { getAiKey, loadSettings } from './store'

/**
 * 大模型语义深检（可选）
 * 规则库只能抓"写法"，这一层用来抓"意思"：暗示性承诺、前后文构成的诱导、
 * 话术包装过的导流。用户自备 OpenAI 兼容接口即可启用，不启用也完全可用。
 */

const SYSTEM = `你是短视频平台的内容合规审核专家，熟悉《广告法》《抖音社区自律公约》。
任务：判断给定文案在平台发布是否存在被限流、下架、处罚的风险，尤其是规则词表抓不到的隐性风险。
只输出 JSON，不要解释，格式：
{"items":[{"id":"原文 id","severity":"high|mid|low","issue":"一句话说清风险点","rewrite":"给出可直接替换的改写版本"}]}
若某条没有问题，不要输出该条。severity 标准：high=可能被处罚或下架，mid=可能被限制推荐，low=表述不规范。`

interface ChatChoice {
  message?: { content?: string }
}

function parseItems(raw: string): DeepCheckResult['items'] {
  const jsonText = raw.match(/\{[\s\S]*\}/)?.[0] ?? ''
  if (!jsonText) return []
  try {
    const parsed = JSON.parse(jsonText) as { items?: { id?: string; severity?: string; issue?: string; rewrite?: string }[] }
    return (parsed.items ?? [])
      .filter((i) => i && i.id)
      .map((i) => ({
        id: String(i.id),
        severity: (['high', 'mid', 'low'].includes(String(i.severity)) ? i.severity : 'low') as Severity,
        issue: String(i.issue ?? ''),
        rewrite: String(i.rewrite ?? '')
      }))
  } catch {
    return []
  }
}

export async function deepCheck(texts: { id: string; title: string; desc: string }[]): Promise<DeepCheckResult> {
  const settings = loadSettings()
  if (!settings.ai.enabled) {
    return { ok: false, message: '语义深检未启用，可在「设置」里填入 API Key 后开启', items: [] }
  }
  const key = getAiKey()
  if (!key) return { ok: false, message: '未找到 API Key', items: [] }
  if (!texts.length) return { ok: false, message: '没有可检测的文案', items: [] }

  const payloadText = texts
    .slice(0, 12)
    .map((t) => `【id:${t.id}】标题：${t.title}\n文案：${t.desc.slice(0, 400)}`)
    .join('\n\n')

  try {
    const res = await fetch(`${settings.ai.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: settings.ai.model,
        temperature: 0.1,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: payloadText }
        ]
      }),
      signal: AbortSignal.timeout(60_000)
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      return { ok: false, message: `接口返回 ${res.status}：${detail.slice(0, 160)}`, items: [] }
    }
    const data = (await res.json()) as { choices?: ChatChoice[] }
    const content = data.choices?.[0]?.message?.content ?? ''
    const items = parseItems(content)
    return {
      ok: true,
      message: items.length ? `发现 ${items.length} 处语义风险` : '未发现语义层面的额外风险',
      items
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, message: `调用失败：${msg}`, items: [] }
  }
}
