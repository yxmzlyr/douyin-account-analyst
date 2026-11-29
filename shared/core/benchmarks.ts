import type { Benchmark, Level, MetricVerdict, SampleQuality, VideoMetrics } from '../types'

/**
 * 指标基准线
 * 口径说明：完播基准按视频时长分档（行业公开数据：15s 内约 68%、15–30s 约 52%、
 * 30–60s 约 38%、60s 以上约 22%）；2 秒跳出率 30% 优秀 / 40% 健康 / 50% 危险；
 * 5 秒完播 60% 优质 / 50% 健康 / 30% 以下钩子失效；封面点击率 8–15% 为正常区间。
 */

interface Bucket extends Benchmark {
  maxDuration: number
}

const BUCKETS: Bucket[] = [
  {
    maxDuration: 15,
    bucketLabel: '15 秒以内',
    finishBaseline: 0.68,
    finishGood: 0.8,
    exit2sExcellent: 0.3,
    exit2sHealthy: 0.4,
    exit2sDanger: 0.5,
    finish5sGood: 0.6,
    finish5sHealthy: 0.5,
    finish5sWeak: 0.3,
    ctrLow: 0.05,
    ctrHealthy: 0.08,
    ctrGood: 0.15
  },
  {
    maxDuration: 30,
    bucketLabel: '16–30 秒',
    finishBaseline: 0.52,
    finishGood: 0.65,
    exit2sExcellent: 0.3,
    exit2sHealthy: 0.4,
    exit2sDanger: 0.5,
    finish5sGood: 0.6,
    finish5sHealthy: 0.5,
    finish5sWeak: 0.3,
    ctrLow: 0.05,
    ctrHealthy: 0.08,
    ctrGood: 0.15
  },
  {
    maxDuration: 60,
    bucketLabel: '31–60 秒',
    finishBaseline: 0.38,
    finishGood: 0.5,
    exit2sExcellent: 0.3,
    exit2sHealthy: 0.4,
    exit2sDanger: 0.5,
    finish5sGood: 0.55,
    finish5sHealthy: 0.45,
    finish5sWeak: 0.3,
    ctrLow: 0.05,
    ctrHealthy: 0.08,
    ctrGood: 0.15
  },
  {
    maxDuration: Number.POSITIVE_INFINITY,
    bucketLabel: '60 秒以上',
    finishBaseline: 0.22,
    finishGood: 0.32,
    exit2sExcellent: 0.3,
    exit2sHealthy: 0.4,
    exit2sDanger: 0.5,
    finish5sGood: 0.5,
    finish5sHealthy: 0.4,
    finish5sWeak: 0.28,
    ctrLow: 0.05,
    ctrHealthy: 0.08,
    ctrGood: 0.15
  }
]

/** 互动基准：点赞率 / 评论率 / 收藏率 / 分享率 / 转粉率 */
export const INTERACTION_BENCH = {
  likeOk: 0.03,
  likeGood: 0.05,
  commentOk: 0.003,
  commentGood: 0.006,
  collectOk: 0.005,
  collectGood: 0.012,
  shareOk: 0.002,
  shareGood: 0.005,
  followOk: 0.005,
  followGood: 0.02
}

export function benchmarkFor(durationSec: number): Benchmark {
  const hit = BUCKETS.find((b) => durationSec <= b.maxDuration) ?? BUCKETS[BUCKETS.length - 1]
  const { maxDuration: _max, ...rest } = hit
  return rest
}

/**
 * 样本量分级。
 * 留存类指标本质是比例，比例在小样本上会被单个观众放大：
 * 21 次播放里多走 1 个人，2 秒跳出率就跳 4.8 个百分点。
 * 所以 100 播放以下的留存只能当"有没有异常"的线索，不能当结论。
 */
export function sampleQuality(playCount: number): SampleQuality {
  const plays = Math.max(0, Math.round(playCount))
  if (plays >= 500) {
    return { plays, level: 'ok', label: '样本充足', note: `播放 ${plays}，留存指标可以直接用于判断` }
  }
  if (plays >= 100) {
    return { plays, level: 'weak', label: '样本偏少', note: `播放 ${plays}，留存波动较大，只作参考` }
  }
  return {
    plays,
    level: 'insufficient',
    label: '样本不足',
    note: `播放 ${plays}，1 个观众就能让留存率跳动好几个百分点，不能据此判断内容好坏`
  }
}

export function pct(v: number | null, digits = 1): string {
  if (v === null || Number.isNaN(v)) return '—'
  return `${(v * 100).toFixed(digits)}%`
}

function levelByInverse(value: number, excellent: number, healthy: number, danger: number): Level {
  if (value <= excellent) return 'good'
  if (value <= healthy) return 'ok'
  if (value <= danger) return 'warn'
  return 'bad'
}

function levelByDirect(value: number, good: number, okLine: number, weak: number): Level {
  if (value >= good) return 'good'
  if (value >= okLine) return 'ok'
  if (value >= weak) return 'warn'
  return 'bad'
}

export function rate(part: number, total: number): number | null {
  if (!total || total <= 0) return null
  return part / total
}

/** 生成单条视频的指标判读，界面直接渲染 */
export function judgeVideo(m: VideoMetrics): MetricVerdict[] {
  const b = benchmarkFor(m.durationSec)
  const likeRate = rate(m.likeCount, m.playCount)
  const commentRate = rate(m.commentCount, m.playCount)
  const collectRate = rate(m.collectCount, m.playCount)
  const shareRate = rate(m.shareCount, m.playCount)
  const out: MetricVerdict[] = []

  out.push({
    key: 'exit2s',
    label: '2 秒跳出率',
    value: m.exit2s,
    display: pct(m.exit2s),
    level: m.exit2s === null ? 'unknown' : levelByInverse(m.exit2s, b.exit2sExcellent, b.exit2sHealthy, b.exit2sDanger),
    benchmark: `优秀 ≤${pct(b.exit2sExcellent, 0)} · 健康 ≤${pct(b.exit2sHealthy, 0)} · 危险 >${pct(b.exit2sDanger, 0)}`,
    hint: '前两秒决定这一条能不能被继续推。它是所有指标里最容易改、收益最快的一项。'
  })

  out.push({
    key: 'finish5s',
    label: '5 秒完播率',
    value: m.finish5s,
    display: pct(m.finish5s),
    level: m.finish5s === null ? 'unknown' : levelByDirect(m.finish5s, b.finish5sGood, b.finish5sHealthy, b.finish5sWeak),
    benchmark: `优质 ≥${pct(b.finish5sGood, 0)} · 合格 ≥${pct(b.finish5sHealthy, 0)} · 钩子失效 <${pct(b.finish5sWeak, 0)}`,
    hint: '过了 2 秒还没走的人，在 5 秒内要拿到一个明确的“继续看下去的理由”。'
  })

  out.push({
    key: 'finishRate',
    label: '完播率',
    value: m.finishRate,
    display: pct(m.finishRate),
    level:
      m.finishRate === null
        ? 'unknown'
        : m.finishRate >= b.finishGood
          ? 'good'
          : m.finishRate >= b.finishBaseline
            ? 'ok'
            : m.finishRate >= b.finishBaseline * 0.65
              ? 'warn'
              : 'bad',
    benchmark: `${b.bucketLabel}基准 ${pct(b.finishBaseline, 0)} · 优质 ${pct(b.finishGood, 0)}`,
    hint: '完播率要和时长一起看。把 60 秒的片子做成 25 秒，完播率通常直接翻倍。'
  })

  // 平均播放秒是后台唯一给出的"看到多深"的原始数据。
  // 单条整体完播率后台不开放，这里只用它算观看占比，不改写成完播率。
  if (m.avgPlaySec !== null && m.durationSec > 0) {
    const ratio = Math.min(1, m.avgPlaySec / m.durationSec)
    out.push({
      key: 'avgPlaySec',
      label: '平均播放秒',
      value: ratio,
      display: `${m.avgPlaySec.toFixed(1)}s`,
      level: 'unknown',
      benchmark: `时长 ${m.durationSec.toFixed(0)}s，平均看到 ${(ratio * 100).toFixed(0)}%`,
      hint: '它是观众"实际花掉的时间"。把它和完播率一起看，能判断是开头流失还是中段拖沓。'
    })
  }

  out.push({
    key: 'coverCtr',
    label: '封面点击率',
    value: m.coverCtr,
    display: pct(m.coverCtr),
    level:
      m.coverCtr === null
        ? 'unknown'
        : m.coverCtr >= b.ctrGood
          ? 'good'
          : m.coverCtr >= b.ctrHealthy
            ? 'ok'
            : m.coverCtr >= b.ctrLow
              ? 'warn'
              : 'bad',
    benchmark: `正常 ${pct(b.ctrHealthy, 0)}–${pct(b.ctrGood, 0)} · 危险 <${pct(b.ctrLow, 0)}`,
    hint: '点击率低不是内容差，是“门头”差：封面主体模糊、文字太小、缺情绪。'
  })

  out.push({
    key: 'likeRate',
    label: '点赞率',
    value: likeRate,
    display: pct(likeRate, 2),
    level: likeRate === null ? 'unknown' : likeRate >= INTERACTION_BENCH.likeGood ? 'good' : likeRate >= INTERACTION_BENCH.likeOk ? 'ok' : 'warn',
    benchmark: `合格 ≥${pct(INTERACTION_BENCH.likeOk, 0)} · 优秀 ≥${pct(INTERACTION_BENCH.likeGood, 0)}`,
    hint: '点赞是“情绪确认”，不是“内容认同”。要么有共鸣句，要么有爽点。'
  })

  out.push({
    key: 'collectRate',
    label: '收藏率',
    value: collectRate,
    display: pct(collectRate, 2),
    level:
      collectRate === null ? 'unknown' : collectRate >= INTERACTION_BENCH.collectGood ? 'good' : collectRate >= INTERACTION_BENCH.collectOk ? 'ok' : 'warn',
    benchmark: `合格 ≥${pct(INTERACTION_BENCH.collectOk, 1)} · 优秀 ≥${pct(INTERACTION_BENCH.collectGood, 1)}`,
    hint: '收藏权重这两年在持续上升。能被收藏的内容＝以后还用得上，工具型、清单型最吃香。'
  })

  out.push({
    key: 'commentRate',
    label: '评论率',
    value: commentRate,
    display: pct(commentRate, 2),
    level:
      commentRate === null ? 'unknown' : commentRate >= INTERACTION_BENCH.commentGood ? 'good' : commentRate >= INTERACTION_BENCH.commentOk ? 'ok' : 'warn',
    benchmark: `合格 ≥${pct(INTERACTION_BENCH.commentOk, 1)} · 优秀 ≥${pct(INTERACTION_BENCH.commentGood, 1)}`,
    hint: '评论区是第二条内容。留一个“有争议但不冒犯”的问题，比喊“扣 1”有效得多。'
  })

  out.push({
    key: 'shareRate',
    label: '分享率',
    value: shareRate,
    display: pct(shareRate, 2),
    level: shareRate === null ? 'unknown' : shareRate >= INTERACTION_BENCH.shareGood ? 'good' : shareRate >= INTERACTION_BENCH.shareOk ? 'ok' : 'warn',
    benchmark: `合格 ≥${pct(INTERACTION_BENCH.shareOk, 1)} · 优秀 ≥${pct(INTERACTION_BENCH.shareGood, 1)}`,
    hint: '分享率是“替我说话”的指标。用户转发时，是在用你的内容表达他的立场。'
  })

  return out
}

export function followRate(v: { playCount: number }, followerDelta: number): number | null {
  return rate(followerDelta, v.playCount)
}
