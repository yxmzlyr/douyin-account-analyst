import { app, BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import { appendLog, loadSettings, saveSettings } from './store'
import { UPDATE_FEED_DEFAULT } from './config'

/**
 * GitHub 直连在国内经常整段被重置（ERR_CONNECTION_RESET），
 * 而 api.github.com 却是通的——发布能成功、更新却永远下不下来。
 *
 * 这里准备几个只做转发的镜像做兜底：检查更新前先探测哪个源能拿到 latest.yml，
 * 用能通的那个。清单和安装包都走同一个源，sha512 仍由 electron-updater 校验，
 * 镜像篡改文件会被校验挡住。
 */
const UPDATE_MIRRORS = ['https://ghfast.top/', 'https://gh-proxy.com/']
const PROBE_TIMEOUT = 4000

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
  // 本地版本比更新源上的还新（开发机、或刚发完还没同步）—— 这不是故障
  if (/downgrade is disallowed|not available \(latest version/i.test(raw)) {
    return { status: 'none', message: '已是最新版本' }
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

/** 按优先级列出候选更新源：官方直连 → 镜像 */
function candidateFeeds(): string[] {
  const base = loadSettings().updateFeed || UPDATE_FEED_DEFAULT
  const list = [base]
  for (const mirror of UPDATE_MIRRORS) {
    list.push(`${mirror}${base}`)
  }
  return list
}

/** 用一个短超时的 HEAD 请求探一下这个源能不能拿到清单 */
async function reachable(feed: string): Promise<boolean> {
  const url = feed.endsWith('/') ? `${feed}latest.yml` : `${feed}/latest.yml`
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT)
  try {
    const res = await fetch(url, { method: 'GET', signal: ctrl.signal, redirect: 'follow' })
    // 能拿到清单（哪怕是旧版清单）就说明这条链路是通的
    if (!res.ok) return false
    const text = await res.text()
    return /^version:/m.test(text)
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

/** 挑第一个可达的源；全都不通返回 null */
async function pickFeed(): Promise<string | null> {
  for (const feed of candidateFeeds()) {
    if (await reachable(feed)) {
      appendLog(`[update] 使用更新源: ${feed}`)
      return feed
    }
    appendLog(`[update] 源不可达，换下一个: ${feed}`)
  }
  return null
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
    // 不用 web 安装器：这里只发完整安装包，避免运行时刷一条无意义的警告
    autoUpdater.disableWebInstaller = true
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
 * 检查更新：先挑一个可达的源，再沿着这个源重试。
 *
 * 顺序很关键——先探测再检查，避免在整段被墙的 github.com 上白等超时。
 * GitHub 的连接重置往往是瞬时的，所以同一个源上再给两次机会。
 */
export async function checkForUpdates(manual: boolean): Promise<{ status: UpdateStatus; message: string }> {
  if (!app.isPackaged) {
    set('dev', '开发模式不检查更新')
    return last
  }
  if (manual) set('checking', '正在检查更新…')

  const feed = await pickFeed()
  if (!feed) {
    appendLog('[update] 所有更新源均不可达')
    set('error', '连不上更新服务器：官方源和备用源都不通，检查网络后重试')
    return last
  }

  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: feed })
  } catch (err) {
    appendLog(`[update] 切换更新源失败: ${String(err)}`)
  }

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
  // 走向导安装，不用静默模式：
  // 静默安装（/S）在部分机器上会卡在安装器初始化阶段，界面没有任何反应，
  // 用户只能看到应用自己关掉、然后什么都没发生。向导模式能看见进度和报错。
  setImmediate(() => autoUpdater.quitAndInstall(false, true))
}
