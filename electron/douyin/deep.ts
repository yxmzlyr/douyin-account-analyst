import type { BrowserWindow } from 'electron'
import type { HarvestCapture } from '@shared/types'
import { appendLog } from '../store'

/**
 * 单条作品的深度指标（5 秒完播率 / 2 秒跳出率 / 平均播放秒）。
 *
 * 这几个数不在作品列表接口里，必须调 item_analysis 那套接口：
 *   1. 先 GET involved_vertical 拿 primary_verticals，缺了它 item_performance 会返回空；
 *   2. 再 POST item_performance，时间窗按天传 yyyyMMdd；
 *   3. item_id 是 int64，JSON.parse 会丢精度，所以从原始文本里按顺序正则取。
 *
 * 请求在已登录页面的上下文里发（同源 + cookie），不自己拼签名。
 */

export interface DeepMetric {
  /** 5 秒完播率，0–1 */
  finish5s: number | null
  /** 2 秒跳出率，0–1 */
  exit2s: number | null
  /** 平均播放秒 */
  avgPlaySec: number | null
}

const RANGE_DAYS = 365

function withTimeout<T>(task: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms)
    task.then(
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

function ymd(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`
}

/**
 * 在页面里跑一段取数脚本，返回 aweme_id → 深度指标。
 * 失败只记日志、返回空表，绝不阻塞同步——基础指标仍然有价值。
 */
export async function fetchDeepMetrics(win: BrowserWindow): Promise<Map<string, DeepMetric>> {
  const out = new Map<string, DeepMetric>()
  if (win.isDestroyed()) return out

  const end = new Date()
  const start = new Date(end.getTime() - RANGE_DAYS * 86_400_000)

  const script = `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    async function req(url, init, tries) {
      let last;
      for (let i = 0; i < tries; i += 1) {
        try {
          const r = await fetch(url, Object.assign({ credentials: 'include' }, init || {}));
          const text = await r.text();
          if (r.status !== 200) throw new Error('HTTP ' + r.status);
          return text;
        } catch (e) {
          last = e;
          if (i < tries - 1) await sleep(400);
        }
      }
      throw last;
    }
    try {
      let verticals = [];
      try {
        const v = JSON.parse(await req('/janus/douyin/creator/data/item_analysis/involved_vertical?start_date=${ymd(start)}&end_date=${ymd(end)}', {}, 2));
        verticals = v.primary_verticals || [];
      } catch (e) { verticals = []; }

      const text = await req('/janus/douyin/creator/data/item_analysis/item_performance', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          start_date: '${ymd(start)}',
          end_date: '${ymd(end)}',
          genres: [1, 2, 3, 4, 5, 8],
          primary_verticals: verticals,
          metric_type: 1
        })
      }, 2);

      // int64 精度：先从原始文本按出现顺序取 id，再和解析后的对象对齐
      const ids = [];
      const re = /"item_id":(\\d+)/g;
      let m;
      while ((m = re.exec(text)) !== null) ids.push(m[1]);
      const j = JSON.parse(text);
      const items = j.items || [];
      const rows = items.map((it, i) => ({
        id: ids[i] || String(it.item_id),
        f5: typeof it.completion_rate_5s === 'number' ? it.completion_rate_5s : null,
        e2: typeof it.bounce_rate_2s === 'number' ? it.bounce_rate_2s : null,
        avg: typeof it.average_play_duration === 'number' ? it.average_play_duration : null
      }));
      return JSON.stringify({ ok: true, count: rows.length, rows });
    } catch (e) {
      return JSON.stringify({ ok: false, error: String((e && e.message) || e) });
    }
  })()`

  try {
    const raw = await withTimeout(win.webContents.executeJavaScript(script, true) as Promise<string>, 20_000)
    if (raw === null) {
      appendLog('深度指标获取失败: timeout')
      return out
    }
    const parsed = JSON.parse(raw) as {
      ok: boolean
      count?: number
      rows?: { id: string; f5: number | null; e2: number | null; avg: number | null }[]
      error?: string
    }
    if (!parsed.ok) {
      appendLog(`深度指标获取失败: ${parsed.error ?? 'unknown'}`)
      return out
    }
    for (const row of parsed.rows ?? []) {
      out.set(String(row.id), { finish5s: row.f5, exit2s: row.e2, avgPlaySec: row.avg })
    }
    appendLog(`深度指标: ${out.size} 条`)
  } catch (err) {
    appendLog(`深度指标异常: ${err instanceof Error ? err.message : String(err)}`)
  }
  return out
}

/**
 * 翻页抓全作品列表。
 *
 * work_list 一次只给一页（count=12），响应里的 has_more/max_cursor/total
 * 明确说明还有后续页——之前只采首页，61 条作品的账号库里只有 12 条，
 * 权重、中位数、诊断全被"最近 12 条"这一个样本框死。
 *
 * 这里在已登录页面上下文里主动翻页，请求参数与页面自己发的一致，
 * 抓到的每一页都伪装成一次采集（HarvestCapture），直接进归一化管道。
 */
export async function fetchAllWorkList(win: BrowserWindow, templateUrl?: string): Promise<HarvestCapture[]> {
  const out: HarvestCapture[] = []
  if (win.isDestroyed()) return out

  /**
   * 翻页请求要以页面自己发过的那条 work_list 为模板。
   * 页面请求带 16 个参数（screen_width、browser_language、timezone_name、
   * browser_version 等一整组浏览器指纹），若自己拼一个只有 6 个参数的 URL，
   * 同一账号同一接口前后参数不一致，是能被规则直接挑出来的机械特征。
   * 这里只覆盖游标与条数，其余原样保留。
   */
  const template = templateUrl ?? ''

  const script = `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const template = ${JSON.stringify(template)};
    const fallback = '/janus/douyin/creator/pc/work_list?status=0&count=12&max_cursor=0&scene=star_atlas&device_platform=android&aid=1128';
    const pages = [];
    let cursor = 0;
    for (let i = 0; i < 24; i += 1) {
      let url;
      if (template) {
        const u = new URL(template);
        u.searchParams.set('max_cursor', String(cursor));
        u.searchParams.set('count', '12');
        url = u.pathname + '?' + u.searchParams.toString();
      } else {
        url = fallback.replace('max_cursor=0', 'max_cursor=' + cursor);
      }
      try {
        const r = await fetch(url, { credentials: 'include' });
        if (r.status !== 200) break;
        const text = await r.text();
        pages.push({ url, body: text });
        let j;
        try { j = JSON.parse(text); } catch (e) { break; }
        if (!j.has_more) break;
        const next = Number(j.max_cursor || 0);
        if (!next || next === cursor) break;
        cursor = next;
        // 间隔抖动：固定 250ms 的节奏本身就是一种可统计的特征
        await sleep(180 + Math.floor(Math.random() * 320));
      } catch (e) { break; }
    }
    return JSON.stringify({ ok: true, pages });
  })()`

  try {
    const raw = await withTimeout(win.webContents.executeJavaScript(script, true) as Promise<string>, 30_000)
    if (raw === null) {
      appendLog('作品翻页失败: timeout')
      return out
    }
    const parsed = JSON.parse(raw) as { ok: boolean; pages?: { url: string; body: string }[]; error?: string }
    if (!parsed.ok) {
      appendLog(`作品翻页失败: ${parsed.error ?? 'unknown'}`)
      return out
    }
    for (const pg of parsed.pages ?? []) {
      out.push({ url: 'https://creator.douyin.com' + pg.url, at: Date.now(), status: 200, body: pg.body })
    }
    appendLog(`作品翻页: ${out.length} 页`)
  } catch (err) {
    appendLog(`作品翻页异常: ${err instanceof Error ? err.message : String(err)}`)
  }
  return out
}
