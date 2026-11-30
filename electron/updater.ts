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
 * 把底层的网络错误翻译成人能看懂的话。
 *
 * ERR_CONNECTION_RESET 是国内访问 GitHub 最常见的失败：
 * 连接建立到一半被中途重置，不是版本不存在，也不是软件坏了。
 * 之前直接把原始错误抛给界面，用户只看到一串英文，不知道该怎么办。
 */
function friendly(raw: string): { status: UpdateStatus; message: string } {
  if (/ERR_CONNECTION_RESET|ECONNRESET|ERR_CONNECTION_CLOSED|ERR_CONNECTION_ABORTED|ERR_NETWORK_CHANGED/i.test(raw)) {
    return {
      status: 'error',
      message: '连接被重置：访问 GitHub 时中断（国内网络常见）。稍后重试，或换一个网络环境再试'
    }
  }
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|ETIMEDOUT|ERR_TIMED_OUT|ERR_INTERNET_DISCONNECTED/i.test(raw)) {
    return { status: 'error', message: '连不上更新服务器：DNS 解析失败或超时，检查网络后重试' }
  }
  if (/404|Cannot find|latest\.yml/i.test(raw)) {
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

const CHECK_ATTEMPTS = 3
const CHECK_RETRY_DELAY = 1500

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * 检查更新，带重试。
 *
 * GitHub 的连接重置往往是瞬时的：一口气试三次，比一次失败就把红条甩给用户好得多。
 * 每次重试之间等 1.5 秒，给网络一个换路径的机会。
 */
export async function checkForUpdates(manual: boolean): Promise<{ status: UpdateStatus; message: string }> {
  if (!app.isPackaged) {
    set('dev', '开发模式不检查更新')
    return last
  }
  if (manual) set('checking', '正在检查更新…')

  let lastMessage = ''
  for (let attempt = 1; attempt <= CHECK_ATTEMPTS; attempt += 1) {
    try {
      await autoUpdater.checkForUpdates()
      // 事件回调已经把状态设置好了（none / available / downloaded），直接返回
      return last
    } catch (err) {
      lastMessage = err instanceof Error ? err.message : String(err)
      appendLog(`检查更新异常(${attempt}/${CHECK_ATTEMPTS}): ${lastMessage.slice(0, 160)}`)
      if (attempt < CHECK_ATTEMPTS) {
        if (manual) set('checking', `正在检查更新…（第 ${attempt + 1} 次尝试）`)
        await wait(CHECK_RETRY_DELAY * attempt)
      }
    }
  }

  // 三次都失败：事件回调可能已设过状态，只在还没设时兜底，避免把友好文案覆盖成原始报错
  if (last.status !== 'none' && last.status !== 'error') {
    const f = friendly(lastMessage)
    set(f.status, f.message)
  }
  return last
}

export function installUpdate(): void {
  if (last.status !== 'downloaded') return
  setImmediate(() => autoUpdater.quitAndInstall(true, true))
}
