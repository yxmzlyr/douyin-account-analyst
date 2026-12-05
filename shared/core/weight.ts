import type { AccountInfo, Video, WeightDimension, WeightResult } from '../types'
import { benchmarkFor, rate } from './benchmarks'

/**
 * 账号权重模型
 * 平台不会把权重写成公式，但能被反推的六个支点是：内容留存力、互动质量、
 * 涨粉效率、更新稳定性、垂直度、合规健康。这里把它们做成可解释的评分，
 * 每一项都给出证据与可执行动作，而不是一个玄学数字。
 */

export interface WeightInput {
  videos: Video[]
  account: AccountInfo | null
  /** 统计窗口内的涨粉数（可为空） */
  followerGain?: number | null
  /** 统计窗口内的总播放（可为空） */
  windowPlays?: number | null
  /** 0-1，来自定位分析 */
  verticality?: number | null
  /** 0-100，来自合规检测 */
  complianceScore?: number | null
  /** 0-1，账号级 5 秒完播率（作品缺指标时兜底，来自创作者中心数据总览） */
  accountFinish5s?: number | null
  /** 0-1，账号级 2 秒跳出率 */
  accountBounce2s?: number | null
  /** 0-1，账号级封面点击率 */
  accountCoverCtr?: number | null
  /** 涨粉/播放实际对应的窗口天数，只用于文案 */
  windowDays?: number
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const round1 = (v: number) => Math.round(v * 10) / 10

function avg(nums: number[]): number | null {
  if (!nums.length) return null
  return nums.reduce((a, b) => a + b, 0) / nums.length
}

function retentionScore(
  videos: Video[],
  acct: { finish5s?: number | null; bounce2s?: number | null; coverCtr?: number | null } = {}
): { score: number; evidence: string } {
  const max = 30
  const exit2s = videos.map((v) => v.metrics.exit2s).filter((v): v is number => v !== null)
  const finish5s = videos.map((v) => v.metrics.finish5s).filter((v): v is number => v !== null)
  const finish = videos
    .map((v) => (v.metrics.finishRate === null ? null : v.metrics.finishRate / benchmarkFor(v.metrics.durationSec).finishBaseline))
    .filter((v): v is number => v !== null)
  const ctrs = videos.map((v) => v.metrics.coverCtr).filter((v): v is number => v !== null)

  // 作品级优先，账号级兜底——账号级是平台给的窗口均值，样本比单条作品稳定
  const exitAvg = avg(exit2s) ?? (acct.bounce2s ?? null)
  const finish5sAvg = avg(finish5s) ?? (acct.finish5s ?? null)
  const ctrAvg = avg(ctrs) ?? (acct.coverCtr ?? null)

  const parts: { w: number; q: number }[] = []
  if (exitAvg !== null) {
    // 30% 跳出=满分，55% 跳出=0 分
    parts.push({ w: 0.35, q: clamp01((0.55 - exitAvg) / 0.25) })
  }
  if (finish5sAvg !== null) {
    parts.push({ w: 0.25, q: clamp01((finish5sAvg - 0.25) / 0.45) })
  }
  if (finish.length) {
    const a = avg(finish)!
    parts.push({ w: 0.25, q: clamp01((a - 0.5) / 0.9) })
  }
  if (ctrAvg !== null) {
    // 封面点击率衡量"有没有人愿意点进来"：8% 以下偏弱，20% 以上算强
    parts.push({ w: 0.15, q: clamp01((ctrAvg - 0.08) / 0.12) })
  }
  if (!parts.length) return { score: max * 0.5, evidence: '尚未采集到留存类指标，暂按中位计分' }

  const wSum = parts.reduce((s, p) => s + p.w, 0)
  const q = parts.reduce((s, p) => s + p.w * p.q, 0) / wSum
  const detail = [
    exitAvg !== null ? `2 秒跳出 ${(exitAvg * 100).toFixed(1)}%${exit2s.length ? '' : '（账号级）'}` : '',
    finish5sAvg !== null ? `5 秒完播 ${(finish5sAvg * 100).toFixed(1)}%${finish5s.length ? '' : '（账号级）'}` : '',
    finish.length ? `完播达成率 ${(avg(finish)! * 100).toFixed(0)}%` : '',
    ctrAvg !== null ? `封面点击率 ${(ctrAvg * 100).toFixed(1)}%${ctrs.length ? '' : '（账号级）'}` : ''
  ]
    .filter(Boolean)
    .join('，')
  return { score: round1(max * q), evidence: detail }
}

function interactionScore(videos: Video[]): { score: number; evidence: string } {
  const max = 20
  const rows = videos
    .map((v) => {
      const m = v.metrics
      const engage = rate(m.likeCount + m.commentCount + m.shareCount + m.collectCount, m.playCount)
      const collect = rate(m.collectCount, m.playCount)
      const share = rate(m.shareCount, m.playCount)
      return engage === null ? null : { engage, collect: collect ?? 0, share: share ?? 0 }
    })
    .filter((v): v is { engage: number; collect: number; share: number } => v !== null)

  if (!rows.length) return { score: max * 0.5, evidence: '播放数据不足，暂按中位计分' }

  const e = avg(rows.map((r) => r.engage))!
  const c = avg(rows.map((r) => r.collect))!
  const s = avg(rows.map((r) => r.share))!
  // 互动率 1% 起步，8% 满分；收藏与分享是长效权重，单独加权
  const q = 0.6 * clamp01((e - 0.01) / 0.07) + 0.25 * clamp01(c / 0.012) + 0.15 * clamp01(s / 0.005)
  return {
    score: round1(max * q),
    evidence: `互动率均值 ${(e * 100).toFixed(1)}%，收藏率 ${(c * 100).toFixed(2)}%，分享率 ${(s * 100).toFixed(2)}%`
  }
}

function growthScore(input: WeightInput): { score: number; evidence: string } {
  const max = 15
  const gain = input.followerGain
  const plays = input.windowPlays
  if (gain == null || plays == null || plays <= 0) {
    const estimated = input.account ? Math.max(0, input.account.followerCount) : 0
    return {
      score: max * 0.5,
      evidence: estimated
        ? `当前粉丝 ${estimated.toLocaleString()}，缺窗口涨粉数据，暂按中位计分`
        : '缺少粉丝增长数据，暂按中位计分'
    }
  }
  const fr = gain / plays
  const q = clamp01((fr - 0.002) / 0.018)
  const days = input.windowDays && input.windowDays > 0 ? `近 ${input.windowDays} 天` : '窗口'
  return {
    score: round1(max * q),
    evidence: `${days}涨粉 ${gain.toLocaleString()}，转粉率 ${(fr * 100).toFixed(2)}%（健康 0.5%–2%）`
  }
}

function cadenceScore(videos: Video[]): { score: number; evidence: string } {
  const max = 15
  if (videos.length < 3) return { score: max * 0.4, evidence: '作品少于 3 条，无法判断更新节奏' }
  const times = [...videos].map((v) => v.publishAt).sort((a, b) => a - b)
  const gaps: number[] = []
  for (let i = 1; i < times.length; i += 1) gaps.push((times[i] - times[i - 1]) / 86400000)
  const mean = avg(gaps)!
  const variance = avg(gaps.map((g) => (g - mean) ** 2))!
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 0
  const pace = mean <= 1.5 ? 1 : mean <= 3 ? 0.85 : mean <= 5 ? 0.65 : mean <= 7 ? 0.45 : 0.25
  const steady = 1 - clamp01((cv - 0.4) / 1.6) * 0.35
  return {
    score: round1(max * pace * steady),
    evidence: `平均 ${mean.toFixed(1)} 天一条，间隔波动 ${(cv * 100).toFixed(0)}%`
  }
}

function verticalScore(input: WeightInput): { score: number; evidence: string } {
  const max = 10
  const v = input.verticality
  if (v == null) return { score: max * 0.5, evidence: '尚未完成定位分析，暂按中位计分' }
  return { score: round1(max * clamp01(v)), evidence: `选题垂直度 ${(v * 100).toFixed(0)}%（近 20 条与前 30 条的标签一致性）` }
}

function complianceDim(input: WeightInput): { score: number; evidence: string } {
  const max = 10
  const s = input.complianceScore
  if (s == null) return { score: max * 0.8, evidence: '尚未执行合规检测' }
  return { score: round1((max * clamp01(s / 100))), evidence: `合规健康分 ${s.toFixed(0)}/100` }
}

function gradeOf(total: number): WeightResult['grade'] {
  if (total >= 85) return 'S'
  if (total >= 75) return 'A'
  if (total >= 62) return 'B'
  if (total >= 48) return 'C'
  return 'D'
}

const DIM_ADVICE: Record<string, string> = {
  retention: '把 80% 的精力放在前 5 秒：首帧给结果、删掉开场白、3 秒内交代收益与时长。',
  interaction: '每条视频结尾留一个"有争议但不冒犯"的问题；知识类内容主动做可收藏的清单结构。',
  growth: '把"关注理由"写进内容：你是做什么的、关注你能稳定得到什么，一条视频只讲一件事。',
  cadence: '固定 2–3 天一更，比一周七更更有效。稳定节奏能让系统持续给你测试流量。',
  vertical: '连续 5 条收在同一细分标签里，先把标签打准，再考虑破圈。',
  compliance: '优先清理导流与绝对化表述：这两类是限流与降权的高频原因，且最容易改写。'
}

const ROADMAP: Record<string, string[]> = {
  retention: ['第 1 周：把首帧规则写成模板（主体/文字/动作各一条）', '第 2 周：同一选题做 3 版开头，只留跳出率最低的结构', '第 3–4 周：把 2 秒跳出率压到 40% 以下并稳定 5 条'],
  interaction: ['第 1 周：每条结尾加 1 个开放式问题', '第 2 周：把内容改成"可截图保存"的清单版式', '第 3–4 周：观察收藏率是否翻倍'],
  growth: ['第 1 周：主页简介改成"一句话价值 + 更新频率"', '第 2 周：每条视频口播一次关注理由', '第 3–4 周：跟踪转粉率是否进入 0.5% 以上'],
  cadence: ['第 1 周：确定固定发布日（建议 2–3 天一更）', '第 2 周：建立选题库，避免断更', '第 3–4 周：把发布间隔波动压到 40% 以内'],
  vertical: ['第 1 周：写下账号一句话定位', '第 2 周：砍掉与定位无关的选题', '第 3–4 周：连续 5 条同一细分标签'],
  compliance: ['第 1 周：全量扫描历史文案，改掉导流与绝对化表述', '第 2 周：建立自己的"安全词替换表"', '第 3–4 周：新稿发布前跑一遍检测']
}

export function computeWeight(input: WeightInput): WeightResult {
  const r = retentionScore(input.videos, {
    finish5s: input.accountFinish5s ?? null,
    bounce2s: input.accountBounce2s ?? null,
    coverCtr: input.accountCoverCtr ?? null
  })
  const i = interactionScore(input.videos)
  const g = growthScore(input)
  const c = cadenceScore(input.videos)
  const v = verticalScore(input)
  const k = complianceDim(input)

  const dimensions: WeightDimension[] = [
    { key: 'retention', label: '内容留存力', score: r.score, max: 30, evidence: r.evidence, advice: DIM_ADVICE.retention },
    { key: 'interaction', label: '互动质量', score: i.score, max: 20, evidence: i.evidence, advice: DIM_ADVICE.interaction },
    { key: 'growth', label: '涨粉效率', score: g.score, max: 15, evidence: g.evidence, advice: DIM_ADVICE.growth },
    { key: 'cadence', label: '更新稳定性', score: c.score, max: 15, evidence: c.evidence, advice: DIM_ADVICE.cadence },
    { key: 'vertical', label: '垂直度', score: v.score, max: 10, evidence: v.evidence, advice: DIM_ADVICE.vertical },
    { key: 'compliance', label: '合规健康', score: k.score, max: 10, evidence: k.evidence, advice: DIM_ADVICE.compliance }
  ]

  const total = Math.round(dimensions.reduce((s, d) => s + d.score, 0))
  const grade = gradeOf(total)
  const sorted = [...dimensions].sort((a, b) => a.score / a.max - b.score / b.max)
  const weakest = sorted[0]
  const strongest = sorted[sorted.length - 1]

  const summary = `账号权重 ${grade}（${total}/100）：${strongest.label}是目前的强项，${
    weakest.label
  }拖了后腿（${weakest.score.toFixed(0)}/${weakest.max}）。先把最短的板补到 70%，比继续加强强项更快见效。`

  const roadmap = [
    ...(ROADMAP[weakest.key] ?? []),
    ...(sorted[1] ? ROADMAP[sorted[1].key].slice(0, 1) : [])
  ]

  return { total, grade, dimensions, summary, roadmap }
}

/** 权重变化对比：用于"这一周比上周强在哪" */
export function diffWeight(prev: WeightResult | null, next: WeightResult): { key: string; label: string; delta: number }[] {
  if (!prev) return []
  const map = new Map(prev.dimensions.map((d) => [d.key, d.score]))
  return next.dimensions.map((d) => ({ key: d.key, label: d.label, delta: d.score - (map.get(d.key) ?? 0) }))
}
