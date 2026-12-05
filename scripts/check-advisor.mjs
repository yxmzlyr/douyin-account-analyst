/**
 * 建议引擎的断言。
 *
 * 核心是"别答非所问"：被平台处理过的作品，建议必须先谈分发，
 * 而不是继续教人改标题。另外「审核中」不该催人行动——它还没结论。
 *
 * 跑法：node scripts/check-advisor.mjs
 */
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import os from 'node:os'

const root = process.cwd()
const outfile = path.join(os.tmpdir(), `advisor-${Date.now()}.mjs`)

await build({
  entryPoints: [path.join(root, 'shared/core/advisor.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error'
})

const { buildAdvice } = await import(pathToFileURL(outfile).href)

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

const empty = { videos: [], weight: null, compliance: null, positioning: null, worstFunnel: null }

function scan(over = {}) {
  return {
    total: 20,
    ok: 20,
    deleted: 0,
    prohibited: 0,
    abnormal: 0,
    reviewing: 0,
    warn: 0,
    items: [],
    at: Date.now(),
    ...over
  }
}

console.log('\n[1] 没有审核数据：不该出现审核类建议')
{
  const out = buildAdvice({ ...empty })
  check('无 review 字段 → 空清单', out.length === 0, `实际 ${out.length} 条`)
  const out2 = buildAdvice({ ...empty, review: scan() })
  check('全正常的 scan → 无审核建议', out2.filter((a) => a.source === 'review').length === 0)
}

console.log('\n[2] 有处罚：必须排第一，且说清"先看通知"')
{
  const out = buildAdvice({
    ...empty,
    videos: [],
    review: scan({
      abnormal: 1,
      items: [{ id: 'a', title: '带联系方式的这条', kind: 'abnormal', reason: '仅推荐给粉丝' }]
    })
  })
  const first = out[0]
  check('首条是审核建议', first?.source === 'review', first?.source)
  check('标题带条数', /先处理 1 条/.test(first?.title ?? ''), first?.title)
  check('理由点名到具体作品', /带联系方式的这条/.test(first?.why ?? ''), '')
  check('做法里提到内容管理', /内容管理/.test(first?.how ?? ''), '')
  check('做法里提到申述', /申述/.test(first?.how ?? ''), '')
  check('优先级高于合规（120 > 100）', first?.priority === 120, `${first?.priority}`)
}

console.log('\n[3] 只有风险提示：催改但不夸大成处罚')
{
  const out = buildAdvice({ ...empty, review: scan({ warn: 2, ok: 18 }) })
  const reviewItems = out.filter((a) => a.source === 'review')
  check('产生 1 条提示类建议', reviewItems.length === 1, `实际 ${reviewItems.length}`)
  check('不是处罚那条', reviewItems[0]?.id === 'adv-review-warn', reviewItems[0]?.id)
  check('标题带提示条数', /2 条作品收到风险提示/.test(reviewItems[0]?.title ?? ''), reviewItems[0]?.title)
}

console.log('\n[4] 只有审核中：不该催人')
{
  const out = buildAdvice({ ...empty, review: scan({ reviewing: 3, ok: 17 }) })
  check('审核中不产生建议', out.filter((a) => a.source === 'review').length === 0)
}

console.log('\n[5] 排序与上限')
{
  const out = buildAdvice({
    ...empty,
    videos: [],
    review: scan({ deleted: 2, items: [{ id: 'b', title: '被删的那条', kind: 'deleted', reason: '' }] }),
    weight: null
  })
  const desc = out.every((a, i) => i === 0 || out[i - 1].priority >= a.priority)
  check('优先级单调不增', desc, out.map((a) => a.priority).join(','))
  check('最多 6 条', out.length <= 6, `${out.length}`)
}

console.log(`\n${fails.length ? '❌' : '✅'} ${passed} 项通过${fails.length ? `，${fails.length} 项失败: ${fails.join(' / ')}` : ''}\n`)
process.exit(fails.length ? 1 : 0)
