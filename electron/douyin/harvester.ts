import type { WebContents } from 'electron'
import type { HarvestCapture } from '@shared/types'
import { appendLog } from '../store'

/** 调试协议命令的超时：attach 之后再握手卡住的话，同步会永远停在这一步 */
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))])
}

/**
 * 采集器
 * 原理：附加到已登录窗口的调试协议，监听所有 JSON 响应体。
 * 不逆向签名、不复刻加密参数——请求由页面自己发出，我们只读它拿到的数据。
 * 这样即使抖音改版换了接口路径，只要页面仍在渲染这些数字，就能继续采到。
 */
export class Harvester {
  private attached = false
  private pending = new Map<string, { url: string; mime: string; status: number }>()
  private buffer: HarvestCapture[] = []
  private bufferedBytes = 0
  private droppedCaptures = 0

  constructor(
    private readonly wc: WebContents,
    private readonly onCapture?: (cap: HarvestCapture) => void
  ) {}

  get captures(): HarvestCapture[] {
    return this.buffer
  }

  async attach(): Promise<void> {
    if (this.attached || this.wc.isDestroyed()) return
    try {
      this.wc.debugger.attach('1.3')
    } catch (err) {
      appendLog(`采集器附加失败: ${err instanceof Error ? err.message : String(err)}`)
      return
    }
    this.attached = true
    const ok = await withTimeout(this.wc.debugger.sendCommand('Network.enable'), 3000)
    if (ok === null) appendLog('采集器握手超时，继续导航（可能采不到首屏请求）')
    this.wc.debugger.on('message', (_event, method, params: Record<string, unknown>) => {
      void this.handle(method, params)
    })
  }

  private async handle(method: string, params: Record<string, unknown>): Promise<void> {
    if (method === 'Network.responseReceived') {
      const response = params.response as { url?: string; mimeType?: string; status?: number } | undefined
      const url = response?.url ?? ''
      let host = ''
      try {
        host = new URL(url).hostname
      } catch {
        return
      }
      if (host !== 'douyin.com' && !host.endsWith('.douyin.com')) return
      const mime = response?.mimeType ?? ''
      if (!/json|text\/plain/i.test(mime) && !/api|janus|aweme/.test(url)) return
      if (this.pending.size >= 512) this.pending.delete(this.pending.keys().next().value as string)
      this.pending.set(String(params.requestId), { url, mime, status: response?.status ?? 0 })
      return
    }

    if (method === 'Network.loadingFailed') {
      this.pending.delete(String(params.requestId))
      return
    }

    if (method === 'Network.loadingFinished') {
      const id = String(params.requestId)
      const meta = this.pending.get(id)
      if (!meta) return
      this.pending.delete(id)
      try {
        const res = (await this.wc.debugger.sendCommand('Network.getResponseBody', { requestId: id })) as {
          body: string
          base64Encoded: boolean
        }
        let body = res.body ?? ''
        if (res.base64Encoded) body = Buffer.from(body, 'base64').toString('utf8')
        if (body.length < 40 || body.length > 4_000_000) return
        const head = body.trimStart()[0]
        if (head !== '{' && head !== '[') return
        const bytes = Buffer.byteLength(body, 'utf8')
        if (this.buffer.length >= 240 || this.bufferedBytes + bytes > 48 * 1024 * 1024) {
          this.droppedCaptures += 1
          return
        }
        const cap: HarvestCapture = { url: meta.url, at: Date.now(), status: meta.status, body }
        this.buffer.push(cap)
        this.bufferedBytes += bytes
        this.onCapture?.(cap)
      } catch {
        /* 部分响应体不可读（缓存/重定向），跳过即可 */
      }
    }
  }

  detach(): void {
    if (!this.attached) return
    this.attached = false
    try {
      if (!this.wc.isDestroyed()) this.wc.debugger.detach()
    } catch {
      /* 已分离 */
    }
    this.pending.clear()
    if (this.droppedCaptures) appendLog(`采集响应达到内存保护上限，略过 ${this.droppedCaptures} 个响应`)
  }

  clear(): void {
    this.buffer = []
    this.bufferedBytes = 0
    this.droppedCaptures = 0
  }
}
