import type { ReviewItem, ReviewKind, ReviewScan, Video } from '../types'

/**
 * 平台侧的审核结果，与本地文案检测是两回事。
 *
 * 本地检测（rules/engine）只能猜"这段话像不像违规"；
 * 平台审核是**已经发生的事实**：这条被下架了、那条被禁止推荐、这条还在审核。
 * 权重里的「合规健康」应该优先相信后者——它是处罚记录，不是风险预测。
 *
 * 状态码来源：创作者中心 work_list 的 status / status_value / risk_infos。
 * 前端自己的判断逻辑（bundle 里）把这些视为异常：
 *   is_delete / is_prohibited / status_value ∈ {22,23,144} / (141 且 reviewed)
 *   审核中：in_reviewing 或 status_value === 141
 */

export type { ReviewItem, ReviewKind, ReviewScan }

/** 原始 work_list 条目里我们关心的字段 */
export interface RawWorkItem {
  item_id?: string | number
  item_title?: string
  /** 作品列表里 item_title 经常为空，真正的文案在 desc —— 归一化层也是先认 desc */
  desc?: string
  status_value?: number
  status?: {
    is_delete?: boolean
    is_prohibited?: boolean
    in_reviewing?: boolean
    reviewed?: boolean | number
    is_private?: boolean
  }
  risk_infos?: { content?: string; type?: number; warn?: boolean } | unknown[]
  label_top_text?: string
  review_struct?: { status?: number }
}

const ABNORMAL_CODES = new Set([22, 23, 144])
const REVIEW_CODE = 141
const REVIEW_STRUCT_BAD = new Set([1, 2, 6, 20])

function reasonOf(item: RawWorkItem): string {
  const bits: string[] = []
  if (item.label_top_text) bits.push(String(item.label_top_text))
  const risk = item.risk_infos
  if (risk && !Array.isArray(risk)) {
    if (risk.warn) bits.push('风险提示')
    if (risk.content) bits.push(String(risk.content))
  }
  return bits.join(' · ').slice(0, 120)
}

/** 单条作品属于哪一类；返回 null 表示正常 */
export function classifyWork(item: RawWorkItem): ReviewKind | null {
  const s = item.status ?? {}
  const code = Number(item.status_value)
  if (s.is_delete) return 'deleted'
  if (s.is_prohibited) return 'prohibited'
  if (ABNORMAL_CODES.has(code)) return 'abnormal'
  if (s.in_reviewing || code === REVIEW_CODE) return 'reviewing'
  const rs = Number(item.review_struct?.status)
  if (Number.isFinite(rs) && REVIEW_STRUCT_BAD.has(rs)) return 'abnormal'
  const risk = item.risk_infos
  if (risk && !Array.isArray(risk) && risk.warn) return 'warn'
  return null
}

/** 把一页 work_list 的条目累加进扫描结果 */
export function accumulate(scan: ReviewScan, items: RawWorkItem[]): ReviewScan {
  const next: ReviewScan = { ...scan, items: [...scan.items] }
  for (const item of items) {
    next.total += 1
    const kind = classifyWork(item)
    if (!kind) {
      next.ok += 1
      continue
    }
    next[kind] += 1
    if (next.items.length < 40) {
      next.items.push({
        id: String(item.item_id ?? ''),
        title: String(item.item_title || item.desc || '').slice(0, 40),
        kind,
        reason: reasonOf(item)
      })
    }
  }
  return next
}

export function emptyScan(at = Date.now()): ReviewScan {
  return { total: 0, ok: 0, deleted: 0, prohibited: 0, abnormal: 0, reviewing: 0, warn: 0, items: [], at }
}

/**
 * 平台侧合规分 0-100。
 *
 * 扣分权重按"后果严重程度"排，不是按条数平均：
 * 下架/禁推是一条就说明踩线了（各扣 25），异常状态扣 12，
 * 风险提示扣 6，审核中只说明还没结论（扣 3，且封顶）。
 * 没有扫描结果时返回 null，由调用方决定是否退回本地检测分。
 */
export function platformComplianceScore(scan: ReviewScan | null): number | null {
  if (!scan || scan.total <= 0) return null
  const penalty =
    scan.deleted * 25 +
    scan.prohibited * 25 +
    scan.abnormal * 12 +
    Math.min(scan.warn * 6, 24) +
    Math.min(scan.reviewing * 3, 15)
  return Math.max(0, Math.min(100, 100 - penalty))
}

/** 一句话结论，给界面直接用（不带"平台侧"前缀，由界面标签承担） */
export function reviewVerdict(scan: ReviewScan | null): string {
  if (!scan || scan.total <= 0) return '尚未拿到审核记录'
  const bad = scan.deleted + scan.prohibited + scan.abnormal
  if (bad === 0) {
    return `${scan.total} 条作品无处罚记录${scan.reviewing ? `，${scan.reviewing} 条仍在审核` : ''}`
  }
  return `${scan.total} 条里 ${bad} 条有处罚记录（下架 ${scan.deleted} / 禁推 ${scan.prohibited} / 异常 ${scan.abnormal}）`
}

/** 供外部快速判断"这条视频是否被平台限制" */
export function isLimited(video: Pick<Video, 'awemeId'>, scan: ReviewScan | null): boolean {
  if (!scan) return false
  return scan.items.some((it) => it.id === video.awemeId && it.kind !== 'reviewing')
}
