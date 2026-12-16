import { contextBridge, ipcRenderer } from 'electron'

const INVOKE_CHANNELS = new Set([
  'app:bundle',
  'app:meta',
  'video:detail',
  'video:curves',
  'curve:read-shot',
  'curve:grab-capture',
  'score:get',
  'score:set-manual',
  'score:matrix',
  'curve:delete-shot',
  'analysis:title-words',
  'export:excel',
  'settings:save',
  'ai:set-key',
  'auth:status',
  'auth:login',
  'auth:logout',
  'sync:run',
  'account:panels',
  'capture:open',
  'compliance:text',
  'ai:deep',
  'diag:captures',
  'diag:runs',
  'update:check',
  'update:status',
  'update:install',
  'data:clear',
  'shell:open',
  'diag:reveal',
  'profiles:list',
  'profiles:add',
  'profiles:switch',
  'profiles:remove',
  'window:minimize',
  'window:toggle-max',
  'window:close',
  'window:is-max',
  'window:bg'
])

function subscribe(channel: string, cb: (payload: unknown) => void): () => void {
  const listener = (_e: unknown, payload: unknown) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
    if (!INVOKE_CHANNELS.has(channel)) return Promise.reject(new Error(`未授权的通道: ${channel}`))
    return ipcRenderer.invoke(channel, payload) as Promise<T>
  },
  onSyncStage: (cb: (p: unknown) => void) => subscribe('sync:stage', cb),
  onUpdateStatus: (cb: (p: unknown) => void) => subscribe('update:status', cb),
  onCaptureEvent: (cb: (p: unknown) => void) => subscribe('capture:event', cb),
  onNav: (cb: (p: unknown) => void) => subscribe('navigate', cb),
  onAppChanged: (cb: (p: unknown) => void) => subscribe('app:changed', cb),
  onWindowMax: (cb: (p: unknown) => void) => subscribe('window:max', cb)
}

contextBridge.exposeInMainWorld('api', api)

export type PreloadApi = typeof api
