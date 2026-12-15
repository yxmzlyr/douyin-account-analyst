import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { safeStorage } from 'electron'
import type { ComplianceRule, FieldMapEntry, Settings } from '@shared/types'
import { DEFAULT_FIELD_MAP, DEFAULT_SETTINGS, UPDATE_FEED_DEFAULT, fieldMapPath, rulesPath, settingsPath, userDataFile } from './config'

let cached: Settings | null = null

function readJson<T>(file: string, fallback: T): T {
  try {
    if (!fs.existsSync(file)) return fallback
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function atomicWrite(file: string, data: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  let fd: number | undefined
  try {
    fd = fs.openSync(tmp, 'wx')
    fs.writeFileSync(fd, data)
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = undefined
    fs.renameSync(tmp, file)
  } catch (err) {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd)
      } catch {
        /* 保留原始写入错误 */
      }
    }
    try {
      fs.unlinkSync(tmp)
    } catch {
      /* 清理临时文件失败不应覆盖原始错误 */
    }
    throw err
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function boundedString(value: unknown, fallback: string, max: number): string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value.trim() : fallback
}

function normalizeSettings(value: unknown): Settings {
  const raw = asRecord(value)
  const ai = asRecord(raw.ai)
  const interval = Number(raw.syncIntervalHours)
  const depth = Number(raw.captureDepth)
  const port = Number(raw.apiPort)
  const track = raw.track === 'general' || raw.track === 'printing3d' ? raw.track : DEFAULT_SETTINGS.track
  let baseUrl = DEFAULT_SETTINGS.ai.baseUrl
  if (typeof ai.baseUrl === 'string' && ai.baseUrl.length <= 500) {
    try {
      const parsed = new URL(ai.baseUrl.trim())
      const localHttp = parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
      if ((parsed.protocol === 'https:' || localHttp) && !parsed.username && !parsed.password) {
        baseUrl = ai.baseUrl.trim().replace(/\/+$/, '')
      }
    } catch {
      /* 非法地址回退到安全默认值 */
    }
  }
  const apiToken = boundedString(raw.apiToken, '', 128)
  return {
    ...DEFAULT_SETTINGS,
    autoCheckUpdate: typeof raw.autoCheckUpdate === 'boolean' ? raw.autoCheckUpdate : DEFAULT_SETTINGS.autoCheckUpdate,
    autoSyncOnLaunch: typeof raw.autoSyncOnLaunch === 'boolean' ? raw.autoSyncOnLaunch : DEFAULT_SETTINGS.autoSyncOnLaunch,
    syncIntervalHours: [2, 6, 12, 24].includes(interval) ? interval : DEFAULT_SETTINGS.syncIntervalHours,
    demoMode: typeof raw.demoMode === 'boolean' ? raw.demoMode : DEFAULT_SETTINGS.demoMode,
    apiPort: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_SETTINGS.apiPort,
    apiToken: /^[a-f0-9]{32,128}$/i.test(apiToken) ? apiToken : '',
    ai: {
      enabled: typeof ai.enabled === 'boolean' ? ai.enabled : DEFAULT_SETTINGS.ai.enabled,
      baseUrl,
      model: boundedString(ai.model, DEFAULT_SETTINGS.ai.model, 120),
      visionModel: boundedString(ai.visionModel, DEFAULT_SETTINGS.ai.visionModel, 120),
      hasKey: typeof ai.hasKey === 'boolean' ? ai.hasKey : DEFAULT_SETTINGS.ai.hasKey
    },
    lastSyncAt: Number.isFinite(Number(raw.lastSyncAt)) && Number(raw.lastSyncAt) >= 0 ? Number(raw.lastSyncAt) : 0,
    lastUpdateCheck: Number.isFinite(Number(raw.lastUpdateCheck)) && Number(raw.lastUpdateCheck) >= 0 ? Number(raw.lastUpdateCheck) : 0,
    captureDepth: Number.isInteger(depth) && depth >= 1 && depth <= 200 ? depth : DEFAULT_SETTINGS.captureDepth,
    activeProfileId: boundedString(raw.activeProfileId, DEFAULT_SETTINGS.activeProfileId, 96),
    track
  }
}

export function loadSettings(): Settings {
  if (cached) return cached
  const raw = readJson<unknown>(settingsPath(), {})
  const next = normalizeSettings(raw)
  // 更新源固定在构建配置中，配置文件中的历史地址不能覆盖它。
  next.updateFeed = UPDATE_FEED_DEFAULT
  if (!next.apiToken) next.apiToken = crypto.randomBytes(16).toString('hex')
  if (!fs.existsSync(settingsPath()) || JSON.stringify(raw) !== JSON.stringify(next)) persist(next)
  cached = next
  return next
}

function persist(s: Settings): void {
  atomicWrite(settingsPath(), JSON.stringify(s, null, 2))
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const current = loadSettings()
  const next = normalizeSettings({ ...current, ...patch, ai: { ...current.ai, ...(patch.ai ?? {}) } })
  next.updateFeed = UPDATE_FEED_DEFAULT
  if (!next.apiToken) next.apiToken = crypto.randomBytes(16).toString('hex')
  persist(next)
  cached = next
  return next
}

/** AI Key 使用系统 DPAPI 加密落盘，不以明文写入 settings.json */
export function setAiKey(plain: string): void {
  const file = userDataFile('ai-key.bin')
  try {
    if (!plain) {
      if (fs.existsSync(file)) fs.unlinkSync(file)
      saveSettings({ ai: { ...loadSettings().ai, hasKey: false } })
      return
    }
    const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(plain) : Buffer.from(plain, 'utf8')
    fs.writeFileSync(file, buf)
    saveSettings({ ai: { ...loadSettings().ai, hasKey: true } })
  } catch {
    saveSettings({ ai: { ...loadSettings().ai, hasKey: false } })
  }
}

export function getAiKey(): string {
  const file = userDataFile('ai-key.bin')
  try {
    if (!fs.existsSync(file)) return ''
    const buf = fs.readFileSync(file)
    return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8')
  } catch {
    return ''
  }
}

export function loadFieldMap(): FieldMapEntry[] {
  const extra = readJson<FieldMapEntry[]>(fieldMapPath(), [])
  const map = new Map(DEFAULT_FIELD_MAP.map((e) => [e.metric, [...e.keys]]))
  for (const entry of extra) {
    if (!entry?.metric || !Array.isArray(entry.keys)) continue
    map.set(entry.metric, [...(map.get(entry.metric) ?? []), ...entry.keys])
  }
  return [...map.entries()].map(([metric, keys]) => ({ metric, keys }))
}

/** 外置规则包：userData/rules.json，随更新源一起下发，不改代码即可扩充规则 */
export function loadExtraRules(): ComplianceRule[] {
  const raw = readJson<ComplianceRule[]>(rulesPath(), [])
  return raw.filter((r) => r && r.id && Array.isArray(r.patterns) && r.patterns.every((p) => typeof p === 'string'))
}

export function appendLog(line: string): void {
  try {
    fs.appendFileSync(userDataFile('app.log'), `[${new Date().toISOString()}] ${line}\n`)
  } catch {
    /* 日志失败不影响主流程 */
  }
}
