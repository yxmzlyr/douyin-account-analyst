import type { BrowserWindow } from 'electron'
import { accumulate, emptyScan, type RawWorkItem, type ReviewScan } from '@shared/core/review'
import { appendLog } from '../store'

/**
 * 采平台侧审核结果。
 *
 * 数据就在 work_list 每条的 status / status_value / risk_infos 里，
 * 所以不需要额外接口——只要把作品列表翻完，边翻边分类。
 *
 * 和 deep.ts 一样：模板 URL 复用页面自己发过的请求（带 16 个指纹参数），
 * 只覆盖游标与条数；间隔做随机抖动。
 */
const MAX_PAGES = 20
const PAGE_SIZE = 12

export async function fetchReviewScan(win: BrowserWindow, templateUrl?: string): Promise<ReviewScan> {
  const scan = emptyScan()
  if (win.isDestroyed()) return scan

  const script = `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const template = ${JSON.stringify(templateUrl ?? '')};
    const fallback = '/janus/douyin/creator/pc/work_list?status=0&count=${PAGE_SIZE}&max_cursor=0&scene=star_atlas&device_platform=android&aid=1128';
    const rows = [];
    let cursor = 0;
    let pages = 0;
    for (let i = 0; i < ${MAX_PAGES}; i += 1) {
      let url;
      if (template) {
        const u = new URL(template);
        u.searchParams.set('max_cursor', String(cursor));
        u.searchParams.set('count', '${PAGE_SIZE}');
        url = u.pathname + '?' + u.searchParams.toString();
      } else {
        url = fallback.replace('max_cursor=0', 'max_cursor=' + cursor);
      }
      let j;
      try {
        const r = await fetch(url, { credentials: 'include' });
        if (r.status !== 200) break;
        j = await r.json();
      } catch (e) { break; }
      const list = j.aweme_list || [];
      for (const it of list) {
        rows.push({
          item_id: String(it.item_id || ''),
          item_title: String(it.item_title || '').slice(0, 60),
          // item_title 常为空，文案在 desc 里；不带上它，明细列表会全是「（无标题）」
          desc: String(it.desc || '').slice(0, 60),
          status_value: it.status_value,
          status: it.status || null,
          risk_infos: it.risk_infos || null,
          label_top_text: it.label_top_text || null,
          review_struct: it.review_struct || null
        });
      }
      pages += 1;
      if (!j.has_more) break;
      const next = Number(j.max_cursor || 0);
      if (!next || next === cursor) break;
      cursor = next;
      await sleep(180 + Math.floor(Math.random() * 320));
    }
    return JSON.stringify({ ok: true, pages, rows });
  })()`

  try {
    const raw = (await Promise.race([
      win.webContents.executeJavaScript(script, true),
      new Promise<string>((r) => setTimeout(() => r(JSON.stringify({ ok: false, error: 'timeout' })), 40_000))
    ])) as string

    const parsed = JSON.parse(raw) as { ok: boolean; pages?: number; rows?: RawWorkItem[]; error?: string }
    if (!parsed.ok) {
      appendLog(`审核状态获取失败: ${parsed.error ?? 'unknown'}`)
      return scan
    }
    const result = accumulate(scan, parsed.rows ?? [])
    appendLog(
      `审核状态: ${result.total} 条（正常 ${result.ok} / 下架 ${result.deleted} / 禁推 ${result.prohibited} / 异常 ${result.abnormal} / 审核中 ${result.reviewing}）`
    )
    return result
  } catch (err) {
    appendLog(`审核状态异常: ${err instanceof Error ? err.message : String(err)}`)
    return scan
  }
}
