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

function atomicWrite(file: string, data: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  fs.writeFileSync(tmp, data, 'utf8')
  fs.renameSync(tmp, file)
}

export function loadSettings(): Settings {
  if (cached) return cached
  const raw = readJson<Partial<Settings>>(settingsPath(), {})
  cached = {
    ...DEFAULT_SETTINGS,
    ...raw,
    // 更新源是构建常量：老配置里的地址不能覆盖它，否则发版后老用户会失联
    updateFeed: UPDATE_FEED_DEFAULT,
    ai: { ...DEFAULT_SETTINGS.ai, ...(raw.ai ?? {}) }
  }
  if (!cached.apiToken) {
    cached.apiToken = crypto.randomBytes(16).toString('hex')
    persist(cached)
  } else if (raw.updateFeed && raw.updateFeed !== UPDATE_FEED_DEFAULT) {
    // 把旧地址就地纠正，避免设置文件里留着会误导人的历史值
    persist(cached)
  }
  return cached
}

function persist(s: Settings): void {
  atomicWrite(settingsPath(), JSON.stringify(s, null, 2))
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next: Settings = {
    ...loadSettings(),
    ...patch,
    updateFeed: UPDATE_FEED_DEFAULT,
    ai: { ...loadSettings().ai, ...(patch.ai ?? {}) }
  }
  if (!next.apiToken) next.apiToken = crypto.randomBytes(16).toString('hex')
  cached = next
  persist(next)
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
