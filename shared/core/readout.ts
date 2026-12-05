/**
 * 截图读出曲线的校验层。
 *
 * 视觉模型负责"看到"，这一层负责"能不能信"。
 * 模型给出的坐标是它眼里的相对位置，不是秒数也不是时间戳，
 * 所以落库前必须过一遍几何检查：越界的截断、乱序的重排、回弹的压平、
 * 太短的、太扁的一律退回，宁可让用户重截一张，也不往库里塞一条假曲线。
 *
 * 支持两类图：
 *   retention —— 横轴是秒（观众留存/播放完成度曲线），纵轴是还剩多少人；
 *   trend     —— 横轴是日期（播放量、跳出率、完播率的走势图），纵轴是指标值。
 * 两者的横轴换算方式完全不同，所以分开校验，绝不混用。
 *
 * 纯函数，不依赖 Electron 与网络，可以单独跑断言。
 */

export type ShotKind = 'retention' | 'play' | 'exit2s' | 'finish5s'

export interface RawReadoutPoint {
  /** 横轴归一化位置 0–1（0 = 最左端刻度，1 = 最右端刻度） */
  t?: number
  /** 纵轴归一化位置 0–1（最高刻度 = 1） */
  v?: number
  /** 该点自身置信度 0–1 */
  conf?: number
}

export interface RawReadout {
  /** 横轴起止：trend 图用来把归一化位置换成日期（ISO 或 YYYY-MM-DD） */
  xStart?: string
  xEnd?: string
  /** 横轴总时长（秒）：retention 图读得到就填 */
  durationSec?: number
  /**
   * 纵轴最高刻度对应的数值：trend 图必须给，否则比例无法还原成绝对数。
   * 播放量图填数字（如 1000）；百分比图填百分数（如 40 表示 40%）。
   */
  yMax?: number
  /** 模型识别的图表标题或坐标轴文字，让人核对读的是不是这张图 */
  title?: string
  note?: string
  confidence?: number
  points?: RawReadoutPoint[]
}

export interface ReadoutPoint {
  /** retention 是秒，trend 是毫秒时间戳 */
  x: number
  /** retention 是留存比例；trend 是还原后的指标值（播放为绝对数，比率为 0–1） */
  v: number
}

export interface Readout {
  points: ReadoutPoint[]
  /** retention 的横轴总时长；trend 的跨度秒 */
  spanSec: number | null
  confidence: number
  note: string
  repairs: string[]
}

/** 存进库里的曲线至少要有这么多点，否则连形状都谈不上 */
const MIN_POINTS = 4
/** 单张图最多收这么多点：再多也不是人工能核对的数量了 */
const MAX_POINTS = 60
/** 首尾落差小于该值，说明读到的几乎是一条平线，多半是坐标轴没对准 */
const MIN_DROP = 0.02
/** 单点置信度低于该值直接丢掉 */
const MIN_POINT_CONF = 0.35

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

function num(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

function parseTime(text: string | undefined): number | null {
  if (!text || typeof text !== 'string') return null
  const raw = text.trim()
  if (!raw) return null
  // 只认完整年份：只写 "12/01" 时无法确定是哪一年，宁可退回不换算
  if (!/^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}/.test(raw)) return null
  const ts = Date.parse(raw.replace(/年|月/g, '-').replace(/日/g, ''))
  return Number.isFinite(ts) ? ts : null
}

/** 纵轴读数归一化：允许 0–100 的百分数写法，也允许 0–1 */
function keepOf(v: number): number {
  return clamp01(v > 1.5 ? v / 100 : v)
}

function noteOf(raw: RawReadout): string {
  const a = typeof raw?.note === 'string' ? raw.note.trim() : ''
  if (a) return a.slice(0, 160)
  const b = typeof raw?.title === 'string' ? raw.title.trim() : ''
  return b.slice(0, 160)
}

/**
 * retention 图：横轴秒数、纵轴留存比例。
 *
 * 横轴优先用 durationSec（模型读到的横轴总时长），其次用视频自身时长；
 * 两者都缺就无法把比例换成秒，直接退回。
 */
export function normalizeRetention(raw: RawReadout, fallbackDuration: number | null): Readout | null {
  const repairs: string[] = []
  const list = Array.isArray(raw?.points) ? raw.points : []
  if (!list.length) return null

  const readDur = num(raw?.durationSec)
  const duration =
    readDur && readDur > 0 ? readDur : fallbackDuration && fallbackDuration > 0 ? fallbackDuration : null
  if (!duration) return null
  const bucket: { x: number; v: number; conf: number }[] = []
  let dropped = 0
  let droppedConf = 0
  for (const p of list.slice(0, MAX_POINTS * 3)) {
    const vRaw = num(p?.v)
    const tRaw = num(p?.t)
    if (vRaw === null || tRaw === null) {
      dropped += 1
      continue
    }
    const conf = num(p?.conf)
    const confidence = conf === null ? 1 : clamp01(conf)
    if (confidence < MIN_POINT_CONF) {
      droppedConf += 1
      continue
    }
    bucket.push({ x: clamp01(tRaw) * duration, v: keepOf(vRaw), conf: confidence })
  }
  if (dropped) repairs.push(`丢掉了 ${dropped} 个没有坐标的点`)
  if (droppedConf) repairs.push(`丢掉了 ${droppedConf} 个看不清位置的点`)
  if (bucket.length < MIN_POINTS) return null

  bucket.sort((a, b) => a.x - b.x)

  // 去重：同一位置重复读出来的点，留可信度高的那个
  const merged: typeof bucket = []
  const samePoint = duration * 0.0025
  for (const p of bucket) {
    const last = merged[merged.length - 1]
    if (last && Math.abs(p.x - last.x) <= samePoint) {
      if (p.conf > last.conf) merged[merged.length - 1] = p
      continue
    }
    merged.push(p)
  }
  if (merged.length < bucket.length) repairs.push(`合并了 ${bucket.length - merged.length} 个重复位置的点`)

  // 留存只能往下走：出现回弹说明读到了网格线或相邻曲线，压回上一点
  let rebound = 0
  for (let i = 1; i < merged.length; i += 1) {
    if (merged[i].v > merged[i - 1].v + 0.0015) {
      merged[i].v = merged[i - 1].v
      rebound += 1
    }
  }
  if (rebound) repairs.push(`修正了 ${rebound} 处向上回弹（留存不该回升）`)

  if (merged.length < MIN_POINTS) return null
  if (merged[0].v - merged[merged.length - 1].v < MIN_DROP) return null

  const confidence = num(raw?.confidence)
  return {
    points: merged.map((p) => ({ x: Math.round(p.x * 100) / 100, v: Math.round(p.v * 10000) / 10000 })),
    spanSec: duration,
    confidence: confidence === null ? 0.6 : clamp01(confidence),
    note: noteOf(raw),
    repairs
  }
}

/**
 * trend 图：横轴日期、纵轴指标值。
 *
 * 必须读到横轴起止日期才能换算成时间戳——只写"12/01"这种没有年份的刻度一律退回，
 * 因为猜年份就等于编数据。纵轴最高刻度同理：没有它就只能得到一条比例线，
 * 没法说"这天播放是多少"，所以也退回。
 * 播放量是累计值，读出下降说明读到别的线了，压平处理。
 */
export function normalizeTrend(raw: RawReadout, kind: ShotKind): Readout | null {
  const repairs: string[] = []
  const list = Array.isArray(raw?.points) ? raw.points : []
  if (!list.length) return null

  const start = parseTime(raw?.xStart)
  const end = parseTime(raw?.xEnd)
  if (start === null || end === null || end <= start) return null

  const yMaxRaw = num(raw?.yMax)
  if (yMaxRaw === null || yMaxRaw <= 0) return null
  // 百分比图的纵轴刻度是百分数（40 表示 40%），播放量图是绝对数
  const yMax = kind === 'play' ? yMaxRaw : yMaxRaw > 1.5 ? yMaxRaw / 100 : yMaxRaw

  const bucket: { x: number; v: number; conf: number }[] = []
  let dropped = 0
  let droppedConf = 0
  for (const p of list.slice(0, MAX_POINTS * 3)) {
    const vRaw = num(p?.v)
    const tRaw = num(p?.t)
    if (vRaw === null || tRaw === null) {
      dropped += 1
      continue
    }
    const conf = num(p?.conf)
    const confidence = conf === null ? 1 : clamp01(conf)
    if (confidence < MIN_POINT_CONF) {
      droppedConf += 1
      continue
    }
    bucket.push({
      x: start + clamp01(tRaw) * (end - start),
      v: clamp01(vRaw) * yMax,
      conf: confidence
    })
  }
  if (dropped) repairs.push(`丢掉了 ${dropped} 个没有坐标的点`)
  if (droppedConf) repairs.push(`丢掉了 ${droppedConf} 个看不清位置的点`)
  if (bucket.length < MIN_POINTS) return null

  bucket.sort((a, b) => a.x - b.x)

  const merged: typeof bucket = []
  const samePoint = (end - start) * 0.0025
  for (const p of bucket) {
    const last = merged[merged.length - 1]
    if (last && Math.abs(p.x - last.x) <= samePoint) {
      if (p.conf > last.conf) merged[merged.length - 1] = p
      continue
    }
    merged.push(p)
  }
  if (merged.length < bucket.length) repairs.push(`合并了 ${bucket.length - merged.length} 个重复位置的点`)

  if (kind === 'play') {
    // 播放量是平台累计值，不可能往下掉；掉头说明读到的是"每日新增"或别的线
    let back = 0
    for (let i = 1; i < merged.length; i += 1) {
      if (merged[i].v < merged[i - 1].v) {
        merged[i].v = merged[i - 1].v
        back += 1
      }
    }
    if (back) repairs.push(`修正了 ${back} 处下降（累计播放不会减少，可能读到了每日新增）`)
  }

  if (merged.length < MIN_POINTS) return null
  if (kind !== 'play' && Math.abs(merged[0].v - merged[merged.length - 1].v) < MIN_DROP) return null

  const confidence = num(raw?.confidence)
  return {
    points: merged.map((p) => ({
      x: Math.round(p.x),
      v: kind === 'play' ? Math.round(p.v) : Math.round(p.v * 10000) / 10000
    })),
    spanSec: Math.round((end - start) / 1000),
    confidence: confidence === null ? 0.6 : clamp01(confidence),
    note: noteOf(raw),
    repairs
  }
}

/** 给界面用的一句话：这条曲线覆盖多长、几个点 */
export function describeReadout(kind: ShotKind, points: ReadoutPoint[]): string {
  if (!points.length) return '没有读到曲线'
  if (kind === 'retention') {
    const span = points[points.length - 1].x
    const text = span >= 60 ? `${Math.round((span / 60) * 10) / 10} 分钟` : `${Math.round(span)} 秒`
    return `${points.length} 个点 · 横轴约 ${text}`
  }
  const days = Math.max(1, Math.round((points[points.length - 1].x - points[0].x) / 86400000) + 1)
  return `${points.length} 个点 · 覆盖约 ${days} 天`
}

/** 读数可信度的说法：不暴露模型分数，只说"这条线敢不敢照着判断" */
export function confidenceLabel(v: number): string {
  if (v >= 0.8) return '读数清晰'
  if (v >= 0.55) return '读数一般，建议核对'
  return '读数偏弱，建议重截'
}
