import type { AccountInfo, AccountPanels, AggMetric, Video } from '../types'
import type { WeightInput } from './weight'

/**
 * 把「账号级聚合指标」翻译成权重模型的输入。
 *
 * 为什么要这一层：
 * 权重模型的六维里，「涨粉效率」需要窗口涨粉 + 窗口播放，「内容留存力」在作品缺指标时
 * 需要账号级的 2 秒跳出/5 秒完播兜底。这些数以前只能从本地 follower_history 推算
 * （30 天窗口、还可能因为换设备而断档），现在创作者中心的「数据总览 / 粉丝数据」
 * 直接给，口径是平台自己的，比本地推算可信。
 *
 * 优先级：面板数据 > 本地推算 > null（模型内部按中位计分）。
 * 关键点：涨粉与播放必须来自同一个窗口，混用 7 天面板和 30 天本地数据会把比率算错。
 */

/** 面板里的一项取值；支持按 scope 取，找不到返回 null。 */
export function panelValue(
  panels: AccountPanels | null,
  scope: 'overview' | 'fans' | 'extra',
  key: string
): number | null {
  if (!panels) return null
  const list: AggMetric[] =
    scope === 'overview' ? panels.overview : scope === 'fans' ? panels.fans : (panels.extra ?? [])
  const hit = list.find((m) => m.key === key)
  if (!hit || hit.value === null || !Number.isFinite(hit.value)) return null
  return hit.value
}

/** 面板侧能提供的、权重会用到的全部量。全部可为 null。 */
export interface PanelWindow {
  /** 取数窗口天数（面板给的是 N 天窗口的聚合值） */
  days: number
  /** 窗口内新增粉丝（优先）或净增粉丝 */
  followerGain: number | null
  /** 窗口内播放量 */
  windowPlays: number | null
  /** 窗口内投稿量 */
  publishCount: number | null
  /** 账号级 5 秒完播率 0-1 */
  finish5s: number | null
  /** 账号级 2 秒跳出率 0-1 */
  bounce2s: number | null
  /** 账号级平均播放时长（秒） */
  avgViewSec: number | null
  /** 账号级封面点击率 0-1 */
  coverCtr: number | null
  /** 粉丝总数 */
  totalFans: number | null
  /** 回访粉丝量 */
  revisitFans: number | null
}

/** 从面板里抽出一个窗口的量。没有面板时各字段为 null，days 为 0。 */
export function readPanelWindow(panels: AccountPanels | null): PanelWindow {
  const days = panels?.recentDays && panels.recentDays > 0 ? panels.recentDays : 7
  return {
    days: panels ? days : 0,
    followerGain: panelValue(panels, 'fans', 'new_fans_cnt') ?? panelValue(panels, 'fans', 'net_fans_cnt'),
    windowPlays: panelValue(panels, 'overview', 'play_cnt'),
    publishCount: panelValue(panels, 'overview', 'publish_cnt'),
    finish5s: panelValue(panels, 'overview', 'completion_rate_5s'),
    bounce2s: panelValue(panels, 'overview', 'bounce_rate_2s'),
    avgViewSec: panelValue(panels, 'overview', 'avg_view_second'),
    coverCtr: panelValue(panels, 'overview', 'cover_click_ratio'),
    totalFans: panelValue(panels, 'overview', 'total_fans_cnt') ?? panelValue(panels, 'fans', 'total_fans_cnt'),
    revisitFans: panelValue(panels, 'fans', 'home_view_fans_cnt')
  }
}

export interface WeightInputSources {
  account: AccountInfo | null
  videos: Video[]
  panels: AccountPanels | null
  /** 本地回退：近 30 天涨粉（follower_history 首尾差） */
  localFollowerGain?: number | null
  /** 本地回退：近 30 天作品播放合计 */
  localWindowPlays?: number | null
  verticality?: number | null
  complianceScore?: number | null
}

export interface BuiltWeightInput extends WeightInput {
  /** 涨粉/播放实际用的窗口天数，用于界面上写清"这 7 天" */
  windowDays: number
  /** 数据来源，便于排查"为什么这一维还是中位分" */
  source: 'panels' | 'local' | 'none'
}

/**
 * 组装权重输入。
 *
 * 比率类指标要求分子分母同窗口：面板齐全时整组用面板；
 * 面板缺失时才退回本地 30 天推算，绝不混用。
 */
export function buildWeightInput(src: WeightInputSources): BuiltWeightInput {
  const w = readPanelWindow(src.panels)
  const hasPanelRatio = w.followerGain !== null && w.windowPlays !== null && w.windowPlays > 0

  const localGain = src.localFollowerGain ?? null
  const localPlays = src.localWindowPlays ?? null
  const hasLocalRatio = localGain !== null && localPlays !== null && localPlays > 0

  let followerGain: number | null = null
  let windowPlays: number | null = null
  let windowDays = 0
  let source: BuiltWeightInput['source'] = 'none'

  if (hasPanelRatio) {
    followerGain = w.followerGain
    windowPlays = w.windowPlays
    windowDays = w.days
    source = 'panels'
  } else if (hasLocalRatio) {
    followerGain = localGain
    windowPlays = localPlays
    windowDays = 30
    source = 'local'
  }

  return {
    videos: src.videos,
    account: src.account,
    followerGain,
    windowPlays,
    verticality: src.verticality ?? null,
    complianceScore: src.complianceScore ?? null,
    // 账号级兜底：作品没采到留存指标时，用平台给的账号均值参与评分
    accountFinish5s: w.finish5s,
    accountBounce2s: w.bounce2s,
    accountCoverCtr: w.coverCtr,
    windowDays,
    source
  }
}

/** 面板里值得单独展示、但不进六维的量（给界面用）。 */
export interface PanelHighlights {
  publishCount: number | null
  avgViewSec: number | null
  coverCtr: number | null
  totalFans: number | null
  revisitFans: number | null
}

export function pickHighlights(panels: AccountPanels | null): PanelHighlights {
  const w = readPanelWindow(panels)
  return {
    publishCount: w.publishCount,
    avgViewSec: w.avgViewSec,
    coverCtr: w.coverCtr,
    totalFans: w.totalFans,
    revisitFans: w.revisitFans
  }
}
