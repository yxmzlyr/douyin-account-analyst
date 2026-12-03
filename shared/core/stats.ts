import type { PoolInfo, PoolLevel, Video } from '../types'

/**
 * 统计学分层与播放预测区间
 *
 * 借鉴 video-account-distiller 的做法：用 Robust Z-score（中位数 + MAD）
 * 而不是均值 + 标准差。
 *
 * 为什么：一个账号里总有一两条爆款，均值会被它们拉高，
 * 标准差也被撑大，结果所有正常作品都被算成"低于平均"——
 * 等于每次打开软件都在骂用户。中位数和 MAD 不受极值影响，
 * 分出来的"正常/偏高/偏低"才是真的。
 */

export function median(nums: number[]): number {
  if (!nums.length) return 0
  const s = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** 中位数绝对偏差：比标准差抗异常值 */
export function mad(nums: number[]): number {
  if (nums.length < 2) return 0
  const m = median(nums)
  return median(nums.map((x) => Math.abs(x - m)))
}

export type Band = 'top' | 'high' | 'normal' | 'low' | 'bottom'

export interface BandInfo {
  band: Band
  label: string
  /** Robust Z-score，正数表示高于账号常态 */
  z: number
}

const BAND_LABEL: Record<Band, string> = {
  top: '远超常态',
  high: '高于常态',
  normal: '正常范围',
  low: '低于常态',
  bottom: '明显偏低'
}

export function bandOf(playCount: number, med: number, dev: number): BandInfo {
  if (!med || med <= 0) return { band: 'normal', label: '—', z: 0 }
  // 1.4826 是把 MAD 换算成等效标准差的常数
  const scale = dev * 1.4826 || med * 0.25
  const z = (playCount - med) / scale
  if (z >= 2.5) return { band: 'top', label: BAND_LABEL.top, z }
  if (z >= 1) return { band: 'high', label: BAND_LABEL.high, z }
  if (z > -1) return { band: 'normal', label: BAND_LABEL.normal, z }
  if (z > -2.5) return { band: 'low', label: BAND_LABEL.low, z }
  return { band: 'bottom', label: BAND_LABEL.bottom, z }
}

export interface PredictionInterval {
  p25: number
  p50: number
  p75: number
  /** 样本数，少于 8 条时要提醒不可靠 */
  sample: number
}

/** 分位数（线性插值） */
export function quantile(nums: number[], q: number): number {
  if (!nums.length) return 0
  const s = [...nums].sort((a, b) => a - b)
  const pos = (s.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return s[lo]
  return s[lo] + (s[hi] - s[lo]) * (pos - lo)
}

/**
 * 播放预测区间：告诉你"下次发一条，大概会落在多少到多少之间"。
 *
 * 只统计样本充足的作品（播放≥100），几十播放的新作会把区间拉到无意义。
 */
export function predictRange(videos: Video[]): PredictionInterval {
  const plays = videos.map((v) => v.metrics.playCount).filter((p) => p >= 100)
  if (plays.length < 3) return { p25: 0, p50: 0, p75: 0, sample: plays.length }
  return {
    p25: Math.round(quantile(plays, 0.25)),
    p50: Math.round(quantile(plays, 0.5)),
    p75: Math.round(quantile(plays, 0.75)),
    sample: plays.length
  }
}

/** 一条作品在这批作品里的位置 */
export function positionOf(videos: Video[], awemeId: string): { band: BandInfo; percentile: number } | null {
  const plays = videos.map((v) => v.metrics.playCount)
  const v = videos.find((x) => x.awemeId === awemeId)
  if (!v || plays.length < 3) return null
  const med = median(plays)
  const dev = mad(plays)
  let band = bandOf(v.metrics.playCount, med, dev)
  const below = plays.filter((p) => p < v.metrics.playCount).length
  const percentile = Math.round((below / plays.length) * 100)

  // MAD 在分布很偏时会偏宽容：这条排在全账号后 20%，却可能被算成"正常"。
  // 用排名兜一道，避免同一屏里"正常范围"和"初始池"互相打脸。
  if (percentile < 25 && (band.band === 'normal' || band.band === 'high')) {
    band = { band: 'low', label: BAND_LABEL.low, z: band.z }
  } else if (percentile >= 90 && (band.band === 'normal' || band.band === 'low')) {
    band = { band: 'high', label: BAND_LABEL.high, z: band.z }
  }

  return { band, percentile }
}

/**
 * 流量层级：这条卡在第几道池子里。
 *
 * 和"播放多少"是两件事。500 播放对一个 5 万中位数的账号是初始池，
 * 对一个 300 中位数的账号却是放大池。所以用相对倍数，不用绝对数字。
 *
 * 这是说法上的升级：从"你播放多少"变成"你卡在第几关"，
 * 用户才知道下一步该往哪使劲。
 */
const POOL_LABEL: Record<PoolLevel, string> = {
  seed: '初始池',
  normal: '常态池',
  boost: '放大池',
  breakout: '破圈池'
}

const POOL_NOTE: Record<PoolLevel, string> = {
  seed: '还没进二级池。先修开头留存，或等下一次推流窗口。',
  normal: '在账号的常规分发区间，属于正常水平。',
  boost: '已经跑出常态，被系统加推了一轮。保持选题一致性。',
  breakout: '进入破圈层级，通常伴随站外或搜索流量。'
}

export function poolOf(playCount: number, med: number, percentile: number): PoolInfo | null {
  if (!med || med <= 0) return null
  const ratio = playCount / med
  // 用排名分档而不是纯倍数：倍数在长尾账号里会把"半条街"都算成初始池
  const level: PoolLevel = percentile < 25 ? 'seed' : percentile < 75 ? 'normal' : percentile < 92 ? 'boost' : 'breakout'
  return {
    level,
    label: POOL_LABEL[level],
    ratio: Number(ratio.toFixed(2)),
    note: POOL_NOTE[level]
  }
}
