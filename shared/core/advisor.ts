import type { AdviceItem, ComplianceReport, FunnelReport, PositioningResult, ReviewScan, Video, WeightResult } from '../types'
import { aggregateFunnel } from './funnel'

export interface AdvisorInput {
  videos: Video[]
  weight: WeightResult | null
  compliance: ComplianceReport | null
  positioning: PositioningResult | null
  worstFunnel: FunnelReport | null
  /** 平台侧审核结果：有处罚记录时，它比任何推断都优先 */
  review?: ReviewScan | null
}

/**
 * 平台已经处罚过的作品，优先级高于一切推断。
 *
 * 这一步的意义在于"别答非所问"：一条被限流的视频，
 * 建议它"优化标题"是错的——它先要解决的问题是有没有分发。
 */
function reviewAdvice(review: ReviewScan | null | undefined): AdviceItem[] {
  if (!review || review.total <= 0) return []
  const out: AdviceItem[] = []
  const punished = review.deleted + review.prohibited + review.abnormal

  if (punished > 0) {
    const sample = review.items.filter((it) => it.kind !== 'reviewing' && it.kind !== 'warn').slice(0, 2)
    const names = sample.map((it) => `《${it.title || it.id}》`).join('、')
    out.push({
      id: 'adv-review-punished',
      priority: 120,
      title: `先处理 ${punished} 条被平台处理的作品，再谈优化`,
      why: `平台侧记录：下架 ${review.deleted} / 禁止推荐 ${review.prohibited} / 限流 ${review.abnormal}${names ? `，例如${names}` : ''}。这是已经发生的事实，不是文案风险预测——被处理的视频没有分发，改标题也没用。`,
      how: '到创作者中心的「内容管理」逐条看平台通知，分清两类原因：内容问题就按通知点改稿重发；账号问题（如导流、搬运、违规营销）先停更一天，把同类内容全量自查后再发。对判罚有异议的走平台申述，不要靠反复重发试探。',
      metric: '平台审核',
      source: 'review'
    })
  }

  if (review.warn > 0 && punished === 0) {
    out.push({
      id: 'adv-review-warn',
      priority: 85,
      title: `${review.warn} 条作品收到风险提示，趁没处罚先改`,
      why: '风险提示是平台在提醒但还没处罚——这是最便宜的处理时机，等变成限流就要付出流量代价。',
      how: '按提示逐条检查：是否含联系方式、绝对化表述、未标注的广告或医疗断言。改完再发同类内容前，先过一遍本页的发布前自测。',
      metric: '平台审核',
      source: 'review'
    })
  }

  return out
}

/**
 * 建议引擎：把四个分析结果合成一张"今天先做哪几件事"的清单。
 * 排序逻辑是"能不能立刻改 + 改完影响多大"：平台处罚最优先，
 * 其次是合规，再是开头，最后是结构与定位。
 */
export function buildAdvice(input: AdvisorInput): AdviceItem[] {
  const out: AdviceItem[] = []
  const { compliance, weight, positioning, videos, worstFunnel } = input

  // 平台处罚排在最前：它是事实，合规分是预测
  out.push(...reviewAdvice(input.review))

  if (compliance && compliance.highCount > 0) {
    const top = compliance.findings.filter((f) => f.severity === 'high').slice(0, 2)
    out.push({
      id: 'adv-compliance',
      priority: 100,
      title: `先处理 ${compliance.highCount} 处高风险表述，再谈优化`,
      why: `合规检测得分 ${compliance.score}/100，高风险项会直接压制推荐。命中示例：${
        top[0]?.excerpt ?? '—'
      }（${top[0]?.ruleName ?? ''}）。`,
      how: compliance.findings
        .filter((f) => f.severity === 'high')
        .slice(0, 3)
        .map((f) => `${f.ruleName}：${f.rewrite}`)
        .join('；'),
      metric: '合规健康分',
      source: 'compliance'
    })
  }

  const gates = aggregateFunnel(videos)
  const worstGate = gates.find((g) => g.avgGap >= 0.12)
  if (worstGate) {
    const d = worstFunnel?.primary
    out.push({
      id: 'adv-funnel',
      priority: 90 - Math.min(20, worstGate.avgGap * 40),
      title: d ? d.headline : `这批视频最共性的漏点在「${worstGate.label}」`,
      why: d
        ? d.cause
        : `最近 ${worstGate.count} 条视频里，「${worstGate.label}」平均低于基准 ${(worstGate.avgGap * 100).toFixed(0)}%。`,
      how: d
        ? d.actions.map((a, i) => `${i + 1}. ${a.title}：${a.detail}`).join(' ')
        : '先按基准线定位漏点，再逐项调整。',
      metric: d?.actions[0]?.metric ?? '2 秒跳出率',
      source: 'funnel'
    })
  }

  if (weight) {
    const weakest = [...weight.dimensions].sort((a, b) => a.score / a.max - b.score / b.max)[0]
    if (weakest && weakest.score / weakest.max < 0.75) {
      out.push({
        id: 'adv-weight',
        priority: 70,
        title: `补最短的短板：${weakest.label}（${weakest.score.toFixed(0)}/${weakest.max}）`,
        why: weakest.evidence,
        how: weakest.advice,
        metric: weakest.label,
        source: 'weight'
      })
    }
  }

  if (positioning && positioning.verticality < 0.65) {
    out.push({
      id: 'adv-position',
      priority: 65,
      title: '先把账号标签收敛，再考虑破圈',
      why: positioning.headline + ' ' + positioning.audience,
      how: positioning.advice.join(' '),
      metric: '垂直度',
      source: 'positioning'
    })
  }

  const cadence = weight?.dimensions.find((d) => d.key === 'cadence')
  if (cadence && cadence.score / cadence.max < 0.7) {
    out.push({
      id: 'adv-cadence',
      priority: 50,
      title: '把更新节奏固定下来',
      why: cadence.evidence,
      how: '定两个固定发布日，提前备好 4 周选题库。稳定比高频重要。',
      metric: '账号权重',
      source: 'cadence'
    })
  }

  if (!out.some((a) => a.source === 'funnel') && videos.length) {
    out.push({
      id: 'adv-review',
      priority: 40,
      title: '建立"一句话复盘"习惯',
      why: '播放量是结果，原因只在前 5 秒和中段结构里。不复盘，同样的错会重复犯。',
      how: '每条视频发布 24 小时后，写一句：流失主要在 ___ 秒，因为 ___。',
      metric: '完播率',
      source: 'funnel'
    })
  }

  return out.sort((a, b) => b.priority - a.priority).slice(0, 6)
}
