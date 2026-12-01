import { dialog, BrowserWindow } from 'electron'
import ExcelJS from 'exceljs'
import { getBundle, getTitleWords } from './service'
import { appendLog } from './store'
import { formatPct, formatNum } from './format'

/**
 * 导出账号数据表（.xlsx）。
 *
 * 分析结论留在软件里看，表格是给"发给别人"用的——
 * 老板要看数、同事要对数、投放要留档，都在这一张表里。
 */
export async function exportWorkbook(): Promise<{ ok: boolean; path?: string; message: string }> {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const bundle = getBundle()

  const save = await dialog.showSaveDialog(win, {
    title: '导出账号数据表',
    defaultPath: `${bundle.account?.nickname ?? '账号分析'}-数据表.xlsx`,
    filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
  })
  if (save.canceled || !save.filePath) return { ok: false, message: '已取消导出' }

  const wb = new ExcelJS.Workbook()
  wb.creator = '账号分析工作台'
  wb.created = new Date()

  // ---- 作品数据 ----
  const ws = wb.addWorksheet('作品数据', { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: '标题', key: 'title', width: 48 },
    { header: '发布时间', key: 'pub', width: 18 },
    { header: '播放', key: 'play', width: 10 },
    { header: '点赞', key: 'like', width: 9 },
    { header: '评论', key: 'comment', width: 9 },
    { header: '分享', key: 'share', width: 9 },
    { header: '收藏', key: 'collect', width: 9 },
    { header: '2秒跳出', key: 'exit', width: 11 },
    { header: '5秒完播', key: 'hook', width: 11 },
    { header: '完播率', key: 'finish', width: 10 },
    { header: '时长(秒)', key: 'dur', width: 10 }
  ]
  for (const v of bundle.videos) {
    const m = v.metrics
    ws.addRow({
      title: v.title,
      pub: new Date(v.publishAt).toLocaleString('zh-CN'),
      play: m.playCount,
      like: m.likeCount,
      comment: m.commentCount,
      share: m.shareCount,
      collect: m.collectCount,
      exit: m.exit2s === null ? '—' : formatPct(m.exit2s, 1),
      hook: m.finish5s === null ? '—' : formatPct(m.finish5s, 1),
      finish: m.finishRate === null ? '—' : formatPct(m.finishRate, 1),
      dur: m.durationSec
    })
  }
  styleHeader(ws)

  // ---- 账号概况 ----
  const ws2 = wb.addWorksheet('账号概况')
  ws2.columns = [{ header: '项', key: 'k', width: 22 }, { header: '值', key: 'v', width: 32 }]
  const w = bundle.weight
  ws2.addRows([
    { k: '账号', v: bundle.account?.nickname ?? '—' },
    { k: '粉丝数', v: bundle.account?.followerCount ?? 0 },
    { k: '作品数', v: bundle.videos.length },
    { k: '播放中位数', v: Math.round(bundle.playMedian) },
    { k: '综合权重分', v: `${w.total}（${w.grade} 级）` },
    ...w.dimensions.map((d) => ({ k: `· ${d.label}`, v: `${d.score}/${d.max}` })),
    { k: '合规健康分', v: bundle.compliance.score },
    { k: '定位一致度', v: formatPct(bundle.positioning.consistency, 0) }
  ])
  styleHeader(ws2)

  // ---- 标题用词 ----
  const words = getTitleWords()
  if (words.stats.length) {
    const ws3 = wb.addWorksheet('标题用词')
    ws3.columns = [
      { header: '词', key: 'word', width: 16 },
      { header: '高播放组出现(条)', key: 'high', width: 16 },
      { header: '低播放组出现(条)', key: 'low', width: 16 },
      { header: '高播放组平均播放', key: 'avg', width: 18 }
    ]
    for (const st of words.stats) {
      ws3.addRow({ word: st.word, high: st.high, low: st.low, avg: st.avgPlay })
    }
    styleHeader(ws3)
    ws3.addRow([])
    ws3.addRow({ word: `分界线：播放 ${formatNum(words.threshold)}（高播放组 ${words.highCount} 条 / 低播放组 ${words.lowCount} 条）` })
  }

  try {
    await wb.xlsx.writeFile(save.filePath)
    appendLog(`导出成功: ${save.filePath}`)
    return { ok: true, path: save.filePath, message: `已导出到 ${save.filePath}` }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    appendLog(`导出失败: ${msg}`)
    return { ok: false, message: `导出失败：${msg}` }
  }
}

function styleHeader(ws: ExcelJS.Worksheet): void {
  const row = ws.getRow(1)
  row.font = { bold: true }
  row.alignment = { vertical: 'middle' }
}
