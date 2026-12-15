import http from 'node:http'
import { app } from 'electron'
import { BUILTIN_RULES } from '@shared/rules/library'
import { checkText } from '@shared/rules/engine'
import { getBundle, getVideoDetail } from './service'
import { appendLog, loadExtraRules, loadSettings, saveSettings } from './store'

/**
 * 本地对接接口
 * 只监听 127.0.0.1，需携带 token。外部软件（Excel、脚本、看板）读同一份分析结果，
 * 不需要导出文件，也不会把数据传出本机。
 */

let server: http.Server | null = null

function cors(res: http.ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Token')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
}

function json(res: http.ServerResponse, code: number, data: unknown): void {
  cors(res)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(data))
}

function authorized(req: http.IncomingMessage, token: string): boolean {
  if (!token) return true
  const header = req.headers['x-api-token']
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  return header === token || url.searchParams.get('token') === token
}

export function startLocalApi(): { ok: boolean; port: number; message: string } {
  const settings = loadSettings()
  const token = settings.apiToken
  const basePort = settings.apiPort || 17890

  const handler = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    if (req.method === 'OPTIONS') {
      cors(res)
      res.writeHead(204)
      res.end()
      return
    }
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const path = url.pathname

    if (path === '/api/health') {
      json(res, 200, { ok: true, name: '账号分析工作台', version: app.getVersion(), authRequired: Boolean(token) })
      return
    }
    if (!authorized(req, token)) {
      json(res, 401, { ok: false, error: 'token 无效' })
      return
    }

    try {
      if (path === '/api/overview') {
        const b = getBundle()
        json(res, 200, { ok: true, demo: b.isDemo, profile: b.profile, data: b.overview })
        return
      }
      if (path === '/api/videos') {
        const b = getBundle()
        const limit = Number(url.searchParams.get('limit') ?? 50)
        json(res, 200, { ok: true, demo: b.isDemo, data: b.videos.slice(0, Math.min(400, Math.max(1, limit))) })
        return
      }
      if (path.startsWith('/api/videos/')) {
        const id = decodeURIComponent(path.slice('/api/videos/'.length))
        const detail = getVideoDetail(getBundle().profile?.id ?? '', id)
        if (!detail) json(res, 404, { ok: false, error: '未找到该作品' })
        else json(res, 200, { ok: true, data: detail })
        return
      }
      if (path === '/api/advice') {
        json(res, 200, { ok: true, data: getBundle().advice })
        return
      }
      if (path === '/api/analysis') {
        const b = getBundle()
        json(res, 200, {
          ok: true,
          demo: b.isDemo,
          data: {
            account: b.account,
            weight: b.weight,
            positioning: b.positioning,
            compliance: b.compliance,
            funnel: b.focalFunnel,
            advice: b.advice
          }
        })
        return
      }
      if (path === '/api/rules') {
        json(res, 200, { ok: true, data: [...BUILTIN_RULES, ...loadExtraRules()] })
        return
      }
      if (path === '/api/text-check' && req.method === 'POST') {
        const body = await readBody(req)
        const payload = JSON.parse(body || '{}') as { text?: string }
        json(res, 200, { ok: true, data: checkText(String(payload.text ?? ''), loadExtraRules()) })
        return
      }
      json(res, 404, { ok: false, error: '未知接口' })
    } catch (err) {
      if (res.destroyed || res.writableEnded) return
      const status = typeof err === 'object' && err !== null && 'statusCode' in err ? Number(err.statusCode) : 500
      json(res, status === 413 ? 413 : 500, { ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const tryListen = (port: number, attempt = 0): void => {
    if (port > 65535) {
      appendLog('本地接口启动失败: 没有可用端口')
      return
    }
    const s = http.createServer(handler)
    s.requestTimeout = 15_000
    s.headersTimeout = 10_000
    s.keepAliveTimeout = 5_000
    s.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && attempt < 8 && port < 65535) {
        tryListen(port + 1, attempt + 1)
      } else {
        appendLog(`本地接口启动失败: ${err.message}`)
      }
    })
    s.listen(port, '127.0.0.1', () => {
      server = s
      if (port !== basePort) {
        try {
          saveSettings({ apiPort: port })
        } catch (err) {
          appendLog(`本地接口端口保存失败: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      appendLog(`本地接口已启动: http://127.0.0.1:${port}/api/overview`)
    })
  }

  tryListen(basePort)
  return { ok: true, port: basePort, message: '本地接口启动中' }
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const contentLength = Number(req.headers['content-length'] ?? 0)
    if (Number.isFinite(contentLength) && contentLength > 1_000_000) {
      req.resume()
      reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }))
      return
    }
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    req.on('data', (chunk: Buffer) => {
      if (settled) return
      size += chunk.length
      if (size > 1_000_000) {
        settled = true
        reject(Object.assign(new Error('请求体过大'), { statusCode: 413 }))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', (err) => {
      if (settled) return
      settled = true
      reject(err)
    })
    req.on('aborted', () => {
      if (settled) return
      settled = true
      reject(new Error('请求未完整发送'))
    })
  })
}

export function stopLocalApi(): void {
  server?.close()
  server = null
}
