/**
 * 平台审核分类与合规分的断言。
 *
 * 这里最容易错的是"把审核中当成违规"——141 是还在审，不是结论；
 * 之前创作者中心自己的逻辑也是分开处理的。测的就是这条边界，
 * 以及扣分封顶（10 条下架不能扣成 -150）。
 *
 * 跑法：node scripts/check-review.mjs
 */
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import os from 'node:os'

const root = process.cwd()
const outfile = path.join(os.tmpdir(), `review-${Date.now()}.mjs`)

await build({
  entryPoints: [path.join(root, 'shared/core/review.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error'
})

const { classifyWork, accumulate, emptyScan, platformComplianceScore, reviewVerdict } = await import(
  pathToFileURL(outfile).href
)

const fails = []
let passed = 0
function check(name, cond, detail) {
  if (cond) {
    passed += 1
    console.log(`  ✅ ${name}`)
  } else {
    fails.push(name)
    console.log(`  ❌ ${name}  ${detail ?? ''}`)
  }
}

const base = { item_id: '1', item_title: '测试', status_value: 102, status: {} }

console.log('\n[1] 单条分类')
{
  check('正常作品 → null', classifyWork(base) === null)
  check('is_delete → deleted', classifyWork({ ...base, status: { is_delete: true } }) === 'deleted')
  check('is_prohibited → prohibited', classifyWork({ ...base, status: { is_prohibited: true } }) === 'prohibited')
  check('status_value 22 → abnormal', classifyWork({ ...base, status_value: 22 }) === 'abnormal')
  check('status_value 144 → abnormal', classifyWork({ ...base, status_value: 144 }) === 'abnormal')
  check('in_reviewing → reviewing', classifyWork({ ...base, status: { in_reviewing: true } }) === 'reviewing')
  check('status_value 141 → reviewing（不是违规）', classifyWork({ ...base, status_value: 141 }) === 'reviewing')
  check('risk_infos.warn → warn', classifyWork({ ...base, risk_infos: { warn: true } }) === 'warn')
  check('risk_infos 空对象 → null', classifyWork({ ...base, risk_infos: { content: '', type: 0, warn: false } }) === null)
  check('review_struct.status 1 → abnormal', classifyWork({ ...base, review_struct: { status: 1 } }) === 'abnormal')
}

console.log('\n[2] 累加与明细')
{
  const items = [
    base,
    { ...base, item_id: '2', status: { is_delete: true }, item_title: '被删的' },
    { ...base, item_id: '3', status_value: 141 },
    base
  ]
  const s = accumulate(emptyScan(1), items)
  check('总数正确', s.total === 4, `实际 ${s.total}`)
  check('正常数正确', s.ok === 2, `实际 ${s.ok}`)
  check('下架 1 条', s.deleted === 1)
  check('审核中 1 条', s.reviewing === 1)
  check('明细只记异常条目', s.items.length === 2, `实际 ${s.items.length}`)
  check('明细带原因字段', typeof s.items[0].reason === 'string')

  // 明细封顶 40
  const many = Array.from({ length: 60 }, (_, i) => ({ ...base, item_id: String(i), status: { is_delete: true } }))
  const big = accumulate(emptyScan(1), many)
  check('明细封顶 40 条', big.items.length === 40, `实际 ${big.items.length}`)
  check('计数不受封顶影响', big.deleted === 60, `实际 ${big.deleted}`)

  // item_title 常为空，标题要能退回 desc
  const noTitle = accumulate(emptyScan(1), [
    { ...base, item_title: '', desc: '真正的文案在这里', status: { is_delete: true } }
  ])
  check('标题为空时退回 desc', noTitle.items[0]?.title === '真正的文案在这里', noTitle.items[0]?.title)
}

console.log('\n[3] 合规分')
{
  check('无扫描 → null', platformComplianceScore(null) === null)
  check('空扫描 → null', platformComplianceScore(emptyScan(1)) === null)

  const clean = accumulate(emptyScan(1), Array.from({ length: 20 }, () => base))
  check('全正常 → 100', platformComplianceScore(clean) === 100, `${platformComplianceScore(clean)}`)

  const oneDel = accumulate(emptyScan(1), [base, { ...base, status: { is_delete: true } }])
  check('1 条下架 → 75', platformComplianceScore(oneDel) === 75, `${platformComplianceScore(oneDel)}`)

  const reviewOnly = accumulate(emptyScan(1), [base, { ...base, status_value: 141 }])
  const rs = platformComplianceScore(reviewOnly)
  check('只有审核中 → 扣得很少（≥95）', rs >= 95, `${rs}`)

  const disaster = accumulate(
    emptyScan(1),
    Array.from({ length: 10 }, () => ({ ...base, status: { is_delete: true } }))
  )
  check('10 条下架 → 封底 0，不会负数', platformComplianceScore(disaster) === 0, `${platformComplianceScore(disaster)}`)

  const mixed = accumulate(
    emptyScan(1),
    [...Array.from({ length: 18 }, () => base), { ...base, status: { is_prohibited: true } }, { ...base, status_value: 141 }]
  )
  const ms = platformComplianceScore(mixed)
  check('禁推 1 条 + 审核中 1 条 → 72', ms === 72, `${ms}`)
}

console.log('\n[4] 文案')
{
  const s = accumulate(emptyScan(1), [base, { ...base, status: { is_delete: true } }])
  check('结论里带处罚条数', /1 条有处罚记录/.test(reviewVerdict(s)), reviewVerdict(s))
  check('无扫描时不吹牛', /尚未拿到/.test(reviewVerdict(null)), reviewVerdict(null))
}

console.log(`\n${fails.length ? '❌' : '✅'} ${passed} 项通过${fails.length ? `，${fails.length} 项失败: ${fails.join(' / ')}` : ''}\n`)
process.exit(fails.length ? 1 : 0)
