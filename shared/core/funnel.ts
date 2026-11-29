import type { Action, Diagnosis, FunnelReport, FunnelStage, VideoMetrics } from '../types'
import { benchmarkFor, pct, rate } from './benchmarks'

/**
 * 前 5 秒漏斗：把"曝光 → 点击 → 2 秒留存 → 5 秒留存 → 完播"拆成四道闸门，
 * 用每一段相对基准的缺口找出真正的漏点，而不是笼统说"完播率低"。
 */

interface Gate {
  key: string
  label: string
  target: number
  actual: number | null
  note: string
}

function buildGates(m: VideoMetrics): Gate[] {
  const b = benchmarkFor(m.durationSec)
  return [
    {
      key: 'ctr',
      label: '曝光 → 点击',
      target: b.ctrHealthy,
      actual: m.coverCtr,
      note: '封面与标题决定的"门头转化"'
    },
    {
      key: 'stay2s',
      label: '0 → 2 秒留存',
      target: 1 - b.exit2sHealthy,
      actual: m.exit2s === null ? null : 1 - m.exit2s,
      note: '第一帧有没有给出停留理由'
    },
    {
      key: 'stay5s',
      label: '2 → 5 秒留存',
      target: b.finish5sHealthy / Math.max(0.01, 1 - b.exit2sHealthy),
      actual:
        m.finish5s === null || m.exit2s === null
          ? null
          : Math.min(1, m.finish5s / Math.max(0.0001, 1 - m.exit2s)),
      note: '钩子的承诺有没有在 5 秒内兑现'
    },
    {
      key: 'finish',
      label: '5 秒 → 完播',
      target: b.finishBaseline / Math.max(0.01, b.finish5sHealthy),
      actual: m.finishRate === null || m.finish5s === null || m.finish5s <= 0 ? null : Math.min(1, m.finishRate / m.finish5s),
      note: '中段信息密度与结尾兑现'
    }
  ]
}

function shortfall(g: Gate): number {
  if (g.actual === null || g.target <= 0) return 0
  return Math.max(0, (g.target - g.actual) / g.target)
}

const DIAGNOSIS: Record<string, (m: VideoMetrics) => Diagnosis> = {
  ctr: (m) => ({
    stage: 'ctr',
    headline: '门头没挂好：曝光来了，但没人愿意点进来',
    cause: `封面点击率 ${pct(m.coverCtr)}，低于健康线。用户不是没刷到，是在 0.3 秒的扫视里没找到"这和我有关"的信号。常见三种死法：封面主体超过一个、文字小到看不清、标题在自说自话。`,
    actions: [
      { title: '封面只留一个主体', detail: '人脸/产品/结果画面三选一，其余全部虚化或裁掉。文字控制在 8 个字以内，字号大到手机缩略图也能读。', metric: '封面点击率' },
      { title: '标题前半句抛痛点', detail: '结构：痛点或利益（前半句）+ 悬念（后半句）。例："剪了 30 条没流量，问题出在开头这 2 秒"。', metric: '封面点击率' },
      { title: '一次做 3 版封面', detail: '同一内容出 3 个封面，24 小时后看后台点击率，只保留高的那版逻辑，沉淀成你的封面模板。', metric: '封面点击率' }
    ],
    counterExample: '封面塞满 4 行小字 + 一张全屏截图，自己看着信息量很大，缩略图里是一团灰。',
    verify: '改版后单条封面点击率是否稳定 ≥8%，且不依赖标题党。'
  }),
  stay2s: (m) => ({
    stage: 'stay2s',
    headline: '前两秒就被划走：第一帧没有给出值得停留的理由',
    cause: `2 秒跳出率 ${pct(m.exit2s)}。这一段的流失几乎全部发生在首帧和第一句话：空镜、片头 logo、自我介绍、音乐前奏，都会把用户直接推走。注意，用户在这一刻还没看到内容，他只判断"要不要给这条视频两秒钟"。`,
    actions: [
      { title: '首帧直接给结果', detail: '第 0 帧就是最反常/最想看的那一帧（成品、结果、冲突、翻车瞬间）。不要片头、不要 logo、不要黑场淡入。', metric: '2 秒跳出率' },
      { title: '删掉所有开场白', detail: '「大家好 / 今天分享 / 欢迎来到」全部删掉，第一句话就是结论或冲突。开场白每多一个字，都在替用户做划走决定。', metric: '2 秒跳出率' },
      { title: '前 2 秒必须有一次变化', detail: '切镜、字幕跳变、手部动作、画面推近，至少一个。静止画面 2 秒，等于告诉算法这条视频没有信息量。', metric: '2 秒跳出率' },
      { title: '封面承诺 = 首帧内容', detail: '封面写"3 个错误"，首帧就必须出现第一个错误。封面与首帧错位，用户会觉得被骗，跳出率反而更高。', metric: '2 秒跳出率' }
    ],
    counterExample: '开头放了 15 秒的书籍排版展示，2 秒跳出率飙到 70%，钩子提到前三秒后数据回来了。',
    verify: '下一批 5 条视频的 2 秒跳出率是否压到 40% 以下。'
  }),
  stay5s: (m) => ({
    stage: 'stay5s',
    headline: '留住了却没抓住：5 秒内没兑现继续看的理由',
    cause: `5 秒完播率 ${pct(m.finish5s)}。用户愿意看，但你没给他"接下来会发生什么"的预期。这一段的流失通常不是画面问题，是信息结构问题：反复讲标题、铺垫太长、语速和字幕节奏平。`,
    actions: [
      { title: '3 秒内给"收益 + 时长"', detail: '明确告诉他：这条能解决什么、大概看多久。有了确定的结束点，用户才愿意投入注意力。', metric: '5 秒完播率' },
      { title: '第 4–5 秒放反常识判断', detail: '把最反直觉的一句话放在这里，制造"我倒要看看"的心理。不要留到中段。', metric: '5 秒完播率' },
      { title: '字幕 3–4 字一组', detail: '节奏感来自字幕切分，不来自语速。一行超过 8 个字，眼睛就跟不上，留存会掉。', metric: '5 秒完播率' },
      { title: '删掉前 5 秒的重复信息', detail: '标题说过的、封面写过的，不要再口播一遍。重复＝注水信号。', metric: '5 秒完播率' }
    ],
    counterExample: '前 5 秒把标题念了两遍，还加了一句"接下来很重要，一定要看完"。',
    verify: '5 秒完播率是否 ≥50%，且 2 秒跳出率同步不恶化。'
  }),
  finish: (m) => ({
    stage: 'finish',
    headline: '看到一半走了：中段注水，结尾没兑现',
    cause: `完播率 ${pct(m.finishRate)}，低于 ${benchmarkFor(m.durationSec).bucketLabel}的基准 ${pct(benchmarkFor(m.durationSec).finishBaseline, 0)}。开头没问题，问题在中间：论证重复、铺垫过长、没有新的信息增量，或者结尾草草收尾。`,
    actions: [
      { title: '改成"结论 → 证据 → 反例 → 回收"', detail: '四段式，每段只放一个新信息。凡是"其实、然后、就是说、大家知道"这类填充词全删。', metric: '完播率' },
      { title: '每 8–10 秒一次变化', detail: '30 秒以上的视频，每 8–10 秒必须换一次画面、机位、字幕版式或信息层级，否则曲线必然下滑。', metric: '完播率' },
      { title: '时长先砍 20%', detail: '从铺垫里砍，不从结论里砍。同一内容 24 秒版往往比 40 秒版完播率高 15 个点以上。', metric: '完播率' },
      { title: '结尾回到开头的钩子', detail: '最后一句呼应收尾，形成闭环。闭环会让"完整观看"变成一种心理需求。', metric: '完播率' }
    ],
    counterExample: '前 10 秒讲得很好，中间花 20 秒解释背景，结尾一句"就这样吧"。',
    verify: '完播率是否达到同时长基准线以上，且平均播放时长同步上升。'
  }),
  entry: () => ({
    stage: 'entry',
    headline: '各环节都健康，问题不在内容，在"入口"',
    cause: '漏斗四道闸门都达标，说明内容本身没问题。播放量上不去，通常是入口问题：选题竞争度过高、账号标签还没收敛、发布时间错开了粉丝活跃段，或者新号还在冷启动池里。',
    actions: [
      { title: '抄结构不抄内容', detail: '找同赛道 7 天内起量的 10 条，只拆它的选题角度、开头结构、信息顺序，用你的素材重做一遍。', metric: '播放量' },
      { title: '对齐粉丝活跃时段发布', detail: '后台粉丝数据里有活跃时间分布，把发布卡在峰值前 30 分钟，让第一波流量吃到最活跃的人。', metric: '播放量' },
      { title: '连续 5 条同一细分标签', detail: '帮系统把账号标签打准。标签混乱时，推荐会把你推给不对的人，数据自然起不来。', metric: '账号权重' }
    ],
    counterExample: '今天拍美食、明天拍口播、后天拍剧情，每条数据都还行，但账号一直不温不火。',
    verify: '单条播放是否突破近 30 天中位数的 2 倍。'
  })
}

export function analyzeFunnel(m: VideoMetrics): FunnelReport {
  const gates = buildGates(m)
  const missing: string[] = []
  if (m.exit2s === null) missing.push('2 秒跳出率')
  if (m.finish5s === null) missing.push('5 秒完播率')
  if (m.finishRate === null) missing.push('完播率')
  if (m.coverCtr === null) missing.push('封面点击率')

  const stages: FunnelStage[] = gates.map((g, i) => {
    const prev = i === 0 ? 1 : (gates[i - 1].actual ?? 1)
    return {
      key: g.key,
      label: g.label,
      rate: g.actual,
      drop: i === 0 || g.actual === null ? null : Math.max(0, prev - g.actual),
      note: g.note
    }
  })

  const scored = gates
    .filter((g) => g.actual !== null)
    .map((g) => ({ gate: g, gap: shortfall(g) }))
    .sort((a, b) => b.gap - a.gap)

  const worst = scored[0]
  const second = scored[1]

  // 一条留存数据都没有（比如今天刚发、后台次日才计算）时，
  // 不能说"各环节都健康"——那会把"没有数据"包装成"没问题"。
  if (!scored.length) {
    return {
      overall: 'attention',
      stages,
      primary: {
        stage: 'entry',
        headline: '这条还没有留存数据，先别下结论',
        cause: `缺少 ${missing.join('、')}。抖音后台对当天发布的作品次日才计算留存，所以今天发的这条暂时采不到；等一天再同步就有了。急着看的话，可以在「数据源」里用深度采集补其他作品。`,
        actions: [
          { title: '等次日再同步一次', detail: '留存类指标按自然日结算，第二天同步就能拿到这条的 2 秒跳出与 5 秒完播。', metric: '2 秒跳出率' },
          { title: '先看已有数据的作品', detail: '左侧选一条带「跳出 XX%」的作品，诊断结论才成立。', metric: '完播率' }
        ],
        counterExample: '拿当天发布、还没结算的作品来判断内容好坏，结论通常完全相反。',
        verify: '次日同步后，这条作品的 2 秒跳出率是否出现具体数值。'
      },
      secondary: null,
      missing
    }
  }

  if (!worst || worst.gap < 0.12) {
    const d = DIAGNOSIS.entry(m)
    return {
      overall: 'healthy',
      stages,
      primary: d,
      secondary: null,
      missing
    }
  }

  const primary = DIAGNOSIS[worst.gate.key](m)
  const secondary = second && second.gap >= 0.12 ? DIAGNOSIS[second.gate.key](m) : null
  const overall: FunnelReport['overall'] = worst.gap >= 0.35 ? 'critical' : 'attention'

  return { overall, stages, primary, secondary, missing }
}

/** 多作品汇总：找出这批视频最共性的漏点 */
export function aggregateFunnel(videos: { metrics: VideoMetrics }[]): { gate: string; label: string; avgGap: number; count: number }[] {
  const acc = new Map<string, { label: string; sum: number; count: number }>()
  for (const v of videos) {
    for (const g of buildGates(v.metrics)) {
      if (g.actual === null) continue
      const cur = acc.get(g.key) ?? { label: g.label, sum: 0, count: 0 }
      cur.sum += shortfall(g)
      cur.count += 1
      acc.set(g.key, cur)
    }
  }
  return [...acc.entries()]
    .map(([gate, v]) => ({ gate, label: v.label, avgGap: v.sum / v.count, count: v.count }))
    .sort((a, b) => b.avgGap - a.avgGap)
}

/** 转化率辅助：把"2 秒跳出率 + 5 秒完播"翻译成一条视频的留存人数 */
export function retentionPath(m: VideoMetrics): { step: string; people: number }[] {
  const base = 1000
  const out = [{ step: '曝光', people: base }]
  if (m.coverCtr !== null) out.push({ step: '点击进入', people: Math.round(base * m.coverCtr) })
  const entered = m.coverCtr !== null ? base * m.coverCtr : base
  if (m.exit2s !== null) out.push({ step: '停留 2 秒', people: Math.round(entered * (1 - m.exit2s)) })
  if (m.finish5s !== null) out.push({ step: '看完 5 秒', people: Math.round(entered * m.finish5s) })
  if (m.finishRate !== null) out.push({ step: '完整看完', people: Math.round(entered * m.finishRate) })
  return out
}

export function engagementRate(m: VideoMetrics): number | null {
  const total = m.likeCount + m.commentCount + m.shareCount + m.collectCount
  return rate(total, m.playCount)
}

export function actionsOf(d: Diagnosis): Action[] {
  return d.actions
}
