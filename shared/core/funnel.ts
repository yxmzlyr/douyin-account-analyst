import type { Action, Diagnosis, FunnelContext, FunnelReport, FunnelStage, SampleQuality, VideoMetrics } from '../types'
import { benchmarkFor, pct, rate, sampleQuality } from './benchmarks'

/**
 * 前 5 秒漏斗：把"曝光 → 点击 → 2 秒留存 → 5 秒留存 → 完播"拆成四道闸门，
 * 用每一段相对基准的缺口找出真正的漏点，而不是笼统说"完播率低"。
 *
 * 两道前置判断，顺序不能反：
 * 1. 分发端：播放量远低于账号基线时，先问"有没有被推出去"，而不是"留不留得住"。
 * 2. 样本量：播放太少的留存率是噪音，不参与结论。
 * 顺序反了，就会出现"21 播放、留存看着还行、于是判定内容健康"这种错误结论。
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
    cause: '漏斗四道闸门都达标，说明这条内容本身没问题。播放量上不去，通常是入口问题：选题竞争度过高、账号标签还没收敛、发布时间错开了粉丝活跃段，或者新号还在冷启动池里。',
    actions: [
      { title: '抄结构不抄内容', detail: '找同赛道 7 天内起量的 10 条，只拆它的选题角度、开头结构、信息顺序，用你的素材重做一遍。', metric: '播放量' },
      { title: '对齐粉丝活跃时段发布', detail: '后台粉丝数据里有活跃时间分布，把发布卡在峰值前 30 分钟，让第一波流量吃到最活跃的人。', metric: '播放量' },
      { title: '连续 5 条同一细分标签', detail: '帮系统把账号标签打准。标签混乱时，推荐会把你推给不对的人，数据自然起不来。', metric: '账号权重' }
    ],
    counterExample: '今天拍美食、明天拍口播、后天拍剧情，每条数据都还行，但账号一直不温不火。',
    verify: '单条播放是否突破近 30 天中位数的 2 倍。'
  })
}

/**
 * 分发端诊断：播放量崩塌时，结论必须指向"有没有被推出去"。
 * 这一段的证据在后台「流量来源」，不在留存曲线上——留存再好，没曝光也没用。
 */
function distributionDiagnosis(m: VideoMetrics, median: number): Diagnosis {
  const ratio = median > 0 ? m.playCount / median : 0
  const times = m.playCount > 0 ? (median / m.playCount).toFixed(1) : '∞'
  return {
    stage: 'distribution',
    headline: `没被推出去：播放只有账号中位数的 ${(ratio * 100).toFixed(0)}%`,
    cause: `这条 ${m.playCount} 次播放，同期账号中位数 ${Math.round(median)}，差了 ${times} 倍。抖音的分发是"初始池 → 达标才加推"：先推几百人，看完播、互动、负反馈再决定给不给下一档。播放低到这个程度，说明它连初始池都没走完，问题在"有没有被推"，不在"留不留得住"。留存和合规都解释不了这个数字。`,
    actions: [
      {
        title: '先查流量来源，别急着改内容',
        detail: '创作者中心 → 作品数据 → 这条的「流量来源」。推荐页占比个位数甚至为 0，就是分发端被卡住；此时改封面改开头都没用，先确认这条是不是仅自己可见、或被判低质。',
        metric: '播放量'
      },
      {
        title: '打断同质化：每 3 条换一次结构',
        detail: '这个号连续多条都是"XX 内部结构怎么看 + 3D打印透明模型"同一句式、同一封面模板。平台对高度相似的连续作品会降低推荐优先级（判低质/重复），这是最常见的隐性压制。',
        metric: '播放量'
      },
      {
        title: '换封面与首帧，提高初始池点击率',
        detail: '初始池只给几百次曝光，点击率决定能不能出池。同一内容做 3 版封面，24 小时后只留点击率最高的那版逻辑。',
        metric: '封面点击率'
      },
      {
        title: '卡在粉丝活跃段发布',
        detail: '38 粉的账号，第一波流量主要来自粉丝和关注页。发在活跃时段之外，等于把初始池浪费掉——先看后台粉丝活跃时间，提前 30 分钟发。',
        metric: '播放量'
      }
    ],
    counterExample: '把同一条反复换封面重发三次，每次还是几十播放——那就不是封面问题，是这条选题或账号标签被压制，改内容比改封面有用。',
    verify: '下一条发布 24 小时内播放回到中位数的 40% 以上，且「流量来源」里推荐页占比 >30%。'
  }
}

/** 样本不足时不下内容层面的结论：这不是"没问题"，是"看不出来" */
function sampleDiagnosis(m: VideoMetrics, sample: SampleQuality): Diagnosis {
  const people = (r: number | null): string => (r === null ? '—' : `${Math.max(1, Math.round(sample.plays * r))} 人`)
  return {
    stage: 'sample',
    headline: `样本太小：${sample.plays} 次播放判断不了内容好坏`,
    cause: `这条只有 ${sample.plays} 次播放。2 秒跳出 ${pct(m.exit2s)} 只对应 ${people(m.exit2s)}，5 秒完播 ${pct(m.finish5s)} 只对应 ${people(m.finish5s)}。样本这么小，多走一个人或留下一个人，比例就会跳动十几个百分点，任何"留存好/留存差"的结论都不成立。先把播放量做起来，再谈内容优化。`,
    actions: [
      { title: '先解决分发，再谈留存', detail: '播放量没到 100 之前，留存优化无法验证。先按「分发端」的思路排查推荐来源与同质化问题。', metric: '播放量' },
      { title: '等数据稳定再看这条', detail: '发布满 48 小时后再同步一次；如果播放仍然停在两位数，基本可以确认是分发受限。', metric: '播放量' },
      { title: '拿样本充足的作品做诊断', detail: '在左侧选一条播放过千的作品，那批数据才足以支撑内容层面的结论。', metric: '完播率' }
    ],
    counterExample: '因为 20 播放的作品"5 秒完播 35%"就断定钩子不行，然后改开头——改完发现播放还是 20，因为问题从来不在开头。',
    verify: '这条播放是否在 48 小时内突破 100；突破后再看留存才有意义。'
  }
}

export function analyzeFunnel(m: VideoMetrics, ctx?: FunnelContext): FunnelReport {
  const gates = buildGates(m)
  const sample = sampleQuality(m.playCount)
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

  const median = ctx?.medianPlay ?? 0

  // ① 分发端优先：播放量远低于账号基线时，留存与合规都解释不了它
  if (median >= 200 && m.playCount < median * 0.3) {
    const ratio = m.playCount / median
    return {
      overall: ratio < 0.15 ? 'critical' : 'attention',
      sample,
      stages,
      primary: distributionDiagnosis(m, median),
      secondary: null,
      missing
    }
  }

  const scored = gates
    .filter((g) => g.actual !== null)
    .map((g) => ({ gate: g, gap: shortfall(g) }))
    .sort((a, b) => b.gap - a.gap)

  const worst = scored[0]
  const second = scored[1]

  // ② 一条留存数据都没有（比如今天刚发、后台次日才计算）
  if (!scored.length) {
    return {
      overall: 'attention',
      sample,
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

  // ③ 样本不足：数据有了，但不足以支撑内容层面的判断
  if (sample.level === 'insufficient') {
    return {
      overall: 'attention',
      sample,
      stages,
      primary: sampleDiagnosis(m, sample),
      secondary: null,
      missing
    }
  }

  if (!worst || worst.gap < 0.12) {
    const d = DIAGNOSIS.entry(m)
    return { overall: 'healthy', sample, stages, primary: d, secondary: null, missing }
  }

  const primary = DIAGNOSIS[worst.gate.key](m)
  const secondary = second && second.gap >= 0.12 ? DIAGNOSIS[second.gate.key](m) : null
  const overall: FunnelReport['overall'] = worst.gap >= 0.35 ? 'critical' : 'attention'

  return { overall, sample, stages, primary, secondary, missing }
}

/** 多作品汇总：找出这批视频最共性的漏点 */
export function aggregateFunnel(videos: { metrics: VideoMetrics }[]): { gate: string; label: string; avgGap: number; count: number }[] {
  const acc = new Map<string, { label: string; sum: number; count: number }>()
  for (const v of videos) {
    // 样本不足的作品不参与汇总：几个人的数据会把整批的均值带偏
    if (sampleQuality(v.metrics.playCount).level === 'insufficient') continue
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
