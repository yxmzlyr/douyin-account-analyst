/**
 * 权重引擎的断言。
 *
 * 测的不是"分数好不好看"，而是四件容易悄悄错的事：
 *   1. 没数据时每一维都必须是中位分，不能虚空给高分；
 *   2. 面板齐全时涨粉/播放必须整组用面板，windowDays 要跟着面板走；
 *   3. 面板播放为 0 时不能拿 0 当分母，必须退回本地或判 none；
 *   4. 任何情况下 维度分 ≤ max、总分 ≤ 100。
 *
 * 跑法：node scripts/check-weight.mjs
 */
import { build } from 'esbuild'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import os from 'node:os'

const root = process.cwd()
const outfile = path.join(os.tmpdir(), `weight-${Date.now()}.mjs`)

await build({
  entryPoints: [path.join(root, 'shared/core/panels.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error'
})

const mod = await import(pathToFileURL(outfile).href)
const weightMod = await import(
  pathToFileURL(
    await bundle(path.join(root, 'shared/core/weight.ts'), `weight-only-${Date.now()}.mjs`)
  ).href
)

async function bundle(entry, name) {
  const out = path.join(os.tmpdir(), name)
  await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', logLevel: 'error' })
  return out
}

const { buildWeightInput } = mod
const { computeWeight } = weightMod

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

/** 造一条作品，只填权重会用到的字段 */
function mkVideo(over = {}) {
  return {
    awemeId: String(Math.random()).slice(2, 12),
    title: 't',
    desc: '',
    cover: '',
    tags: [],
    publishAt: Date.now() - 86400000,
    capturedAt: Date.now(),
    source: 'harvest',
    metrics: {
      playCount: 1000,
      likeCount: 30,
      commentCount: 3,
      shareCount: 2,
      collectCount: 5,
      durationSec: 30,
      exit2s: 0.3,
      finish5s: 0.6,
      finishRate: 0.25,
      coverCtr: 0.15,
      avgPlaySec: 12,
      retention: null,
      ...(over.metrics ?? {})
    },
    ...over
  }
}

function mkPanels(overview = {}, fans = {}, recentDays = 7) {
  const mk = (kv) =>
    Object.entries(kv).map(([key, value]) => ({
      key,
      label: key,
      value: typeof value === 'number' ? value : null,
      raw: String(value),
      trendPoints: 7
    }))
  return { overview: mk(overview), fans: mk(fans), recentDays, at: Date.now() }
}

const account = {
  nickname: '测试号',
  avatar: '',
  uid: '1',
  followerCount: 10000,
  followingCount: 10,
  totalLike: 5000,
  signature: '',
  updatedAt: Date.now()
}

console.log('\n[1] 无任何数据：每维应是中位，总分 50 上下')
let neutralTotal = 0
{
  const w = computeWeight(buildWeightInput({ videos: [], account: null, panels: null }))
  neutralTotal = w.total
  const neutral = w.dimensions.every((d) => Math.abs(d.score - d.max * 0.5) < d.max * 0.25 + 0.6)
  check('总分落在 50±6', Math.abs(w.total - 50) <= 6, `实际 ${w.total}`)
  check('六维都是中位附近', neutral, w.dimensions.map((d) => `${d.key}=${d.score}`).join(' '))
  check('来源为 none', buildWeightInput({ videos: [], account: null, panels: null }).source === 'none')
}

console.log('\n[2] 面板齐全 + 好作品：应明显高于中位')
{
  const videos = Array.from({ length: 8 }, () => mkVideo())
  const panels = mkPanels(
    {
      play_cnt: 50000,
      publish_cnt: 10,
      completion_rate_5s: 0.62,
      bounce_rate_2s: 0.28,
      cover_click_ratio: 0.22,
      avg_view_second: 15
    },
    { new_fans_cnt: 600, net_fans_cnt: 580, total_fans_cnt: 10600 }
  )
  const input = buildWeightInput({
    videos,
    account,
    panels,
    verticality: 0.85,
    complianceScore: 95
  })
  const w = computeWeight(input)
  const growth = w.dimensions.find((d) => d.key === 'growth')
  check('来源为 panels', input.source === 'panels', `实际 ${input.source}`)
  check('windowDays 跟随面板', input.windowDays === 7, `实际 ${input.windowDays}`)
  check('涨粉/播放取面板值', input.followerGain === 600 && input.windowPlays === 50000)
  // 转粉率 1.2%：在"健康 0.5%–2%"里属中上，应该拿到 max 的一半以上
  check('总分比中位高 15 分以上', w.total >= neutralTotal + 15, `${neutralTotal} → ${w.total}`)
  check('涨粉效率超过 8/15', growth.score > 8, `实际 ${growth.score}`)
  check('涨粉文案带窗口天数', growth.evidence.includes('近 7 天'), growth.evidence)
}

console.log('\n[3] 面板齐全 + 差数据：应明显低于中位')
{
  const videos = Array.from({ length: 8 }, () =>
    mkVideo({
      metrics: { exit2s: 0.62, finish5s: 0.18, finishRate: 0.05, coverCtr: 0.05, likeCount: 2, commentCount: 0, shareCount: 0, collectCount: 0 }
    })
  )
  const panels = mkPanels(
    { play_cnt: 3000, completion_rate_5s: 0.15, bounce_rate_2s: 0.6, cover_click_ratio: 0.05 },
    { new_fans_cnt: 0, net_fans_cnt: -20, total_fans_cnt: 10000 }
  )
  const w = computeWeight(buildWeightInput({ videos, account, panels, verticality: 0.2, complianceScore: 40 }))
  check('总分比中位低 8 分以上', w.total <= neutralTotal - 8, `${neutralTotal} → ${w.total}`)
}

console.log('\n[4] 面板播放为 0：不能拿 0 当分母')
{
  const videos = [mkVideo(), mkVideo()]
  const panels = mkPanels({ play_cnt: 0 }, { new_fans_cnt: 10 })
  const withLocal = buildWeightInput({
    videos,
    account,
    panels,
    localFollowerGain: 120,
    localWindowPlays: 24000
  })
  check('退回本地 30 天', withLocal.source === 'local', `实际 ${withLocal.source}`)
  check('本地窗口 = 30 天', withLocal.windowDays === 30)

  const noLocal = buildWeightInput({ videos, account, panels })
  check('无本地面板播放为 0 → none', noLocal.source === 'none', `实际 ${noLocal.source}`)
  check('涨粉置空，不混用', noLocal.followerGain === null && noLocal.windowPlays === null)
}

console.log('\n[5] extra 面板（首页总览 v2）不影响权重，但可单独读取')
{
  const base = mkPanels({ play_cnt: 50000 }, { new_fans_cnt: 600 })
  const withExtra = { ...base, extra: mkPanels({ account_search: 120, post_search: 45 }).overview }
  const a = buildWeightInput({ videos: [mkVideo()], account, panels: base })
  const b = buildWeightInput({ videos: [mkVideo()], account, panels: withExtra })
  check('涨粉/播放不受 extra 干扰', a.followerGain === b.followerGain && a.windowPlays === b.windowPlays)
  check('搜索流量可读', mod.panelValue(withExtra, 'extra', 'account_search') === 120)
  check('缺失时为 null', mod.panelValue(withExtra, 'extra', 'nope') === null)
}

console.log('\n[6] 不变式：维度分 ≤ max，总分 ≤ 100')
{
  const cases = [
    { panels: null, videos: [] },
    { panels: mkPanels({ play_cnt: 1e9, completion_rate_5s: 1, bounce_rate_2s: 0, cover_click_ratio: 1 }, { new_fans_cnt: 1e6 }, 30), videos: Array.from({ length: 20 }, () => mkVideo({ metrics: { exit2s: 0, finish5s: 1, finishRate: 1, coverCtr: 1 } })) }
  ]
  let ok = true
  for (const c of cases) {
    const w = computeWeight(buildWeightInput({ videos: c.videos, account, panels: c.panels, verticality: 1, complianceScore: 100 }))
    for (const d of w.dimensions) if (d.score > d.max + 0.001 || d.score < 0) ok = false
    if (w.total > 100 || w.total < 0) ok = false
  }
  check('极端输入不越界', ok)
}

console.log(`\n${fails.length ? '❌' : '✅'} ${passed} 项通过${fails.length ? `，${fails.length} 项失败: ${fails.join(' / ')}` : ''}\n`)
process.exit(fails.length ? 1 : 0)
