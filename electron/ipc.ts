import { app, BrowserWindow, ipcMain, shell } from 'electron'
import type { DeepCheckRequest, Profile, Settings, ShotParseRequest } from '@shared/types'
import { checkText } from '@shared/rules/engine'
import { activeProfile, getBundle, getTitleWords, getVideoCurves, getVideoDetail, invalidateCache } from './service'
import {
  clearProfileData,
  countVideos,
  createProfile,
  latestAccountMetrics,
  listCaptures,
  listProfiles,
  listRuns,
  removeProfile
} from './repo'
import { appendLog, loadExtraRules, loadSettings, saveSettings, setAiKey } from './store'
import { clearLogin, hasLogin, openLoginWindow } from './douyin/session'
import { openCaptureWindow, runSync } from './douyin/sync'
import { exportWorkbook } from './export'
import { deepCheck } from './ai'
import { deleteShot, parseCurveShot } from './vision'
import { checkForUpdates, getUpdateStatus, installUpdate } from './updater'
import { DEFAULT_PROFILE_ID, dbPath, logPath, partitionFor, userDataFile } from './config'

const ALLOWED_SETTINGS: (keyof Settings)[] = [
  'autoCheckUpdate',
  'autoSyncOnLaunch',
  'syncIntervalHours',
  'demoMode',
  'captureDepth',
  'track',
  'ai'
]

async function profilesWithState(): Promise<Profile[]> {
  const list = listProfiles()
  return Promise.all(
    list.map(async (p) => ({ ...p, loggedIn: await hasLogin(p), videoCount: countVideos(p.id) }))
  )
}

export function registerIpc(): void {
  ipcMain.handle('app:bundle', () => getBundle())

  ipcMain.handle('app:meta', async () => {
    const settings = loadSettings()
    const profile = activeProfile()
    return {
      version: app.getVersion(),
      activeProfileId: profile.id,
      profiles: await profilesWithState(),
      dataDir: app.getPath('userData'),
      dbPath: dbPath(),
      logPath: logPath(),
      apiPort: settings.apiPort,
      apiToken: settings.apiToken,
      updateFeed: settings.updateFeed,
      isPackaged: app.isPackaged,
      loggedIn: await hasLogin(profile),
      settings,
      update: getUpdateStatus()
    }
  })

  ipcMain.handle('video:detail', (_e, id: string) => getVideoDetail(activeProfile().id, String(id)))
  ipcMain.handle('video:curves', (_e, id: string) => getVideoCurves(activeProfile().id, String(id)))

  // 读图取数：后台截图 → 曲线点。图片只在内存里过一遍，不落盘
  ipcMain.handle('curve:read-shot', async (_e, req: ShotParseRequest) => {
    const kind = (['retention', 'play', 'exit2s', 'finish5s'] as const).includes(req?.kind)
      ? req.kind
      : 'retention'
    return parseCurveShot({
      dataUrl: String(req?.dataUrl ?? ''),
      videoId: String(req?.videoId ?? ''),
      kind,
      durationSec: typeof req?.durationSec === 'number' ? req.durationSec : null
    })
  })
  ipcMain.handle('curve:delete-shot', (_e, id: number) => ({ ok: deleteShot(Number(id) || 0) }))

  // 开源工具融合：标题用词分析（segmentit 分词）+ Excel 导出（exceljs）
  ipcMain.handle('analysis:title-words', () => getTitleWords())
  ipcMain.handle('export:excel', () => exportWorkbook())

  ipcMain.handle('settings:save', (_e, patch: Partial<Settings>) => {
    const safe: Partial<Settings> = {}
    for (const key of ALLOWED_SETTINGS) {
      if (patch[key] !== undefined) (safe as Record<string, unknown>)[key as string] = patch[key]
    }
    const next = saveSettings(safe)
    invalidateCache()
    return next
  })

  ipcMain.handle('ai:set-key', (_e, key: string) => {
    setAiKey(String(key ?? ''))
    return { hasKey: loadSettings().ai.hasKey }
  })

  ipcMain.handle('auth:status', async () => ({ loggedIn: await hasLogin(activeProfile()) }))

  ipcMain.handle('auth:login', async () => {
    const profile = activeProfile()
    const res = await openLoginWindow(profile)
    if (res.ok) {
      invalidateCache()
      // 登录后立刻拉一次，昵称与粉丝数才有值
      try {
        await runSync(profile)
      } catch {
        /* 登录成功但取数失败，交给用户手动同步 */
      }
      invalidateCache()
    }
    return res
  })

  ipcMain.handle('auth:logout', async () => {
    await clearLogin(activeProfile())
    return { ok: true }
  })

  ipcMain.handle('profiles:list', () => profilesWithState())

  ipcMain.handle('profiles:add', async () => {
    const id = `p${Date.now().toString(36)}`
    const count = listProfiles().length + 1
    const profile = createProfile(id, partitionFor(id), `账号 ${count}`)
    const res = await openLoginWindow(profile)
    if (!res.ok) {
      removeProfile(id)
      return { ok: false, reason: res.reason || '未完成登录', profiles: await profilesWithState() }
    }
    saveSettings({ activeProfileId: id })
    invalidateCache()
    // 登录成功后顺手同步一次，把昵称、粉丝数、作品填上
    let videos = 0
    try {
      const sync = await runSync(profile)
      videos = sync.summary.recognizedVideos
    } catch (err) {
      appendLog(`新增账号首次同步失败: ${err instanceof Error ? err.message : String(err)}`)
    }
    invalidateCache()
    return { ok: true, profileId: id, videos, profiles: await profilesWithState() }
  })

  ipcMain.handle('profiles:switch', async (_e, id: string) => {
    const target = listProfiles().find((p) => p.id === id)
    if (!target) return { ok: false, message: '账号不存在' }
    saveSettings({ activeProfileId: target.id })
    invalidateCache()
    return { ok: true, profile: target, bundle: getBundle(true) }
  })

  ipcMain.handle('profiles:remove', async (_e, id: string) => {
    const profiles = listProfiles()
    if (profiles.length <= 1) return { ok: false, message: '至少保留一个账号' }
    const target = profiles.find((p) => p.id === id)
    if (!target) return { ok: false, message: '账号不存在' }
    await clearLogin(target).catch(() => undefined)
    removeProfile(id)
    if (loadSettings().activeProfileId === id) {
      saveSettings({ activeProfileId: profiles.find((p) => p.id !== id)?.id ?? DEFAULT_PROFILE_ID })
    }
    invalidateCache()
    return { ok: true, profiles: await profilesWithState() }
  })

  ipcMain.handle('sync:run', async (event) => {
    const profile = activeProfile()
    try {
      const res = await runSync(profile, (stage, detail) => {
        if (!event.sender.isDestroyed()) event.sender.send('sync:stage', { stage, detail })
      })
      invalidateCache()
      return { ok: true, summary: res.summary, panels: res.panels }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      const message =
        raw === 'LOGIN_EXPIRED'
          ? '登录已失效，请重新扫码登录'
          : raw === 'NEED_LOGIN'
            ? '还没有登录，请先扫码登录'
            : raw
      return { ok: false, message }
    }
  })

  ipcMain.handle('account:panels', () => latestAccountMetrics(activeProfile().id))

  ipcMain.handle('capture:open', (event) => {
    const win = openCaptureWindow(activeProfile(), (payload) => {
      if (!event.sender.isDestroyed()) event.sender.send('capture:event', payload)
    })
    return { ok: true, id: win.id }
  })

  ipcMain.handle('compliance:text', (_e, text: string) =>
    checkText(String(text ?? ''), loadExtraRules(), loadSettings().track)
  )

  ipcMain.handle('ai:deep', async (_e, req: DeepCheckRequest) => {
    const texts = Array.isArray(req?.texts) ? req.texts.slice(0, 12) : []
    return deepCheck(texts)
  })

  ipcMain.handle('diag:captures', () => listCaptures(40))
  ipcMain.handle('diag:runs', () => listRuns(activeProfile().id, 8))

  ipcMain.handle('update:check', () => checkForUpdates(true))
  ipcMain.handle('update:status', () => getUpdateStatus())
  ipcMain.handle('update:install', () => {
    installUpdate()
    return { ok: true }
  })

  ipcMain.handle('data:clear', () => {
    const profile = activeProfile()
    clearProfileData(profile.id)
    invalidateCache()
    return { ok: true, videos: countVideos(profile.id) }
  })

  ipcMain.handle('shell:open', (_e, target: string) => {
    const t = String(target)
    if (/^https:\/\//.test(t)) void shell.openExternal(t)
    else void shell.openPath(t)
    return { ok: true }
  })

  ipcMain.handle('diag:reveal', (_e, which: 'data' | 'log') => {
    const target = which === 'log' ? logPath() : userDataFile()
    void shell.showItemInFolder(target)
    return { ok: true }
  })

  // ---------- 自绘标题栏：窗口控制 ----------
  ipcMain.handle('window:minimize', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.minimize()
    return { ok: true }
  })

  ipcMain.handle('window:toggle-max', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return { ok: false, maximized: false }
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return { ok: true, maximized: win.isMaximized() }
  })

  ipcMain.handle('window:close', (e) => {
    BrowserWindow.fromWebContents(e.sender)?.close()
    return { ok: true }
  })

  ipcMain.handle('window:is-max', (e) => Boolean(BrowserWindow.fromWebContents(e.sender)?.isMaximized()))

  // 主题切换时同步窗口底色，避免拉伸窗口时四周先露出另一套主题的颜色
  ipcMain.handle('window:bg', (e, color: string) => {
    BrowserWindow.fromWebContents(e.sender)?.setBackgroundColor(String(color))
    return { ok: true }
  })

  process.on('unhandledRejection', (reason) => {
    appendLog(`未捕获的异步异常: ${String(reason)}`)
  })
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}
