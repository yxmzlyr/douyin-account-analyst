/**
 * readout 校验层的断言。
 *
 * 这是"读图能不能信"的唯一防线，所以测的不是"能不能画出来"，
 * 而是"什么情况下必须拒绝"：没有横轴、没有纵轴刻度、读数回升、
 * 几乎是一条平线——这些都必须返回 null，宁可让用户重截一张。
 *
 * 跑法：node scripts/check-readout.mjs
 */
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const root = process.cwd()
const outfile = path.join(os.tmpdir(), `readout-${Date.now()}.mjs`)

await build({
  entryPoints: [path.join(root, 'shared/core/readout.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error'
})

const mod = await import(pathToFileURL(outfile).href)
fs.rmSync(outfile, { force: true })

const { normalizeRetention, normalizeTrend, describeReadout, confidenceLabel } = mod

let pass = 0
const fails = []

function ok(name, cond, detail) {
  if (cond) {
    pass += 1
    return
  }
  fails.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

/* ---------- retention ---------- */

// 一条正常下降的留存曲线：从 100% 走到 20%，横轴 38 秒
const goodRetention = {
  durationSec: 38,
  confidence: 0.9,
  note: '观众留存',
  points: Array.from({ length: 12 }, (_, i) => ({
    t: i / 11,
    v: 1 - i * 0.072,
    conf: 0.9
  }))
}

const r1 = normalizeRetention(goodRetention, 38)
ok('正常读数被接受', r1 !== null)
ok('点数不超过上限', r1 && r1.points.length <= 60)
ok('横轴从 0 开始', r1 && Math.abs(r1.points[0].x) < 0.01)
ok('横轴末端等于时长', r1 && Math.abs(r1.points[r1.points.length - 1].x - 38) < 0.05, r1 && String(r1.points.at(-1).x))
ok('首点接近 1', r1 && r1.points[0].v > 0.99)
ok('末点约为 0.208', r1 && Math.abs(r1.points.at(-1).v - 0.208) < 0.01, r1 && String(r1.points.at(-1).v))
ok('没有修正项', r1 && r1.repairs.length === 0, r1 && r1.repairs.join('|'))

// 留存不该回升：中途被读高了，必须压平而不是原样保留
const rebound = {
  durationSec: 30,
  points: [
    { t: 0, v: 1 },
    { t: 0.2, v: 0.8 },
    { t: 0.4, v: 0.86 },
    { t: 0.6, v: 0.6 },
    { t: 0.8, v: 0.5 },
    { t: 1, v: 0.4 }
  ]
}
const r2 = normalizeRetention(rebound, 30)
ok('回弹读数仍被接受', r2 !== null)
ok('回弹被压平', r2 && r2.points.every((p, i, a) => i === 0 || p.v <= a[i - 1].v + 1e-6))
ok('回弹写进修正说明', r2 && r2.repairs.some((s) => s.includes('回弹')), r2 && r2.repairs.join('|'))

// 一条几乎平的线：纵轴没对准，必须拒绝
const flat = {
  durationSec: 30,
  points: Array.from({ length: 10 }, (_, i) => ({ t: i / 9, v: 0.5 + i * 0.0005 }))
}
ok('几乎水平的线被拒绝', normalizeRetention(flat, 30) === null)

// 没有横轴时长：无法把比例换成秒，必须拒绝
const noDur = { points: Array.from({ length: 10 }, (_, i) => ({ t: i / 9, v: 1 - i * 0.07 })) }
ok('没有横轴时长就拒绝', normalizeRetention(noDur, null) === null)
ok('回退时长可用', normalizeRetention(noDur, 40) !== null)

// 点数太少：连形状都谈不上
const few = { durationSec: 30, points: [{ t: 0, v: 1 }, { t: 1, v: 0.5 }] }
ok('点数不足被拒绝', normalizeRetention(few, 30) === null)

// 看不清的点被丢弃，剩下的不够就整体拒绝
const blurry = {
  durationSec: 30,
  points: Array.from({ length: 10 }, (_, i) => ({ t: i / 9, v: 1 - i * 0.07, conf: 0.1 }))
}
ok('低置信点全部丢弃后拒绝', normalizeRetention(blurry, 30) === null)

// 百分数写法
const pctStyle = {
  durationSec: 20,
  points: Array.from({ length: 8 }, (_, i) => ({ t: i / 7, v: 100 - i * 10 }))
}
const r3 = normalizeRetention(pctStyle, 20)
ok('0–100 写法被换算成比例', r3 && Math.abs(r3.points[0].v - 1) < 0.01, r3 && String(r3.points[0].v))

// 空数据
ok('空读数被拒绝', normalizeRetention({ points: [] }, 30) === null)
ok('缺 points 被拒绝', normalizeRetention({}, 30) === null)

/* ---------- trend ---------- */

const goodTrend = {
  xStart: '2026-11-20',
  xEnd: '2026-12-01',
  yMax: 2000,
  confidence: 0.85,
  points: Array.from({ length: 12 }, (_, i) => ({ t: i / 11, v: 0.2 + i * 0.06, conf: 0.85 }))
}

const t1 = normalizeTrend(goodTrend, 'play')
ok('播放走势被接受', t1 !== null)
ok('播放还原成绝对数', t1 && t1.points.at(-1).v > 1200, t1 && String(t1.points.at(-1).v))
ok('横轴换算成时间戳', t1 && t1.points[0].x > Date.parse('2026-11-19'), t1 && String(t1.points[0].x))
ok('跨度约 11 天', t1 && t1.spanSec === 11 * 86400, t1 && String(t1.spanSec))

// 累计播放不会下降：读成下降要压平并说明
const dropping = {
  xStart: '2026-11-20',
  xEnd: '2026-11-30',
  yMax: 1000,
  points: [
    { t: 0, v: 0.9 },
    { t: 0.25, v: 0.95 },
    { t: 0.5, v: 0.7 },
    { t: 0.75, v: 0.98 },
    { t: 1, v: 0.99 }
  ]
}
const t2 = normalizeTrend(dropping, 'play')
ok('下降读数仍被接受', t2 !== null)
ok('下降被压平', t2 && t2.points.every((p, i, a) => i === 0 || p.v >= a[i - 1].v - 1e-6))
ok('下降写进修正说明', t2 && t2.repairs.some((s) => s.includes('下降')), t2 && t2.repairs.join('|'))

// 横轴没有年份：不许猜，必须拒绝
ok('无年份横轴被拒绝', normalizeTrend({ ...goodTrend, xStart: '11/20', xEnd: '12/01' }, 'exit2s') === null)
// 没有纵轴刻度：只能得到比例，没有数值意义，必须拒绝
ok('缺纵轴刻度被拒绝', normalizeTrend({ ...goodTrend, yMax: undefined }, 'exit2s') === null)
// 日期倒置
ok('日期倒置被拒绝', normalizeTrend({ ...goodTrend, xStart: '2026-12-01', xEnd: '2026-11-20' }, 'exit2s') === null)
// 百分比图的 yMax 是百分数
const pctTrend = {
  xStart: '2026-11-20',
  xEnd: '2026-11-30',
  yMax: 40,
  points: Array.from({ length: 10 }, (_, i) => ({ t: i / 9, v: 0.25 + i * 0.05 }))
}
const t3 = normalizeTrend(pctTrend, 'exit2s')
// 纵轴最高刻度 40% = 1，末点归一化 0.70 → 0.70 × 40% = 28%
ok(
  '百分比走势按百分数还原',
  t3 && Math.abs(t3.points.at(-1).v - 0.28) < 0.005,
  t3 && String(t3.points.at(-1).v)
)
// 比率图几乎不变 → 拒绝（读错线）
ok('比率图几乎水平的线被拒绝', normalizeTrend({ ...pctTrend, points: Array.from({ length: 10 }, (_, i) => ({ t: i / 9, v: 0.3 })) }, 'exit2s') === null)

/* ---------- 文案 ---------- */

ok('留存描述含点数与秒数', describeReadout('retention', r1.points).includes('秒'), describeReadout('retention', r1.points))
ok('走势描述含天数', describeReadout('play', t1.points).includes('天'), describeReadout('play', t1.points))
ok('高置信的说法', confidenceLabel(0.9) === '读数清晰', confidenceLabel(0.9))
ok('中置信的说法', confidenceLabel(0.6) === '读数一般，建议核对', confidenceLabel(0.6))
ok('低置信的说法', confidenceLabel(0.3) === '读数偏弱，建议重截', confidenceLabel(0.3))

/* ---------- 结果 ---------- */

if (fails.length) {
  console.error(`✗ readout 断言失败 ${fails.length} 项：`)
  for (const f of fails) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(`✓ readout 断言全部通过（${pass} 项）`)
