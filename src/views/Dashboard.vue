<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { appState } from '../composables/useApp'
import { pct, num, pubTime } from '../utils/format'
import { annotateVideos } from '@shared/core/title'
import { benchmarkFor } from '@shared/core/benchmarks'
import type { Video } from '@shared/types'
import { videosUi } from '../state/videosUi'

/**
 * 概览只回答一个问题：今天先改哪一处。
 *
 * 版面按「当前问题 → 优先建议 → 判断依据 → 待复盘作品」四段排，
 * 用细线分隔，不堆卡片；点任意作品进入深色复盘台。
 */
const router = useRouter()

const bundle = computed(() => appState.bundle)
const account = computed(() => bundle.value?.account ?? null)
const weight = computed(() => bundle.value?.weight)
const compliance = computed(() => bundle.value?.compliance)
const positioning = computed(() => bundle.value?.positioning)
const videos = computed(() => bundle.value?.videos ?? [])
const playMedian = computed(() => bundle.value?.playMedian ?? 0)

/** 搜索入口：PC 端没有流量来源面板，account_search / post_search 是唯一能反映"主动找来"的量 */
const searchPanel = computed(() => {
  const p = bundle.value?.panels
  if (!p) return null
  const get = (key: string) => (p.extra ?? []).find((m) => m.key === key) ?? null
  const acc = get('account_search')
  const post = get('post_search')
  const profile = get('profile')
  if (!acc && !post) return null
  const series = acc?.series ?? post?.series ?? []
  const max = series.reduce((mx, s) => Math.max(mx, s.count ?? 0), 0)
  return {
    account: acc?.value ?? 0,
    post: post?.value ?? 0,
    profile: profile?.value ?? null,
    series,
    max: max || 1,
    total: (acc?.value ?? 0) + (post?.value ?? 0)
  }
})

/** 依据默认收起：首屏先给结论和建议，细节点开再看 */
const showDetails = ref(false)

/** 竖条高度：至少留 6% 让"0"也能看见一条底 */
function sparkHeight(value: number, max: number): string {
  const p = max > 0 ? value / max : 0
  return `${Math.max(6, Math.round(p * 100))}%`
}

const annotations = computed(() => annotateVideos(videos.value, bundle.value?.playMedian ?? 0))

/** 建议引擎给出的平台侧条目（有处罚时优先级 120，压过其它一切） */
const platformAdvice = computed(() => (bundle.value?.advice ?? []).find((a) => a.source === 'review') ?? null)

/** 还没起量：播放为 0，不能拿它判断内容好坏 */
const noPlay = computed(() => videos.value.filter((v) => v.metrics.playCount === 0))

/** 没进流量池：播放低于账号中位数 30%（排除 0 播放） */
const stuck = computed(() =>
  videos.value.filter((v) => playMedian.value > 0 && v.metrics.playCount > 0 && v.metrics.playCount < playMedian.value * 0.3)
)

/** 判断句点名的那几条，按播放升序——最该看的排最前 */
const stuckSorted = computed(() => [...stuck.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount))

const weakest = computed(() => {
  const list = weight.value?.dimensions ?? []
  return [...list].sort((a, b) => a.score / a.max - b.score / b.max)[0] ?? null
})

/** 样本量：播放过百才算一条能用作基线的作品 */
const sampleCount = computed(() => videos.value.filter((v) => v.metrics.playCount >= 100).length)
const thinSample = computed(() => sampleCount.value > 0 && sampleCount.value < 5)

/** 留存数据是否已经回来：次日才回填，没回来就不能对"留没留住"下判断 */
function hasRetention(v: Video): boolean {
  return v.metrics.exit2s !== null && v.metrics.finish5s !== null
}

/** 留存是否过关。这是判断"内容好不好"的唯一依据，别拿播放量反推内容 */
function retentionOk(v: Video): boolean {
  if (!hasRetention(v)) return false
  const { exit2s, finish5s } = v.metrics
  return exit2s! <= 0.4 && finish5s! >= 0.45
}

/** 播放最低的那条：判断和证据都围着它转 */
const worstVideo = computed(() =>
  videos.value.length ? [...videos.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount)[0] : null
)

/** 当前问题若是分发不足，所有证据都必须指向最低播放的非零作品。
 * 0 播放通常代表数据尚未回传，不能拿它替代已经进入分发的作品做留存判断。 */
const focusVideo = computed(() => stuckSorted.value[0] ?? worstVideo.value)

/** 播放最高的那条：用来对比"同一批内容，播放能差多少" */
const bestVideo = computed(() =>
  videos.value.length ? [...videos.value].sort((a, b) => b.metrics.playCount - a.metrics.playCount)[0] : null
)

/** 5 秒完播没到自己时长档健康线的条数——"出现什么异常"要有具体条数 */
const hookBad = computed(
  () =>
    videos.value.filter((v) => {
      const r = v.metrics.finish5s
      if (r === null) return false
      return r < benchmarkFor(v.metrics.durationSec).finish5sHealthy
    }).length
)

/**
 * 一句话判断：全页只有这一处用大字。
 *
 * 播放低有两种完全相反的原因，这里必须先分清楚：
 * 留存好 = 内容对味，是看到的人少；留存差 = 推进来的人没留住。
 */
const verdict = computed(() => {
  if (!videos.value.length) {
    return { main: '还没有作品数据', sub: '连接抖音创作者中心同步一次，这里就会出现今天的判断' }
  }
  if (stuck.value.length && focusVideo.value) {
    const low = focusVideo.value
    const raw = playMedian.value && low.metrics.playCount > 0 ? Math.round((low.metrics.playCount / playMedian.value) * 100) : 0
    // 低于 1% 时四舍五入会变成 0%，那等于说"没播放"，与事实不符
    const ratio = raw === 0 ? 1 : raw
    const st = retentionState()
    const sub = st.passes
      ? `只有你平时水平的 ${ratio}%——推是推出去了，点开的人太少`
      : st.fails.length
        ? `只有你平时水平的 ${ratio}%，而且点开的人大多没看下去`
        : `只有你平时水平的 ${ratio}%`
    return { main: `${stuck.value.length} 条作品播放明显偏低`, sub }
  }
  if (noPlay.value.length) {
    return {
      main: `${noPlay.value.length} 条作品还没有播放数据`,
      sub: '这几条采集到的播放是 0，多半是刚发布还没起量。等有播放了再判断内容与开头。'
    }
  }
  if (weakest.value && weakest.value.score / weakest.value.max < 0.7) {
    return { main: `最大短板：${weakest.value.label}`, sub: `六维里最短的一块，只拿到 ${weakest.value.score}/${weakest.value.max} 分` }
  }
  return { main: '各环节正常', sub: '四项都在基准线以上，按当前节奏继续发' }
})

/**
 * 判断背后的那几句人话（折叠在「判断依据」里）。
 * 和判断句、建议卡共用 retentionState()，三处说的必须是同一件事。
 */
const why = computed<string[]>(() => {
  if (!videos.value.length) return ['同步之后，这里会给出今天该改的那一处，以及判断的依据。']

  if (stuck.value.length && focusVideo.value) {
    const low = focusVideo.value
    const best = bestVideo.value
    const st = retentionState()
    const usual = playMedian.value ? num(Math.round(playMedian.value)) : '—'
    const gapLine =
      best && best.awemeId !== low.awemeId && low.metrics.playCount > 0
        ? `同一批里播放最高那条是 ${num(best.metrics.playCount)}，差了 ${Math.round(best.metrics.playCount / Math.max(1, low.metrics.playCount))} 倍。`
        : ''

    if (st.passes) {
      const lines = [
        `这条 ${num(low.metrics.playCount)} 播放，你平时水平是 ${usual} 左右。点开的人其实看下去了（${st.readout}），片子本身没毛病。`,
        '差的不是质量，是人数：这几条标题都在讲工艺和参数，只有本来就懂这行的人才会点。推荐没被克扣，是门口太窄。',
        gapLine + '想让数字涨，先把标题改成"替客户做成了什么"，封面换成成品图。内容一个字都不用改。'
      ]
      if (thinSample.value) {
        lines.push(`另外说明一句：你现在只有 ${sampleCount.value} 条作品，上面那个"平时水平"其实就是这几条的平均值，用它比高低不太稳。`)
      }
      return lines
    }

    if (st.fails.length) {
      const lines = [
        `这条 ${num(low.metrics.playCount)} 播放，${st.fails.map((e) => `${e.label} ${pct(e.value, 0)}`).join('、')}，没过线：推是推出去了，但推来的人在这几秒走掉。`,
        '这种情况先别动选题——前 5 秒修好，同样的选题能多活一倍。第一帧直接上结果，删掉开场白，第 4–5 秒放一句反常识的判断。'
      ]
      if (thinSample.value) {
        lines.push(`你现在只有 ${sampleCount.value} 条作品，样本偏少，这条结论先当方向看，攒够 5 条再校准。`)
      }
      return lines
    }

    return [
      `这条 ${num(low.metrics.playCount)} 播放，你平时水平是 ${usual} 左右。播放这端没出问题：推是推出去了，只是点开的人少。`,
      '留存（刷到后 2 秒内划走多少、前 5 秒看完多少）要第二天才回填，现在还判不了"点开的人到底留没留"。',
      '数据回来再看：2 秒跳出超过 40%，问题在开头；没超，就是选题太窄。两种改法相反，别提前动手。'
    ]
  }

  if (weakest.value) {
    return [
      `${weakest.value.label}是账号六维里最短的一块，它影响的是"能不能稳定进下一档推荐"，不是单条内容的好坏。`,
      '先把这块补上，同样的内容会拿到更多的量。'
    ]
  }
  return ['四项都在基准线以上，说明内容结构没问题。保持这个结构，把更新频率稳住就行。']
})

/** 清单上方那句横向归纳：把几条并成一句话，而不是让读者自己比 */
const stuckNote = computed(() => {
  const top = stuckSorted.value.slice(0, 5)
  if (!top.length || !playMedian.value) return ''
  const max = Math.max(...top.map((v) => v.metrics.playCount))
  const usual = Math.round(playMedian.value)
  const cut = Math.round(playMedian.value * 0.3)
  const rest = stuckSorted.value.length - top.length
  const tail = rest > 0 ? `剩下 ${rest} 条也没到 ${num(cut)}。` : ''
  const countLabel = stuckSorted.value.length < 5 ? `这 ${stuckSorted.value.length} 条` : '这 5 条'
  return `${countLabel}里最高的只有 ${num(max)} 播放，你平时一条能跑到 ${num(usual)} 左右。${tail}`
})

const avg = (arr: number[]) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null)

/**
 * 留存凭据的口径：优先用判断句点名的那一条自己的留存。
 * 旧版取全账号平均值，会出现「判断说没留住、凭据说都过了健康线」的矛盾。
 */
const evidenceScope = computed<{ vids: Video[]; label: string } | null>(() => {
  const low = focusVideo.value
  if (stuck.value.length && low && hasRetention(low)) return { vids: [low], label: '这条作品' }
  const set = stuck.value.filter(hasRetention)
  if (set.length) return { vids: set, label: `偏低的 ${set.length} 条` }
  const any = videos.value.filter(hasRetention)
  if (any.length) return { vids: any, label: '账号平均' }
  return null
})

const evidenceLabel = computed(() => evidenceScope.value?.label ?? '账号平均')

/** 判断、建议、结论三处共用的留存状态，避免各说各话 */
function retentionState(): { ready: typeof evidence.value; passes: boolean; fails: typeof evidence.value; readout: string } {
  const ready = evidence.value.filter((e) => e.value !== null)
  return {
    ready,
    passes: ready.length > 0 && ready.every((e) => e.ok),
    fails: ready.filter((e) => !e.ok),
    readout: ready.map((e) => `${e.label} ${pct(e.value, 0)}`).join('、')
  }
}

/** 三条留存凭据：数字 + 标签 + 阈值方向 + 达标徽标 */
const evidence = computed(() => {
  const src = evidenceScope.value?.vids ?? []
  const mean = (f: (m: Video['metrics']) => number | null): number | null =>
    avg(src.map((x) => f(x.metrics)).filter((x): x is number => x !== null))
  const exits = mean((m) => m.exit2s)
  const hooks = mean((m) => m.finish5s)
  const finish = mean((m) => m.finishRate)
  return [
    { key: 'exit2s', label: '2 秒跳出', value: exits, limit: '≤40%', ok: exits !== null ? exits <= 0.4 : null },
    { key: 'finish5s', label: '5 秒完播', value: hooks, limit: '≥45%', ok: hooks !== null ? hooks >= 0.45 : null },
    { key: 'finish', label: '完播率', value: finish, limit: '≥6%', ok: finish !== null ? finish >= 0.06 : null, empty: '未采集' }
  ]
})

/**
 * 今天到底改什么。
 * 结论之后必须紧跟一条能立刻动手的建议，并用大白话讲清"改哪、怎么改"。
 */
const suggestion = computed<{ title: string; detail: string; note: string; more: { title: string; detail: string }[] } | null>(() => {
  // 平台已经处罚过的，优先说它——这时候再教人改标题是答非所问
  const pa = platformAdvice.value
  if (pa) {
    return { title: pa.title, detail: pa.why, note: pa.how, more: [] }
  }

  if (!stuck.value.length) return null
  const { ready, passes, fails, readout } = retentionState()

  if (passes) {
    return {
      title: '内容不用改，改标题和封面',
      detail:
        '同一支片子，标题先说它能替客户做成什么、省下什么，再说用了什么工艺。现在这几条标题都在讲参数，圈外人一眼看不懂，自然不会点。封面同理：放成品，别放过程图。',
      note: `依据：${readout}（2 秒跳出＝刷到后 2 秒内划走的人占多少，5 秒完播＝前 5 秒看完的人占多少），都在合格线内——点开的人其实看下去了。`,
      more: [
        {
          title: '同一支片子，切两个人群各发一次',
          detail: '一条写圈内版（讲参数、讲工艺），一条写结果版（讲省了什么、做成了什么）。同样内容发两次，哪个人群播放高，下一条就往那边靠。'
        },
        {
          title: '封面统一换成成品图',
          detail: '现在封面多是过程图或建模界面，圈外人看不出"这是什么"。把做好的零件拍实、占满画面，配一句"这个件原本要开模"。'
        }
      ]
    }
  }
  if (fails.length) {
    return {
      title: '先把开头 5 秒修好，再去想流量',
      detail:
        '第一帧直接上结果，删掉所有开场白，第 4–5 秒放一句反常识的判断。同样的选题，开头修好，播放能多活一倍。',
      note: `依据：${fails.map((e) => `${e.label} ${pct(e.value, 0)}`).join('、')}，没过 ${fails[0].limit} 这条线——推给更多人，他们也在这几秒走掉。`,
      more: [
        {
          title: '对照播放最高那条，抄它的开头',
          detail: '翻出账号里播放最高的那条，只看前 3 秒：什么画面、第一句说了什么、字幕怎么排。用同样结构重做这条开头，内容还是你自己的。'
        },
        {
          title: '封面和第一帧用同一张',
          detail: '别一张成品图、一张过程图——用户点进来会对不上，觉得"点错了"就划走。'
        }
      ]
    }
  }
  return {
    title: '等一天再看，今天别改片子',
    detail:
      '留存（刷到后 2 秒内划走多少、前 5 秒看完多少）要第二天才回填。数据没回来就改开头，很可能把唯一做对的地方改坏。今天能做的是：下一条发布时把标题往大众靠一点。',
    note: '依据：这条作品的留存数据还没回填，现在只能确定"点开的人少"，还不能确定"点开的人留没留"。',
    more: [
      {
        title: '把这条和播放最高那条的封面并排放',
        detail: '两张截在一起比：哪张一眼知道"发生了什么"，就用哪张的结构重排这一条的封面。'
      }
    ]
  }
})

const overview = computed(() => bundle.value?.overview)

const avgExit2s = computed(() => avg(videos.value.map((v) => v.metrics.exit2s).filter((v): v is number => v !== null)))
const avgFinish5s = computed(() => avg(videos.value.map((v) => v.metrics.finish5s).filter((v): v is number => v !== null)))

/** 使用已采集作品的发布时间与播放量绘图，不把作品累计播放冒充成每日账号总量。 */
const trendRows = computed(() => (overview.value?.trend ?? []).slice(-14))
const trendPlayTotal = computed(() => trendRows.value.reduce((sum, item) => sum + item.play, 0))
const trendLinePath = computed(() => {
  const rows = trendRows.value
  if (!rows.length) return ''
  const max = Math.max(...rows.map((item) => item.play), 1)
  const points = rows.map((item, index) => {
    const x = rows.length === 1 ? 350 : 16 + (index / (rows.length - 1)) * 668
    const y = 102 - (item.play / max) * 90
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return `M ${points.join(' L ')}`
})
const trendPoints = computed(() => {
  const rows = trendRows.value
  if (!rows.length) return []
  const max = Math.max(...rows.map((item) => item.play), 1)
  return rows.map((item, index) => ({
    x: rows.length === 1 ? 350 : 16 + (index / (rows.length - 1)) * 668,
    y: 102 - (item.play / max) * 90,
    date: item.date,
    play: item.play
  }))
})

/** 近 14 天播放画成竖条：比折线安静，只交代"在涨还是在掉" */
const trendBars = computed(() => {
  const t = overview.value?.trend ?? []
  const vals = t.length ? t.map((x) => x.play) : [0, 0]
  const max = Math.max(...vals, 1)
  return vals.slice(-14).map((v) => `${Math.max(8, (v / max) * 100)}%`)
})

/** 账目行：三个次要分数压成一行，不占版面 */
const ledger = computed(() => {
  const items: { label: string; value: string }[] = []
  if (weight.value) items.push({ label: '账号分', value: `${weight.value.total} · ${weight.value.grade} 级` })
  if (compliance.value) items.push({ label: '合规', value: String(compliance.value.score) })
  if (positioning.value) items.push({ label: '定位一致度', value: pct(positioning.value.consistency, 0) })
  return items
})

const pendingNotes = computed(() => (bundle.value?.advice ?? []).filter((a) => a.source !== 'funnel').length)

function cleanTitle(t: string): string {
  return t.split('#')[0].trim() || t
}

function hookOf(id: string): number | null {
  const v = videos.value.find((x) => x.awemeId === id)
  return v ? v.metrics.finish5s : null
}

/** 每一行给一句判断，而不是把播放和完播率摆出来让人自己算 */
function rowFlag(v: Video): { text: string; low: boolean } | null {
  const play = v.metrics.playCount
  const median = playMedian.value
  if (play === 0) return { text: '暂无播放数据', low: true }
  if (hasRetention(v) && !retentionOk(v)) return { text: '开头劝退', low: true }
  if (median > 0 && play < median * 0.5) return { text: '内容过关·看的人少', low: true }
  if (median > 0 && play >= median) return { text: '跑得动', low: false }
  return null
}

/** 待复盘清单：先列播放偏低的，不够再补最近两条，最多 7 行 */
const reviewRows = computed(() => {
  const low = stuckSorted.value.slice(0, 5)
  const used = new Set(low.map((v) => v.awemeId))
  const rest = [...videos.value]
    .filter((v) => !used.has(v.awemeId))
    .sort((a, b) => b.publishAt - a.publishAt)
    .slice(0, Math.max(0, 7 - low.length))
  return [...low, ...rest]
})

/** 进入深色复盘台，并记住"该先看哪一条" */
function open(id: string | undefined): void {
  if (!id) return
  videosUi.focusId = id
  void router.push({ name: 'videos' })
}

/** 「打开待优化作品」：优先跳到播放最低那条 */
function openWorst(): void {
  open(stuckSorted.value[0]?.awemeId ?? videos.value[0]?.awemeId)
}

/** 「查看被处理的作品」：带上「被限」筛选，直接落到那条上 */
function openLimited(): void {
  const ids = (bundle.value?.review?.items ?? [])
    .filter((it) => it.kind !== 'reviewing' && it.kind !== 'warn')
    .map((it) => it.id)
  const hit = videos.value.find((v) => ids.includes(v.awemeId))
  videosUi.filter = 'limit'
  if (hit) videosUi.focusId = hit.awemeId
  void router.push({ name: 'videos' })
}

const syncedAt = computed(() => bundle.value?.profile?.lastSyncAt || appState.meta?.settings.lastSyncAt || 0)
</script>

<template>
  <div class="brief studio-dashboard">
    <header class="brief-head">
      <div>
        <p class="studio-eyebrow">创作者工作室　/　账号表现</p>
        <h1 class="page-title">先看数据，再决定下一步</h1>
        <p class="brief-meta">
          <span>{{ account?.nickname ?? '未连接账号' }}</span><span class="sep">·</span>
          <span class="num">{{ videos.length }}</span> 条作品
          <span v-if="bundle?.isDemo" class="demo-inline">演示数据</span>
        </p>
      </div>
      <p v-if="syncedAt" class="brief-time num">数据截至 {{ pubTime(syncedAt) }}</p>
    </header>

    <section class="studio-kpis" aria-label="账号关键指标">
      <article class="studio-kpi"><span>作品数量 <small>全部</small></span><b class="num">{{ num(videos.length) }}</b><small>当前账号已采集作品</small></article>
      <article class="studio-kpi"><span>账号中位播放 <small>有效样本</small></span><b class="num">{{ sampleCount ? num(Math.round(playMedian)) : '—' }}</b><small>{{ sampleCount }} 条作品达到样本线</small></article>
      <article class="studio-kpi"><span>2 秒跳出 <small>作品均值</small></span><b class="num" :class="{ 'studio-bad': avgExit2s !== null && avgExit2s > 0.4 }">{{ pct(avgExit2s, 0) }}</b><small>健康参考 ≤ 40%</small></article>
      <article class="studio-kpi"><span>5 秒完播 <small>作品均值</small></span><b class="num" :class="{ 'studio-good': avgFinish5s !== null && avgFinish5s >= 0.45 }">{{ pct(avgFinish5s, 0) }}</b><small>健康参考 ≥ 45%</small></article>
    </section>

    <div class="studio-mainrow">
      <section class="sec studio-trend">
        <div class="studio-card-head"><h2>播放趋势</h2><span>按发布时间　·　{{ trendRows.length ? `${trendRows[0]?.date}—${trendRows[trendRows.length - 1]?.date}` : '近 14 天' }}</span></div>
        <div class="studio-trend-total"><b class="num">{{ num(trendPlayTotal) }}</b><span>近 14 天发布作品的累计播放</span></div>
        <div v-if="trendRows.length" class="studio-line-chart">
          <svg viewBox="0 0 700 112" preserveAspectRatio="none" role="img" aria-label="近 14 天发布作品播放趋势">
            <path class="studio-gridline" d="M0 12H700M0 42H700M0 72H700M0 102H700" />
            <path class="studio-line" :d="trendLinePath" />
            <circle v-for="point in trendPoints" :key="point.date" class="studio-point" :cx="point.x" :cy="point.y" r="2.5" :aria-label="`${point.date} ${num(point.play)} 次播放`" />
          </svg>
        </div>
        <div v-else class="studio-chart-empty">同步作品数据后，这里会显示趋势。</div>
      </section>

      <section class="sec studio-priority">
        <div class="studio-card-head"><h2>优先建议</h2><span v-if="stuck.length" class="studio-status">需要复盘</span></div>
        <p class="studio-verdict">{{ verdict.main }}</p>
        <p class="problem-sub">{{ verdict.sub }}</p>
        <template v-if="suggestion">
          <h3 class="advice-title">{{ suggestion.title }}</h3>
          <p class="advice-detail">{{ suggestion.detail }}</p>
          <p v-if="platformAdvice" class="advice-how">{{ suggestion.note }}</p>
        </template>
        <div v-else class="studio-no-advice">{{ videos.length ? '目前没有需要优先处理的问题，保持节奏并继续观察。' : '连接抖音创作者中心并同步一次，工作室会给出账号判断。' }}</div>
        <div class="advice-actions">
          <button class="btn btn-primary" :disabled="!videos.length" @click="platformAdvice ? openLimited() : openWorst()">
            {{ platformAdvice ? '查看平台通知' : '打开待优化作品' }}
          </button>
          <button class="btn" :aria-expanded="showDetails" @click="showDetails = !showDetails">
            {{ showDetails ? '收起判断依据' : '查看判断依据' }}
          </button>
        </div>
      </section>
    </div>

    <div class="studio-bottomrow">
      <section class="sec studio-works">
        <div class="studio-card-head"><h2>待复盘作品</h2><RouterLink to="/videos" class="sec-link">查看全部 {{ videos.length }} 条　→</RouterLink></div>
        <div v-if="videos.length" class="tbl">
          <div class="tbl-head"><span>作品</span><span class="ta-r">播放</span><span class="ta-r">5 秒完播</span><span class="ta-r">判定</span><span></span></div>
          <button v-for="v in reviewRows.slice(0, 4)" :key="v.awemeId" class="tbl-row" @click="open(v.awemeId)">
            <span class="cell-title"><span class="title-text">{{ cleanTitle(v.title) }}</span><span class="title-meta">{{ pubTime(v.publishAt) }}</span></span>
            <span class="ta-r num">{{ num(v.metrics.playCount) }}</span>
            <span class="ta-r num">{{ pct(hookOf(v.awemeId), 0) }}</span>
            <span class="ta-r"><span v-if="rowFlag(v)" class="flag" :data-low="rowFlag(v)!.low">{{ rowFlag(v)!.text }}</span><span v-else class="flag-none">—</span></span>
            <span class="ta-r go">查看</span>
          </button>
        </div>
        <p v-else class="empty">同步之后，这里会列出需要逐条复盘的作品。</p>
        <div v-if="showDetails" class="studio-evidence">
          <div class="studio-card-head"><h2>判断依据</h2><span>留存取{{ evidenceLabel }}，播放按账号中位数比较</span></div>
          <div class="ev-grid">
            <div v-for="e in evidence" :key="e.key" class="ev" :data-ok="e.ok === null ? 'none' : e.ok ? 'yes' : 'no'">
              <span class="ev-label">{{ e.label }}</span><span class="ev-value num">{{ e.value === null ? '—' : pct(e.value, 0) }}</span>
              <span class="ev-bench">{{ e.value === null ? (e.empty ?? '次日回填') : `基准 ${e.limit}` }} <b v-if="e.ok !== null">{{ e.ok ? '达标' : '未达标' }}</b></span>
            </div>
          </div>
          <div class="why"><p v-for="(line, i) in why" :key="i">{{ line }}</p><p v-if="suggestion?.note" class="why-note">{{ suggestion.note }}</p>
            <ul v-if="suggestion?.more.length" class="more-actions"><li v-for="a in suggestion.more" :key="a.title"><span class="rest-title">{{ a.title }}</span><span class="rest-detail">{{ a.detail }}</span></li></ul>
          </div>
        </div>
      </section>

      <aside class="studio-aside">
        <section class="studio-side-metrics">
          <article class="sec studio-mini"><span>账号权重</span><b>{{ weight ? `${weight.total} / 100` : '—' }}</b><small>{{ weight?.grade ?? '同步后生成' }}</small></article>
          <article class="sec studio-mini"><span>定位一致度</span><b>{{ positioning ? pct(positioning.consistency, 0) : '—' }}</b><small>基于已采集作品</small></article>
          <RouterLink v-if="pendingNotes" to="/compliance" class="sec studio-review-link">平台与文案提醒 <b>{{ pendingNotes }} 条</b><span>→</span></RouterLink>
          <RouterLink v-else to="/compliance" class="sec studio-review-link"><span>合规检测</span><b>查看风险与建议</b><span>→</span></RouterLink>
        </section>
        <section class="sec studio-search">
          <div class="studio-card-head"><h2>搜索入口</h2><RouterLink to="/curves" class="sec-link">数据曲线　→</RouterLink></div>
          <template v-if="searchPanel">
            <div class="studio-search-values"><div><span>账号搜索</span><b class="num">{{ num(searchPanel.account) }}</b></div><div><span>作品搜索</span><b class="num">{{ num(searchPanel.post) }}</b></div></div>
            <div v-if="searchPanel.series.length > 1" class="search-sparks"><span v-for="(s, i) in searchPanel.series" :key="i" class="spark" :style="{ height: sparkHeight(s.count ?? 0, searchPanel.max) }" :title="`${s.date}：${s.count ?? 0}`" /></div>
            <p class="search-note">有人主动搜到你，是站内认知的直接证据。</p>
          </template>
          <p v-else class="empty">同步账号总览后，这里会显示账号搜索与作品搜索数据。</p>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.brief {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* ---------- 页头 ---------- */
.brief-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 2px 2px 6px;
}

.page-title {
  font-family: var(--font);
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.2;
  color: var(--ink);
}

.brief-meta {
  margin-top: 8px;
  font-size: 13px;
  color: var(--sub);
}

.brief-meta .num {
  color: var(--ink-2);
  font-family: var(--font-num);
  font-size: 12.5px;
}

.sep {
  margin: 0 6px;
  color: var(--line-strong);
}

.brief-time {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}

/* ---------- 区块 ---------- */
.sec {
  padding: 14px 16px 16px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.sec-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 10px;
}

.sec-title {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: -0.005em;
  color: var(--ink);
}

.idx {
  font-family: var(--font-num);
  font-size: 11.5px;
  letter-spacing: 0.04em;
  color: var(--muted);
}

.sec-note {
  font-size: 12px;
  color: var(--muted);
  text-align: right;
}

.sec-link {
  font-size: 12.5px;
  color: var(--accent);
}

.sec-link:hover {
  text-decoration: underline;
}

/* ---------- ① 问题 ---------- */
.problem {
  font-size: 19px;
  font-weight: 600;
  line-height: 1.5;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.problem-sub {
  margin-top: 6px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--ink-2);
}

.counts {
  margin-top: 12px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--sub);
}

.counts b {
  color: var(--signal);
  font-family: var(--font-num);
  font-weight: 600;
  font-size: 13.5px;
}

.empty {
  padding: 12px 0;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--sub);
}

/* ---------- ② 建议 ---------- */
.advice-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink);
}

.advice-detail {
  margin-top: 6px;
  max-width: 68ch;
  font-size: 14px;
  line-height: 1.75;
  color: var(--ink-2);
}

/* 平台建议的"怎么做"：比推断类建议更长，单独一段，别挤进 detail */
.advice-how {
  margin-top: 10px;
  padding-left: 12px;
  border-left: 2px solid var(--line);
  max-width: 68ch;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-3);
}

.advice-actions {
  display: flex;
  gap: 8px;
  margin-top: 14px;
}

/* ---------- ③ 依据 ---------- */
.ev-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr)) 1.1fr;
  gap: 1px;
  background: var(--line);
}

.ev {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  background: var(--surface);
}

.ev-label {
  font-size: 12px;
  color: var(--muted);
}

.ev-value {
  font-size: 24px;
  font-weight: 500;
  line-height: 1.2;
  color: var(--ink);
}

.ev[data-ok='no'] .ev-value {
  color: var(--signal);
}

.ev-bench {
  font-size: 11.5px;
  color: var(--muted);
}

.ev-bench b {
  margin-left: 6px;
  font-weight: 600;
}

.ev[data-ok='no'] .ev-bench b {
  color: var(--signal);
}

.ev[data-ok='yes'] .ev-bench b {
  color: var(--good);
}

.ev.trend {
  justify-content: space-between;
}

.sparks {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 44px;
  margin: 6px 0;
}

.spark {
  flex: 1;
  min-width: 0;
  background: var(--accent);
  opacity: 0.55;
}

/* ④ 搜索入口：三个数 + 一条竖条序列，不占版面 */
.search-row {
  display: flex;
  align-items: baseline;
  gap: 32px;
  margin: 10px 0 6px;
}

.search-num {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.search-num.dim {
  opacity: 0.65;
}

.search-num .num {
  font-size: 26px;
  font-family: var(--font-serif);
  line-height: 1;
}

.search-label {
  font-size: 12.5px;
  color: var(--ink-3);
}

.search-unit {
  font-size: 11.5px;
  color: var(--ink-3);
}

.search-sparks {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 34px;
  width: 100%;
  max-width: 520px;
  margin: 8px 0 2px;
}

/* 14 根竖条铺满整行会显得笨重，限宽后更像折线的替身 */
.search-sparks .spark {
  flex: 1 1 0;
  max-width: 22px;
  border-radius: 1px 1px 0 0;
}

.search-axis {
  display: flex;
  justify-content: space-between;
  max-width: 520px;
  font-size: 10.5px;
  color: var(--ink-3);
  font-family: var(--font-mono);
  letter-spacing: 0.02em;
}

.search-note {
  font-size: 12.5px;
  color: var(--ink-3);
  line-height: 1.7;
  margin-top: 12px;
}

.search-note strong {
  font-weight: 600;
  color: var(--ink-2);
}

.why {
  margin-top: 14px;
  padding-left: 14px;
  border-left: 2px solid var(--line-strong);
}

.why p {
  font-size: 13.5px;
  line-height: 1.85;
  color: var(--ink-2);
}

.why p + p {
  margin-top: 8px;
}

.why-note {
  color: var(--sub) !important;
  font-size: 12.5px !important;
}

.more-actions {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rest-title {
  display: block;
  font-size: 13px;
  color: var(--ink);
}

.rest-detail {
  display: block;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--sub);
}

.ledger {
  display: flex;
  align-items: center;
  gap: 20px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-size: 12px;
  color: var(--muted);
}

.ledger b {
  color: var(--ink-2);
  font-family: var(--font-num);
  font-size: 12.5px;
  margin-left: 4px;
}

.ledger a {
  margin-left: auto;
  color: var(--accent);
}

/* ---------- ④ 作品表 ---------- */
.tbl {
  border-top: 1px solid var(--line);
}

.tbl-head,
.tbl-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 90px 100px 132px 52px;
  gap: 14px;
  align-items: center;
}

.tbl-head {
  padding: 8px 8px;
  font-size: 11.5px;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}

.tbl-row {
  width: 100%;
  padding: 11px 8px;
  text-align: left;
  border-bottom: 1px solid var(--line);
  transition: background 0.14s var(--ease);
}

.tbl-row:hover {
  background: var(--surface-3);
}

.ta-r {
  text-align: right;
}

.cell-title {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.title-text {
  font-size: 13.5px;
  color: var(--ink);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.title-meta {
  font-size: 11.5px;
  color: var(--muted);
}

.num {
  font-family: var(--font-num);
  font-variant-numeric: tabular-nums;
  font-size: 12.5px;
  color: var(--ink-2);
}

.flag {
  font-size: 12px;
  color: var(--sub);
}

.flag[data-low='true'] {
  color: var(--signal);
}

.flag-none {
  color: var(--muted);
}

.go {
  font-size: 12.5px;
  color: var(--accent);
  opacity: 0.9;
}

/* ---------- 窄屏 ---------- */
@media (max-width: 900px) {
  .brief-head {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }

  .ev-grid {
    grid-template-columns: 1fr 1fr;
  }

  .tbl-head {
    display: none;
  }

  .tbl-row {
    grid-template-columns: minmax(0, 1fr) 74px 74px;
  }

  .tbl-row .ta-r:nth-child(4),
  .tbl-row .go {
    display: none;
  }
}

/* Creator studio skin — dashboard hierarchy follows the selected first preview. */
.studio-dashboard {
  gap: 14px;
  padding-top: 4px;
}

.brief-head {
  align-items: flex-end;
  padding: 2px 1px 4px;
}

.studio-eyebrow {
  margin-bottom: 8px;
  color: var(--accent);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
}

.page-title {
  font-size: 27px;
  font-weight: 700;
  letter-spacing: -0.045em;
}

.brief-meta {
  margin-top: 7px;
  font-size: 12px;
}

.demo-inline {
  display: inline-block;
  margin-left: 8px;
  padding: 3px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--on-accent-soft);
  font-size: 10px;
}

.studio-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 11px;
}

.studio-kpi {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
  padding: 14px 16px 13px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
}

.studio-kpi > span {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  color: var(--sub);
  font-size: 11px;
}

.studio-kpi > span small {
  color: var(--muted);
  font-size: 10px;
}

.studio-kpi > b {
  color: var(--ink);
  font-size: 24px;
  font-weight: 650;
  line-height: 1.2;
}

.studio-kpi > small {
  color: var(--muted);
  font-size: 10px;
}

.studio-kpi .studio-bad {
  color: var(--signal);
}

.studio-kpi .studio-good {
  color: var(--good);
}

.studio-mainrow,
.studio-bottomrow {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(310px, 0.8fr);
  gap: 14px;
}

.studio-mainrow > .sec,
.studio-bottomrow > .sec,
.studio-aside > .sec {
  min-width: 0;
  margin: 0;
  border-radius: var(--radius-lg);
}

.studio-trend {
  min-height: 292px;
  padding: 17px 19px 13px;
}

.studio-card-head {
  display: flex;
  min-height: 24px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.studio-card-head h2 {
  color: var(--ink);
  font-size: 13px;
  font-weight: 650;
}

.studio-card-head > span {
  color: var(--muted);
  font-size: 10px;
  text-align: right;
}

.studio-trend-total {
  display: flex;
  align-items: baseline;
  gap: 9px;
  margin-top: 14px;
}

.studio-trend-total b {
  color: var(--ink);
  font-size: 24px;
  font-weight: 650;
}

.studio-trend-total span {
  color: var(--sub);
  font-size: 10px;
}

.studio-line-chart {
  height: 124px;
  margin-top: 14px;
}

.studio-line-chart svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.studio-gridline {
  fill: none;
  stroke: var(--line);
  stroke-width: 0.7;
  vector-effect: non-scaling-stroke;
}

.studio-line {
  fill: none;
  stroke: var(--accent);
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-width: 1.5;
  vector-effect: non-scaling-stroke;
}

.studio-point {
  fill: var(--surface);
  stroke: var(--accent);
  stroke-width: 1.25;
  vector-effect: non-scaling-stroke;
}

.studio-chart-empty {
  display: grid;
  min-height: 190px;
  place-items: center;
  color: var(--muted);
  font-size: 12px;
}

.studio-priority {
  display: flex;
  min-height: 292px;
  flex-direction: column;
  padding: 18px 19px;
  border-color: var(--line);
  background: var(--accent-soft);
}

.studio-status {
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--bad-soft);
  color: var(--bad) !important;
  font-size: 10px !important;
}

.studio-verdict {
  margin-top: 17px;
  color: var(--ink);
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.035em;
  line-height: 1.35;
}

.studio-priority .problem-sub {
  margin-top: 6px;
  color: var(--sub);
  font-size: 11px;
  line-height: 1.65;
}

.studio-priority .advice-title {
  margin-top: 12px;
  font-size: 13px;
}

.studio-priority .advice-detail {
  margin-top: 5px;
  color: var(--sub);
  font-size: 10.5px;
  line-height: 1.65;
}

.studio-priority .advice-how {
  margin-top: 8px;
  font-size: 10px;
}

.studio-no-advice {
  margin-top: 12px;
  color: var(--sub);
  font-size: 11px;
  line-height: 1.7;
}

.studio-priority .advice-actions {
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 14px;
}

.studio-priority .btn {
  min-height: 36px;
  border-radius: 8px;
  font-size: 11px;
}

.studio-priority .btn:disabled {
  cursor: not-allowed;
  opacity: 0.52;
}

.studio-bottomrow {
  align-items: start;
}

.studio-works {
  padding: 14px 16px 8px;
}

.studio-works .tbl {
  margin-top: 10px;
}

.studio-works .tbl-head,
.studio-works .tbl-row {
  grid-template-columns: minmax(0, 1fr) 82px 88px 118px 40px;
  gap: 9px;
}

.studio-works .tbl-head {
  padding: 8px 5px;
  font-size: 10px;
}

.studio-works .tbl-row {
  min-height: 48px;
  padding: 8px 5px;
}

.studio-works .title-text {
  font-size: 11px;
}

.studio-works .title-meta,
.studio-works .flag,
.studio-works .flag-none,
.studio-works .go {
  font-size: 10px;
}

.studio-aside {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 10px;
}

.studio-side-metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 9px;
}

.studio-mini {
  display: flex;
  min-height: 82px;
  flex-direction: column;
  gap: 5px;
  padding: 13px 14px;
}

.studio-mini > span {
  color: var(--sub);
  font-size: 10px;
}

.studio-mini > b {
  color: var(--ink);
  font-size: 19px;
  font-weight: 650;
}

.studio-mini > small {
  color: var(--muted);
  font-size: 9px;
}

.studio-review-link {
  display: grid;
  grid-column: 1 / -1;
  grid-template-columns: 1fr auto;
  gap: 5px 12px;
  min-height: 70px;
  padding: 12px 14px;
}

.studio-review-link > span:first-child {
  color: var(--sub);
  font-size: 10px;
}

.studio-review-link > b {
  color: var(--ink);
  font-size: 11px;
  font-weight: 600;
}

.studio-review-link > span:last-child {
  grid-column: 2;
  grid-row: 1 / span 2;
  align-self: center;
  color: var(--accent);
}

.studio-search {
  padding: 14px 15px;
}

.studio-search-values {
  display: flex;
  gap: 22px;
  margin-top: 13px;
}

.studio-search-values > div {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}

.studio-search-values span {
  color: var(--sub);
  font-size: 10px;
}

.studio-search-values b {
  color: var(--ink);
  font-size: 18px;
}

.studio-search .search-sparks {
  height: 28px;
  margin-top: 10px;
}

.studio-search .search-note {
  margin-top: 9px;
  font-size: 10px;
}

.studio-evidence {
  margin-top: 14px;
  padding-top: 13px;
  border-top: 1px solid var(--line);
}

.studio-evidence .ev-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
  margin-top: 10px;
  background: transparent;
}

.studio-evidence .ev {
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
}

.studio-evidence .ev-value {
  font-size: 18px;
}

.studio-evidence .ev-bench {
  font-size: 9px;
}

@media (max-width: 1100px) {
  .studio-kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .studio-mainrow,
  .studio-bottomrow {
    grid-template-columns: minmax(0, 1fr);
  }

  .studio-aside {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .studio-side-metrics {
    grid-row: span 2;
  }
}

@media (max-width: 700px) {
  .studio-aside {
    display: flex;
  }

  .studio-works .tbl-row {
    grid-template-columns: minmax(0, 1fr) 64px 64px;
  }

  .studio-works .tbl-row .ta-r:nth-child(4),
  .studio-works .tbl-row .go {
    display: none;
  }
}
</style>
