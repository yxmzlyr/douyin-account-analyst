import type {
  AccountInfo,
  AdviceItem,
  AnalysisBundle,
  AppOverview,
  ComplianceReport,
  FunnelReport,
  PositioningResult,
  Profile,
  SamplePoint,
  Video,
  VideoCurves,
  VideoDetail,
  WeightResult
} from '@shared/types'
import { analyzeFunnel, aggregateFunnel } from '@shared/core/funnel'
import { buildRetention } from '@shared/core/retention'
import { computeWeight } from '@shared/core/weight'
import { buildWeightInput } from '@shared/core/panels'
import { platformComplianceScore } from '@shared/core/review'
import { classifyGrowth, trackingOf } from '@shared/core/growth'
import { poolOf, predictRange, positionOf } from '@shared/core/stats'
import { reviewTitle } from '@shared/core/title'
import { analyzeTitleWords } from './titlewords'
import { analyzePositioning } from '@shared/core/positioning'
import { buildAdvice } from '@shared/core/advisor'
import { checkCompliance } from '@shared/rules/engine'
import { buildDemoAccount, buildDemoPanels, buildDemoReview, buildDemoVideos } from '@shared/demo'
import { countVideos, createProfile, curveStats, followerHistorySince, getAccount, getManualScores, getProfile, latestAccountMetrics, latestReviewScan, listProfiles, listVideos, metricsHistory } from './repo'
import { computeAccountScore, deriveAccountValues, isScoreKey, type MatrixScoreRow, type ScoreSnapshot } from '@shared/core/monthlyScore'
import { listShots, shotCounts } from './vision'
import { loadExtraRules, loadSettings } from './store'
import { DEFAULT_PROFILE_ID, partitionFor } from './config'

/**
 * 服务层：把"存储 + 引擎"组装成界面要的东西。
 * 所有页面读同一个 bundle，且只读「当前账号」的数据，切换账号即换一份。
 */

let cache: { key: string; bundle: AnalysisBundle } | null = null

export function invalidateCache(): void {
  cache = null
}

export function activeProfile(): Profile {
  const settings = loadSettings()
  const profiles = listProfiles()
  const hit = profiles.find((p) => p.id === settings.activeProfileId) ?? profiles[0]
  if (hit) return hit
  return createProfile(DEFAULT_PROFILE_ID, partitionFor(DEFAULT_PROFILE_ID))
}

function snapshot(profile: Profile): { account: AccountInfo | null; videos: Video[]; isDemo: boolean } {
  const settings = loadSettings()
  const real = listVideos(profile.id, 400)
  if (real.length) return { account: getAccount(profile.id), videos: real, isDemo: false }
  if (settings.demoMode) {
    const now = Date.now()
    return { account: buildDemoAccount(now), videos: buildDemoVideos(now), isDemo: true }
  }
  return { account: getAccount(profile.id), videos: [], isDemo: false }
}

const DAY = 86400000

function buildTrend(videos: Video[]): { date: string; play: number; finish: number | null }[] {
  const map = new Map<string, { play: number; finishSum: number; finishCount: number }>()
  const since = Date.now() - 14 * DAY
  for (const v of videos) {
    if (v.publishAt < since) continue
    const d = new Date(v.publishAt)
    const key = `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const cur = map.get(key) ?? { play: 0, finishSum: 0, finishCount: 0 }
    cur.play += v.metrics.playCount
    if (v.metrics.finishRate !== null) {
      cur.finishSum += v.metrics.finishRate
      cur.finishCount += 1
    }
    map.set(key, cur)
  }
  return [...map.entries()]
    .map(([date, v]) => ({ date, play: v.play, finish: v.finishCount ? v.finishSum / v.finishCount : null }))
    .sort((a, b) => a.date.localeCompare(b.date))
}

function avgOf(nums: number[]): number | null {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null
}

/**
 * 播放中位数：判断"这条是不是没被推出去"的基线。
 * 用中位数而不是平均值——一条爆款会把平均值拉高，让所有正常作品都显得"低播放"。
 */
function medianPlayOf(videos: Video[]): number {
  const plays = videos.map((v) => v.metrics.playCount).filter((n) => n > 0).sort((a, b) => a - b)
  if (!plays.length) return 0
  const mid = Math.floor(plays.length / 2)
  return plays.length % 2 ? plays[mid] : Math.round((plays[mid - 1] + plays[mid]) / 2)
}

export function getBundle(force = false): AnalysisBundle {
  const profile = activeProfile()
  const settings = loadSettings()
  const key = `${profile.id}:${countVideos(profile.id)}:${profile.lastSyncAt}:${settings.demoMode}:${settings.activeProfileId}`
  if (!force && cache && cache.key === key) return cache.bundle

  const { account, videos, isDemo } = snapshot(profile)
  const compliance = checkCompliance(videos, loadExtraRules(), { track: settings.track })
  const positioning = analyzePositioning(videos)

  const since30 = Date.now() - 30 * DAY
  const windowVideos = videos.filter((v) => v.publishAt >= since30)
  const hist = followerHistorySince(profile.id, since30)
  const followerGain = hist.length >= 2 ? hist[hist.length - 1].count - hist[0].count : null
  const windowPlays = windowVideos.length ? windowVideos.reduce((s, v) => s + v.metrics.playCount, 0) : null

  // 权重的样本是账号全部作品，不是"最近 N 条"或近 30 天窗口——
  // 样本一窄，分数就只是那几条的运气，代表不了账号
  // 涨粉/播放优先用创作者中心的面板值（同窗口、平台口径），缺了才退回本地 30 天推算
  // 合规取两者更严的：平台处罚是事实，本地文案检测是预测
  const review = isDemo ? (latestReviewScan(profile.id) ?? buildDemoReview(Date.now())) : latestReviewScan(profile.id)
  const platformScore = platformComplianceScore(review)
  const complianceScore = platformScore === null ? compliance.score : Math.min(compliance.score, platformScore)

  const weight = computeWeight(
    buildWeightInput({
      videos,
      account,
      panels: latestAccountMetrics(profile.id),
      localFollowerGain: followerGain,
      localWindowPlays: windowPlays,
      verticality: positioning.verticality,
      complianceScore
    })
  )

  // 中位数只用样本充足的作品算：几十播放的新作会把基线拉塌，反而掩盖分发问题
  const playMedian = medianPlayOf(videos.filter((v) => v.metrics.playCount >= 100))
  const ctx = { medianPlay: playMedian }

  const focal = videos.find((v) => v.metrics.exit2s !== null && v.metrics.finish5s !== null) ?? videos[0] ?? null
  const focalFunnel = focal ? analyzeFunnel(focal.metrics, ctx) : null

  const advice = buildAdvice({
    videos,
    weight,
    compliance,
    positioning,
    worstFunnel: focalFunnel,
    review
  })

  const todayStart = new Date().setHours(0, 0, 0, 0)
  const overview: AppOverview = {
    account,
    totalVideos: videos.length,
    lastSyncAt: profile.lastSyncAt || settings.lastSyncAt,
    todayPlay: videos.filter((v) => v.publishAt >= todayStart).reduce((s, v) => s + v.metrics.playCount, 0),
    avgFinish: avgOf(videos.map((v) => v.metrics.finishRate).filter((v): v is number => v !== null)),
    avgExit2s: avgOf(videos.map((v) => v.metrics.exit2s).filter((v): v is number => v !== null)),
    weight,
    funnel: focalFunnel,
    compliance,
    advice,
    trend: buildTrend(videos)
  }

  const stats = curveStats(profile.id)
  const shots = shotCounts(profile.id)
  // 演示模式下也得有面板，否则概览页的「搜索入口」在验收时永远是空的
  const storedPanels = latestAccountMetrics(profile.id)
  const panels = isDemo ? (storedPanels ?? buildDemoPanels(Date.now())) : storedPanels
  const bundle: AnalysisBundle = {
    profile,
    account,
    videos,
    panels,
    review,
    sampleCounts: Object.fromEntries(Object.entries(stats).map(([id, v]) => [id, v.samples])),
    /**
     * 默认作品：先要有留存率采样（否则跳出与完播两条线是空的），
     * 再比播放量波动——波动为 0 的作品画出来是一条直线，开门就不该给这条。
     */
    curveDefaultId: (() => {
      const score = (id: string): number => {
        const s = stats[id]
        if (!s) return shots[id] ? 100_000 : -1
        return (
          (s.rateSamples >= 2 ? 1_000_000 : 0) +
          Math.min(s.spread, 99_999) +
          Math.min(s.samples, 99) +
          Math.min(shots[id] ?? 0, 9) * 1000
        )
      }
      const best = [...videos].sort((a, b) => score(b.awemeId) - score(a.awemeId))[0]
      return best?.awemeId ?? ''
    })(),
    predict: predictRange(videos),
    playMedian,
    isDemo,
    weight,
    compliance,
    positioning,
    advice,
    focalFunnel,
    overview
  }
  cache = { key, bundle }
  return bundle
}

export function getVideoDetail(profileId: string, awemeId: string): VideoDetail | null {
  const bundle = getBundle()
  const video = bundle.videos.find((v) => v.awemeId === awemeId) ?? null
  if (!video) return null
  const ctx = { medianPlay: bundle.playMedian }
  return {
    video,
    funnel: analyzeFunnel(video.metrics, ctx),
    findings: bundle.compliance.findings.filter((f) => f.videoId === awemeId),
    growth: classifyGrowth(metricsHistory(awemeId)),
    tracking: trackingOf(video.publishAt, metricsHistory(awemeId)),
    band: (() => {
      const pos = positionOf(bundle.videos, awemeId)
      if (!pos) return null
      return { band: pos.band.band, label: pos.band.label, z: pos.band.z, percentile: pos.percentile }
    })(),
    pool: (() => {
      const pos = positionOf(bundle.videos, awemeId)
      return pos ? poolOf(video.metrics.playCount, bundle.playMedian, pos.percentile) : null
    })(),
    review: reviewTitle(video.title)
  }
}

/** 标题用词分析：只算一次挂到 bundle 上，界面直接读 */
export function getTitleWords() {
  return analyzeTitleWords(getBundle().videos)
}

/**
 * 曲线页的数据：三条走势共用同一批采样，留存曲线由当前指标还原。
 *
 * 演示数据不在库里，采样表是空的；这时按发布至今生成一条确定性的演示曲线，
 * 让页面结构能被完整看到。真实数据永远只读库里真实写入的采样。
 */
export function getVideoCurves(profileId: string, awemeId: string): VideoCurves | null {
  const bundle = getBundle()
  const video = bundle.videos.find((v) => v.awemeId === awemeId)
  if (!video) return null

  const samples = bundle.isDemo ? demoSamples(video) : metricsHistory(awemeId)
  return {
    videoId: awemeId,
    samples,
    retention: buildRetention(video.metrics),
    isDemo: bundle.isDemo,
    shots: bundle.isDemo ? [] : listShots(awemeId),
    /**
     * 覆盖率要跟着采样一起给：界面上"这图为什么是空的"必须有据可查。
     * 例如第一次同步只落一条采样，两条留存率都是 null，那不是绘图失败，
     * 而是这条作品只被记录过一次——两者在界面上的说法完全不同。
     */
    coverage: {
      samples: samples.length,
      rateSamples: samples.filter((s) => s.exit2s !== null).length,
      playSamples: samples.filter((s) => s.playCount > 0).length
    }
  }
}

/** 演示曲线：从发布到现在的单调增长，形状固定，不随机 */
function demoSamples(video: Video): SamplePoint[] {
  const end = Date.now()
  const start = Math.max(video.publishAt, end - 7 * 86400000)
  const span = Math.max(86400000, end - start)
  const n = 8
  const final = video.metrics
  const out: SamplePoint[] = []
  for (let i = 1; i <= n; i += 1) {
    const t = i / n
    // 前 40% 拿到大部分播放，剩余长尾：贴近真实短视频的衰减形状
    const share = 1 - (1 - t) ** 2
    out.push({
      capturedAt: Math.round(start + span * t),
      playCount: Math.round(final.playCount * share),
      likeCount: Math.round(final.likeCount * share),
      exit2s: final.exit2s,
      finish5s: final.finish5s,
      finishRate: final.finishRate,
      avgPlaySec: final.avgPlaySec
    })
  }
  return out
}

export function getGateSummary(videos: Video[]) {
  return aggregateFunnel(videos)
}

export function getProfileById(id: string): Profile | null {
  return getProfile(id)
}

/* ---------------- 月度评分（评分表口径） ---------------- */

/**
 * 取一个账号在某个月份的评分输入：自动推导 + 手工补录覆盖。
 * 自动取数口径见 shared/core/monthlyScore.ts 的 deriveAccountValues。
 */
export function scoreSnapshot(profile: Profile, period: string): ScoreSnapshot {
  const { account, videos, isDemo } = snapshot(profile)
  const storedPanels = latestAccountMetrics(profile.id)
  const panels = isDemo ? (storedPanels ?? buildDemoPanels(Date.now())) : storedPanels
  const review = isDemo
    ? (latestReviewScan(profile.id) ?? buildDemoReview(Date.now()))
    : latestReviewScan(profile.id)

  const since = Date.now() - 30 * DAY
  const hist = followerHistorySince(profile.id, since)
  const followerGain30 = hist.length >= 2 ? hist[hist.length - 1].count - hist[0].count : null

  const derived = deriveAccountValues({ videos, panels, review, account, followerGain30 })
  const manual = getManualScores(profile.id, period)
  const values: Record<string, number | null> = { ...derived.values }
  for (const [k, v] of Object.entries(manual)) {
    if (isScoreKey(k) && Number.isFinite(v)) values[k] = v
  }
  return { period, profileId: profile.id, derived, manual, values }
}

/** 矩阵汇总：每个账号按同一套口径算一遍，用来找全矩阵的共性短板 */
export function scoreMatrix(period: string): MatrixScoreRow[] {
  return listProfiles().map((p) => {
    const snap = scoreSnapshot(p, period)
    const result = computeAccountScore(snap.values as Parameters<typeof computeAccountScore>[0])
    const w = result.weakest[0]
    return {
      profileId: p.id,
      name: p.name || p.id,
      total: result.total,
      max: result.max,
      rate: result.rate,
      scaled: result.scaled,
      grade: result.grade.grade,
      gradeLabel: result.grade.label,
      complete: result.complete,
      weakest: w ? { key: w.def.key, label: w.def.label, rate: w.rate ?? 0 } : null
    }
  })
}
