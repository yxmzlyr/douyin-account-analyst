#!/usr/bin/env node
/**
 * 月度评分口径自检：
 *   1) 用评分表里的示例账号（0.11.x 表「账号评分表」第 5 行）逐项核对得分；
 *   2) 核对缺失项不计分、违规硬扣分、差评率（越低越好）与作品评分。
 *
 * 用法：node scripts/check-score.mjs
 */
import { buildSync } from 'esbuild'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const out = path.join(root, '.workbuddy', 'monthlyScore.check.cjs')
buildSync({
  entryPoints: [path.join(root, 'shared/core/monthlyScore.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: out,
  logLevel: 'error'
})
const require = createRequire(import.meta.url)
const m = require(out)

let failed = 0
function check(name, ok, detail = '') {
  if (ok) console.log(`  ✅ ${name}`)
  else {
    failed += 1
    console.log(`  ❌ ${name} ${detail}`)
  }
}

console.log('[1] 评分表示例账号（总分 70.1865 / B 合格号）')
const example = {
  finish5s: 0.42,
  finishRate: 0.33,
  monthPlays: 620000,
  homepageRate: 0.024,
  likeRate: 0.021,
  commentRate: 0.0035,
  collectRate: 0.006,
  shareRate: 0.0025,
  fanTrafficRatio: 0.12,
  netFans: 620,
  localFansRatio: 0.52,
  followRate: 0.0038,
  violations: 0,
  publishCount: 26,
  badRate: 0.008
}
const expected = [
  7.86666666666667, 5.44, 7.128, 7.18666666666667, 3.1, 3.84, 2.56, 2.6, 3.92, 4.424, 5.32,
  3.87428571428571, 8, 2.784, 2.14285714285714
]
const r = m.computeAccountScore(example)
r.items.forEach((it, i) => {
  check(`${it.def.label} = ${expected[i].toFixed(4)}`, Math.abs((it.score ?? 0) - expected[i]) < 1e-6, `实际 ${it.score}`)
})
check('总分 70.1865', Math.abs(r.total - 70.1864761904762) < 1e-6, `实际 ${r.total}`)
check('等级 B 合格号', r.grade.grade === 'B' && r.grade.label === '合格号', `实际 ${r.grade.grade}`)
check('维度分 27.62 / 16.02 / 13.62 / 12.93', r.dimensions.map((d) => d.score.toFixed(2)).join('/') === '27.62/16.02/13.62/12.93')

console.log('[2] 边界规则')
const partial = m.computeAccountScore({ finish5s: 0.5, violations: 1, badRate: 0.02 })
check('缺失项不计分（已填 3 项）', partial.present === 3 && Math.abs(partial.max - 21) < 1e-9, `max ${partial.max}`)
check('违规 1 次 = 4 分', Math.abs(partial.items.find((i) => i.def.key === 'violations').score - 4) < 1e-9)
check('差评率高于合格线按比例递减（0.02 → 0 分）', partial.items.find((i) => i.def.key === 'badRate').score === 0)
const zero = m.computeAccountScore({ finish5s: 0.35, finishRate: 0.3, likeRate: 0.02 })
check('刚好合格线 = 60% 分', Math.abs(zero.items.find((i) => i.def.key === 'finish5s').score - 6) < 1e-9)
check('低于合格线按比例递减（0 → 0 分）', m.computeAccountScore({ finish5s: 0 }).items[0].score === 0)

console.log('[3] 作品评分')
const v = m.scoreVideo({
  awemeId: 'x',
  title: 't',
  desc: '',
  cover: '',
  tags: [],
  publishAt: Date.now(),
  capturedAt: Date.now(),
  source: 'sync',
  metrics: {
    playCount: 1000,
    likeCount: 30,
    commentCount: 4,
    shareCount: 3,
    collectCount: 8,
    durationSec: 30,
    exit2s: 0.4,
    finish5s: 0.4,
    finishRate: 0.35,
    coverCtr: null,
    avgPlaySec: 12,
    retention: null
  }
})
check('作品分 72.9（6 项折算百分制）', Math.abs(v.score - 72.9) < 0.05, `实际 ${v.score.toFixed(2)}`)
check('最弱项是评论率', v.weakest?.def.key === 'commentRate', `实际 ${v.weakest?.def.key}`)

if (failed) {
  console.log(`\n❌ ${failed} 项未通过`)
  process.exit(1)
}
console.log('\n✅ 评分口径自检通过')
