import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { appendLog, loadSettings, saveSettings } from './store'

/** 把 electron-updater 的日志收进本地文件，不要在控制台刷整段 HTTP 头 */
const fileLogger = {
  info: (m?: unknown) => appendLog(`[update] ${String(m ?? '')}`),
  warn: (m?: unknown) => appendLog(`[update:warn] ${String(m ?? '')}`),
  error: (m?: unknown) => appendLog(`[update:error] ${String(m ?? '')}`),
  debug: () => undefined
}

export type UpdateStatus =
  | 'dev'
  | 'idle'
  | 'checking'
  | 'available'
  | 'none'
  | 'downloading'
  | 'downloaded'
  | 'error'

let last: { status: UpdateStatus; message: string; percent?: number; version?: string } = {
  status: 'idle',
  message: '尚未检查'
}

function broadcast(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('update:status', last)
  }
}

/**
 * 更新源还没发首个版本时是 404，这不算故障：
 * 归到 none（不弹红条），只在用户主动检查时给一句人话。
 */
function friendly(raw: string): { status: UpdateStatus; message: string } {
  if (/404|Cannot find|latest\.yml|ENOTFOUND|ETIMEDOUT/i.test(raw)) {
    return { status: 'none', message: '当前为本地版本，更新源还没有发布首个版本' }
  }
  return { status: 'error', message: `检查更新失败：${raw.slice(0, 120)}` }
}

function set(status: UpdateStatus, message: string, extra?: { percent?: number; version?: string }): void {
  last = { status, message, ...extra }
  broadcast()
}

export function getUpdateStatus() {
  return last
}

export function initUpdater(): void {
  if (!app.isPackaged) {
    last = { status: 'dev', message: '开发模式不检查更新' }
    return
  }
  const settings = loadSettings()
  try {
    autoUpdater.logger = fileLogger
    autoUpdater.setFeedURL({ provider: 'generic', url: settings.updateFeed })
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
  } catch (err) {
    appendLog(`更新源配置失败: ${String(err)}`)
    return
  }

  autoUpdater.on('checking-for-update', () => set('checking', '正在检查更新…'))
  autoUpdater.on('update-available', (info) => set('available', `发现新版本 ${info.version}，正在后台下载`, { version: info.version }))
  autoUpdater.on('update-not-available', () => {
    saveSettings({ lastUpdateCheck: Date.now() })
    set('none', '已是最新版本')
  })
  autoUpdater.on('download-progress', (p) =>
    set('downloading', `正在下载更新 ${p.percent.toFixed(0)}%`, { percent: p.percent })
  )
  autoUpdater.on('update-downloaded', (info) =>
    set('downloaded', `新版本 ${info.version} 已下载，重启后生效`, { version: info.version })
  )
  autoUpdater.on('error', (err) => {
    const raw = err.message ?? ''
    appendLog(`检查更新失败: ${raw.slice(0, 200)}`)
    const f = friendly(raw)
    set(f.status, f.message)
  })

  if (settings.autoCheckUpdate) {
    setTimeout(() => {
      void checkForUpdates(false).catch(() => undefined)
    }, 6000)
  }
}

export async function checkForUpdates(manual: boolean): Promise<{ status: UpdateStatus; message: string }> {
  if (!app.isPackaged) {
    set('dev', '开发模式不检查更新')
    return last
  }
  if (manual) set('checking', '正在检查更新…')
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    appendLog(`检查更新异常: ${msg.slice(0, 200)}`)
    // 事件回调通常已经设过状态，这里只在还没设过时兜底，避免把友好文案覆盖成原始报错
    if (last.status !== 'none' && last.status !== 'error') {
      const f = friendly(msg)
      set(f.status, f.message)
    }
  }
  return last
}

export function installUpdate(): void {
  if (last.status !== 'downloaded') return
  setImmediate(() => autoUpdater.quitAndInstall(true, true))
}
