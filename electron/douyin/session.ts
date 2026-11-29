import { BrowserWindow, session } from 'electron'
import type { Profile } from '@shared/types'
import { DOUYIN, partitionFor } from '../config'
import { appendLog } from '../store'

/**
 * 只有这些 cookie 才是"真的登录了"。
 * 特别注意：passport_csrf_token / ttwid 在页面一打开就会写入，
 * 拿它们当登录依据会让登录窗在扫码前自己关掉——这是上一版"显示已连接但读不到数据"的根因。
 */
const AUTH_COOKIES = ['sessionid', 'sessionid_ss', 'sid_tt', 'sid_guard']

/** 登录窗最多等这么久，避免用户走开后窗口一直挂着 */
const LOGIN_TIMEOUT = 5 * 60 * 1000

function partitionOf(profile: Profile | string): string {
  return typeof profile === 'string' ? partitionFor(profile) : profile.partition
}

async function cookiesOk(partition: string): Promise<boolean> {
  try {
    const ses = session.fromPartition(partition)
    const cookies = await ses.cookies.get({ domain: 'douyin.com' })
    return cookies.some((c) => AUTH_COOKIES.includes(c.name) && Boolean(c.value))
  } catch {
    return false
  }
}

export async function hasLogin(profile: Profile | string): Promise<boolean> {
  return cookiesOk(partitionOf(profile))
}

export async function clearLogin(profile: Profile | string): Promise<void> {
  const ses = session.fromPartition(partitionOf(profile))
  await ses.clearStorageData()
  await ses.clearCache()
}

/**
 * 登录窗：每个账号一个独立分区，与系统浏览器、其他账号完全隔离。
 * 扫码后轮询真正的登录 cookie（sessionid 系列），不接触、不保存账号密码。
 */
export function openLoginWindow(profile: Profile | string): Promise<{ ok: boolean; reason?: string }> {
  const partition = partitionOf(profile)
  return new Promise((resolve) => {
    const win = new BrowserWindow({
      width: 520,
      height: 780,
      title: '登录抖音创作者中心 · 用抖音 App 扫码',
      autoHideMenuBar: true,
      backgroundColor: '#ffffff',
      webPreferences: {
        partition,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true
      }
    })
    win.setMenuBarVisibility(false)
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) win.loadURL(url)
      return { action: 'deny' }
    })

    let done = false
    const finish = (ok: boolean, reason?: string) => {
      if (done) return
      done = true
      clearInterval(timer)
      clearTimeout(deadline)
      resolve({ ok, reason })
      // 给页面一点时间把登录 cookie 落盘，再关窗
      if (!win.isDestroyed()) setTimeout(() => win.close(), 800)
    }

    const timer = setInterval(async () => {
      if (await cookiesOk(partition)) finish(true)
    }, 1000)

    const deadline = setTimeout(() => finish(false, '登录超时，请重新点扫码登录'), LOGIN_TIMEOUT)

    win.on('closed', () => {
      if (!done) finish(false, '已取消登录')
    })

    win.loadURL(DOUYIN.login).catch((err) => {
      appendLog(`登录页加载失败: ${String(err)}`)
      finish(false, '登录页加载失败，请检查网络')
    })
  })
}
