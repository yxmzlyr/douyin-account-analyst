import type { AdviceItem, ComplianceReport, FunnelReport, PositioningResult, Video, WeightResult } from '../types'
import { aggregateFunnel } from './funnel'

export interface AdvisorInput {
  videos: Video[]
  weight: WeightResult | null
  compliance: ComplianceReport | null
  positioning: PositioningResult | null
  worstFunnel: FunnelReport | null
}

/**
 * 建议引擎：把四个分析结果合成一张"今天先做哪几件事"的清单。
 * 排序逻辑是"能不能立刻改 + 改完影响多大"：合规最优先，其次是开头，再是结构与定位。
 */
export function buildAdvice(input: AdvisorInput): AdviceItem[] {
  const out: AdviceItem[] = []
  const { compliance, weight, positioning, videos, worstFunnel } = input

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
