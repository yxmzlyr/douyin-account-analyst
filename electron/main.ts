import path from 'node:path'
import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import { initDb, closeDb } from './db'
import { registerIpc } from './ipc'
import { startLocalApi, stopLocalApi } from './server'
import { initUpdater } from './updater'
import { appendLog, loadSettings } from './store'
import { captureAll } from './capture'
import { hasLogin, openLoginWindow } from './douyin/session'
import { runSync, stopSyncsAndWait } from './douyin/sync'
import { activeProfile, invalidateCache } from './service'

/**
 * 主进程入口
 * 隔离策略：独立 userData 目录 + 独立电源/单实例锁 + persist:douyin 独立分区，
 * 与系统浏览器、其他采集软件互不影响；退出时统一释放数据库与本地端口。
 */

const CAPTURE_MODE = process.argv.includes('--capture')
const CAPTURE_DIR = process.argv.find((arg) => arg.startsWith('--capture-dir='))?.slice('--capture-dir='.length)
/** 诊断用：不开界面，直接跑一次同步并记录耗时与抓到的接口 */
const SYNC_TEST = process.argv.includes('--sync-test')
/** 诊断用：用本机 mock 服务把读图链路（HTTP→校验→落库）整条跑一遍 */
const SHOT_TEST = process.argv.includes('--shot-test')
/** 扫码登录后立刻同步一次，全程写日志：用来把"登录+取数"一次性验证到底 */
const LOGIN_MODE = process.argv.includes('--login')
const DATA_DIR_NAME = 'AccountAnalyst'

/**
 * 数据目录：
 * 默认落在 %APPDATA%/AccountAnalyst。带 --data-dir=<路径> 时改用指定目录，
 * 用来在不碰用户真实数据、也不和已开着的窗口抢缓存的前提下做验收截图。
 */
const DATA_DIR_ARG = process.argv.find((a) => a.startsWith('--data-dir='))?.slice('--data-dir='.length) ?? ''

// 必须在 ready 之前改路径，且使用纯 ASCII 目录名，避免中文路径影响更新与日志
app.setPath('userData', DATA_DIR_ARG || path.join(app.getPath('appData'), DATA_DIR_NAME))

const BYPASS_LOCK = CAPTURE_MODE || SYNC_TEST || LOGIN_MODE || SHOT_TEST

if (!BYPASS_LOCK && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  process.on('uncaughtException', (err) => {
    appendLog(`未捕获异常: ${err?.stack ?? String(err)}`)
    // 主进程状态在未捕获异常后无法可靠判断，记录现场后走受控退出流程。
    app.quit()
  })

  process.on('unhandledRejection', (reason) => {
    appendLog(`未处理的异步异常: ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`)
  })

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.accountanalyst.app')
    Menu.setApplicationMenu(null)

    try {
      initDb()
    } catch (err) {
      appendLog(`数据库初始化失败: ${String(err)}`)
      dialog.showErrorBox(
        '账号分析工作台无法启动',
        `本地数据库无法打开。请确认磁盘空间和用户目录权限正常，然后重启软件。\n\n数据目录：${app.getPath('userData')}\n\n${err instanceof Error ? err.message : String(err)}`
      )
      app.quit()
      return
    }

    registerIpc()
    startLocalApi()
    initUpdater()

    if (LOGIN_MODE) {
      const profile = activeProfile()
      appendLog(`[login] 打开扫码窗 profile=${profile.id} partition=${profile.partition}`)
      const res = await openLoginWindow(profile)
      appendLog(`[login] 结果 ok=${res.ok} reason=${res.reason ?? ''}`)
      if (res.ok) {
        const started = Date.now()
        try {
          const out = await runSync(profile, (stage, detail) => appendLog(`[login] ${stage} ${detail ?? ''}`))
          appendLog(
            `[login] 同步 ${Date.now() - started}ms videos=${out.summary.recognizedVideos} captures=${out.summary.captures} account=${out.summary.recognizedAccount}`
          )
          if (out.account) appendLog(`[login] account=${out.account.nickname} fans=${out.account.followerCount}`)
        } catch (err) {
          appendLog(`[login] 同步失败 ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      invalidateCache()
      setTimeout(() => app.quit(), 500)
      return
    }

    if (SYNC_TEST) {
      const started = Date.now()
      try {
        const profile = activeProfile()
        appendLog(`[sync-test] profile=${profile.id} partition=${profile.partition}`)
        const res = await runSync(profile, (stage, detail) => appendLog(`[sync-test] ${stage} ${detail ?? ''}`))
        appendLog(
          `[sync-test] done ${Date.now() - started}ms videos=${res.summary.recognizedVideos} captures=${res.summary.captures} account=${res.summary.recognizedAccount}`
        )
        if (res.account) appendLog(`[sync-test] account=${res.account.nickname}/${res.account.followerCount}`)
        appendLog(
          `[sync-test] panels=${res.panels ? `overview ${res.panels.overview.length} 项 / fans ${res.panels.fans.length} 项 / extra ${res.panels.extra?.length ?? 0} 项` : 'none'}`
        )
        appendLog(`[sync-test] urls=${res.summary.urls.slice(0, 12).join(' | ')}`)
      } catch (err) {
        appendLog(`[sync-test] failed ${err instanceof Error ? err.message : String(err)}`)
      }
      invalidateCache()
      setTimeout(() => app.quit(), 500)
      return
    }

    if (SHOT_TEST) {
      /**
       * 读图自测：不建窗口、不联网（mock 在本机），跑完打印结果并退出。
       * 它会临时改写 ai 设置、替换 Key（跑完还原）。为了绝不碰到真实配置，
       * 必须显式带 --data-dir 指向临时目录，否则直接拒绝。
       */
      if (!DATA_DIR_ARG) {
        appendLog('[shot-test] 拒绝运行：必须带 --data-dir=<临时目录>，避免改动真实配置')
        console.log('[shot-test] 拒绝运行：请用 npm run check:shot（会自动指向临时目录）')
        process.exitCode = 1
        setTimeout(() => app.quit(), 100)
        return
      }
      try {
        const { runShotTest } = await import('./shot-test')
        await runShotTest()
      } catch (err) {
        appendLog(`[shot-test] 自测异常: ${err instanceof Error ? err.stack : String(err)}`)
        process.exitCode = 1
      }
      setTimeout(() => app.quit(), 200)
      return
    }

    const win = createMainWindow()

    win.webContents.once('did-finish-load', async () => {
      if (CAPTURE_MODE) {
        await captureAll(win, CAPTURE_DIR || path.join(process.cwd(), '.capture'))
        setTimeout(() => app.quit(), 300)
        return
      }
      void autoSyncOnLaunch(win)
    })

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  let shutdownStarted = false
  let shutdownComplete = false
  app.on('before-quit', (event) => {
    if (shutdownComplete) return
    event.preventDefault()
    if (shutdownStarted) return
    shutdownStarted = true
    stopLocalApi()
    void stopSyncsAndWait().finally(() => {
      closeDb()
      shutdownComplete = true
      app.quit()
    })
  })
}

/**
 * 启动自动同步：登录态有效且已过同步间隔时，后台静默拉一次，
 * 完成后通知界面刷新。不打断用户，也不弹窗。
 */
async function autoSyncOnLaunch(win: BrowserWindow): Promise<void> {
  try {
    const settings = loadSettings()
    if (!settings.autoSyncOnLaunch) return
    const profile = activeProfile()
    if (!(await hasLogin(profile))) return
    const due = Date.now() - (profile.lastSyncAt || 0) > settings.syncIntervalHours * 3_600_000
    if (!due) return
    const res = await runSync(profile)
    invalidateCache()
    if (!win.isDestroyed()) win.webContents.send('app:changed')
    appendLog(`启动自动同步完成: ${res.summary.recognizedVideos} 条作品 / ${res.summary.captures} 个接口`)
  } catch (err) {
    appendLog(`启动自动同步跳过: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/**
 * 窗口图标：开发时读项目 build/，打包后读 resources/ 里由 electron-builder 复制的那份。
 * 任务栏与窗口标题栏都取这个图标；EXE 本体图标由 electron-builder 写入。
 */
function appIcon(): string {
  return app.isPackaged ? path.join(process.resourcesPath, 'icon.png') : path.join(__dirname, '../build/icon.png')
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 720,
    show: false,
    /**
     * 去掉原生窗口边框：Windows 11 会给带系统边框的窗口画一圈强调色描边，
     * 那条蓝边由 DWM 绘制，CSS 盖不住，只能不要原生边框。
     * 标题栏、最小化/最大化/关闭改为界面自绘（见 App.vue 的 .win-ctrls）。
     */
    frame: false,
    backgroundColor: '#f6f4f1',
    title: '账号分析工作台',
    icon: appIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  // 最大化状态要回传给界面，自绘按钮才能正确切换「最大化 / 还原」图标
  const pushMaxState = (): void => {
    if (!win.isDestroyed()) win.webContents.send('window:max', win.isMaximized())
  }
  win.on('maximize', pushMaxState)
  win.on('unmaximize', pushMaxState)

  win.once('ready-to-show', () => win.show())
  // 渲染层报错在打包后没有可见控制台，落到日志里，否则图表空白时无从查起。
  // Electron 45 起 console-message 的第一个参数是 Event 对象（带 level/message/lineNumber/sourceId），
  // 老的 (e, level, message, line, sourceId) 位置参数已废弃——两种都接，避免升级后日志静默失效。
  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    const e = event as unknown as { level?: string | number; message?: string; lineNumber?: number; sourceId?: string }
    const lv = typeof e.level === 'string' || typeof e.level === 'number' ? e.level : level
    const msg = e.message ?? message ?? ''
    const isError = lv === 'error' || lv === 'warning' || (typeof lv === 'number' && lv >= 2)
    if (isError) appendLog(`[renderer] ${msg} (${e.sourceId ?? sourceId}:${e.lineNumber ?? line})`)
  })
  win.webContents.on('render-process-gone', (_e, details) => {
    appendLog(`[renderer] 进程退出: ${details.reason} exitCode=${details.exitCode}`)
  })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault()
      if (url.startsWith('https://')) void shell.openExternal(url)
    }
  })

  void win.loadFile(path.join(__dirname, '../dist/index.html'))
  return win
}
