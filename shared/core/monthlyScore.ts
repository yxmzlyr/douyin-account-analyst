import type { AccountInfo, AccountPanels, ReviewScan, Video } from '../types'
import { panelValue } from './panels'

/**
 * 月度评分体系：口径来自《抖音矩阵账号月度评分表》与《指标优化方法》。
 *
 * 分两层：
 *   1) 账号月度评分（15 项指标 / 4 个维度 / 满分 100）——完全按评分表的分数线与线性插值规则；
 *   2) 作品评分——把评分表里能落到单条作品的 6 项（5 秒留存、完播、点赞、评论、收藏、转发）
 *      按同一套分数线打分，再折算成百分制，用来在作品之间横向比较。
 *
 * 缺数据的指标留空：不计分，总分按已填项累计，数据完整度单独给。
 */

const DAY = 86_400_000

export type ScoreKey =
  | 'finish5s'
  | 'finishRate'
  | 'monthPlays'
  | 'homepageRate'
  | 'likeRate'
  | 'commentRate'
  | 'collectRate'
  | 'shareRate'
  | 'fanTrafficRatio'
  | 'netFans'
  | 'localFansRatio'
  | 'followRate'
  | 'violations'
  | 'publishCount'
  | 'badRate'

export type ScoreDimKey = 'retention' | 'engagement' | 'fans' | 'health'

export interface ScoreDimDef {
  key: ScoreDimKey
  label: string
  max: number
  hint: string
}

export const SCORE_DIMENSIONS: ScoreDimDef[] = [
  { key: 'retention', label: '流量与留存', max: 40, hint: '有没有被推出去、推出去之后人有没有留下' },
  { key: 'engagement', label: '互动与粘性', max: 25, hint: '看完之后愿不愿意点赞、评论、收藏、转发' },
  { key: 'fans', label: '粉丝与精准', max: 20, hint: '涨的是不是精准粉、同城粉，主页能不能转关注' },
  { key: 'health', label: '健康与运营', max: 15, hint: '违规、更新节奏、口碑，决定账号能不能稳定跑' }
]

export interface ScoreIndicatorDef {
  key: ScoreKey
  dim: ScoreDimKey
  label: string
  max: number
  /** 合格线（得 60% 分） */
  pass: number
  /** 优秀线（得满分） */
  excellent: number
  direction: 'up' | 'down' | 'penalty'
  unit: 'ratio' | 'count' | 'times'
  /** 口径与算法 */
  formula: string
  /** 数据来源 */
  source: string
  /** 只能手填（同步数据里没有） */
  manual?: boolean
  /** 该指标也能落到单条作品上 */
  videoLevel?: boolean
}

/** 15 项指标，顺序与评分表一致。分数/分数线逐项照抄原表。 */
export const SCORE_INDICATORS: ScoreIndicatorDef[] = [
  {
    key: 'finish5s',
    dim: 'retention',
    label: '5秒留存率',
    max: 10,
    pass: 0.35,
    excellent: 0.5,
    direction: 'up',
    unit: 'ratio',
    formula: '播放 5 秒以上人次 / 播放次数',
    source: '作品数据-观众留存',
    videoLevel: true
  },
  {
    key: 'finishRate',
    dim: 'retention',
    label: '完播率',
    max: 8,
    pass: 0.3,
    excellent: 0.45,
    direction: 'up',
    unit: 'ratio',
    formula: '完播次数 / 播放次数（≤60 秒视频；长视频改用平均播放进度）',
    source: '作品数据',
    videoLevel: true
  },
  {
    key: 'monthPlays',
    dim: 'retention',
    label: '月总播放量',
    max: 11,
    pass: 500000,
    excellent: 1500000,
    direction: 'up',
    unit: 'count',
    formula: '近 30 天该账号全部视频播放量之和',
    source: '账号概览'
  },
  {
    key: 'homepageRate',
    dim: 'retention',
    label: '主页访问率',
    max: 11,
    pass: 0.02,
    excellent: 0.05,
    direction: 'up',
    unit: 'ratio',
    formula: '主页访问 UV / 视频播放 UV',
    source: '主页数据'
  },
  {
    key: 'likeRate',
    dim: 'engagement',
    label: '点赞率',
    max: 5,
    pass: 0.02,
    excellent: 0.04,
    direction: 'up',
    unit: 'ratio',
    formula: '点赞量 / 播放量',
    source: '作品数据',
    videoLevel: true
  },
  {
    key: 'commentRate',
    dim: 'engagement',
    label: '评论率',
    max: 6,
    pass: 0.003,
    excellent: 0.008,
    direction: 'up',
    unit: 'ratio',
    formula: '评论量 / 播放量（含咨询类留言）',
    source: '作品数据',
    videoLevel: true
  },
  {
    key: 'collectRate',
    dim: 'engagement',
    label: '收藏率',
    max: 4,
    pass: 0.005,
    excellent: 0.015,
    direction: 'up',
    unit: 'ratio',
    formula: '收藏量 / 播放量',
    source: '作品数据',
    videoLevel: true
  },
  {
    key: 'shareRate',
    dim: 'engagement',
    label: '转发率',
    max: 4,
    pass: 0.002,
    excellent: 0.006,
    direction: 'up',
    unit: 'ratio',
    formula: '分享量 / 播放量',
    source: '作品数据',
    videoLevel: true
  },
  {
    key: 'fanTrafficRatio',
    dim: 'engagement',
    label: '铁粉流量占比',
    max: 6,
    pass: 0.1,
    excellent: 0.25,
    direction: 'up',
    unit: 'ratio',
    formula: '粉丝观看播放量 / 总播放量',
    source: '粉丝数据',
    manual: true
  },
  {
    key: 'netFans',
    dim: 'fans',
    label: '月净增粉',
    max: 7,
    pass: 500,
    excellent: 2000,
    direction: 'up',
    unit: 'count',
    formula: '期末粉丝数 - 期初粉丝数',
    source: '粉丝数据'
  },
  {
    key: 'localFansRatio',
    dim: 'fans',
    label: '同城粉丝占比',
    max: 7,
    pass: 0.4,
    excellent: 0.7,
    direction: 'up',
    unit: 'ratio',
    formula: '门店所在地粉丝 / 总粉丝',
    source: '粉丝画像-地域',
    manual: true
  },
  {
    key: 'followRate',
    dim: 'fans',
    label: '关注转化率',
    max: 6,
    pass: 0.003,
    excellent: 0.01,
    direction: 'up',
    unit: 'ratio',
    formula: '新增关注数 / 播放量',
    source: '作品数据'
  },
  {
    key: 'violations',
    dim: 'health',
    label: '违规次数',
    max: 8,
    pass: 0,
    excellent: 0,
    direction: 'penalty',
    unit: 'times',
    formula: '近 30 天社区 / 营销违规处罚次数（0 次 = 8 分，1 次 = 4 分，≥2 次 = 0 分）',
    source: '创作者中心-账号状态'
  },
  {
    key: 'publishCount',
    dim: 'health',
    label: '月发布条数',
    max: 4,
    pass: 20,
    excellent: 45,
    direction: 'up',
    unit: 'count',
    formula: '近 30 天发布视频 + 图文条数',
    source: '内容管理'
  },
  {
    key: 'badRate',
    dim: 'health',
    label: '差评率',
    max: 3,
    pass: 0.01,
    excellent: 0.003,
    direction: 'down',
    unit: 'ratio',
    formula: '差评数 / 评价总数（含私信投诉、举报）',
    source: '评价 + 私信后台',
    manual: true
  }
]

export const SCORE_BY_KEY: Record<ScoreKey, ScoreIndicatorDef> = Object.fromEntries(
  SCORE_INDICATORS.map((d) => [d.key, d])
) as Record<ScoreKey, ScoreIndicatorDef>

/** 能落到单条作品上的指标（作品评分用） */
export const VIDEO_INDICATORS = SCORE_INDICATORS.filter((d) => d.videoLevel)

export type ScoreStatus = 'missing' | 'excellent' | 'good' | 'pass' | 'fail'

export interface ScoreItem {
  def: ScoreIndicatorDef
  value: number | null
  /** 该项得分；缺数据为 null */
  score: number | null
  /** 得分率（得分 / 满分）；缺数据为 null */
  rate: number | null
  status: ScoreStatus
}

function statusOf(rate: number | null): ScoreStatus {
  if (rate === null) return 'missing'
  if (rate >= 0.999) return 'excellent'
  if (rate >= 0.8) return 'good'
  if (rate >= 0.6) return 'pass'
  return 'fail'
}

/**
 * 单项得分。
 *   越高越好：≥优秀线 满分；合格~优秀线性从 60% 到 100%；低于合格按 value/pass 比例递减到 0。
 *   越低越好：≤优秀线 满分；优秀~合格线性；高于合格按比例递减，到 2×合格线归零。
 *   违规：硬扣分，不做插值。
 */
export function scoreIndicator(def: ScoreIndicatorDef, value: number): number {
  if (!Number.isFinite(value)) return 0
  const { max, pass, excellent } = def
  if (def.direction === 'penalty') {
    if (value <= 0) return max
    if (value < 2) return max / 2
    return 0
  }
  if (def.direction === 'up') {
    if (value >= excellent) return max
    if (value >= pass) {
      const span = excellent - pass
      return span > 0 ? max * (0.6 + 0.4 * ((value - pass) / span)) : max
    }
    if (value <= 0 || pass <= 0) return 0
    return max * 0.6 * (value / pass)
  }
  // direction === 'down'
  if (value <= excellent) return max
  if (value <= pass) {
    const span = pass - excellent
    return span > 0 ? max * (0.6 + 0.4 * ((pass - value) / span)) : max
  }
  if (pass <= 0) return 0
  return Math.max(0, max * 0.6 * (1 - (value - pass) / pass))
}

export function scoreItems(
  defs: ScoreIndicatorDef[],
  values: Partial<Record<ScoreKey, number | null>>
): ScoreItem[] {
  return defs.map((def) => {
    const raw = values[def.key]
    const has = raw !== null && raw !== undefined && Number.isFinite(raw)
    const score = has ? scoreIndicator(def, raw as number) : null
    return {
      def,
      value: has ? (raw as number) : null,
      score,
      rate: has && def.max > 0 ? (score as number) / def.max : null,
      status: statusOf(has && def.max > 0 ? (score as number) / def.max : null)
    }
  })
}

export interface GradeInfo {
  grade: 'A' | 'B' | 'C' | 'D'
  label: string
  hint: string
}

/** 评级按百分制折算分（得分率 × 100）：A≥85，B 70–85，C 60–70，D<60 */
export function gradeOf(scaled: number): GradeInfo {
  if (scaled >= 85) {
    return {
      grade: 'A',
      label: '主力号',
      hint: '流量、互动、精准粉丝、账号健康全线达标：作为矩阵样板号，内容与话术向其他号复制，投放预算优先倾斜。'
    }
  }
  if (scaled >= 70) {
    return {
      grade: 'B',
      label: '合格号',
      hint: '整体健康、个别指标未达优秀：按得分率最低的 1–2 项做专项提升即可，不必推翻内容方向。'
    }
  }
  if (scaled >= 60) {
    return {
      grade: 'C',
      label: '待优化号',
      hint: '刚过合格线，通常存在系统性短板（留存差或粉丝不精准）：逐项拆解，定 1 个月整改闭环。'
    }
  }
  return {
    grade: 'D',
    label: '重点整改',
    hint: '多为冷启动或被限流的号：先查违规与账号状态，再解决 5 秒留存与完播，否则投流也留不住人。'
  }
}

export interface AccountScoreDimension {
  def: ScoreDimDef
  /** 该维度实际参与计分的满分（缺项时小于 def.max） */
  scoredMax: number
  score: number
  /** 得分 / scoredMax；全部缺项为 null */
  rate: number | null
  present: number
  total: number
}

export interface AccountScoreResult {
  /** 已填项得分之和 */
  total: number
  /** 已填项满分之和 */
  max: number
  /** 得分率（0-1） */
  rate: number
  /** 百分制折算分（rate × 100） */
  scaled: number
  grade: GradeInfo
  /** 数据完整度：已填项 / 15 */
  complete: number
  present: number
  items: ScoreItem[]
  dimensions: AccountScoreDimension[]
  /** 有数据且得分率最低的几项 */
  weakest: ScoreItem[]
}

export function computeAccountScore(values: Partial<Record<ScoreKey, number | null>>): AccountScoreResult {
  const items = scoreItems(SCORE_INDICATORS, values)
  const presentItems = items.filter((i) => i.score !== null)
  const total = presentItems.reduce((s, i) => s + (i.score as number), 0)
  const max = presentItems.reduce((s, i) => s + i.def.max, 0)
  const rate = max > 0 ? total / max : 0
  const scaled = rate * 100

  const dimensions: AccountScoreDimension[] = SCORE_DIMENSIONS.map((def) => {
    const list = items.filter((i) => i.def.dim === def.key)
    const ok = list.filter((i) => i.score !== null)
    const dimScore = ok.reduce((s, i) => s + (i.score as number), 0)
    const dimMax = ok.reduce((s, i) => s + i.def.max, 0)
    return {
      def,
      scoredMax: dimMax,
      score: dimScore,
      rate: dimMax > 0 ? dimScore / dimMax : null,
      present: ok.length,
      total: list.length
    }
  })

  const weakest = [...presentItems]
    .sort((a, b) => (a.rate as number) - (b.rate as number))
    .slice(0, 4)

  return {
    total,
    max,
    rate,
    scaled,
    grade: gradeOf(scaled),
    complete: items.length ? presentItems.length / items.length : 0,
    present: presentItems.length,
    items,
    dimensions,
    weakest
  }
}

/* ---------------- 自动取数 ---------------- */

export interface ScoreDeriveSources {
  videos: Video[]
  panels: AccountPanels | null
  review: ReviewScan | null
  account: AccountInfo | null
  /** 近 30 天涨粉（follower_history 首尾差），没有为 null */
  followerGain30?: number | null
  now?: number
}

export interface DerivedScoreValues {
  values: Record<ScoreKey, number | null>
  /** 每项的取数口径说明，界面上提示"这个数从哪来" */
  notes: Partial<Record<ScoreKey, string>>
  windowDays: number
  windowVideos: number
}

/**
 * 从已同步的数据自动推 15 项里能推的值。
 * 取数窗口：作品按 publishAt 落在近 30 天内；账号面板按平台窗口（可能 7 天），
 * 比率类分子分母同窗口，不混用。
 */
export function deriveAccountValues(src: ScoreDeriveSources): DerivedScoreValues {
  const now = src.now ?? Date.now()
  const since = now - 30 * DAY
  const all = src.videos ?? []
  const windowVideos = all.filter((v) => v.publishAt >= since)
  const useWindow = all.length > 0
  const list = useWindow ? windowVideos : []

  const sumPlays = list.reduce((s, v) => s + (v.metrics.playCount || 0), 0)
  const sumOf = (pick: (v: Video) => number): number => list.reduce((s, v) => s + (pick(v) || 0), 0)

  const weighted = (pick: (v: Video) => number | null): number | null => {
    let w = 0
    let acc = 0
    for (const v of list) {
      const val = pick(v)
      const play = v.metrics.playCount || 0
      if (val !== null && play > 0) {
        w += play
        acc += val * play
      }
    }
    return w > 0 ? acc / w : null
  }

  const ratioOf = (pick: (v: Video) => number): number | null =>
    sumPlays > 0 ? sumOf(pick) / sumPlays : null

  const panelOverviewPlays = panelValue(src.panels, 'overview', 'play_cnt')
  const panelHomepage = panelValue(src.panels, 'overview', 'homepage_view_cnt')
  const panelNewFans = panelValue(src.panels, 'fans', 'new_fans_cnt')
  const panelNetFans = panelValue(src.panels, 'fans', 'net_fans_cnt')
  const panelPublish = panelValue(src.panels, 'overview', 'publish_cnt')

  const notes: Partial<Record<ScoreKey, string>> = {}

  const finish5sWeighted = weighted((v) => v.metrics.finish5s)
  const panelFinish5s = panelValue(src.panels, 'overview', 'completion_rate_5s')
  const finish5s = finish5sWeighted ?? panelFinish5s
  if (finish5s !== null) {
    notes.finish5s = finish5sWeighted !== null ? '近 30 天作品按播放加权' : `平台账号面板（${src.panels?.recentDays ?? 7} 天窗口）`
  }

  const finishRate = weighted((v) => v.metrics.finishRate)
  if (finishRate !== null) notes.finishRate = '近 30 天作品按播放加权'

  let monthPlays: number | null = null
  if (useWindow) {
    monthPlays = sumPlays
    notes.monthPlays = `近 30 天 ${windowVideos.length} 条作品播放之和`
  } else if (panelOverviewPlays !== null) {
    monthPlays = panelOverviewPlays
    notes.monthPlays = `平台账号面板（${src.panels?.recentDays ?? 7} 天窗口）`
  }

  let homepageRate: number | null = null
  if (panelHomepage !== null && panelOverviewPlays !== null && panelOverviewPlays > 0) {
    homepageRate = panelHomepage / panelOverviewPlays
    notes.homepageRate = `主页访问 ${Math.round(panelHomepage)} / 播放 ${Math.round(panelOverviewPlays)}（平台 ${src.panels?.recentDays ?? 7} 天窗口）`
  }

  const likeRate = ratioOf((v) => v.metrics.likeCount)
  const commentRate = ratioOf((v) => v.metrics.commentCount)
  const collectRate = ratioOf((v) => v.metrics.collectCount)
  const shareRate = ratioOf((v) => v.metrics.shareCount)
  if (likeRate !== null) {
    notes.likeRate = '近 30 天作品合计 点赞/播放'
    notes.commentRate = '近 30 天作品合计 评论/播放'
    notes.collectRate = '近 30 天作品合计 收藏/播放'
    notes.shareRate = '近 30 天作品合计 分享/播放'
  }

  let netFans: number | null = null
  if (src.followerGain30 !== null && src.followerGain30 !== undefined) {
    netFans = src.followerGain30
    notes.netFans = '近 30 天粉丝数首尾差（本地采样）'
  } else if (panelNetFans !== null) {
    netFans = panelNetFans
    notes.netFans = `平台账号面板（${src.panels?.recentDays ?? 7} 天窗口）`
  }

  let followRate: number | null = null
  if (panelNewFans !== null && panelOverviewPlays !== null && panelOverviewPlays > 0) {
    followRate = panelNewFans / panelOverviewPlays
    notes.followRate = `新增粉丝 ${Math.round(panelNewFans)} / 播放 ${Math.round(panelOverviewPlays)}（平台 ${src.panels?.recentDays ?? 7} 天窗口）`
  } else if (src.followerGain30 !== null && src.followerGain30 !== undefined && sumPlays > 0) {
    followRate = src.followerGain30 / sumPlays
    notes.followRate = '近 30 天涨粉 / 作品播放'
  }

  let violations: number | null = null
  if (src.review) {
    violations = src.review.items.filter((i) => ['deleted', 'prohibited', 'abnormal'].includes(i.kind)).length
    notes.violations = `平台审核扫描：下架/禁推/限流共 ${violations} 条`
  }

  let publishCount: number | null = null
  if (useWindow) {
    publishCount = windowVideos.length
    notes.publishCount = `近 30 天发布 ${windowVideos.length} 条`
  } else if (panelPublish !== null) {
    publishCount = panelPublish
    notes.publishCount = `平台账号面板（${src.panels?.recentDays ?? 7} 天窗口）`
  }

  const values: Record<ScoreKey, number | null> = {
    finish5s,
    finishRate,
    monthPlays,
    homepageRate,
    likeRate,
    commentRate,
    collectRate,
    shareRate,
    fanTrafficRatio: null,
    netFans,
    localFansRatio: null,
    followRate,
    violations,
    publishCount,
    badRate: null
  }

  return {
    values,
    notes,
    windowDays: 30,
    windowVideos: windowVideos.length
  }
}

/* ---------------- 主进程 → 界面的快照类型 ---------------- */

export interface ScoreSnapshot {
  period: string
  profileId: string
  derived: DerivedScoreValues
  /** 本月手工补录/修正的值（key → value） */
  manual: Record<string, number>
  /** 自动值被手工值覆盖后的最终值 */
  values: Record<string, number | null>
}

export interface MatrixScoreRow {
  profileId: string
  name: string
  total: number
  max: number
  rate: number
  scaled: number
  grade: string
  gradeLabel: string
  complete: number
  weakest: { key: string; label: string; rate: number } | null
}

/* ---------------- 作品评分 ---------------- */

export interface VideoScoreResult {
  awemeId: string
  title: string
  publishAt: number
  playCount: number
  /** 折算成百分制的作品分 */
  score: number
  /** 原始得分 / 已评分项满分 */
  raw: number
  max: number
  rate: number
  grade: GradeInfo
  complete: number
  items: ScoreItem[]
  /** 有数据且得分率最低的一项 */
  weakest: ScoreItem | null
  lowSample: boolean
}

export function scoreVideo(video: Video): VideoScoreResult {
  const m = video.metrics
  const play = m.playCount || 0
  const ratio = (n: number): number | null => (play > 0 ? n / play : null)
  const values: Partial<Record<ScoreKey, number | null>> = {
    finish5s: m.finish5s,
    finishRate: m.finishRate,
    likeRate: ratio(m.likeCount),
    commentRate: ratio(m.commentCount),
    collectRate: ratio(m.collectCount),
    shareRate: ratio(m.shareCount)
  }
  const items = scoreItems(VIDEO_INDICATORS, values)
  const present = items.filter((i) => i.score !== null)
  const raw = present.reduce((s, i) => s + (i.score as number), 0)
  const max = present.reduce((s, i) => s + i.def.max, 0)
  const rate = max > 0 ? raw / max : 0
  const scaled = rate * 100
  const weakest =
    [...present].sort((a, b) => (a.rate as number) - (b.rate as number))[0] ?? null

  return {
    awemeId: video.awemeId,
    title: video.title,
    publishAt: video.publishAt,
    playCount: play,
    score: scaled,
    raw,
    max,
    rate,
    grade: gradeOf(scaled),
    complete: items.length ? present.length / items.length : 0,
    items,
    weakest,
    lowSample: play > 0 && play < 100
  }
}

/* ---------------- 优化动作（来自《指标优化方法》） ---------------- */

export interface AdviceTemplate {
  phenomenon: string
  check: string
  action: string
  verify: string
}

/**
 * 每项指标"低于合格线"时对应的一套动作：
 * 现象 → 优先排查 → 直接动作 → 验证方式（措辞取自《指标优化方法》）。
 */
export const ADVICE_BY_KEY: Record<ScoreKey, AdviceTemplate> = {
  finish5s: {
    phenomenon: '5 秒留存低、2 秒跳出高',
    check: '钩子或封面与内容不匹配，开篇无效铺垫',
    action:
      '0–3 秒直接抛出工程师真实痛点、成本问题或工艺坑点，不做自我介绍、不拍空镜；封面大字与首帧一致、不做标题党，标题用客户会搜索的工艺词；前 5 秒去掉停顿、多余转场和待机空镜，字幕放大、关键参数高亮；同一选题做两版开头钩子对比，留存持续偏低只换钩子、保留中段工艺内容',
    verify: '对比新旧两版 5 秒留存与 3S 跳过率'
  },
  finishRate: {
    phenomenon: '留存合格、完播低',
    check: '时长过长、节奏拖沓、信息后置',
    action:
      '压缩时长（工业号 18–30 秒为主、干货不超过 45 秒，须自测）；每 7–10 秒输出一个信息点或小转折；删掉待机、走路、无意义空镜；按「痛点 → 工艺方案 → 材料选型 → 交付效果」组织，关键信息前置；字幕按断句切分、工艺名词与参数高亮；连续 2–3 条同一脚本模板完播低于基线，即废弃该结构',
    verify: '对比完播率与平均播放时长'
  },
  monthPlays: {
    phenomenon: '月总播放量低、分发起不来',
    check: '流量来源单一（只靠推荐）、搜索词未布局、更新断档',
    action:
      '搜索词自然植入标题前半段、字幕、口播、文案与话题，不堆砌（用搜索下拉框与巨量算数看需求）；发布带门店定位与垂直小话题，不用无关泛话题；保持稳定更新节奏，避免长期断更；跑通框架更换案例与样件复用、不搬运原片；双低视频隐藏或下架；优质老片换钩子、标题、字幕二次剪辑重发；创建带关键词的合集',
    verify: '后台流量来源拆分，按周跟踪搜索来源播放与咨询线索数'
  },
  homepageRate: {
    phenomenon: '内容数据正常、主页访问低',
    check: '缺少主页引导与系列感',
    action:
      '视频内温和引导（口播加字幕），如「有打样或小批量需求，可进主页查看工艺与材料案例」，不用硬广指令；标题做系列编号引导追看合集；封面风格统一，让访客预期主页还有同类工艺内容；主页置顶 3 条：① 工厂与设备实力；② 高备查价值的材料与工艺选型干货；③ 真实交付案例',
    verify: '对比主页访问 UV 与访问率'
  },
  likeRate: {
    phenomenon: '点赞率低',
    check: 'B 端账号不以点赞为核心目标，先看是否内容本身缺共鸣',
    action:
      '不口播求赞，靠真实工艺问题、零件前后对比与交付效果自然获得；接受 B 端点赞率低于消费类账号，不以 C 端数据对标',
    verify: '对比同类工艺内容的前后对比类与纯讲解类点赞率'
  },
  commentRate: {
    phenomenon: '评论率低、评论区冷清',
    check: '结尾没有可回答的问题，发布后无人引导',
    action:
      '结尾向研发、工程师抛技术问题或选择题；发布后置顶引导评论（留下工况、数量、表面要求以协助评估工艺与材料），相关评论尽量 24 小时内回复；只围绕工艺、材料、打样需求交流，不做争议话题；重点看评论是否带来有效咨询线索',
    verify: '对比评论率与评论里的有效咨询线索数'
  },
  collectRate: {
    phenomenon: '完播合格、收藏低',
    check: '缺少备查型干货内容',
    action:
      '产出可备查内容：公差与适用场景清单、材料参数对比、选型避坑、小批量成本参考；温和引导收藏；对外不写「收藏权重高于点赞或评论」',
    verify: '对比收藏率；后台可查复访时记录收藏后复访'
  },
  shareRate: {
    phenomenon: '转发率低',
    check: '内容是否适合工程师转给同事或研发群',
    action:
      '做成适合工程师转给同事或研发群的类型：工艺避坑、材料对比、真实落地案例；温和引导转发给研发同事；硬广报价类转发意愿天然偏低，B 端转发量级小但人群精准',
    verify: '对比转发率与转发带来的咨询线索'
  },
  fanTrafficRatio: {
    phenomenon: '铁粉流量占比低',
    check: '老粉不追更、系列化内容少、账号标签是否跑偏',
    action:
      '只复用留存、完播、主页访问均达到账号基线的脚本框架；用系列化合集培养目标用户追更；定期在后台粉丝画像中校验人群是否匹配制造、研发、工业设计、医疗教育、科研等方向；B 端精准粉价值高于泛粉',
    verify: '看粉丝观看播放量 / 总播放量的变化与粉丝画像'
  },
  netFans: {
    phenomenon: '月净增粉低',
    check: '涨的是泛粉还是精准粉，关注理由是否清楚',
    action:
      '只复用留存、完播、主页访问均达到账号基线的脚本框架；不靠猎奇内容涨泛粉，避免账号标签跑偏；用系列化合集培养追更；定期校验粉丝画像；不以粉丝数量作为单一目标',
    verify: '看净增粉与粉丝画像是否匹配目标行业'
  },
  localFansRatio: {
    phenomenon: '同城粉丝占比低',
    check: '内容靠泛流量在跑，而不是精准获客',
    action:
      '发布带门店定位与垂直小话题，不用无关泛话题；多做同城到店案例与本地工况选题；封面与标题点明服务区域；用后台粉丝画像-地域复核',
    verify: '同城粉丝占比是否回到 40% 以上'
  },
  followRate: {
    phenomenon: '主页访问高、关注或私信少',
    check: '主页承接不足，信任信息不完整',
    action:
      '主页简介写清持续提供的价值与服务范围：3D 打印服务、设备销售、CNC、硅胶复模、后处理交付，可提供工艺与材料评估，不写无凭证的绝对化表述；主页内容保持垂直，不混入无关生活内容；视频结尾温和引导关注，如「持续更新增材制造工艺与选型干货」；置顶 3 条视频持续承接主页访客',
    verify: '对比关注转化率与私信咨询量'
  },
  violations: {
    phenomenon: '出现违规处罚 / 被限流',
    check: '平台通知里的具体违规原因（内容问题还是账号问题）',
    action:
      '到创作者中心「内容管理」逐条看平台通知，分清两类原因：内容问题按通知点改稿重发；账号问题（如导流、搬运、违规营销）先停更一天，把同类内容全量自查后再发；对判罚有异议的走平台申诉，不要反复重发试探',
    verify: '违规次数归零后观察流量与推荐是否恢复'
  },
  publishCount: {
    phenomenon: '月发布条数低、更新断档',
    check: '更新节奏是否稳定、是否有可持续复用的脚本框架',
    action:
      '保持稳定更新节奏（20–45 条/月）；用系列化合集；跑通框架更换案例与样件复用、不搬运原片；批量拍摄、批量剪辑，降低单条成本',
    verify: '对比月发布条数与月总播放、粉丝增长是否同步'
  },
  badRate: {
    phenomenon: '差评率高',
    check: '评价/私信投诉来源：内容误解、交付问题还是服务问题',
    action:
      '逐条看差评与投诉来源，24 小时内回复；区分内容误解与交付问题；把高频问题做成内容（如公差、材料、交期说明）；评价区置顶常见问题回复',
    verify: '对比差评率与投诉量变化'
  }
}

export interface ScoreAdvice extends AdviceTemplate {
  key: ScoreKey
  indicator: string
  dimLabel: string
  /** 失分（满分 - 得分） */
  lost: number
  rate: number
  /** urgent：低于合格线；improve：未达优秀但已过合格线 */
  level: 'urgent' | 'improve'
}

/**
 * 按失分从大到小生成整改清单：低于合格线的排最前（urgent），
 * 已过合格线但未达优秀的（improve）随后。
 */
export function buildScoreAdvice(result: AccountScoreResult): ScoreAdvice[] {
  const out: ScoreAdvice[] = []
  for (const item of result.items) {
    if (item.score === null || item.rate === null) continue
    if (item.rate >= 0.8) continue
    const tpl = ADVICE_BY_KEY[item.def.key]
    const dim = SCORE_DIMENSIONS.find((d) => d.key === item.def.dim)
    out.push({
      key: item.def.key,
      indicator: item.def.label,
      dimLabel: dim?.label ?? '',
      lost: item.def.max - item.score,
      rate: item.rate,
      level: item.rate < 0.6 ? 'urgent' : 'improve',
      ...tpl
    })
  }
  return out.sort((a, b) => {
    if (a.level !== b.level) return a.level === 'urgent' ? -1 : 1
    return b.lost - a.lost
  })
}

export interface DiagnosisRow {
  phenomenon: string
  check: string
  action: string
  verify: string
}

/** 《指标优化方法》第 5 页：复盘诊断表 */
export const DIAGNOSIS_TABLE: DiagnosisRow[] = [
  {
    phenomenon: '5 秒留存低、3S 跳过率高',
    check: '钩子或封面与内容不匹配，开篇无效铺垫',
    action: '更换封面与前 3 秒钩子，保留中段工艺素材重发',
    verify: '对比新旧两版 5 秒留存与 3S 跳过率'
  },
  {
    phenomenon: '留存合格、完播低',
    check: '时长过长、节奏拖沓、信息后置',
    action: '压缩时长、删减无效镜头、关键信息前置',
    verify: '对比完播率与平均播放时长'
  },
  {
    phenomenon: '完播合格、收藏低',
    check: '缺少备查型干货内容',
    action: '增加参数清单、选型对比、避坑要点',
    verify: '对比收藏率；后台可查复访时记录收藏后复访'
  },
  {
    phenomenon: '内容数据正常、主页访问低',
    check: '缺少主页引导与系列感',
    action: '增加温和主页引导、系列标题与合集',
    verify: '对比主页访问 UV 与访问率'
  },
  {
    phenomenon: '主页访问高、关注或私信少',
    check: '主页承接不足，信任信息不完整',
    action: '优化简介与置顶 3 条视频，补齐工厂、设备、案例信息',
    verify: '对比关注转化率与私信咨询量'
  },
  {
    phenomenon: '播放一般但持续有咨询',
    check: '搜索型精准流量，B 端常见健康状态',
    action: '继续深耕搜索词与内容相关性，不盲目追高播放',
    verify: '按周跟踪搜索来源播放与咨询线索数'
  },
  {
    phenomenon: '粉丝画像与目标行业不符',
    check: '选题跑偏引入泛粉，标签被打乱',
    action: '停止猎奇选题，回归工艺、材料、案例垂直内容',
    verify: '2–4 周后复核后台粉丝画像'
  }
]

/** 评分规则摘要（给界面上的口径说明用） */
export const SCORE_RULE_NOTE =
  '达到「合格线」拿该项 60% 的分，达到「优秀线」拿满分，两线之间线性加分，低于合格线按比例递减至 0；违规次数硬扣分（0 次 8 分 / 1 次 4 分 / ≥2 次 0 分）。某项缺失留空、不计分，总分按已填项累计，得分率 = 得分 / 已填项满分。'

export function isScoreKey(v: string): v is ScoreKey {
  return Object.prototype.hasOwnProperty.call(SCORE_BY_KEY, v)
}
