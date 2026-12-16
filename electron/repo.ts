import type { AccountInfo, AccountPanels, AggMetric, HarvestCapture, Profile, SamplePoint, SourceKind, SyncRun, Video, VideoMetrics } from '@shared/types'
import type { ReviewScan } from '@shared/core/review'
import { getDb, pruneRawCaptures } from './db'
import { appendLog } from './store'

const RATE_KEYS = ['exit2s', 'finish5s', 'finishRate', 'coverCtr'] as const
const CUMULATIVE = ['playCount', 'likeCount', 'commentCount', 'shareCount', 'collectCount'] as const

function transaction<T>(run: () => T): T {
  const db = getDb()
  db.exec('BEGIN IMMEDIATE')
  try {
    const value = run()
    db.exec('COMMIT')
    return value
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* 保留触发回滚的原始异常 */
    }
    throw err
  }
}

interface VideoRow {
  aweme_id: string
  profile_id: string
  title: string
  desc_text: string
  cover: string
  tags: string
  publish_at: number
  duration_sec: number
  source: string
  first_seen: number
  last_seen: number
  data: string | null
}

interface ProfileRow {
  id: string
  name: string
  avatar: string
  uid: string
  partition: string
  follower_count: number
  following_count: number
  total_like: number
  signature: string
  created_at: number
  updated_at: number
  last_sync_at: number
  video_count?: number
}

function emptyMetrics(duration = 0): VideoMetrics {
  return {
    playCount: 0,
    likeCount: 0,
    commentCount: 0,
    shareCount: 0,
    collectCount: 0,
    durationSec: duration,
    exit2s: null,
    finish5s: null,
    finishRate: null,
    coverCtr: null,
    avgPlaySec: null,
    retention: null
  }
}

function rowToVideo(row: VideoRow): Video {
  let tags: string[] = []
  try {
    tags = JSON.parse(row.tags) as string[]
  } catch {
    tags = []
  }
  let metrics = emptyMetrics(row.duration_sec)
  if (row.data) {
    try {
      metrics = { ...metrics, ...(JSON.parse(row.data) as Partial<VideoMetrics>) }
    } catch {
      /* 保留空指标 */
    }
  }
  return {
    awemeId: row.aweme_id,
    title: row.title,
    desc: row.desc_text,
    cover: row.cover,
    tags,
    publishAt: row.publish_at,
    capturedAt: row.last_seen,
    source: (row.source as SourceKind) ?? 'harvest',
    metrics
  }
}

function rowToProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    name: row.name || '未命名账号',
    avatar: row.avatar,
    uid: row.uid,
    partition: row.partition,
    followerCount: row.follower_count,
    followingCount: row.following_count,
    totalLike: row.total_like,
    signature: row.signature,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastSyncAt: row.last_sync_at,
    loggedIn: false,
    videoCount: row.video_count ?? 0
  }
}

/* ---------------- 账号（profile） ---------------- */

export function listProfiles(): Profile[] {
  const rows = getDb()
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM videos v WHERE v.profile_id = p.id AND v.source <> 'demo') AS video_count
       FROM profiles p ORDER BY p.created_at ASC`
    )
    .all() as unknown as ProfileRow[]
  return rows.map(rowToProfile)
}

export function getProfile(id: string): Profile | null {
  const row = getDb()
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM videos v WHERE v.profile_id = p.id AND v.source <> 'demo') AS video_count
       FROM profiles p WHERE p.id = ?`
    )
    .get(id) as unknown as ProfileRow | undefined
  return row ? rowToProfile(row) : null
}

export function createProfile(id: string, partition: string, name = '我的账号'): Profile {
  const now = Date.now()
  getDb()
    .prepare(
      `INSERT INTO profiles (id, name, avatar, uid, partition, follower_count, following_count, total_like, signature, created_at, updated_at, last_sync_at)
       VALUES (?, ?, '', '', ?, 0, 0, 0, '', ?, ?, 0)
       ON CONFLICT(id) DO NOTHING`
    )
    .run(id, name, partition, now, now)
  return getProfile(id) ?? rowToProfile({
    id,
    name,
    avatar: '',
    uid: '',
    partition,
    follower_count: 0,
    following_count: 0,
    total_like: 0,
    signature: '',
    created_at: now,
    updated_at: now,
    last_sync_at: 0
  })
}

export function removeProfile(id: string): void {
  const db = getDb()
  transaction(() => {
    db.prepare('DELETE FROM curve_shots WHERE video_id IN (SELECT aweme_id FROM videos WHERE profile_id = ?)').run(id)
    db.prepare('DELETE FROM metrics WHERE aweme_id IN (SELECT aweme_id FROM videos WHERE profile_id = ?)').run(id)
    db.prepare('DELETE FROM videos WHERE profile_id = ?').run(id)
    db.prepare('DELETE FROM account_metrics WHERE profile_id = ?').run(id)
    db.prepare('DELETE FROM sync_runs WHERE profile_id = ?').run(id)
    db.prepare('DELETE FROM follower_history WHERE profile_id = ?').run(id)
    db.prepare('DELETE FROM profiles WHERE id = ?').run(id)
  })
}

export function saveAccount(profileId: string, a: AccountInfo): void {
  const db = getDb()
  transaction(() => {
    db
      .prepare(
      `UPDATE profiles SET
         name = CASE WHEN ? <> '' THEN ? ELSE name END,
         avatar = CASE WHEN ? <> '' THEN ? ELSE avatar END,
         uid = CASE WHEN ? <> '' THEN ? ELSE uid END,
         follower_count = CASE WHEN ? > 0 THEN ? ELSE follower_count END,
         following_count = CASE WHEN ? > 0 THEN ? ELSE following_count END,
         total_like = CASE WHEN ? > 0 THEN ? ELSE total_like END,
         signature = CASE WHEN ? <> '' THEN ? ELSE signature END,
         updated_at = ?
       WHERE id = ?`
    )
      .run(
      a.nickname, a.nickname,
      a.avatar, a.avatar,
      a.uid, a.uid,
      a.followerCount, a.followerCount,
      a.followingCount, a.followingCount,
      a.totalLike, a.totalLike,
      a.signature, a.signature,
      a.updatedAt, profileId
      )

    const prev = db
      .prepare('SELECT follower_count FROM follower_history WHERE profile_id = ? ORDER BY id DESC LIMIT 1')
      .get(profileId) as { follower_count: number } | undefined
    if (!prev || prev.follower_count !== a.followerCount) {
      db.prepare('INSERT INTO follower_history (profile_id, at, follower_count) VALUES (?, ?, ?)').run(profileId, a.updatedAt, a.followerCount)
    }
  })
}

export function getAccount(profileId: string): AccountInfo | null {
  const p = getProfile(profileId)
  if (!p || (!p.name && !p.uid && p.followerCount === 0)) return null
  return {
    nickname: p.name,
    avatar: p.avatar,
    uid: p.uid,
    followerCount: p.followerCount,
    followingCount: p.followingCount,
    totalLike: p.totalLike,
    signature: p.signature,
    updatedAt: p.updatedAt
  }
}

export function touchSync(profileId: string, at = Date.now()): void {
  getDb().prepare('UPDATE profiles SET last_sync_at = ? WHERE id = ?').run(at, profileId)
}

/**
 * 保存账号级聚合指标（数据总览 / 粉丝数据）。
 * 每次同步一行不覆盖历史，按天累积就能画出账号曲线的长期走势。
 */
export function saveAccountMetrics(profileId: string, panels: AccountPanels): number {
  const db = getDb()
  const stmt = db.prepare(
    `INSERT INTO account_metrics (profile_id, at, scope, metric_key, metric_label, value, raw, trend_points, series)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  return transaction(() => {
    let n = 0
    for (const [scope, list] of [
      ['overview', panels.overview],
      ['fans', panels.fans],
      ['extra', panels.extra ?? []]
    ] as const) {
      for (const m of list) {
        if (!m.key) continue
        stmt.run(
          profileId,
          panels.at,
          scope,
          m.key,
          m.label,
          m.value,
          m.raw === null || m.raw === undefined ? null : String(m.raw),
          m.trendPoints,
          m.series && m.series.length ? JSON.stringify(m.series) : null
        )
        n += 1
      }
    }
    return n
  })
}

/** 取最近一次同步的聚合指标，按 scope 分组。 */
/**
 * 保存一次平台侧审核扫描。
 * 只存一行：value 放合规分，raw 放整份扫描（含异常明细），trend_points 放总条数。
 * 这样一张表同时装得下"分数"和"证据"，不用再开新表。
 */
export function saveReviewScan(profileId: string, scan: ReviewScan, score: number | null): void {
  getDb()
    .prepare(
      `INSERT INTO account_metrics (profile_id, at, scope, metric_key, metric_label, value, raw, trend_points, series)
       VALUES (?, ?, 'review', 'scan', '平台审核', ?, ?, ?, NULL)`
    )
    .run(profileId, scan.at, score, JSON.stringify(scan), scan.total)
}

/** 取最近一次审核扫描；没有就返回 null。 */
export function latestReviewScan(profileId: string): ReviewScan | null {
  const row = getDb()
    .prepare(
      `SELECT raw FROM account_metrics
       WHERE profile_id = ? AND scope = 'review' AND metric_key = 'scan'
       ORDER BY at DESC, id DESC LIMIT 1`
    )
    .get(profileId) as { raw: string | null } | undefined
  if (!row?.raw) return null
  try {
    const scan = JSON.parse(row.raw) as ReviewScan
    if (!Array.isArray(scan.items)) scan.items = []
    return scan
  } catch {
    return null
  }
}

export function latestAccountMetrics(profileId: string): AccountPanels | null {
  const at = getDb()
    .prepare(
      `SELECT MAX(at) AS at FROM account_metrics
       WHERE profile_id = ? AND scope IN ('overview','fans','extra')`
    )
    .get(profileId) as { at: number | null } | undefined
  if (!at?.at) return null

  const rows = getDb()
    .prepare(
      `SELECT scope, metric_key, metric_label, value, raw, trend_points, series
       FROM account_metrics WHERE profile_id = ? AND at = ?`
    )
    .all(profileId, at.at) as {
    scope: string
    metric_key: string
    metric_label: string
    value: number | null
    raw: string | null
    trend_points: number
    series: string | null
  }[]

  const toMetric = (r: (typeof rows)[number]): AggMetric => {
    let series: AggMetric['series']
    if (r.series) {
      try {
        const parsed = JSON.parse(r.series) as { date: string; count: number | null }[]
        if (Array.isArray(parsed) && parsed.length) series = parsed
      } catch {
        /* 序列损坏就当没有，不影响数值 */
      }
    }
    return {
      key: r.metric_key,
      label: r.metric_label,
      value: r.value,
      raw: r.raw,
      trendPoints: r.trend_points,
      series
    }
  }

  return {
    overview: rows.filter((r) => r.scope === 'overview').map(toMetric),
    fans: rows.filter((r) => r.scope === 'fans').map(toMetric),
    extra: rows.filter((r) => r.scope === 'extra').map(toMetric),
    recentDays: 0,
    at: at.at
  }
}
/* ---------------- 作品与指标 ---------------- */

function latestMetrics(awemeId: string): VideoMetrics | null {
  const row = getDb()
    .prepare('SELECT data FROM metrics WHERE aweme_id = ? ORDER BY captured_at DESC, id DESC LIMIT 1')
    .get(awemeId) as { data: string } | undefined
  if (!row) return null
  try {
    return JSON.parse(row.data) as VideoMetrics
  } catch {
    return null
  }
}

/** 一条作品的指标历史：把每次同步的采样串成时间序列，用来画增长曲线 */
export function metricsHistory(awemeId: string): SamplePoint[] {
  const rows = getDb()
    .prepare('SELECT captured_at, data FROM metrics WHERE aweme_id = ? ORDER BY captured_at ASC')
    .all(awemeId) as { captured_at: number; data: string }[]
  const out: SamplePoint[] = []
  for (const r of rows) {
    try {
      const m = JSON.parse(r.data) as VideoMetrics
      // 同一时刻的重复采样只留最后一个值
      if (out.length && out[out.length - 1].capturedAt === r.captured_at) out.pop()
      out.push({
        capturedAt: r.captured_at,
        playCount: Math.round(Number(m.playCount) || 0),
        likeCount: Math.round(Number(m.likeCount) || 0),
        exit2s: typeof m.exit2s === 'number' ? m.exit2s : null,
        finish5s: typeof m.finish5s === 'number' ? m.finish5s : null,
        finishRate: typeof m.finishRate === 'number' ? m.finishRate : null,
        avgPlaySec: typeof m.avgPlaySec === 'number' ? m.avgPlaySec : null
      })
    } catch {
      /* 坏行跳过 */
    }
  }
  /**
   * 补最后一个点。
   *
   * 首次同步时，播放量在基础列表接口里、留存率在 item_analysis 里，
   * 两步之间可能只落了一条采样；更常见的是先落一条只有播放的、
   * 后落一条带留存率的，时间戳恰好相同而被合并成一条。
   * 结果就是"顶部明明有 14.4%，曲线页的跳出图却是空的"。
   * 这里用作品当前指标回填最后一条缺项，只填"这一条采样自己缺的字段"，
   * 不新增采样点、不改历史——所以它仍然只是一次观测，不会被当成趋势。
   */
  if (out.length) {
    const last = out[out.length - 1]
    const cur = latestMetrics(awemeId)
    if (cur) {
      if (last.exit2s === null && typeof cur.exit2s === 'number') last.exit2s = cur.exit2s
      if (last.finish5s === null && typeof cur.finish5s === 'number') last.finish5s = cur.finish5s
      if (last.finishRate === null && typeof cur.finishRate === 'number') last.finishRate = cur.finishRate
      if (last.avgPlaySec === null && typeof cur.avgPlaySec === 'number') last.avgPlaySec = cur.avgPlaySec
      if (!last.playCount && cur.playCount) last.playCount = Math.round(Number(cur.playCount) || 0)
      if (!last.likeCount && cur.likeCount) last.likeCount = Math.round(Number(cur.likeCount) || 0)
    }
  }
  return out
}

/** 每条作品的采样覆盖：曲线页用它挑一条真正有曲线可看的作品做默认 */
export interface CurveStat {
  samples: number
  /** 有多少次采样带留存率（2 秒跳出非空） */
  rateSamples: number
  /** 播放量最高与最低的差，用来判断面板画出来是不是一条直线 */
  spread: number
}

export function curveStats(profileId: string): Record<string, CurveStat> {
  const rows = getDb()
    .prepare(
      `SELECT m.aweme_id AS id,
              COUNT(*) AS samples,
              SUM(CASE WHEN json_extract(m.data, '$.exit2s') IS NOT NULL THEN 1 ELSE 0 END) AS rate_samples,
              MAX(CAST(json_extract(m.data, '$.playCount') AS INTEGER)) -
              MIN(CAST(json_extract(m.data, '$.playCount') AS INTEGER)) AS spread
       FROM metrics m JOIN videos v ON v.aweme_id = m.aweme_id
       WHERE v.profile_id = ?
       GROUP BY m.aweme_id`
    )
    .all(profileId) as unknown as { id: string; samples: number; rate_samples: number; spread: number | null }[]
  const out: Record<string, CurveStat> = {}
  for (const r of rows) {
    out[r.id] = {
      samples: Number(r.samples) || 0,
      rateSamples: Number(r.rate_samples) || 0,
      spread: Math.max(0, Number(r.spread) || 0)
    }
  }
  return out
}

function mergeMetrics(prev: VideoMetrics | null, next: VideoMetrics): VideoMetrics {
  if (!prev) return next
  const out: VideoMetrics = { ...next }
  for (const key of CUMULATIVE) {
    out[key] = Math.max(Number(next[key]) || 0, Number(prev[key]) || 0)
  }
  const inherit = <K extends keyof VideoMetrics>(key: K): void => {
    if (next[key] === null || next[key] === undefined) out[key] = prev[key]
  }
  for (const key of RATE_KEYS) inherit(key)
  if (next.avgPlaySec === null) out.avgPlaySec = prev.avgPlaySec
  if (!next.durationSec) out.durationSec = prev.durationSec
  if (!next.retention) out.retention = prev.retention
  return out
}

export function saveVideos(videos: Video[], source: SourceKind, profileId: string): number {
  const now = Date.now()
  const upsert = getDb().prepare(
    `INSERT INTO videos (aweme_id, profile_id, title, desc_text, cover, tags, publish_at, duration_sec, source, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(aweme_id) DO UPDATE SET
       profile_id = excluded.profile_id,
       title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE videos.title END,
       desc_text = CASE WHEN excluded.desc_text <> '' THEN excluded.desc_text ELSE videos.desc_text END,
       cover = CASE WHEN excluded.cover <> '' THEN excluded.cover ELSE videos.cover END,
       tags = CASE WHEN excluded.tags <> '[]' THEN excluded.tags ELSE videos.tags END,
       publish_at = CASE WHEN excluded.publish_at > 0 THEN excluded.publish_at ELSE videos.publish_at END,
       duration_sec = CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE videos.duration_sec END,
       last_seen = excluded.last_seen`
  )
  const insertMetric = getDb().prepare('INSERT INTO metrics (aweme_id, captured_at, data) VALUES (?, ?, ?)')

  let saved = 0
  getDb().exec('BEGIN')
  try {
    for (const v of videos) {
      const duration = v.metrics.durationSec || 0
      upsert.run(
        v.awemeId,
        profileId,
        v.title ?? '',
        v.desc ?? '',
        v.cover ?? '',
        JSON.stringify(v.tags ?? []),
        v.publishAt || now,
        duration,
        source,
        now,
        now
      )
      const merged = mergeMetrics(latestMetrics(v.awemeId), { ...v.metrics, durationSec: duration })
      insertMetric.run(v.awemeId, now, JSON.stringify(merged))
      saved += 1
    }
    getDb().exec('COMMIT')
  } catch (err) {
    getDb().exec('ROLLBACK')
    throw err
  }
  return saved
}

export function listVideos(profileId: string, limit = 400): Video[] {
  const rows = getDb()
    .prepare(
      `SELECT v.*, m.data FROM videos v
       LEFT JOIN metrics m ON m.id = (
         SELECT id FROM metrics WHERE aweme_id = v.aweme_id ORDER BY captured_at DESC, id DESC LIMIT 1
       )
       WHERE v.profile_id = ?
       ORDER BY v.publish_at DESC LIMIT ?`
    )
    .all(profileId, limit) as unknown as VideoRow[]
  return rows.map(rowToVideo)
}

export function getVideo(profileId: string, awemeId: string): Video | null {
  const row = getDb()
    .prepare(
      `SELECT v.*, m.data FROM videos v
       LEFT JOIN metrics m ON m.id = (
         SELECT id FROM metrics WHERE aweme_id = v.aweme_id ORDER BY captured_at DESC, id DESC LIMIT 1
       )
       WHERE v.profile_id = ? AND v.aweme_id = ?`
    )
    .get(profileId, awemeId) as unknown as VideoRow | undefined
  return row ? rowToVideo(row) : null
}

export function countVideos(profileId: string): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS c FROM videos WHERE profile_id = ? AND source <> 'demo'")
    .get(profileId) as { c: number }
  return row?.c ?? 0
}

/**
 * 清掉不属于本次抓取结果的历史作品。
 *
 * 只在「这次确实抓全了」时调用（调用方用 totalHint 判断）：
 * 早期版本会把创作者学院的课程、推荐流里的别人的视频混进作品表，
 * 那些脏数据的 aweme_id 永远不会再出现在 work_list 里，正好被这一步扫掉。
 *
 * 返回删除条数。
 */
export function pruneVideos(profileId: string, keepAwemeIds: string[]): number {
  const keep = new Set(keepAwemeIds)
  const rows = getDb()
    .prepare("SELECT aweme_id FROM videos WHERE profile_id = ? AND source <> 'demo'")
    .all(profileId) as { aweme_id: string }[]
  const drop = rows.map((r) => r.aweme_id).filter((id) => !keep.has(id))
  if (!drop.length) return 0

  const db = getDb()
  const delShots = db.prepare('DELETE FROM curve_shots WHERE video_id = ?')
  const delMetrics = db.prepare('DELETE FROM metrics WHERE aweme_id = ?')
  const delVideo = db.prepare('DELETE FROM videos WHERE profile_id = ? AND aweme_id = ?')
  transaction(() => {
    for (const id of drop) {
      delShots.run(id)
      delMetrics.run(id)
      delVideo.run(profileId, id)
    }
  })
  return drop.length
}

export function hasRealData(profileId: string): boolean {
  return countVideos(profileId) > 0
}

export function totalVideoCount(): number {
  const row = getDb().prepare('SELECT COUNT(*) AS c FROM videos').get() as { c: number }
  return row?.c ?? 0
}

/* ---------------- 同步记录 ---------------- */

export function startRun(profileId: string): number {
  const res = getDb()
    .prepare("INSERT INTO sync_runs (profile_id, started_at, status) VALUES (?, ?, 'running')")
    .run(profileId, Date.now())
  return Number(res.lastInsertRowid)
}

export function finishRun(id: number, status: SyncRun['status'], found: number, captures: number, message: string): void {
  getDb()
    .prepare('UPDATE sync_runs SET finished_at = ?, status = ?, videos_found = ?, captures = ?, message = ? WHERE id = ?')
    .run(Date.now(), status, found, captures, message, id)
}

export function listRuns(profileId: string, limit = 8): SyncRun[] {
  const rows = getDb()
    .prepare('SELECT * FROM sync_runs WHERE profile_id = ? ORDER BY id DESC LIMIT ?')
    .all(profileId, limit) as unknown as {
    id: number
    started_at: number
    finished_at: number | null
    status: string
    videos_found: number
    captures: number
    message: string
  }[]
  return rows.map((r) => ({
    id: r.id,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    status: r.status as SyncRun['status'],
    videosFound: r.videos_found,
    captures: r.captures,
    message: r.message
  }))
}

/* ---------------- 原始接口与粉丝历史 ---------------- */

export function saveCaptures(caps: HarvestCapture[]): void {
  if (!caps.length) return
  try {
    const stmt = getDb().prepare('INSERT INTO raw_captures (url, at, status, body) VALUES (?, ?, ?, ?)')
    // 数据库只保留最近 120 条原始响应，避免一次同步把整批历史响应重复写入 WAL。
    transaction(() => {
      for (const c of caps.slice(-120)) stmt.run(c.url, c.at, c.status, c.body.slice(0, 400_000))
    })
  } catch (err) {
    appendLog(`原始接口响应保存失败: ${err instanceof Error ? err.message : String(err)}`)
  }
  pruneRawCaptures()
}

export function listCaptures(limit = 40): { url: string; at: number; status: number; size: number; preview: string }[] {
  const rows = getDb()
    .prepare('SELECT url, at, status, body FROM raw_captures ORDER BY id DESC LIMIT ?')
    .all(limit) as unknown as { url: string; at: number; status: number; body: string }[]
  return rows.map((r) => ({
    url: r.url,
    at: r.at,
    status: r.status,
    size: r.body.length,
    preview: r.body.slice(0, 240)
  }))
}

/* ---------------- 月度评分：手工补录 ---------------- */

export function getManualScores(profileId: string, period: string): Record<string, number> {
  const rows = getDb()
    .prepare('SELECT key, value FROM score_manual WHERE profile_id = ? AND period = ?')
    .all(profileId, period) as unknown as { key: string; value: number }[]
  const out: Record<string, number> = {}
  for (const r of rows) out[r.key] = r.value
  return out
}

export function setManualScore(
  profileId: string,
  period: string,
  key: string,
  value: number | null
): void {
  if (value === null || !Number.isFinite(value)) {
    getDb()
      .prepare('DELETE FROM score_manual WHERE profile_id = ? AND period = ? AND key = ?')
      .run(profileId, period, key)
    return
  }
  getDb()
    .prepare(
      `INSERT INTO score_manual (profile_id, period, key, value, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(profile_id, period, key)
       DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(profileId, period, key, value, Date.now())
}

export function followerHistorySince(profileId: string, ts: number): { at: number; count: number }[] {
  const rows = getDb()
    .prepare('SELECT at, follower_count FROM follower_history WHERE profile_id = ? AND at >= ? ORDER BY at ASC')
    .all(profileId, ts) as unknown as { at: number; follower_count: number }[]
  return rows.map((r) => ({ at: r.at, count: r.follower_count }))
}

export function clearProfileData(profileId: string): void {
  const db = getDb()
  transaction(() => {
    db.prepare('DELETE FROM curve_shots WHERE video_id IN (SELECT aweme_id FROM videos WHERE profile_id = ?)').run(profileId)
    db.prepare('DELETE FROM metrics WHERE aweme_id IN (SELECT aweme_id FROM videos WHERE profile_id = ?)').run(profileId)
    db.prepare('DELETE FROM videos WHERE profile_id = ?').run(profileId)
    db.prepare('DELETE FROM account_metrics WHERE profile_id = ?').run(profileId)
    db.prepare('DELETE FROM sync_runs WHERE profile_id = ?').run(profileId)
    db.prepare('DELETE FROM follower_history WHERE profile_id = ?').run(profileId)
    db.prepare('DELETE FROM score_manual WHERE profile_id = ?').run(profileId)
    db.prepare(
      `UPDATE profiles SET follower_count = 0, following_count = 0, total_like = 0, last_sync_at = 0 WHERE id = ?`
    ).run(profileId)
  })
}
