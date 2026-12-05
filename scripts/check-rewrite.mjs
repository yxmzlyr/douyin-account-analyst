/**
 * 语义改写建议的断言。
 *
 * 这里只测一件事：改写建议是不是长在用户原句上。
 * 之前 3D 打印赛道的模板把「壁厚和摆放方式」「开模」硬写进改写里，
 * 用户讲光固化免开模，建议却让他去做注塑——主体被整个换掉，
 * 这种建议比不给建议更糟。所以断言的核心是：
 * 原句没有的名词，改写里不许出现；原文有的主语，改写里不许丢。
 *
 * 跑法：node scripts/check-rewrite.mjs
 */
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'

const out = path.join(os.tmpdir(), `sem-${Date.now()}.mjs`)
await build({
  entryPoints: [path.resolve('shared/rules/semantic.ts')],
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error'
})
const { detectSemantic } = await import(pathToFileURL(out).href)
fs.rmSync(out, { force: true })

let pass = 0
const fails = []

function ok(name, cond, detail) {
  if (cond) {
    pass += 1
    return
  }
  fails.push(`${name}${detail ? ` — ${detail}` : ''}`)
}

/** 原句里没出现、改写里也不许出现的工艺名词 */
const FORBIDDEN = ['注塑', '壁厚', '摆放方式', 'CNC', '车床', '模流']

function rewritesOf(text) {
  return detectSemantic(text, 'printing3d').map((f) => f.rewrite)
}

const cases = [
  '这个件悬垂完全不用加支撑，打出来直接就能装配，一体成型，精度分毫不差。',
  '光固化一体成型，这个异形水龙头配件原本要金属开模，现在一次成型，省掉开模费。',
  '复杂外壳居然不用开模，光固化打印一体成型，壁厚和摆放方式下面控制得比较稳。',
  '开模完全不用，一体成型，绝对精准。'
]

for (const text of cases) {
  const list = rewritesOf(text)
  ok(`有命中：${text.slice(0, 12)}…`, list.length > 0)

  for (const r of list) {
    // 原文没说的工艺词，改写里一个都不许冒出来
    const leaked = FORBIDDEN.filter((w) => r.includes(w) && !text.includes(w))
    ok(`不引入原文没有的名词：${text.slice(0, 10)}…`, leaked.length === 0, leaked.join('、'))

    // 原文提到的主语/工艺，改写里必须还在
    for (const kept of ['光固化', '开模', '一体成型'].filter((w) => text.includes(w))) {
      ok(`保留原文主语「${kept}」`, r.includes(kept), r)
    }

    // 降级词不许叠加成"基本基本"
    ok('没有重复的程度副词', !/(基本|大体|大多数|通常|一般|比较){2,}/.test(r), r)
    ok('改写非空且有内容', r.trim().length > 12, r)
  }
}

// 原文一个绝对化词都没有时，不能硬编"改后版本"，只能建议补适用范围。
// 注意「居然不用开模」里的「不用」也会被降级，所以这条用例要避开它，
// 否则测的就不是"无绝对化词"这条分支了。
const noAbsolute = '免打磨，一体成型，表面很干净。'
const soft = rewritesOf(noAbsolute).filter((r) => r.includes('适用范围'))
ok('无绝对化词时给的是补条件的建议', soft.length > 0, rewritesOf(noAbsolute).join(' / '))

if (fails.length) {
  console.error(`✗ 改写建议断言失败 ${fails.length} 项：`)
  for (const f of fails) console.error(`  - ${f}`)
  process.exit(1)
}
console.log(`✓ 改写建议断言全部通过（${pass} 项）`)
