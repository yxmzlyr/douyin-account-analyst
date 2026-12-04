import type { DropSegment, RetentionAnchor, RetentionCurve, VideoMetrics } from '../types'

/**
 * 跳出分析的数据来源说明（写进界面，避免把推算当成后台原始曲线）。
 *
 * 抖音后台的视频分析里那条"观众留存"曲线，是逐秒的留存比例，由平台内部统计，
 * 创作者中心并没有开放逐秒接口。这里能做的是：用后台确实给出的四个口径
 * （2 秒跳出、5 秒完播、整体完播、平均播放秒）还原出留存节点，
 * 节点之间按单调曲线连接。它是"由真实数字还原的形状"，不是逐秒实测值，
 * 所以界面上必须标明节点与推算段，不能用它替代平台原图。
 */
export const RETENTION_NOTE =
  '节点来自后台的 2 秒跳出、5 秒完播、整体完播三项口径；5 秒后的尾段按“平均播放时长”反推，是推算形状，不是平台逐秒数据。'

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v))
}

/**
 * 还原留存曲线。
 *
 * 只放后台真正给出的节点，缺哪项就不画那一段，绝不补一个"看起来合理"的数：
 * - 0 秒恒为 100%（点进来的人）；
 * - 2 秒：1 − 2 秒跳出率；
 * - 5 秒：5 秒完播率；
 * - 片尾：整体完播率。
 * 留存必须单调不升：口径不同或统计窗不同会出现"5 秒留存高于 2 秒"，
 * 这种矛盾数据直接截断到上一节点，不让曲线往回画。
 */
export function buildRetention(m: VideoMetrics): RetentionCurve {
  const duration = m.durationSec > 0 ? m.durationSec : null
  const anchors: RetentionAnchor[] = [{ sec: 0, keep: 1, label: '开始播放' }]
  let keep = 1

  if (m.exit2s !== null) {
    const v = clamp01(1 - m.exit2s)
    keep = Math.min(keep, v)
    anchors.push({ sec: Math.min(2, duration ?? 2), keep, label: '2 秒留存' })
  }

  if (m.finish5s !== null && (duration === null || duration > 5)) {
    keep = Math.min(keep, clamp01(m.finish5s))
    anchors.push({ sec: 5, keep, label: '5 秒完播' })
  }

  if (m.finishRate !== null && duration !== null && duration > (anchors[anchors.length - 1]?.sec ?? 0)) {
    keep = Math.min(keep, clamp01(m.finishRate))
    anchors.push({ sec: duration, keep, label: '完整看完' })
  }

  const tail = buildTail(m, anchors)

  const drops: DropSegment[] = []
  for (let i = 1; i < anchors.length; i += 1) {
    const prev = anchors[i - 1]
    const cur = anchors[i]
    drops.push({
      label: `${formatSec(prev.sec)} → ${formatSec(cur.sec)}`,
      from: prev.sec,
      to: cur.sec,
      loss: Math.max(0, prev.keep - cur.keep),
      note: `${prev.label} → ${cur.label} 这一段走掉的人`
    })
  }
  // 尾段也算一段流失，但明确标成推算，数字不能和实测段混在一起看
  if (tail.length) {
    const last = anchors[anchors.length - 1]
    const end = tail[tail.length - 1]
    drops.push({
      label: `${formatSec(last.sec)} → ${formatSec(end.sec)}`,
      from: last.sec,
      to: end.sec,
      loss: Math.max(0, last.keep - end.keep),
      note: '按平均播放时长反推，推算值'
    })
  }

  const complete = m.exit2s !== null && m.finish5s !== null

  return {
    anchors,
    drops,
    durationSec: duration,
    avgPlaySec: m.avgPlaySec,
    complete,
    tail,
    note: complete ? RETENTION_NOTE : '缺 2 秒跳出或 5 秒完播，曲线只画到已有节点。'
  }
}

/**
 * 5 秒之后的推算尾段。
 *
 * 后台给的平均播放秒是"人均看了多久"，等价于留存曲线下的面积。
 * 前 5 秒的形状已经由实测节点定死，剩下的面积必须落在 5 秒之后，
 * 于是用一个指数衰减 keep(t)=k·e^(−λ(t−5)) 去匹配这块面积，λ 用二分求。
 * 解出来的只是"要和平均播放秒对得上，后面大致该是什么形状"，
 * 因此尾段在界面上单独用虚线画，并标为推算；没有任何实测依据时（平均播放缺失、
 * 或时长不超过 5 秒）不生成尾段，宁可截断也不补假点。
 */
function buildTail(m: VideoMetrics, anchors: RetentionAnchor[]): { sec: number; keep: number }[] {
  const duration = m.durationSec
  const avg = m.avgPlaySec
  if (!duration || duration <= 5 || avg === null || avg <= 0) return []
  const last = anchors[anchors.length - 1]
  if (last.sec < 5 || last.sec >= duration) return []
  const k = last.keep
  if (k <= 0) return []

  // 前 5 秒的面积：节点之间按直线积分（与曲线形状一致）
  let area = 0
  for (let i = 1; i < anchors.length; i += 1) {
    const a = anchors[i - 1]
    const b = anchors[i]
    area += ((a.keep + b.keep) / 2) * (b.sec - a.sec)
  }
  const span = duration - 5
  const need = avg - area
  // 需要的面积不落在 (0, k·span) 内，说明三个数字彼此对不上，宁可不画尾段
  if (need <= 0 || need >= k * span) return []

  // 解 k·(1−e^(−λ·span))/λ = need，左边对 λ 单调递减
  let lo = 1e-6
  let hi = 10
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2
    const val = (k * (1 - Math.exp(-mid * span))) / mid
    if (val > need) lo = mid
    else hi = mid
  }
  const lambda = (lo + hi) / 2

  const steps = 24
  const out: { sec: number; keep: number }[] = []
  for (let i = 1; i <= steps; i += 1) {
    const t = (span * i) / steps
    out.push({ sec: 5 + t, keep: k * Math.exp(-lambda * t) })
  }
  return out
}

function formatSec(sec: number): string {
  if (sec >= 60) {
    const m = Math.floor(sec / 60)
    const s = Math.round(sec % 60)
    return s ? `${m}分${s}秒` : `${m}分`
  }
  return `${Math.round(sec * 10) / 10}秒`
}

export interface RetentionSample {
  sec: number
  keep: number
  /** 该点是否为后台真实节点，假点时界面画虚线 */
  measured: boolean
}

/**
 * 把节点插值成可画的曲线。
 *
 * 用单调三次 Hermite（Fritsch–Carlson）：普通样条会在节点之间冲高，
 * 画出一条"留存回升"的假象。这里保证每段斜率不反向，曲线只会往下走。
 * 采样步长 0.5 秒，按总时长自适应，最多 240 点，避免长视频生成上千个 canvas 点。
 */
export function sampleRetention(curve: RetentionCurve): RetentionSample[] {
  const a = curve.anchors
  if (a.length < 2) return a.map((p) => ({ sec: p.sec, keep: p.keep, measured: true }))

  const xs = a.map((p) => p.sec)
  const ys = a.map((p) => p.keep)
  const n = a.length
  const h: number[] = []
  const delta: number[] = []
  for (let i = 0; i < n - 1; i += 1) {
    const dx = xs[i + 1] - xs[i]
    h.push(dx)
    delta.push(dx > 0 ? (ys[i + 1] - ys[i]) / dx : 0)
  }

  // 节点切线：相邻两段方向相反时取 0（极值点），同向时取加权平均
  const m: number[] = new Array(n).fill(0)
  m[0] = delta[0]
  m[n - 1] = delta[n - 2]
  for (let i = 1; i < n - 1; i += 1) {
    if (delta[i - 1] * delta[i] <= 0) m[i] = 0
    else {
      const w1 = 2 * h[i] + h[i - 1]
      const w2 = h[i] + 2 * h[i - 1]
      m[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i])
    }
  }
  // 限幅：任何一段的切线不能超过该段割线斜率的 3 倍，否则会过冲
  for (let i = 0; i < n - 1; i += 1) {
    if (delta[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const limit = 3 * delta[i]
    if (m[i] * delta[i] < 0) m[i] = 0
    if (m[i + 1] * delta[i] < 0) m[i + 1] = 0
    if (Math.abs(m[i]) > Math.abs(limit)) m[i] = limit
    if (Math.abs(m[i + 1]) > Math.abs(limit)) m[i + 1] = limit
  }

  const total = xs[n - 1] - xs[0]
  const step = Math.max(0.5, total / 240)
  const out: RetentionSample[] = []
  for (let i = 0; i < n - 1; i += 1) {
    const span = h[i]
    if (span <= 0) continue
    const steps = Math.max(1, Math.round(span / step))
    for (let k = 0; k < steps; k += 1) {
      const t = k / steps
      out.push({ sec: xs[i] + span * t, keep: hermite(ys[i], ys[i + 1], m[i], m[i + 1], span, t), measured: k === 0 })
    }
  }
  out.push({ sec: xs[n - 1], keep: ys[n - 1], measured: true })

  // 尾段是另一条（推算）曲线，单独接在后面，measured=false 让界面画成虚线
  for (const p of curve.tail) {
    out.push({ sec: p.sec, keep: p.keep, measured: false })
  }

  // 重采样成等间隔：实测段密、尾段疏会让横轴刻度变成 0/3/5/11 这种不均匀的秒数
  const endSec = out[out.length - 1].sec
  const grid = Math.max(1, endSec / 110)
  const uniform: RetentionSample[] = []
  let cursor = 0
  for (let sec = 0; sec < endSec; sec += grid) {
    while (cursor < out.length - 2 && out[cursor + 1].sec < sec) cursor += 1
    const a = out[cursor]
    const b = out[Math.min(out.length - 1, cursor + 1)]
    const span = b.sec - a.sec
    const t = span > 0 ? Math.min(1, Math.max(0, (sec - a.sec) / span)) : 0
    uniform.push({ sec, keep: a.keep + (b.keep - a.keep) * t, measured: false })
  }
  uniform.push({ sec: endSec, keep: out[out.length - 1].keep, measured: false })
  const tailStart = xs[n - 1]
  for (const p of uniform) {
    // 只有恰好落在后台节点上的点算实测（容差半个采样格）
    p.measured = curve.anchors.some((anchor) => Math.abs(anchor.sec - p.sec) < grid / 2) && p.sec <= tailStart + 1e-9
  }
  return uniform
}

function hermite(y1: number, y2: number, m1: number, m2: number, h: number, t: number): number {
  const t2 = t * t
  const t3 = t2 * t
  const h00 = 2 * t3 - 3 * t2 + 1
  const h10 = t3 - 2 * t2 + t
  const h01 = -2 * t3 + 3 * t2
  const h11 = t3 - t2
  const y = h00 * y1 + h10 * h * m1 + h01 * y2 + h11 * h * m2
  // 双保险：段内也不许超出两端节点
  const lo = Math.min(y1, y2)
  const hi = Math.max(y1, y2)
  return Math.min(hi, Math.max(lo, y))
}

