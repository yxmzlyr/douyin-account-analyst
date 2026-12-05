import { computed, reactive } from 'vue'
import { api, type SyncResponse } from '../api'
import type { AnalysisBundle, AppMeta, Settings } from '@shared/types'

interface AppState {
  bundle: AnalysisBundle | null
  meta: AppMeta | null
  loading: boolean
  error: string
  syncing: boolean
  switching: boolean
  adding: boolean
  syncStage: string
  toast: string
  toastKey: number
}

const state = reactive<AppState>({
  bundle: null,
  meta: null,
  loading: true,
  error: '',
  syncing: false,
  switching: false,
  adding: false,
  syncStage: '',
  toast: '',
  toastKey: 0
})

let toastTimer: ReturnType<typeof setTimeout> | null = null

export function notify(message: string): void {
  state.toast = message
  state.toastKey += 1
  if (toastTimer) clearTimeout(toastTimer)
  /**
   * 停留时间随字数走：短提示 2.8 秒足够，但读图被拒时的提示要写清
   * "缺哪个刻度、该怎么重截"，一百来字 2.8 秒根本读不完。
   * 按每字 90ms 加基础 1.8 秒，上限 9 秒，避免长时间挡住界面。
   */
  const hold = Math.min(9000, 1800 + message.length * 90)
  toastTimer = setTimeout(() => {
    state.toast = ''
  }, hold)
}

export async function bootstrap(): Promise<void> {
  try {
    const [bundle, meta] = await Promise.all([api.bundle(), api.meta()])
    state.bundle = bundle
    state.meta = meta
    state.loading = false
  } catch (err) {
    state.error = err instanceof Error ? err.message : String(err)
    state.loading = false
  }
}

export async function refresh(): Promise<void> {
  try {
    state.bundle = await api.bundle()
  } catch (err) {
    notify(err instanceof Error ? err.message : '读取数据失败')
  }
}

export async function refreshMeta(): Promise<void> {
  try {
    state.meta = await api.meta()
  } catch {
    /* 元信息失败不阻断 */
  }
}

export async function runSync(): Promise<SyncResponse> {
  if (state.syncing) return { ok: false, message: '正在同步中' }
  state.syncing = true
  state.syncStage = '准备读取创作者中心…'
  const off = api.onSyncStage((p) => {
    state.syncStage = p.stage === 'navigate' ? `正在读取「${p.detail}」` : (p.detail ?? '解析数据中…')
  })
  try {
    const res = await api.sync()
    if (res.ok) {
      const n = res.summary?.recognizedVideos ?? 0
      notify(n > 0 ? `同步完成，识别 ${n} 条作品` : '同步完成，但未识别到作品字段')
      await refresh()
      await refreshMeta()
    } else if (res.message === 'NEED_LOGIN') {
      notify('请先登录抖音创作者中心')
    } else {
      notify(res.message ?? '同步失败')
    }
    return res
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    notify(message)
    return { ok: false, message }
  } finally {
    state.syncing = false
    state.syncStage = ''
    off?.()
  }
}

export async function login(): Promise<boolean> {
  const res = await api.login()
  await refreshMeta()
  if (res.ok) {
    notify('登录成功，可以开始同步了')
    return true
  }
  if (res.reason) notify(res.reason)
  return false
}

export async function logout(): Promise<void> {
  await api.logout()
  await refreshMeta()
  notify('已退出登录，本地数据保留')
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const next = await api.saveSettings(patch)
  if (state.meta) state.meta.settings = next
  await refresh()
  notify('设置已保存')
}

/** 切换账号：只换当前读取对象，各自的数据与登录态互不影响 */
export async function switchProfile(id: string): Promise<void> {
  if (state.meta?.activeProfileId === id) return
  state.switching = true
  try {
    const res = await api.switchProfile(id)
    if (!res.ok) {
      notify(res.message ?? '切换失败')
      return
    }
    await Promise.all([refresh(), refreshMeta()])
    notify(`已切换到「${state.bundle?.profile?.name ?? '账号'}」`)
  } finally {
    state.switching = false
  }
}

/** 添加账号：新建独立分区 → 扫码 → 顺手同步一次把昵称带上 */
export async function addProfile(): Promise<void> {
  state.adding = true
  notify('请在弹出的窗口里扫码登录新账号')
  try {
    const res = await api.addProfile()
    if (!res.ok) {
      notify(res.reason ?? '未添加成功')
      return
    }
    await Promise.all([refresh(), refreshMeta()])
    notify(res.videos ? `账号已添加，同步到 ${res.videos} 条作品` : '账号已添加，可点「同步数据」拉取作品')
  } finally {
    state.adding = false
  }
}

export async function removeProfile(id: string): Promise<void> {
  const res = await api.removeProfile(id)
  if (!res.ok) {
    notify(res.message ?? '删除失败')
    return
  }
  await Promise.all([refresh(), refreshMeta()])
  notify('已删除该账号及其本地数据')
}

export function useApp() {
  const bundle = computed(() => state.bundle)
  const account = computed(() => state.bundle?.account ?? null)
  const isDemo = computed(() => state.bundle?.isDemo ?? false)
  return {
    state,
    bundle,
    account,
    isDemo,
    notify,
    refresh,
    refreshMeta,
    runSync,
    login,
    logout,
    saveSettings,
    switchProfile,
    addProfile,
    removeProfile
  }
}

export { state as appState }
