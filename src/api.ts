import type {
  AccountPanels,
  AnalysisBundle,
  AppMeta,
  BoundaryHit,
  Profile,
  DeepCheckResult,
  Finding,
  HarvestSummary,
  RawCaptureView,
  Settings,
  ShotParseRequest,
  ShotParseResult,
  SyncRun,
  VideoDetail,
  VideoCurves,
  TitleWordReport
} from '@shared/types'
import type { MatrixScoreRow, ScoreSnapshot } from '@shared/core/monthlyScore'

interface Bridge {
  invoke: <T>(channel: string, payload?: unknown) => Promise<T>
  onSyncStage: (cb: (p: unknown) => void) => () => void
  onUpdateStatus: (cb: (p: unknown) => void) => () => void
  onCaptureEvent: (cb: (p: unknown) => void) => () => void
  onNav: (cb: (p: unknown) => void) => () => void
  onAppChanged: (cb: (p: unknown) => void) => () => void
  onWindowMax: (cb: (p: unknown) => void) => () => void
}

const bridge = (window as unknown as { api?: Bridge }).api

function call<T>(channel: string, payload?: unknown): Promise<T> {
  if (!bridge) return Promise.reject(new Error('未在桌面环境运行'))
  return bridge.invoke<T>(channel, payload)
}

/** 从深度采集窗口抓到的截图；失败时带一条能直接给用户看的说明 */
export interface GrabResult {
  ok: boolean
  message?: string
  dataUrl?: string
  width?: number
  height?: number
}

export interface SyncResponse {
  ok: boolean
  message?: string
  summary?: HarvestSummary
  /** 本次同步采到的账号级聚合指标，没采到为 null */
  panels?: AccountPanels | null
}

export const api = {
  bundle: () => call<AnalysisBundle>('app:bundle'),
  meta: () => call<AppMeta>('app:meta'),
  videoDetail: (id: string) => call<VideoDetail | null>('video:detail', id),
  videoCurves: (id: string) => call<VideoCurves | null>('video:curves', id),
  readShot: (req: ShotParseRequest) => call<ShotParseResult>('curve:read-shot', req),
  grabCapture: (kind: string) => call<GrabResult>('curve:grab-capture', { kind }),
  scoreGet: (period: string) => call<ScoreSnapshot>('score:get', period),
  scoreSetManual: (period: string, key: string, value: number | null) =>
    call<ScoreSnapshot>('score:set-manual', { period, key, value }),
  scoreMatrix: (period: string) => call<MatrixScoreRow[]>('score:matrix', period),
  deleteShot: (id: number) => call<{ ok: boolean }>('curve:delete-shot', id),
  titleWords: () => call<TitleWordReport>('analysis:title-words'),
  exportExcel: () => call<{ ok: boolean; path?: string; message: string }>('export:excel'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('settings:save', patch),
  setAiKey: (key: string) => call<{ hasKey: boolean }>('ai:set-key', key),
  authStatus: () => call<{ loggedIn: boolean }>('auth:status'),
  login: () => call<{ ok: boolean; reason?: string }>('auth:login'),
  logout: () => call<{ ok: boolean }>('auth:logout'),
  sync: () => call<SyncResponse>('sync:run'),
  accountPanels: () => call<AccountPanels | null>('account:panels'),
  openCapture: () => call<{ ok: boolean }>('capture:open'),
  textCheck: (text: string) =>
    call<{ findings: Finding[]; boundaries: BoundaryHit[] }>('compliance:text', text),
  deepCheck: (texts: { id: string; title: string; desc: string }[]) => call<DeepCheckResult>('ai:deep', { texts }),
  captures: () => call<RawCaptureView[]>('diag:captures'),
  runs: () => call<SyncRun[]>('diag:runs'),
  checkUpdate: () => call<{ status: string; message: string }>('update:check'),
  updateStatus: () => call<{ status: string; message: string }>('update:status'),
  installUpdate: () => call<{ ok: boolean }>('update:install'),
  clearData: () => call<{ ok: boolean }>('data:clear'),
  openPath: (target: string) => call<{ ok: boolean }>('shell:open', target),
  reveal: (which: 'data' | 'log') => call<{ ok: boolean }>('diag:reveal', which),
  onSyncStage: (cb: (p: { stage: string; detail?: string }) => void) => bridge?.onSyncStage(cb as (p: unknown) => void),
  onUpdateStatus: (cb: (p: { status: string; message: string; percent?: number }) => void) =>
    bridge?.onUpdateStatus(cb as (p: unknown) => void),
  onCaptureEvent: (cb: (p: { type: string; detail: string }) => void) => bridge?.onCaptureEvent(cb as (p: unknown) => void),
  onNav: (cb: (path: string) => void) => bridge?.onNav(cb as (p: unknown) => void),
  onAppChanged: (cb: () => void) => bridge?.onAppChanged(cb as (p: unknown) => void),
  profiles: () => call<Profile[]>('profiles:list'),
  addProfile: () =>
    call<{ ok: boolean; reason?: string; profileId?: string; videos?: number; profiles: Profile[] }>('profiles:add'),
  switchProfile: (id: string) => call<{ ok: boolean; message?: string }>('profiles:switch', id),
  removeProfile: (id: string) => call<{ ok: boolean; message?: string; profiles: Profile[] }>('profiles:remove', id),

  // ---------- 自绘标题栏 ----------
  windowMinimize: () => call<{ ok: boolean }>('window:minimize'),
  windowToggleMax: () => call<{ ok: boolean; maximized: boolean }>('window:toggle-max'),
  windowClose: () => call<{ ok: boolean }>('window:close'),
  windowIsMax: () => call<boolean>('window:is-max'),
  setWindowBg: (color: string) => call<{ ok: boolean }>('window:bg', color),
  onWindowMax: (cb: (maximized: boolean) => void) => bridge?.onWindowMax(cb as (p: unknown) => void)
}
