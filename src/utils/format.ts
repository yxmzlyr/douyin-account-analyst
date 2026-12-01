export function pct(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  return `${(v * 100).toFixed(digits)}%`
}

export function num(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—'
  if (v >= 100_000_000) return `${(v / 100_000_000).toFixed(1)}亿`
  if (v >= 10_000) return `${(v / 10_000).toFixed(1)}万`
  return v.toLocaleString('zh-CN')
}

export function dateShort(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

export function dateTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 当天零点的时间戳：判断"今天/昨天"必须按日历天，不能按 24 小时差 */
function startOfDay(ts: number): number {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/**
 * 相差几个日历天。
 *
 * 旧实现用 Math.floor((now - ts) / 86400000)，昨天下午发的视频在今天上午看
 * 只差 20 小时，会被算成 0 天，于是显示"今天"——这就是时间标错的原因。
 * 改成按两边的零点比较，昨天下午发的一定是"昨天"。
 */
export function dayDiff(ts: number): number {
  return Math.round((startOfDay(Date.now()) - startOfDay(ts)) / 86_400_000)
}

export function clock(ts: number): string {
  const d = new Date(ts)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/** 相对日期：今天 / 昨天 / N 天前 / 具体日期 */
export function relDays(ts: number): string {
  const day = dayDiff(ts)
  if (day <= 0) return '今天'
  if (day === 1) return '昨天'
  if (day < 30) return `${day} 天前`
  return dateShort(ts)
}

/**
 * 发布时间：相对日期 + 具体几点几分。
 * 只写"今天"看不出是上午还是半夜，写清时分才能和后台对上。
 */
export function pubTime(ts: number): string {
  const d = new Date(ts)
  const time = clock(ts)
  const day = dayDiff(ts)
  const sameYear = d.getFullYear() === new Date().getFullYear()
  if (day <= 0) return `今天 ${time}`
  if (day === 1) return `昨天 ${time}`
  if (day < 7) return `${WEEK[d.getDay()]} ${time}`
  if (sameYear) return `${d.getMonth() + 1}月${d.getDate()}日 ${time}`
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${time}`
}

/**
 * 发布时间是否其实没识别出来。
 *
 * 采集时若接口里没有 create_time，会退化成"同步当刻"，
 * 结果所有作品都显示今天。这里用"发布时刻与采集时刻几乎相同"来识别这种情况，
 * 界面上标出来，而不是把兜底值当真实时间展示。
 */
export function timeUncertain(publishAt: number, capturedAt: number): boolean {
  if (!publishAt || !capturedAt) return false
  return Math.abs(capturedAt - publishAt) < 120_000
}

export function duration(sec: number): string {
  if (!sec) return '—'
  const s = Math.round(sec)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const LEVEL_TEXT: Record<string, string> = {
  good: '健康',
  ok: '正常',
  warn: '需关注',
  bad: '偏差',
  unknown: '未采集'
}

export const LEVEL_TAG: Record<string, string> = {
  good: 'tag-good',
  ok: 'tag-accent',
  warn: 'tag-warn',
  bad: 'tag-bad',
  unknown: ''
}

export const SEVERITY_TEXT: Record<string, string> = {
  high: '高风险',
  mid: '中风险',
  low: '提示'
}

export const SEVERITY_TAG: Record<string, string> = {
  high: 'tag-bad',
  mid: 'tag-warn',
  low: 'tag'
}
