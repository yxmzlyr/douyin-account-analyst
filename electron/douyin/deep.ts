import type { BrowserWindow } from 'electron'
import { appendLog } from '../store'

/**
 * 单条作品的深度指标（5 秒完播率 / 2 秒跳出率 / 平均播放秒）。
 *
 * 这几个数不在作品列表接口里，必须调 item_analysis 那套接口：
 *   1. 先 GET involved_vertical 拿 primary_verticals，缺了它 item_performance 会返回空；
 *   2. 再 POST item_performance，时间窗按天传 yyyyMMdd；
 *   3. item_id 是 int64，JSON.parse 会丢精度，所以从原始文本里按顺序正则取。
 *
 * 请求在已登录页面的上下文里发（同源 + cookie），不自己拼签名。
 */

export interface DeepMetric {
  /** 5 秒完播率，0–1 */
  finish5s: number | null
  /** 2 秒跳出率，0–1 */
  exit2s: number | null
  /** 平均播放秒 */
  avgPlaySec: number | null
}

const RANGE_DAYS = 365

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

/**
 * 在页面里跑一段取数脚本，返回 aweme_id → 深度指标。
 * 失败只记日志、返回空表，绝不阻塞同步——基础指标仍然有价值。
 */
export async function fetchDeepMetrics(win: BrowserWindow): Promise<Map<string, DeepMetric>> {
  const out = new Map<string, DeepMetric>()
  if (win.isDestroyed()) return out

  const end = new Date()
  const start = new Date(end.getTime() - RANGE_DAYS * 86_400_000)

  const script = `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    async function req(url, init, tries) {
      let last;
      for (let i = 0; i < tries; i += 1) {
        try {
          const r = await fetch(url, Object.assign({ credentials: 'include' }, init || {}));
          const text = await r.text();
          if (r.status !== 200) throw new Error('HTTP ' + r.status);
          return text;
        } catch (e) {
          last = e;
          if (i < tries - 1) await sleep(400);
        }
      }
      throw last;
    }
    try {
      let verticals = [];
      try {
        const v = JSON.parse(await req('/janus/douyin/creator/data/item_analysis/involved_vertical?start_date=${ymd(start)}&end_date=${ymd(end)}', {}, 2));
        verticals = v.primary_verticals || [];
      } catch (e) { verticals = []; }

      const text = await req('/janus/douyin/creator/data/item_analysis/item_performance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          start_date: '${ymd(start)}',
          end_date: '${ymd(end)}',
          genres: [1, 2, 3, 4, 5, 8],
          primary_verticals: verticals,
          metric_type: 1
        })
      }, 2);

      // int64 精度：先从原始文本按出现顺序取 id，再和解析后的对象对齐
      const ids = [];
      const re = /"item_id":(\\d+)/g;
      let m;
      while ((m = re.exec(text)) !== null) ids.push(m[1]);
      const j = JSON.parse(text);
      const items = j.items || [];
      const rows = items.map((it, i) => ({
        id: ids[i] || String(it.item_id),
        f5: typeof it.completion_rate_5s === 'number' ? it.completion_rate_5s : null,
        e2: typeof it.bounce_rate_2s === 'number' ? it.bounce_rate_2s : null,
        avg: typeof it.average_play_duration === 'number' ? it.average_play_duration : null
      }));
      return JSON.stringify({ ok: true, count: rows.length, rows });
    } catch (e) {
      return JSON.stringify({ ok: false, error: String((e && e.message) || e) });
    }
  })()`

  try {
    const raw = (await Promise.race([
      win.webContents.executeJavaScript(script, true),
      new Promise<string>((r) => setTimeout(() => r(JSON.stringify({ ok: false, error: 'timeout' })), 20_000))
    ])) as string
    const parsed = JSON.parse(raw) as {
      ok: boolean
      count?: number
      rows?: { id: string; f5: number | null; e2: number | null; avg: number | null }[]
      error?: string
    }
    if (!parsed.ok) {
      appendLog(`深度指标获取失败: ${parsed.error ?? 'unknown'}`)
      return out
    }
    for (const row of parsed.rows ?? []) {
      out.set(String(row.id), { finish5s: row.f5, exit2s: row.e2, avgPlaySec: row.avg })
    }
    appendLog(`深度指标: ${out.size} 条`)
  } catch (err) {
    appendLog(`深度指标异常: ${err instanceof Error ? err.message : String(err)}`)
  }
  return out
}
