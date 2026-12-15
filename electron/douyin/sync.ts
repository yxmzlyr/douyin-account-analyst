import { BrowserWindow, session } from 'electron'
import type { AccountInfo, AccountPanels, HarvestCapture, HarvestSummary, Profile, Video } from '@shared/types'
import { DOUYIN } from '../config'
import { appendLog, loadFieldMap, loadSettings, saveSettings } from '../store'
import { finishRun, pruneVideos, saveAccount, saveAccountMetrics, saveCaptures, saveReviewScan, saveVideos, startRun, touchSync } from '../repo'
import { Harvester } from './harvester'
import { normalizeCaptures, summarizeCaptures } from './normalize'
import { hasLogin } from './session'
import { fetchAllWorkList, fetchDeepMetrics } from './deep'
import { fetchAccountPanels } from './panels'
import { fetchReviewScan } from './review'
import { platformComplianceScore, reviewVerdict } from '@shared/core/review'

export interface SyncResult {
  summary: HarvestSummary
  videos: Video[]
  account: AccountInfo | null
  /** 账号级聚合指标（数据总览 + 粉丝数据），没采到为 null */
  panels: AccountPanels | null
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 页面加载上限：宁可少一页数据，也不能让同步无限挂着 */
const LOAD_TIMEOUT = 18_000
/** 单页等待数据的上限（轮询，拿到就走） */
const SETTLE_TIMEOUT = 4_500

const pendingSyncs = new Map<string, Promise<SyncResult>>()
const activeCaptures = new Map<string, number>()
/** 当前账号还开着的深度采集窗口：曲线读图时直接从这里抓画面，不用用户再手动截图 */
const captureWindows = new Map<string, BrowserWindow[]>()

/** 取最近打开且还活着的采集窗口；优先能看见的那个 */
export function activeCaptureWindow(profileId: string): BrowserWindow | null {
  const list = (captureWindows.get(profileId) ?? []).filter((w) => !w.isDestroyed())
  if (!list.length) return null
  const visible = list.filter((w) => w.isVisible())
  return (visible.length ? visible : list).at(-1) ?? null
}
let syncQueue: Promise<void> = Promise.resolve()
let shutdownRequested = false

/** 同步共用登录分区请求拦截器和采集状态，任何时刻只允许一个底层任务运行。 */
export function stopSyncsAndWait(): Promise<void> {
  shutdownRequested = true
  return Promise.allSettled([...pendingSyncs.values()]).then(() => undefined)
}

export function isSyncRunning(profileId: string): boolean {
  return pendingSyncs.has(profileId)
}

export function isProfileBusy(profileId: string): boolean {
  return isSyncRunning(profileId) || (activeCaptures.get(profileId) ?? 0) > 0
}

/** 同步窗口只留文档、脚本与 XHR：图片/视频/字体对取数没用，却占掉大半加载时间 */
const BLOCKED_TYPES = new Set(['image', 'media', 'font', 'ping', 'cspReport'])

function timeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    p.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      }
    )
  })
}

/**
 * 作品列表页只要出现"用户未登录"，就说明登录态失效。
 * 这时继续跑完三页纯属浪费——上一次实测白等了 23 秒。
 */
function loggedOut(caps: HarvestCapture[]): boolean {
  return caps.some((c) => c.body.includes('用户未登录'))
}

let blockerSession: Electron.Session | null = null

function attachBlocker(ses: Electron.Session): void {
  blockerSession = ses
  ses.webRequest.onBeforeRequest(
    {
      urls: [
        '*://*.douyin.com/*',
        '*://*.douyinpic.com/*',
        '*://*.byteimg.com/*',
        '*://*.bytednsdoc.com/*'
      ]
    },
    (details, callback) => {
      callback({ cancel: BLOCKED_TYPES.has(details.resourceType) })
    }
  )
}

function detachBlocker(): void {
  try {
    blockerSession?.webRequest.onBeforeRequest(null)
  } catch {
    /* 已释放 */
  }
  blockerSession = null
}

/**
 * 自动同步：在后台（隐藏窗口）打开总览与作品管理，边加载边解析。
 * 三处提速：屏蔽图片视频字体、拿到足够数据就提前退出、每页设硬超时。
 */
export function runSync(profile: Profile, onStage?: (stage: string, detail?: string) => void): Promise<SyncResult> {
  if (shutdownRequested) return Promise.reject(new Error('APP_SHUTTING_DOWN'))
  const active = pendingSyncs.get(profile.id)
  if (active) return active

  const operation = syncQueue.then(() => runSyncSingle(profile, onStage))
  syncQueue = operation.then(() => undefined, () => undefined)
  pendingSyncs.set(profile.id, operation)
  void operation.then(
    () => {
      if (pendingSyncs.get(profile.id) === operation) pendingSyncs.delete(profile.id)
    },
    () => {
      if (pendingSyncs.get(profile.id) === operation) pendingSyncs.delete(profile.id)
    }
  )
  return operation
}

async function runSyncSingle(profile: Profile, onStage?: (stage: string, detail?: string) => void): Promise<SyncResult> {
  if (!(await hasLogin(profile))) throw new Error('NEED_LOGIN')

  const runId = startRun(profile.id)
  let win: BrowserWindow
  try {
    win = new BrowserWindow({
      show: false,
      width: 1280,
      height: 880,
      webPreferences: {
        partition: profile.partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    finishRun(runId, 'failed', 0, 0, message)
    throw err
  }

  const harvester = new Harvester(win.webContents)
  // 作品列表放第一位：它同时带账号信息与作品指标，通常一页就够；
  // 总览与数据中心只在"没拿到作品"或"没识别到账号"时兜底。
  const pages = [
    { url: DOUYIN.content, label: '作品列表' },
    { url: DOUYIN.home, label: '账号总览' },
    { url: DOUYIN.dataCenter, label: '作品数据' }
  ]

  try {
    attachBlocker(session.fromPartition(profile.partition))
    appendLog(`[sync] 窗口就绪，附加采集器`)
    await harvester.attach()
    appendLog(`[sync] 采集器就绪，开始导航`)

    const fieldMap = loadFieldMap()
    let latest = normalizeCaptures(harvester.captures, fieldMap)

    let visited = 0
    for (const page of pages) {
      visited += 1
      onStage?.('navigate', `${page.label}（第 ${visited}/${pages.length} 步）`)
      await timeout(win.loadURL(page.url), LOAD_TIMEOUT)
      if (win.webContents.getURL().includes('login')) throw new Error('NEED_LOGIN')

      const deadline = Date.now() + SETTLE_TIMEOUT
      while (Date.now() < deadline) {
        latest = normalizeCaptures(harvester.captures, fieldMap)
        // 登录态失效就别再等后面的页面了，直接把原因抛给界面
        if (latest.videos.length === 0 && loggedOut(harvester.captures)) throw new Error('LOGIN_EXPIRED')
        // 作品够了、账号也有了，就没必要再等这一页的其他请求
        if (latest.videos.length >= 3 && latest.account) break
        await wait(350)
      }

      // 作品够了但缺账号信息：再给一页机会；两页之后无论如何都收，避免越同步越慢
      const enough = latest.videos.length >= 3 && (latest.account || visited >= 2)
      if (enough) {
        onStage?.('parse', `已拿到 ${latest.videos.length} 条作品，提前完成`)
        break
      }
    }

    // work_list 一次只给一页（12 条），has_more=true 时还有后续——不翻页就只认得"最近 12 条"
    if (latest.videos.length) {
      onStage?.('parse', '翻页抓取全部作品')
      // 用页面自己发过的那条 work_list 当模板，保留它带的指纹参数，只改游标
      const template = harvester.captures.find((c) => c.url.includes('/work_list'))?.url
      const more = await fetchAllWorkList(win, template)
      if (more.length) {
        harvester.captures.push(...more)
        latest = normalizeCaptures(harvester.captures, fieldMap)
      }
    }

    // 列表接口只给播放和互动，2 秒跳出 / 5 秒完播要走 item_analysis，
    // 这里在同一个已登录页面里主动取一次，省掉"手动点开每条作品数据页"。
    if (latest.videos.length) {
      onStage?.('deep', '补齐 2 秒跳出与 5 秒完播')
      const deep = await fetchDeepMetrics(win)
      if (deep.size) {
        for (const v of latest.videos) {
          const d = deep.get(String(v.awemeId))
          if (!d) continue
          if (d.exit2s !== null) v.metrics.exit2s = d.exit2s
          if (d.finish5s !== null) v.metrics.finish5s = d.finish5s
          if (d.avgPlaySec !== null) v.metrics.avgPlaySec = d.avgPlaySec
        }
        const hit = latest.videos.filter((v) => v.metrics.exit2s !== null).length
        onStage?.('deep', `${hit}/${latest.videos.length} 条拿到留存指标`)
      }
    }

    // 账号级聚合：播放/点赞/封面点击率/主页访问/投稿量 + 粉丝净增取关回访。
    // 这些是"整个账号"的窗口聚合值，作品维度的接口给不了，六维里的粉丝质量与增长性全靠它。
    let panels: AccountPanels | null = null
    if (latest.videos.length || latest.account) {
      onStage?.('panels', '读取账号总览与粉丝数据')
      // panels 走同源相对路径，必须停在 creator.douyin.com 的文档上
      if (!win.webContents.getURL().includes('creator.douyin.com')) {
        await timeout(win.loadURL(DOUYIN.home), LOAD_TIMEOUT)
      }
      const p = await fetchAccountPanels(win)
      const got = p.overview.length + p.fans.length + (p.extra?.length ?? 0)
      if (got > 0) {
        panels = p
        const n = saveAccountMetrics(profile.id, p)
        onStage?.('panels', `已保存 ${n} 项账号指标（${p.recentDays} 天窗口）`)
      } else {
        onStage?.('panels', '账号总览未返回数据，跳过')
      }
    }

    // 平台侧审核结果：违规/限流/审核中是"已经发生的事实"，
    // 比本地文案检测更能代表合规健康，所以单独采一次并存起来。
    let reviewScore: number | null = null
    if (latest.videos.length) {
      onStage?.('review', '读取平台审核状态')
      if (!win.webContents.getURL().includes('creator.douyin.com')) {
        await timeout(win.loadURL(DOUYIN.content), LOAD_TIMEOUT)
      }
      const workTemplate = harvester.captures.find((c) => c.url.includes('/work_list'))?.url
      const scan = await fetchReviewScan(win, workTemplate)
      if (scan.total > 0) {
        reviewScore = platformComplianceScore(scan)
        saveReviewScan(profile.id, scan, reviewScore)
        onStage?.('review', reviewVerdict(scan))
      } else {
        onStage?.('review', '未取到审核状态，跳过')
      }
    }

    onStage?.('parse', `解析 ${harvester.captures.length} 个接口`)
    saveCaptures(harvester.captures)
    if (latest.account) saveAccount(profile.id, latest.account)

    // 抓全了才清理历史脏数据：早前的版本会把创作者学院的课程、
    // 推荐流里别人的视频当成作品写进来，这些 id 不会再出现在 work_list 里。
    // 没抓全就一律不动，避免把分页外的真作品误删。
    let pruned = 0
    const complete = latest.videos.length > 0 && latest.totalHint !== null && latest.videos.length >= latest.totalHint
    const saved = saveVideos(latest.videos, 'harvest', profile.id)
    // 先把新快照提交成功，再清掉旧快照。即使清理阶段失败，也保留最新作品数据。
    if (complete) pruned = pruneVideos(profile.id, latest.videos.map((v) => v.awemeId))

    const summary: HarvestSummary = {
      captures: harvester.captures.length,
      recognizedVideos: saved,
      recognizedAccount: Boolean(latest.account),
      urls: summarizeCaptures(harvester.captures).map((u) => u.url)
    }

    const detail = [
      saved > 0 ? `识别到 ${saved} 条作品${latest.account ? '与账号信息' : ''}` : '已抓到接口但未识别到作品字段，请在「数据源」页查看原始接口',
      latest.rejected > 0 ? `已排除 ${latest.rejected} 条他人视频` : '',
      pruned > 0 ? `清理 ${pruned} 条历史脏数据` : ''
    ]
      .filter(Boolean)
      .join('，')
    const message = detail

    finishRun(runId, saved > 0 ? 'ok' : 'partial', saved, harvester.captures.length, message)
    // 只有真正拿到作品才推进同步时间，否则下次启动继续重试
    if (saved > 0) {
      touchSync(profile.id)
      if (loadSettings().activeProfileId === profile.id) saveSettings({ lastSyncAt: Date.now() })
    }
    appendLog(`同步完成[${profile.id}]: ${message}`)

    return { summary, videos: latest.videos, account: latest.account, panels }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    finishRun(runId, 'failed', 0, harvester.captures.length, msg)
    appendLog(`同步失败[${profile.id}]: ${msg}`)
    throw err
  } finally {
    harvester.detach()
    detachBlocker()
    if (!win.isDestroyed()) win.destroy()
  }
}

/** 深度采集窗：用户自己点开某条作品的数据页，我们边看边抓 */
export function openCaptureWindow(
  profile: Profile,
  onEvent?: (payload: { type: string; detail: string }) => void
): BrowserWindow {
  const win = new BrowserWindow({
    width: 1180,
    height: 820,
    title: '深度采集 · 打开作品数据页即可自动记录',
    autoHideMenuBar: true,
    webPreferences: {
      partition: profile.partition,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true
    }
  })
  activeCaptures.set(profile.id, (activeCaptures.get(profile.id) ?? 0) + 1)
  captureWindows.set(profile.id, [...(captureWindows.get(profile.id) ?? []), win])
  win.setMenuBarVisibility(false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const harvester = new Harvester(win.webContents, () => {
    onEvent?.({ type: 'capture', detail: `${harvester.captures.length} 个接口` })
  })
  void harvester.attach().catch((err) => appendLog(`深度采集器启动失败: ${err instanceof Error ? err.message : String(err)}`))

  win.webContents.on('did-finish-load', async () => {
    await harvester.attach()
    const result = normalizeCaptures(harvester.captures, loadFieldMap())
    if (result.videos.length) {
      saveVideos(result.videos, 'harvest', profile.id)
      onEvent?.({ type: 'saved', detail: `累计识别 ${result.videos.length} 条作品` })
    }
  })

  win.on('closed', () => {
    const open = (captureWindows.get(profile.id) ?? []).filter((w) => w !== win && !w.isDestroyed())
    if (open.length) captureWindows.set(profile.id, open)
    else captureWindows.delete(profile.id)
    const remaining = (activeCaptures.get(profile.id) ?? 1) - 1
    if (remaining > 0) activeCaptures.set(profile.id, remaining)
    else activeCaptures.delete(profile.id)
    harvester.detach()
    try {
      const result = normalizeCaptures(harvester.captures, loadFieldMap())
      saveCaptures(harvester.captures)
      if (result.account) saveAccount(profile.id, result.account)
      if (result.videos.length) {
        saveVideos(result.videos, 'harvest', profile.id)
        touchSync(profile.id)
        saveSettings({ lastSyncAt: Date.now() })
      }
      appendLog(`深度采集[${profile.id}]: ${result.videos.length} 条 / ${harvester.captures.length} 个接口`)
    } catch (err) {
      appendLog(`深度采集收尾失败: ${String(err)}`)
    }
  })

  void win.loadURL(DOUYIN.content).catch((err) => appendLog(`深度采集页加载失败: ${err instanceof Error ? err.message : String(err)}`))
  return win
}

export type { HarvestCapture }
