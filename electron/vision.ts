import crypto from 'node:crypto'
import type { CurvesShot, ShotKind, ShotParseResult } from '@shared/types'
import { describeReadout, normalizeRetention, normalizeTrend, type RawReadout, type Readout } from '@shared/core/readout'
import { getAiKey, loadSettings } from './store'
import { getDb } from './db'

/**
 * 读图取数：从抖音后台截图里还原曲线。
 *
 * 为什么必须这么做：创作者中心没有开放逐秒留存接口，item_analysis 只给
 * 2 秒跳出、5 秒完播、平均播放这三个汇总值；播放量、跳出率、完播率的
 * 历史走势同样没有接口，只能一天一天记。用户手里唯一的一手证据，
 * 就是后台那几张图。所以这里做的不是"估算一条像样的曲线"，
 * 而是"把图上已经画出来的点读下来"——读数带来源指纹、带修正记录、带置信度。
 *
 * 三条纪律：
 *   1. 只读不猜：图里没有的点不补、不插值、不外推；
 *   2. 读不懂就说读不懂：返回 ok:false 与具体原因，不让模型编一条漂亮曲线；
 *   3. 图片不落盘：只存识别结果与图片指纹，用完即丢。
 */

const KIND_LABEL: Record<ShotKind, string> = {
  retention: '观众留存 / 播放完成度曲线（横轴是秒，纵轴是还剩多少人看）',
  play: '播放量走势（横轴是日期，纵轴是播放量）',
  exit2s: '2 秒跳出率走势（横轴是日期，纵轴是跳出率）',
  finish5s: '5 秒完播率走势（横轴是日期，纵轴是完播率）'
}

function systemPrompt(kind: ShotKind): string {
  const axis =
    kind === 'retention'
      ? `- t 是横轴归一化位置：0 = 横轴最左端刻度，1 = 横轴最右端刻度。不要换算成秒。
- durationSec 填横轴右端刻度对应的秒数（例如横轴标 0s…38s，就填 38）；读不到填 null。
- v 是纵轴归一化比例：纵轴 100%（或最高刻度）对应 1，0 对应 0。纵轴标百分比时按该刻度换算。`
      : `- t 是横轴归一化位置：0 = 最左边那个日期刻度，1 = 最右边那个日期刻度。
- xStart / xEnd 填横轴最左与最右刻度上的日期，格式 YYYY-MM-DD。**必须带年份**；图上只写 12/01 这种没有年份的刻度，就填 null，不要猜年份。
- v 是纵轴归一化比例：纵轴最高刻度对应 1，0 对应 0。`

  return `你是图表数据提取器。用户会给你一张折线图截图，目标是：${KIND_LABEL[kind]}。
你的唯一任务是读出图上折线经过的坐标点，不要解释、不要推测、不要补全图上没画出来的部分。

严格输出 JSON，不要 markdown 代码块，格式：
{"xStart":"YYYY-MM-DD 或 null","xEnd":"YYYY-MM-DD 或 null","durationSec":数字或null,"title":"图上标题或坐标轴说明，读不到留空","confidence":0到1,"note":"一句话说明你读的是哪条线","points":[{"t":0到1,"v":0到1,"conf":0到1}]}

读数规则：
${axis}
- 只读折线本身经过的采样点，按横轴从左到右给点，点数 8–40 个即可，转折越急的地方点越密。
- 图里有图例或多条线时，只读与目标指标对应的那一条；分辨不出是哪条时 confidence 给 0.2，并在 note 里说明。
- 看不清某个点就不要给这个点，不要用相邻点去推。宁可少给，也不要编。
- 如果这张图根本不是目标折线图（例如只有数字卡片、作品封面、评论区、别的指标），points 返回空数组，confidence 给 0，note 写清看到的是什么。`
}

interface ChatContent {
  choices?: { message?: { content?: string } }[]
}

/** 把 dataURL 拆成 mime 与 base64，顺手挡住非图片与超大文件 */
function parseDataUrl(dataUrl: string): { mime: string; base64: string } | null {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl ?? '')
  if (!m) return null
  const base64 = m[2].replace(/\s+/g, '')
  // 8MB 上限：后台截图一般 200KB–1MB，超过这个量级多半是误选了别的东西
  if (base64.length > 11_000_000) return null
  return { mime: m[1], base64 }
}

function parseJson(raw: string): RawReadout | null {
  const direct = raw.trim()
  const candidates = [direct, direct.match(/\{[\s\S]*\}/)?.[0] ?? '']
  for (const text of candidates) {
    if (!text) continue
    try {
      return JSON.parse(text) as RawReadout
    } catch {
      /* 试下一个 */
    }
  }
  return null
}

export async function parseCurveShot(req: {
  dataUrl: string
  videoId: string
  kind: ShotKind
  durationSec: number | null
}): Promise<ShotParseResult> {
  const settings = loadSettings()
  if (!settings.ai.enabled) {
    return { ok: false, message: '读图取数需要先启用语义深检：到「设置」填好接口地址和 Key，再打开开关。', shot: null }
  }
  const key = getAiKey()
  if (!key) return { ok: false, message: '还没有保存 API Key，读图无法调用模型。', shot: null }

  const img = parseDataUrl(req.dataUrl)
  if (!img) return { ok: false, message: '只支持 PNG / JPG / WebP 图片，且单张不超过 8MB。', shot: null }

  const model = settings.ai.visionModel?.trim() || settings.ai.model
  if (!model) return { ok: false, message: '没有配置读图模型名。', shot: null }

  const hint = [
    req.kind === 'retention' && req.durationSec && req.durationSec > 0
      ? `已知这条视频时长 ${req.durationSec.toFixed(1)} 秒，可用来核对横轴右端，但不要用它反推点的位置。`
      : '',
    req.kind !== 'retention' ? '请务必读出横轴两端的日期（带年份），否则这条数据无法落库。' : ''
  ]
    .filter(Boolean)
    .join(' ')

  let content = ''
  try {
    const res = await fetch(`${settings.ai.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: 'system', content: systemPrompt(req.kind) },
          {
            role: 'user',
            content: [
              { type: 'text', text: `请读出这张图里的${KIND_LABEL[req.kind]}。${hint}` },
              { type: 'image_url', image_url: { url: `data:${img.mime};base64,${img.base64}` } }
            ]
          }
        ]
      }),
      signal: AbortSignal.timeout(90_000)
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      return { ok: false, message: `读图接口返回 ${res.status}：${detail.slice(0, 160) || '没有更多信息'}`, shot: null }
    }
    const data = (await res.json()) as ChatContent
    content = data.choices?.[0]?.message?.content ?? ''
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { ok: false, message: `调用读图接口失败：${msg}`, shot: null }
  }

  const raw = parseJson(content)
  if (!raw) return { ok: false, message: '模型没有返回可解析的读数，换一张更清晰的截图再试。', shot: null }

  const readout =
    req.kind === 'retention' ? normalizeRetention(raw, req.durationSec) : normalizeTrend(raw, req.kind)
  if (!readout) {
    return { ok: false, message: rejectReason(req.kind, raw), shot: null }
  }

  const imageHash = crypto.createHash('sha1').update(img.base64).digest('hex')
  const saved = saveShot(req.videoId, req.kind, imageHash, readout)
  if (!saved) return { ok: false, message: '这张图之前已经读过，库里已有同图记录，没有重复保存。', shot: null }

  return {
    ok: true,
    message: `读到 ${describeReadout(req.kind, readout.points)}${readout.repairs.length ? `；${readout.repairs.join('，')}` : ''}`,
    shot: saved
  }
}

/**
 * 校验层退回时，得说清"到底缺什么"。
 *
 * 一句笼统的"没读到走势"对用户没用：他可能只差横轴年份，也可能只差纵轴刻度，
 * 补的东西完全不同。这里按读数里实际有的字段判断缺哪一块，只讲这一块。
 */
function rejectReason(kind: ShotKind, raw: RawReadout): string {
  const points = Array.isArray(raw?.points) ? raw.points : []

  if (kind === 'retention') {
    const hasDuration = typeof raw?.durationSec === 'number' && raw.durationSec > 0
    if (!points.length) {
      return '这张图里没有折线：可能是作品封面、数字卡片或别的界面。请截「观众留存」那张曲线图，连纵轴刻度一起截进来。'
    }
    if (!hasDuration) {
      return '读到了曲线，但没读到横轴右端是多少秒，换算不出秒数。请把横轴刻度（0s…38s 这一行）一起截进图里。'
    }
    return '这张图里的留存曲线不够用：点数太少或几乎是一条平线，可能是曲线被裁掉、太模糊。请截完整图表区域再试。'
  }

  const hasYear = /^\d{4}[-/年]/.test(String(raw?.xStart ?? '').trim()) && /^\d{4}[-/年]/.test(String(raw?.xEnd ?? '').trim())
  const hasYMax = typeof raw?.yMax === 'number' && raw.yMax > 0
  if (!points.length) {
    return '这张图里没有折线：可能截到了数字卡片或别的界面。请截带折线的走势图，连坐标轴一起截进来。'
  }
  if (!hasYear) {
    return '横轴日期没读出年份（图上只写了 12/01 这种）。换个角度重截一张，让横轴刻度带上年份；读不到年份就无法定位到具体哪天。'
  }
  if (!hasYMax) {
    return '读到了走势，但没读到纵轴最高刻度。请把左侧纵轴刻度（例如 0 / 500 / 1000 那一列）一起截进来，否则还原不出具体数值。'
  }
  return '走势的点太少或几乎是一条平线，可能曲线被裁掉、太模糊。请截完整图表区域再试。'
}

function saveShot(videoId: string, kind: ShotKind, imageHash: string, readout: Readout): CurvesShot | null {
  const db = getDb()
  const exists = db
    .prepare('SELECT id FROM curve_shots WHERE video_id = ? AND image_hash = ?')
    .get(videoId, imageHash) as { id: number } | undefined
  if (exists) return null

  const at = Date.now()
  const res = db
    .prepare(
      `INSERT INTO curve_shots (video_id, kind, captured_at, image_hash, points, duration_sec, confidence, note, repairs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      videoId,
      kind,
      at,
      imageHash,
      JSON.stringify(readout.points),
      readout.spanSec ?? null,
      readout.confidence,
      readout.note,
      JSON.stringify(readout.repairs)
    )

  return {
    id: Number(res.lastInsertRowid),
    videoId,
    kind,
    capturedAt: at,
    imageHash,
    points: readout.points,
    spanSec: readout.spanSec,
    confidence: readout.confidence,
    note: readout.note,
    repairs: readout.repairs
  }
}

interface ShotRow {
  id: number
  video_id: string
  kind: string
  captured_at: number
  image_hash: string
  points: string
  duration_sec: number | null
  confidence: number
  note: string
  repairs: string
}

const KINDS: ShotKind[] = ['retention', 'play', 'exit2s', 'finish5s']

function rowToShot(r: ShotRow): CurvesShot {
  return {
    id: r.id,
    videoId: r.video_id,
    kind: (KINDS.includes(r.kind as ShotKind) ? r.kind : 'retention') as ShotKind,
    capturedAt: r.captured_at,
    imageHash: r.image_hash,
    points: safePoints(r.points),
    spanSec: r.duration_sec,
    confidence: r.confidence,
    note: r.note,
    repairs: safeList(r.repairs)
  }
}

/** 曲线页要的：这条作品所有读图记录，新的在前 */
export function listShots(videoId: string): CurvesShot[] {
  const rows = getDb()
    .prepare('SELECT * FROM curve_shots WHERE video_id = ? ORDER BY captured_at DESC, id DESC LIMIT 24')
    .all(videoId) as unknown as ShotRow[]
  return rows.map(rowToShot)
}

/** 每条作品各读到几张图：列表与默认作品评分用 */
export function shotCounts(profileId: string): Record<string, number> {
  const rows = getDb()
    .prepare(
      `SELECT s.video_id AS id, COUNT(*) AS c
       FROM curve_shots s JOIN videos v ON v.aweme_id = s.video_id
       WHERE v.profile_id = ?
       GROUP BY s.video_id`
    )
    .all(profileId) as unknown as { id: string; c: number }[]
  const out: Record<string, number> = {}
  for (const r of rows) out[r.id] = Number(r.c) || 0
  return out
}

export function deleteShot(id: number): boolean {
  const res = getDb().prepare('DELETE FROM curve_shots WHERE id = ?').run(Number(id) || 0)
  return Number(res.changes) > 0
}

function safePoints(text: string): { x: number; v: number }[] {
  try {
    const arr = JSON.parse(text) as { x?: number; v?: number }[]
    return arr
      .filter((p) => typeof p?.x === 'number' && typeof p?.v === 'number')
      .map((p) => ({ x: p.x as number, v: p.v as number }))
  } catch {
    return []
  }
}

function safeList(text: string): string[] {
  try {
    const arr = JSON.parse(text) as unknown
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}
