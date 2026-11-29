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

export function relDays(ts: number): string {
  const diff = Date.now() - ts
  const day = Math.floor(diff / 86_400_000)
  if (day <= 0) return '今天'
  if (day === 1) return '昨天'
  if (day < 30) return `${day} 天前`
  return dateShort(ts)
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
