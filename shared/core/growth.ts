import type { GrowthCurve, GrowthPoint } from '../types'

/**
 * 播放增长曲线：把每次同步的采样连成线，回答"这条是慢热、爆发还是死水"。
 *
 * 单看一个终点数字分不出这三种——同样 500 播放，
 * 第一天就躺平的和第五天还在爬坡的，下一步动作完全不同：
 * 死水要换入口，慢热要等，爆发要趁热打铁补评论区。
 */
export function trackingOf(publishAt: number, points: GrowthPoint[]): { t1: GrowthPoint | null; t7: GrowthPoint | null; note: string } {
  const eligible = points.filter((p) => p.capturedAt >= publishAt)
  const pick = (days: number, tolerance: number): GrowthPoint | null => {
    const target = publishAt + days * 86400000
    const candidates = eligible.filter((p) => Math.abs(p.capturedAt - target) <= tolerance * 86400000)
    if (!candidates.length) return null
    return candidates.reduce((best, point) => Math.abs(point.capturedAt - target) < Math.abs(best.capturedAt - target) ? point : best)
  }
  const t1 = pick(1, 0.75)
  const t7 = pick(7, 2)
  const note = !t1 ? '同步一次以上后，这里会记录发布后第 1 天的播放。' : !t7 ? '继续同步，满 7 天后会补上长期表现。' : 'T+1 看开头能不能留住人，T+7 看这条有没有长期价值。'
  return { t1, t7, note }
}

export function classifyGrowth(points: GrowthPoint[]): GrowthCurve {
  if (points.length < 2) {
    return {
      points,
      kind: 'flat',
      headline: '还看不出趋势',
      detail: '只同步过一次，等下一次同步后就能看到这条是在涨还是躺平。'
    }
  }

  const first = points[0].playCount
  const last = points[points.length - 1].playCount
  const gain = last - first
  const gainRatio = first > 0 ? gain / first : gain > 0 ? 1 : 0

  // 后半段增量 / 总增量：>0.55 说明涨幅集中在后期，是慢热
  const mid = Math.floor(points.length / 2)
  const midPlay = points[mid].playCount
  const lateGain = last - midPlay
  const lateShare = gain > 0 ? lateGain / gain : 0

  if (gain <= 0) {
    return {
      points,
      kind: 'flat',
      headline: '停在这儿了',
      detail: `从 ${first} 到 ${last}，几乎没动。这条已经走完它的推荐周期，别再等它自己涨——想救它就换封面标题重发一条新的。`
    }
  }

  if (lateShare > 0.55 && gainRatio < 1) {
    return {
      points,
      kind: 'slow',
      headline: '慢热型：还在往上爬',
      detail: `从 ${first} 涨到 ${last}，而且一大半涨幅是最近才来的。慢热是好事，说明它在一批批被推出去。现在别改它，等 48 小时再看一次。`
    }
  }

  if (gainRatio >= 0.5) {
    return {
      points,
      kind: 'burst',
      headline: '爆发型：抓住了',
      detail: `从 ${first} 冲到 ${last}（+${Math.round(gainRatio * 100)}%）。这条被推开了，趁热度去评论区回几条、置顶一条补充，把互动也带起来。`
    }
  }

  return {
    points,
    kind: 'slow',
    headline: '在慢慢涨',
    detail: `从 ${first} 到 ${last}，稳但不快。保持这个发法，别急着大改。`
  }
}
