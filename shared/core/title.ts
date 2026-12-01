import type { Video } from '../types'

/**
 * 标题钩子识别 + 爆款分级
 *
 * 借鉴 ah-xhs-cover-title 的「85 条爆款公式路由」思路，但做法不同：
 * 那个项目是生成标题，这里不做生成——生成会替用户写死，而用户要的是
 * 「我这条为什么不行」。所以改成给标题打标签、指出缺哪一种钩子。
 *
 * 8 种钩子来自那个项目的分类体系，重新用中文正则实现。
 */

export type HookKind =
  | 'advice'    // 建议祈使
  | 'discover'  // 顿悟发现
  | 'contrast'  // 反常识对比
  | 'howto'     // 如何方法
  | 'number'    // 数字量化
  | 'question'  // 提问引导
  | 'warning'   // 避坑警告
  | 'result'    // 结果前置

interface HookDef {
  kind: HookKind
  label: string
  re: RegExp
  /** 这个钩子为什么有效 */
  why: string
}

const HOOKS: HookDef[] = [
  {
    kind: 'advice',
    label: '建议祈使',
    re: /(建议|尽量|千万|务必|一定要|别再|别急着|尽早|最好别)/,
    why: '直接给指令，用户会当作"有人替我踩过坑"，愿意停下来听。'
  },
  {
    kind: 'discover',
    label: '顿悟发现',
    re: /(我发现|才知道|突然发现|终于明白|原来|后来才懂|搞懂了)/,
    why: '讲一个认知转折，天然带悬念：他发现了什么？'
  },
  {
    kind: 'contrast',
    label: '反常识对比',
    re: /(其实|而不是|并不|看似|实际上|恰恰|反而是|根本不是)/,
    why: '先立一个"你以为的"，再推翻它，反差就是停留理由。'
  },
  {
    kind: 'howto',
    label: '方法步骤',
    re: /(如何|怎么|怎样|\d+\s*步|\d+\s*个方法|\d+\s*招|教你)/,
    why: '承诺可执行，用户知道看完能得到具体动作。'
  },
  {
    kind: 'number',
    label: '数字量化',
    re: /\d+\s*(次|条|天|个|款|版|步|秒|块|元|%|倍)/,
    why: '数字让承诺变具体，也比纯文字更抓眼。'
  },
  {
    kind: 'question',
    label: '提问引导',
    re: /[？?]|(吗|呢|么)\s*$/,
    why: '把问题抛给用户，他会在心里接一句答案，就停下来了。'
  },
  {
    kind: 'warning',
    label: '避坑警告',
    re: /(踩坑|翻车|别再|误区|千万别|小心|警告|避雷|不要做)/,
    why: '损失厌恶比收益更刺激点击——怕做错的人比想做好的人多。'
  },
  {
    kind: 'result',
    label: '结果前置',
    re: /(终于|做到了|成功了|完工|出炉|成型|效果|成品)/,
    why: '先把结果摆出来，用户想知道"怎么做到的"。'
  }
]

export interface HookHit {
  kind: HookKind
  label: string
  why: string
}

export interface TitleReview {
  hooks: HookHit[]
  /** 0–100：钩子覆盖度打分，不是质量分 */
  score: number
  /** 一句点评 */
  comment: string
}

export function reviewTitle(title: string): TitleReview {
  const hits: HookHit[] = []
  for (const h of HOOKS) {
    if (h.re.test(title)) hits.push({ kind: h.kind, label: h.label, why: h.why })
  }
  // 长度也是信号：太短没信息，太长在手机上看不全
  const len = title.replace(/#[^\s#]+/g, '').trim().length
  const hooks = hits.slice(0, 4)
  const score = Math.min(100, hooks.length * 24 + (len >= 8 && len <= 32 ? 20 : len < 8 ? 0 : 8))

  let comment: string
  if (!hooks.length) {
    comment = `这条标题没有明显钩子，靠内容硬撑。加一个"反常识"或"避坑"，点击率通常会明显变化。`
  } else if (hooks.length === 1) {
    comment = `只有「${hooks[0].label}」一个钩子。可以再叠一层：${hooks[0].kind === 'howto' ? '加个具体数字（3 步 / 12 款）' : '补一句反常识判断'}。`
  } else if (hooks.length >= 3) {
    comment = `叠了 ${hooks.length} 个钩子（${hooks.map((h) => h.label).join(' + ')}），信息密度偏高，注意别让标题读起来像广告。`
  } else {
    comment = `有「${hooks.map((h) => h.label).join('、')}」两个钩子，结构是完整的。`
  }

  if (len > 40) comment += ` 另外标题 ${len} 字，手机上会截断，建议压到 32 字以内。`

  return { hooks, score, comment }
}

/* ============================ 爆款分级 ============================ */

export type Tier = 'super' | 'big' | 'mid' | 'small' | 'normal'

export interface TierInfo {
  tier: Tier
  label: string
  /** 相对账号自身中位数的倍数，比绝对点赞数更公平 */
  multiple: number
}

/**
 * 爆款分级用「相对账号中位数」而不是绝对点赞数。
 *
 * 借鉴 li-analyzer 的分级思路，但它的阈值是写死的（5千/2千/1千赞），
 * 对 3D 打印这种小众号完全不适用——那个号的高播放也就 9871。
 * 改成相对倍数：这条是账号常态的几倍，才是"这条爆没爆"的真实答案。
 */
export function tierOf(playCount: number, median: number): TierInfo {
  if (!median || median <= 0) return { tier: 'normal', label: '—', multiple: 0 }
  const m = playCount / median
  if (m >= 4) return { tier: 'super', label: '超级爆款', multiple: m }
  if (m >= 2.2) return { tier: 'big', label: '大爆款', multiple: m }
  if (m >= 1.3) return { tier: 'mid', label: '小爆款', multiple: m }
  if (m >= 0.6) return { tier: 'normal', label: '常态', multiple: m }
  return { tier: 'small', label: '偏弱', multiple: m }
}

/* ========================= 收藏/点赞比分类 ========================= */

export type ValueKind = 'emotion' | 'utility' | 'balanced' | 'unknown'

export interface ValueInfo {
  kind: ValueKind
  label: string
  note: string
}

/**
 * 收藏/点赞比说明这条内容的价值类型（借鉴 li-analyzer）：
 *   收藏 > 点赞  → 实用型（值得存下来以后用）
 *   点赞 > 收藏  → 情绪型（看完爽一下，但不留）
 *   两者接近    → 平衡型
 *
 * 这个指标比单看点赞有用：实用型内容涨粉慢但留存高、容易被算法喜欢。
 */
export function valueOf(like: number, collect: number): ValueInfo {
  if (like < 5 && collect < 5) return { kind: 'unknown', label: '—', note: '互动太少，判断不了类型' }
  const ratio = collect / Math.max(1, like)
  if (ratio >= 1.2) return { kind: 'utility', label: '实用型', note: '收藏明显多于点赞：这条能被人存下来，长期涨粉靠它。' }
  if (ratio <= 0.35) return { kind: 'emotion', label: '情绪型', note: '点赞多但很少收藏：看完就过，适合引流不适合沉淀。' }
  return { kind: 'balanced', label: '平衡型', note: '点赞和收藏接近，情绪和实用都有。' }
}

/** 批量打标，供作品页一次性算完 */
export function annotateVideos(videos: Video[], median: number): Map<string, { tier: TierInfo; value: ValueInfo; review: TitleReview }> {
  const out = new Map<string, { tier: TierInfo; value: ValueInfo; review: TitleReview }>()
  for (const v of videos) {
    out.set(v.awemeId, {
      tier: tierOf(v.metrics.playCount, median),
      value: valueOf(v.metrics.likeCount, v.metrics.collectCount),
      review: reviewTitle(v.title)
    })
  }
  return out
}
