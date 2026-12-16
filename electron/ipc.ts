import { app, BrowserWindow, ipcMain, shell } from 'electron'
import type { DeepCheckRequest, Profile, Settings, ShotParseRequest } from '@shared/types'
import { checkText } from '@shared/rules/engine'
import { activeProfile, getBundle, getTitleWords, getVideoCurves, getVideoDetail, invalidateCache, scoreMatrix, scoreSnapshot } from './service'
import {
  clearProfileData,
  countVideos,
  createProfile,
  latestAccountMetrics,
  listCaptures,
  listProfiles,
  listRuns,
  removeProfile,
  setManualScore
} from './repo'
import { appendLog, loadExtraRules, loadSettings, saveSettings, setAiKey } from './store'
import { clearLogin, hasLogin, openLoginWindow } from './douyin/session'
import { activeCaptureWindow, isProfileBusy, openCaptureWindow, runSync } from './douyin/sync'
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

/**
 * 在采集窗口里找当前指标对应的走势图，滚到视野中间。
 * 找的是 canvas / svg 图表本体；关键词只用来说明「优先选哪张」，
 * 找不到关键词命中的图就退回到面积最大的图表，找不到图表就保持原位。
 */
function scrollToChartScript(kind: string): string {
  return `(() => {
    try {
      const KEY = {
        play: ['播放量', '播放趋势'],
        exit2s: ['2秒跳出', '2 秒跳出', '跳出率'],
        finish5s: ['5秒完播', '5 秒完播', '完播率'],
        retention: ['留存', '观众留存']
      };
      const kws = KEY[${JSON.stringify(kind)}] || [];
      const charts = [...document.querySelectorAll('canvas, svg')].filter((el) => {
        if (el.tagName === 'SVG' && el.closest('canvas')) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 240 && r.height >= 110 && r.width <= 2200;
      });
      if (!charts.length) return '';
      let best = null, bestScore = -Infinity;
      for (const el of charts) {
        const r = el.getBoundingClientRect();
        let text = '';
        let node = el.parentElement;
        for (let i = 0; i < 5 && node; i += 1) {
          text += ' ' + (node.innerText || '').slice(0, 3000);
          node = node.parentElement;
        }
        const hit = kws.some((k) => text.includes(k));
        const score = r.width * r.height + (hit ? 5e6 : 0);
        if (score > bestScore) { bestScore = score; best = el; }
      }
      if (!best) return '';
      best.scrollIntoView({ block: 'center', inline: 'center' });
      return 'ok';
    } catch (e) { return ''; }
  })()`
}

/**
 * 截采集窗口当前画面（PNG dataURL）。
 *
 * 不走 capturePage()：Windows 上对加载了远程页面的隐藏/被遮挡窗口它常抛
 * UnknownVizError。采集器本身已经用 debugger 协议接了同一个 webContents，
 * 这里直接复用那条连接发 Page.captureScreenshot；没接就临时接一下再断开。
 */
async function capturePagePng(
  win: BrowserWindow
): Promise<{ ok: true; dataUrl: string; width: number; height: number } | null> {
  const wc = win.webContents
  const dbg = wc.debugger
  const attachedHere = !dbg.isAttached()
  if (attachedHere) dbg.attach('1.3')
  try {
    const res = (await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true
    })) as { data?: string }
    if (!res?.data) return null
    const buf = Buffer.from(res.data, 'base64')
    if (buf.length < 24) return null
    return {
      ok: true,
      dataUrl: `data:image/png;base64,${res.data}`,
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20)
    }
  } finally {
    if (attachedHere) {
      try {
        dbg.detach()
      } catch {
        /* 已断开 */
      }
    }
  }
}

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

  // 月度评分：自动推导 + 手工补录
  ipcMain.handle('score:get', (_e, period: string) => {
    const p = String(period || '').slice(0, 7)
    return scoreSnapshot(activeProfile(), p)
  })
  ipcMain.handle(
    'score:set-manual',
    (_e, req: { period?: string; key?: string; value?: number | null }) => {
      const period = String(req?.period || '').slice(0, 7)
      const key = String(req?.key || '')
      const value = typeof req?.value === 'number' && Number.isFinite(req.value) ? req.value : null
      if (!period || !key) return scoreSnapshot(activeProfile(), period)
      setManualScore(activeProfile().id, period, key, value)
      return scoreSnapshot(activeProfile(), period)
    }
  )
  ipcMain.handle('score:matrix', (_e, period: string) => scoreMatrix(String(period || '').slice(0, 7)))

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
    let res: { ok: boolean; reason?: string }
    try {
      res = await openLoginWindow(profile)
    } catch (err) {
      removeProfile(id)
      appendLog(`新增账号登录窗启动失败: ${err instanceof Error ? err.message : String(err)}`)
      return { ok: false, reason: '登录窗口启动失败，请重试', profiles: await profilesWithState() }
    }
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
    if (isProfileBusy(id)) return { ok: false, message: '该账号有采集任务正在运行，请完成后再删除' }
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

  /**
   * 抓当前深度采集窗口的画面，给「读图取数」当截图用。
   * 截图前先把目标走势图滚进视野，省得用户手动翻页、截图、再上传。
   */
  ipcMain.handle('curve:grab-capture', async (event, req?: { kind?: string }) => {
    const kind = (['retention', 'play', 'exit2s', 'finish5s'] as const).includes(
      req?.kind as 'retention'
    )
      ? String(req?.kind)
      : 'retention'
    const win = activeCaptureWindow(activeProfile().id)
    if (!win) {
      return {
        ok: false,
        message: '还没有打开的深度采集窗口：先到「数据源」打开深度采集，进到作品的走势图页再点抓取。'
      }
    }
    try {
      if (win.isMinimized()) win.restore()
      if (!win.isVisible()) win.show()
      win.focus()
      await new Promise((r) => setTimeout(r, 200))
      await win.webContents.executeJavaScript(scrollToChartScript(kind), true).catch(() => '')
      await new Promise((r) => setTimeout(r, 400))
      const image = await capturePagePng(win)
      // 抓完把焦点还给主窗口，读图结果的提示不会落在采集窗口后面
      const main = BrowserWindow.fromWebContents(event.sender)
      if (main && !main.isDestroyed()) main.focus()
      if (!image) return { ok: false, message: '采集窗口没有可截取的画面，等页面加载完再点一次。' }
      return image
    } catch (err) {
      return { ok: false, message: `抓取采集窗口失败：${err instanceof Error ? err.message : String(err)}` }
    }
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
    if (isProfileBusy(profile.id)) return { ok: false, message: '账号有采集任务正在运行，请完成后再清除数据' }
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
}

export function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload)
  }
}
