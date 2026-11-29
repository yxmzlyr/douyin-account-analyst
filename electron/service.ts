import type {
  AccountInfo,
  AdviceItem,
  AnalysisBundle,
  AppOverview,
  ComplianceReport,
  FunnelReport,
  PositioningResult,
  Profile,
  Video,
  VideoDetail,
  WeightResult
} from '@shared/types'
import { analyzeFunnel, aggregateFunnel } from '@shared/core/funnel'
import { computeWeight } from '@shared/core/weight'
import { analyzePositioning } from '@shared/core/positioning'
import { buildAdvice } from '@shared/core/advisor'
import { checkCompliance } from '@shared/rules/engine'
import { buildDemoAccount, buildDemoVideos } from '@shared/demo'
import { countVideos, createProfile, followerHistorySince, getAccount, getProfile, listProfiles, listVideos } from './repo'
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

export function getBundle(force = false): AnalysisBundle {
  const profile = activeProfile()
  const settings = loadSettings()
  const key = `${profile.id}:${countVideos(profile.id)}:${profile.lastSyncAt}:${settings.demoMode}:${settings.activeProfileId}`
  if (!force && cache && cache.key === key) return cache.bundle

  const { account, videos, isDemo } = snapshot(profile)
  const compliance = checkCompliance(videos, loadExtraRules())
  const positioning = analyzePositioning(videos)

  const since30 = Date.now() - 30 * DAY
  const windowVideos = videos.filter((v) => v.publishAt >= since30)
  const hist = followerHistorySince(profile.id, since30)
  const followerGain = hist.length >= 2 ? hist[hist.length - 1].count - hist[0].count : null
  const windowPlays = windowVideos.length ? windowVideos.reduce((s, v) => s + v.metrics.playCount, 0) : null

  const weight = computeWeight({
    videos: windowVideos.length ? windowVideos : videos,
    account,
    followerGain,
    windowPlays,
    verticality: positioning.verticality,
    complianceScore: compliance.score
  })

  const focal = videos.find((v) => v.metrics.exit2s !== null && v.metrics.finish5s !== null) ?? videos[0] ?? null
  const focalFunnel = focal ? analyzeFunnel(focal.metrics) : null

  const advice = buildAdvice({
    videos: windowVideos.length ? windowVideos : videos,
    weight,
    compliance,
    positioning,
    worstFunnel: focalFunnel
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

  const bundle: AnalysisBundle = { profile, account, videos, isDemo, weight, compliance, positioning, advice, focalFunnel, overview }
  cache = { key, bundle }
  return bundle
}

export function getVideoDetail(profileId: string, awemeId: string): VideoDetail | null {
  const bundle = getBundle()
  const video = bundle.videos.find((v) => v.awemeId === awemeId) ?? null
  if (!video) return null
  return {
    video,
    funnel: analyzeFunnel(video.metrics),
    findings: bundle.compliance.findings.filter((f) => f.videoId === awemeId)
  }
}

export function getGateSummary(videos: Video[]) {
  return aggregateFunnel(videos)
}

export function getProfileById(id: string): Profile | null {
  return getProfile(id)
}
