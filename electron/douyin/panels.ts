import type { BrowserWindow } from 'electron'
import type { AccountPanels, AggMetric } from '@shared/types'
import { appendLog } from '../store'

/**
 * 账号级聚合指标（数据总览 + 粉丝数据）。
 *
 * 这两组数不在作品列表里，也不在 item_analysis 里——它们是账号维度的聚合：
 *   1. 数据总览：POST /janus/douyin/creator/data/overview/dashboard  { recent_days }
 *   2. 粉丝数据：GET  /janus/douyin/creator/data/overview/dashboard/fans?recent_days=N
 *
 * 响应形状一致：{ metrics: [{ english_metric_name, metric_name, metric_value, trends }], status_code }
 * metric_value 可能是 number 也可能是字符串，统一过一遍 toNumber。
 *
 * 和 deep.ts 一样：请求在已登录页面上下文里发（同源 + cookie），不自己拼签名。
 */

function toNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * 把接口给的逐日序列归一成 {date, count}。
 * v2 的 option_list 是 [{count:"7", date:"2026-11-18"}]；
 * v1 的 trends 形状不稳定，只接受能认出日期键的对象，认不出就丢弃。
 */
function shapeSeries(rows: unknown): { date: string; count: number | null }[] | undefined {
  if (!Array.isArray(rows) || !rows.length) return undefined
  const out: { date: string; count: number | null }[] = []
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue
    const o = r as Record<string, unknown>
    const date = o.date ?? o.dt ?? o.day ?? o.time
    if (typeof date !== 'string') continue
    const rawCount = o.count ?? o.value ?? o.num
    const n = rawCount === null || rawCount === undefined || rawCount === '' ? null : Number(rawCount)
    out.push({ date: date.slice(0, 10), count: Number.isFinite(n) ? n : null })
  }
  return out.length ? out : undefined
}

function shape(rows: unknown): AggMetric[] {
  if (!Array.isArray(rows)) return []
  return rows
    .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
    .map((r) => ({
      key: String(r.english_metric_name ?? ''),
      label: String(r.metric_name ?? ''),
      value: toNumber(r.metric_value),
      raw: (r.metric_value as string | number | null) ?? null,
      trendPoints: Array.isArray(r.trends) ? r.trends.length : 0,
      series: shapeSeries(r.trends)
    }))
    .filter((m) => m.key !== '')
}

/**
 * 首页总览 v2：/aweme/janus/creator/data/overview/all/
 *
 * 注意前缀是 aweme/janus，不是 janus/douyin——两套网关并存，
 * 前缀错了会返回 "Unsupported path(Janus)"，而不是 404。
 *
 * 11 个计数器，每项含 current_count / last_period_incr / option_list（逐日序列）。
 * 其中 account_search（账号搜索）与 post_search（作品搜索）是唯一能反映
 * 「搜索流量」的入口——PC 端没有独立的流量来源面板。
 */
const OVERVIEW_ALL_LABEL: Record<string, string> = {
  play: '播放量',
  digg: '点赞',
  comment: '评论',
  share: '分享',
  fans: '粉丝数',
  new_fans: '新增粉丝',
  cancel_fans: '取关粉丝',
  profile: '主页访问',
  account_search: '账号搜索',
  post_search: '作品搜索',
  music_create: '使用音乐'
}

export async function fetchOverviewAll(win: BrowserWindow): Promise<AggMetric[]> {
  if (win.isDestroyed()) return []

  const script = `(async () => {
    try {
      const r = await fetch('/aweme/janus/creator/data/overview/all/', { credentials: 'include' });
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      const d = (j && j.data) || {};
      const rows = [];
      for (const [k, v] of Object.entries(d)) {
        if (!v || typeof v !== 'object') continue;
        const raw = v.current_count;
        const n = raw === null || raw === undefined || raw === '' ? null : Number(raw);
        rows.push({
          key: k,
          value: Number.isFinite(n) ? n : null,
          raw: raw === null || raw === undefined ? null : String(raw),
          trendPoints: Array.isArray(v.option_list) ? v.option_list.length : 0,
          series: Array.isArray(v.option_list)
            ? v.option_list.map((p) => ({
                date: String((p && p.date) || '').slice(0, 10),
                count: p && p.count !== null && p.count !== undefined && p.count !== '' ? Number(p.count) : null
              })).filter((p) => p.date)
            : null
        });
      }
      return JSON.stringify({ ok: true, rows });
    } catch (e) {
      return JSON.stringify({ ok: false, error: String((e && e.message) || e) });
    }
  })()`

  try {
    const raw = (await Promise.race([
      win.webContents.executeJavaScript(script, true),
      new Promise<string>((r) => setTimeout(() => r(JSON.stringify({ ok: false, error: 'timeout' })), 15_000))
    ])) as string

    const parsed = JSON.parse(raw) as {
      ok: boolean
      rows?: {
        key: string
        value: number | null
        raw: string | null
        trendPoints: number
        series?: { date: string; count: number | null }[] | null
      }[]
      error?: string
    }
    if (!parsed.ok) {
      appendLog(`首页总览 v2 失败: ${parsed.error ?? 'unknown'}`)
      return []
    }
    const out: AggMetric[] = (parsed.rows ?? []).map((r) => ({
      key: r.key,
      label: OVERVIEW_ALL_LABEL[r.key] ?? r.key,
      value: r.value,
      raw: r.raw,
      trendPoints: r.trendPoints,
      series: r.series ?? undefined
    }))
    appendLog(`首页总览 v2: ${out.length} 项`)
    return out
  } catch (err) {
    appendLog(`首页总览 v2 异常: ${err instanceof Error ? err.message : String(err)}`)
    return []
  }
}

/**
 * 拉账号级聚合指标。失败只记日志、返回空数组——不阻塞同步。
 */
export async function fetchAccountPanels(win: BrowserWindow, recentDays = 7): Promise<AccountPanels> {
  const empty: AccountPanels = { overview: [], fans: [], extra: [], recentDays, at: Date.now() }
  if (win.isDestroyed()) return empty

  const days = Math.max(1, Math.min(90, Math.floor(recentDays)))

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
      const overview = await req('/janus/douyin/creator/data/overview/dashboard', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recent_days: ${days} })
      }, 2);
      await sleep(300);
      const fans = await req('/janus/douyin/creator/data/overview/dashboard/fans?recent_days=${days}', {}, 2);
      return JSON.stringify({ ok: true, overview, fans });
    } catch (e) {
      return JSON.stringify({ ok: false, error: String((e && e.message) || e) });
    }
  })()`

  try {
    const raw = (await Promise.race([
      win.webContents.executeJavaScript(script, true),
      new Promise<string>((r) => setTimeout(() => r(JSON.stringify({ ok: false, error: 'timeout' })), 20_000))
    ])) as string

    const parsed = JSON.parse(raw) as { ok: boolean; overview?: string; fans?: string; error?: string }
    if (!parsed.ok) {
      appendLog(`账号聚合指标失败: ${parsed.error ?? 'unknown'}`)
      return empty
    }

    const overview = shape(JSON.parse(parsed.overview || '{}').metrics)
    const fans = shape(JSON.parse(parsed.fans || '{}').metrics)
    appendLog(`账号聚合指标: 总览 ${overview.length} 项 / 粉丝 ${fans.length} 项（${days} 天）`)

    // v2 总览是补充来源：带逐日序列，还能给出搜索流量（account_search/post_search）
    const extra = await fetchOverviewAll(win)

    return { overview, fans, extra, recentDays: days, at: Date.now() }
  } catch (err) {
    appendLog(`账号聚合指标异常: ${err instanceof Error ? err.message : String(err)}`)
    return empty
  }
}

/**
 * 常用键名，供上层直接取用（避免到处写字符串）。
 */
export const METRIC = {
  play: 'play_cnt',
  digg: 'digg_cnt',
  share: 'share_count',
  comment: 'comment_cnt',
  coverClick: 'cover_click_ratio',
  homepageView: 'homepage_view_cnt',
  publish: 'publish_cnt',
  finish5s: 'completion_rate_5s',
  bounce2s: 'bounce_rate_2s',
  avgViewSec: 'avg_view_second',
  totalFans: 'total_fans_cnt',
  netFans: 'net_fans_cnt',
  newFans: 'new_fans_cnt',
  cancelFans: 'cancel_fans_cnt',
  revisitFans: 'home_view_fans_cnt',
} as const

/** 从聚合结果里按键取一项。 */
export function pick(metrics: AggMetric[], key: string): AggMetric | undefined {
  return metrics.find((m) => m.key === key)
}
