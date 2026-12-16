import { DatabaseSync } from 'node:sqlite'
import { dbPath } from './config'

let db: DatabaseSync | null = null

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  uid TEXT NOT NULL DEFAULT '',
  partition TEXT NOT NULL DEFAULT '',
  follower_count INTEGER NOT NULL DEFAULT 0,
  following_count INTEGER NOT NULL DEFAULT 0,
  total_like INTEGER NOT NULL DEFAULT 0,
  signature TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  last_sync_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS videos (
  aweme_id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL DEFAULT 'main',
  title TEXT NOT NULL DEFAULT '',
  desc_text TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  publish_at INTEGER NOT NULL DEFAULT 0,
  duration_sec REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'harvest',
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_videos_publish ON videos(publish_at DESC);

CREATE TABLE IF NOT EXISTS metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  aweme_id TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_metrics_aweme ON metrics(aweme_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS sync_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL DEFAULT 'main',
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  status TEXT NOT NULL DEFAULT 'running',
  videos_found INTEGER NOT NULL DEFAULT 0,
  captures INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS raw_captures (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  url TEXT NOT NULL,
  at INTEGER NOT NULL,
  status INTEGER NOT NULL DEFAULT 0,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_raw_at ON raw_captures(at DESC);

CREATE TABLE IF NOT EXISTS follower_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL DEFAULT 'main',
  at INTEGER NOT NULL,
  follower_count INTEGER NOT NULL
);

-- 后台截图读出来的逐秒留存。与 metrics 分开存：
-- 它是"读图"证据，不是接口数据，混表会让下游分不清哪个数是后台给的。
CREATE TABLE IF NOT EXISTS curve_shots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  video_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'retention',
  captured_at INTEGER NOT NULL,
  image_hash TEXT NOT NULL,
  points TEXT NOT NULL,
  duration_sec REAL,
  confidence REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  repairs TEXT NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS idx_shots_video ON curve_shots(video_id, captured_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_shots_hash ON curve_shots(video_id, image_hash);

-- 账号级聚合指标：来自「数据总览 / 粉丝数据」接口，一行一项。
-- 与 metrics 分开存：metrics 是"每条作品"的，这里是"整个账号"的。
CREATE TABLE IF NOT EXISTS account_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id TEXT NOT NULL DEFAULT 'main',
  at INTEGER NOT NULL,
  scope TEXT NOT NULL DEFAULT 'overview',
  metric_key TEXT NOT NULL,
  metric_label TEXT NOT NULL DEFAULT '',
  value REAL,
  raw TEXT,
  trend_points INTEGER NOT NULL DEFAULT 0,
  series TEXT
);
CREATE INDEX IF NOT EXISTS idx_acct_metrics ON account_metrics(profile_id, at DESC);

-- 月度评分的手工补录值：平台面板里拿不到的项（铁粉流量占比、同城粉丝占比、差评率等）
-- 按 profile + 月份（YYYY-MM）存，同一个月改一次覆盖一次。
CREATE TABLE IF NOT EXISTS score_manual (
  profile_id TEXT NOT NULL DEFAULT 'main',
  period TEXT NOT NULL,
  key TEXT NOT NULL,
  value REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (profile_id, period, key)
);
`

function hasColumn(database: DatabaseSync, table: string, column: string): boolean {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as unknown as { name: string }[]
  return rows.some((r) => r.name === column)
}

/** v0.1 → v0.2：单账号升级为多账号。旧数据归到 main，登录分区沿用，不丢登录态 */
function migrate(database: DatabaseSync): void {
  if (!hasColumn(database, 'videos', 'profile_id')) {
    database.exec("ALTER TABLE videos ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'main'")
  }
  if (!hasColumn(database, 'sync_runs', 'profile_id')) {
    database.exec("ALTER TABLE sync_runs ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'main'")
  }
  if (!hasColumn(database, 'follower_history', 'profile_id')) {
    database.exec("ALTER TABLE follower_history ADD COLUMN profile_id TEXT NOT NULL DEFAULT 'main'")
  }
  // 首页总览 v2 带逐日序列：没有这列就补上，老库里的历史行 series 为空，不影响回读
  if (!hasColumn(database, 'account_metrics', 'series')) {
    database.exec('ALTER TABLE account_metrics ADD COLUMN series TEXT')
  }

  const count = database.prepare('SELECT COUNT(*) AS c FROM profiles').get() as { c: number }
  if (count.c > 0) return

  let legacy:
    | {
        nickname: string
        avatar: string
        uid: string
        follower_count: number
        following_count: number
        total_like: number
        signature: string
        updated_at: number
      }
    | undefined
  try {
    // v0.1 的单账号表；全新安装不存在，取不到就走默认值
    legacy = database.prepare('SELECT * FROM account WHERE id = 1').get() as typeof legacy
  } catch {
    legacy = undefined
  }

  const now = Date.now()
  database
    .prepare(
      `INSERT INTO profiles (id, name, avatar, uid, partition, follower_count, following_count, total_like, signature, created_at, updated_at, last_sync_at)
       VALUES ('main', ?, ?, ?, 'persist:douyin', ?, ?, ?, ?, ?, ?, 0)`
    )
    .run(
      legacy?.nickname || '我的账号',
      legacy?.avatar ?? '',
      legacy?.uid ?? '',
      legacy?.follower_count ?? 0,
      legacy?.following_count ?? 0,
      legacy?.total_like ?? 0,
      legacy?.signature ?? '',
      now,
      legacy?.updated_at ?? now
    )
}

export function initDb(): void {
  const opened = new DatabaseSync(dbPath())
  db = opened
  try {
    opened.exec('PRAGMA busy_timeout = 5000;')
    opened.exec('PRAGMA journal_mode = WAL;')
    opened.exec('PRAGMA synchronous = FULL;')
    opened.exec('BEGIN IMMEDIATE')
    try {
      opened.exec(SCHEMA)
      migrate(opened)
      // 上次被强杀/断电留下的"运行中"记录，收尾成中断，避免界面上永远转圈
      opened.prepare("UPDATE sync_runs SET status = 'failed', finished_at = ?, message = '上次同步被中断' WHERE status = 'running'").run(
        Date.now()
      )
      opened.exec('COMMIT')
    } catch (err) {
      try {
        opened.exec('ROLLBACK')
      } catch {
        /* 保留迁移原始异常 */
      }
      throw err
    }
  } catch (err) {
    db = null
    try {
      opened.close()
    } catch {
      /* 保留初始化原始异常 */
    }
    throw err
  }
}

export function getDb(): DatabaseSync {
  if (!db) throw new Error('数据库未初始化')
  return db
}

export function closeDb(): void {
  try {
    db?.close()
  } catch {
    /* 忽略关闭异常 */
  }
  db = null
}

export function pruneRawCaptures(keep = 120): void {
  try {
    getDb()
      .prepare('DELETE FROM raw_captures WHERE id NOT IN (SELECT id FROM raw_captures ORDER BY id DESC LIMIT ?)')
      .run(keep)
  } catch {
    /* 清理失败可忽略 */
  }
}
