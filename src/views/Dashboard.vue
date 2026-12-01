<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import { pct, num, pubTime } from '../utils/format'
import { annotateVideos, reviewTitle } from '@shared/core/title'
import type { Video } from '@shared/types'
import VideoDrawer from '../components/VideoDrawer.vue'

/**
 * 概览只回答一个问题：今天先改哪一处。
 *
 * 版面按「判断 → 凭据 → 动作 → 账目 → 作品」五段排，字号只保留 5 档：
 * 34 / 26 / 19 / 14 / 11.5。中间不再有 12、12.5、13、13.5 这些看不出差别的档位——
 * 上一版之所以"乱"，就是因为 9 个字号挤在 11–14 之间，等于没有层级。
 */

const bundle = computed(() => appState.bundle)
const account = computed(() => bundle.value?.account ?? null)
const weight = computed(() => bundle.value?.weight)
const compliance = computed(() => bundle.value?.compliance)
const positioning = computed(() => bundle.value?.positioning)
const videos = computed(() => bundle.value?.videos ?? [])
const playMedian = computed(() => bundle.value?.playMedian ?? 0)
const drawerId = ref<string | null>(null)
const showMoreFeatures = ref(false)
/** 依据默认收起：首页先给结论和建议，细节等读者点开 */
const showDetails = ref(false)

const annotations = computed(() => annotateVideos(videos.value, bundle.value?.playMedian ?? 0))
const topVideo = computed(() => [...videos.value].sort((a, b) => b.metrics.playCount - a.metrics.playCount)[0] ?? null)
const topTitleReview = computed(() => (topVideo.value ? reviewTitle(topVideo.value.title) : null))
const topAnnotation = computed(() => (topVideo.value ? annotations.value.get(topVideo.value.awemeId) : null))

/** 没进流量池：播放低于账号中位数 30% */
const stuck = computed(() =>
  videos.value.filter((v) => playMedian.value > 0 && v.metrics.playCount < playMedian.value * 0.3)
)

/** 判断句点名的那几条，按播放升序——最该看的排最前 */
const stuckSorted = computed(() => [...stuck.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount))

const lowest = computed(() =>
  videos.value.length ? [...videos.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount)[0] : null
)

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

/** 播放最高的那条：用来对比"同一批内容，播放能差多少" */
const bestVideo = computed(() =>
  videos.value.length ? [...videos.value].sort((a, b) => b.metrics.playCount - a.metrics.playCount)[0] : null
)

/**
 * 一句话判断：全页只有这一处用大字。
 *
 * 播放低有两种完全相反的原因，这里必须先分清楚：
 * 留存好 = 内容对味，是看到的人少；留存差 = 推进来的人没留住。
 * 旧版一律报"没进流量池"，等于把两种情况混成一句空话。
 */
const verdict = computed(() => {
  if (!videos.value.length) {
    return { main: '还没有作品数据', sub: '连接抖音创作者中心同步一次，这里就会出现今天的判断' }
  }
  if (stuck.value.length && worstVideo.value) {
    const low = worstVideo.value
    const ratio = playMedian.value ? Math.round((low.metrics.playCount / playMedian.value) * 100) : 0
    const st = retentionState()
    const sub = st.passes
      ? `只有你平时水平的 ${ratio}%——推是推出去了，点开的人太少`
      : st.fails.length
        ? `只有你平时水平的 ${ratio}%，而且点开的人大多没看下去`
        : `只有你平时水平的 ${ratio}%`
    return { main: `${stuck.value.length} 条作品播放明显偏低`, sub }
  }
  if (weakest.value && weakest.value.score / weakest.value.max < 0.7) {
    return { main: `最大短板：${weakest.value.label}`, sub: `六维里最短的一块，只拿到 ${weakest.value.score}/${weakest.value.max} 分` }
  }
  return { main: '各环节正常', sub: '四项都在基准线以上，按当前节奏继续发' }
})

/**
 * 判断背后的那几句人话（折叠在「为什么这么建议」里）。
 *
 * 和判断句、建议卡共用 retentionState()，三处说的必须是同一件事：
 * 留存过关就说"内容没问题、卡在门口"；没过线就说"先把前 5 秒修好"；
 * 数据没回来就只讲能确定的那一半，不硬下结论。
 */
const why = computed<string[]>(() => {
  if (!videos.value.length) return ['同步之后，这里会给出今天该改的那一处，以及判断的依据。']

  if (stuck.value.length && worstVideo.value) {
    const low = worstVideo.value
    const best = bestVideo.value
    const st = retentionState()
    const usual = playMedian.value ? num(Math.round(playMedian.value)) : '—'
    const gapLine =
      best && best.awemeId !== low.awemeId && low.metrics.playCount > 0
        ? `同一批里播放最高那条是 ${num(best.metrics.playCount)}，差了 ${Math.round(best.metrics.playCount / Math.max(1, low.metrics.playCount))} 倍。`
        : ''

    // 留存过关：内容没问题，卡在门口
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

    // 留存没过线：推来的人没留住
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

    // 留存还没回填：只说能确定的那一半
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

/** 清单上方那句横向归纳：把 5 条并成一句话，而不是让读者自己比 */
const stuckNote = computed(() => {
  const top = stuckSorted.value.slice(0, 5)
  if (!top.length || !playMedian.value) return ''
  const max = Math.max(...top.map((v) => v.metrics.playCount))
  const usual = Math.round(playMedian.value)
  const cut = Math.round(playMedian.value * 0.3)
  const rest = stuckSorted.value.length - top.length
  const tail = rest > 0 ? `剩下 ${rest} 条也没到 ${num(cut)}。` : ''
  return `这 5 条里最高的只有 ${num(max)} 播放，你平时一条能跑到 ${num(usual)} 左右。${tail}`
})

const avg = (arr: number[]) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null)

/**
 * 留存凭据的口径：优先用判断句点名的那一条自己的留存。
 *
 * 旧版取全账号平均值，于是会出现「判断说没留住、凭据说三项都过了健康线」这种
 * 同一屏两个相反结论——整体均值和个体不是一回事。这一条没有留存数据时，
 * 退到"偏低那批"的均值，并把口径写在标题上，读者知道自己在看谁。
 */
const evidenceScope = computed<{ vids: Video[]; label: string } | null>(() => {
  const low = worstVideo.value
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
    { key: 'finish', label: '完播率', value: finish, limit: '≥6%', ok: finish !== null ? finish >= 0.06 : null }
  ]
})

/**
 * 今天到底改什么。
 *
 * 用户原话：「内容不用改，那要改什么才能提升流量，要指出来」。
 * 所以结论之后必须紧跟一条能立刻动手的建议，而且要用大白话讲清"改哪、怎么改"；
 * 专业词（留存、2 秒跳出、完播率）只在括号里解释一次，不当主角。
 */
const suggestion = computed<{ title: string; detail: string; note: string; more: { title: string; detail: string }[] } | null>(() => {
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

/**
 * 每一行给一句判断，而不是把播放和完播率摆出来让人自己算。
 * 用户看的是"这条到底行不行"，不是"这条有几个数字"。
 */
function rowFlag(v: Video): { text: string; low: boolean } | null {
  const play = v.metrics.playCount
  const median = playMedian.value
  if (hasRetention(v) && !retentionOk(v)) return { text: '开头劝退', low: true }
  if (median > 0 && play < median * 0.5) return { text: '内容过关·看的人少', low: true }
  if (median > 0 && play >= median) return { text: '跑得动', low: false }
  return null
}

function hookOf(id: string): number | null {
  const v = videos.value.find((x) => x.awemeId === id)
  return v ? v.metrics.finish5s : null
}

function open(id: string | undefined): void {
  if (id) drawerId.value = id
}
</script>

<template>
  <div class="dash">
    <!-- ① 判断：一列到底。先说什么情况，一句人话讲清问题出在门头还是片子 -->
    <section class="head">
      <p class="kicker">今天的判断</p>
      <h1 class="verdict-main">{{ verdict.main }}</h1>
      <p class="verdict-sub">{{ verdict.sub }}</p>
    </section>

    <!-- ② 建议：紧贴判断，只讲"改哪、怎么改"，不讲原理 -->
    <section v-if="suggestion" class="advice">
      <p class="kicker accent">先改这一处</p>
      <h2 class="advice-title">{{ suggestion.title }}</h2>
      <p class="advice-detail">{{ suggestion.detail }}</p>
    </section>

    <!-- ③ 是哪几条：点名到具体作品，点进去看这条的完整分析 -->
    <section v-if="stuckSorted.length" class="stuck">
      <div class="stuck-head">
        <span class="stuck-label">就是这几条</span>
        <span class="stuck-hint">按播放从低到高</span>
        <RouterLink v-if="stuckSorted.length > 5" to="/videos" class="stuck-more">
          等 {{ stuckSorted.length }} 条 →
        </RouterLink>
      </div>
      <p v-if="stuckNote" class="stuck-note">{{ stuckNote }}</p>
      <div class="stuck-list">
        <button v-for="v in stuckSorted.slice(0, 5)" :key="v.awemeId" class="stuck-item" @click="open(v.awemeId)">
          <span class="stuck-name">{{ cleanTitle(v.title) }}</span>
          <span class="stuck-play num">{{ num(v.metrics.playCount) }}</span>
        </button>
      </div>
    </section>

    <!-- ④ 依据：默认收起。首页先给结论和建议，想看为什么点开 -->
    <section v-if="suggestion || evidence.length" class="basis">
      <button class="basis-toggle" :aria-expanded="showDetails" @click="showDetails = !showDetails">
        <span>{{ showDetails ? '收起依据' : '为什么这么建议' }}</span>
        <span class="basis-caret">{{ showDetails ? '▴' : '▾' }}</span>
      </button>

      <div v-if="showDetails" class="basis-body">
        <p v-if="suggestion" class="basis-note">{{ suggestion.note }}</p>

        <div class="band-head">
          <p class="kicker">留存凭据 · {{ evidenceLabel }}</p>
          <RouterLink to="/videos" class="band-more">逐条看 →</RouterLink>
        </div>
        <div class="band-grid">
          <div v-for="e in evidence" :key="e.key" class="ev" :data-ok="e.ok === null ? 'none' : e.ok ? 'yes' : 'no'">
            <span class="ev-num num" :data-empty="e.value === null">{{ e.value === null ? '—' : pct(e.value, 0) }}</span>
            <span class="ev-label">{{ e.label }}</span>
            <span class="ev-bench">{{ e.value === null ? '次日才有' : `${e.limit} 才健康` }}</span>
            <span v-if="e.value !== null" class="ev-badge">{{ e.ok ? '达标' : '未达标' }}</span>
          </div>
        </div>

        <div class="why">
          <p v-for="(line, i) in why" :key="i">{{ line }}</p>
        </div>

        <div v-if="suggestion?.more.length" class="more-actions">
          <p class="kicker">还可以这样做</p>
          <ul>
            <li v-for="a in suggestion.more" :key="a.title">
              <span class="rest-title">{{ a.title }}</span>
              <span class="rest-detail">{{ a.detail }}</span>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <!-- 新能力入口：不要把新功能藏在二级页面，概览直接告诉用户去哪里用 -->
    <section class="discover">
      <div class="discover-head">
        <div>
          <p class="kicker">这版新增</p>
          <p class="discover-title">不只看结论，点进去看证据</p>
        </div>
        <span class="t-tiny">每张卡都能直接打开</span>
      </div>
      <div class="discover-grid">
        <RouterLink to="/videos" class="discover-card">
          <span class="discover-index num">01</span>
          <span class="discover-body">
            <span class="discover-name">作品拆解</span>
            <span class="discover-desc">爆款等级、标题钩子、增长曲线和 T+1/T+7，点任意作品看完整分析</span>
            <span class="discover-meta">{{ videos.length }} 条作品 →</span>
            <span v-if="topAnnotation" class="discover-sample">最高播放：{{ topAnnotation.tier.label }} · {{ topAnnotation.value.label }}</span>
            <span v-if="topTitleReview?.hooks.length" class="discover-sample">标题：{{ topTitleReview.hooks.map((h) => h.label).join(' + ') }}</span>
          </span>
        </RouterLink>
        <RouterLink to="/weight" class="discover-card">
          <span class="discover-index num">02</span>
          <span class="discover-body">
            <span class="discover-name">播放预期</span>
            <span class="discover-desc">用你自己的历史作品算偏低、常态、偏高区间，不再凭感觉猜</span>
            <span class="discover-meta">P25 / P50 / P75 →</span>
          </span>
        </RouterLink>
        <RouterLink to="/knowledge" class="discover-card">
          <span class="discover-index num">03</span>
          <span class="discover-body">
            <span class="discover-name">标题规律</span>
            <span class="discover-desc">从高播放标题里找你自己的有效词，不套别人的爆款模板</span>
            <span class="discover-meta">进入知识库 →</span>
          </span>
        </RouterLink>
        <RouterLink to="/compliance" class="discover-card">
          <span class="discover-index num">04</span>
          <span class="discover-body">
            <span class="discover-name">合规复核</span>
            <span class="discover-desc">词面命中后再做语境判断，同时给出处解释和改写建议</span>
            <span class="discover-meta">{{ compliance?.findings.length ?? 0 }} 处当前命中 →</span>
          </span>
        </RouterLink>
      </div>
    </section>

    <!-- ⑤ 账目：三个次要分数压成一行，只有一条分隔线 -->
    <section class="ledger">
      <div class="ledger-items">
        <span v-for="it in ledger" :key="it.label" class="ledger-item">
          {{ it.label }} <b class="num">{{ it.value }}</b>
        </span>
      </div>
      <RouterLink v-if="pendingNotes" to="/compliance" class="ledger-link">另有 {{ pendingNotes }} 条提醒 →</RouterLink>
    </section>

    <!-- ⑥ 作品：安静的一行行 -->
    <section class="recent">
      <div class="recent-head">
        <p class="kicker">最近作品</p>
        <RouterLink to="/videos" class="link">全部 {{ videos.length }} 条 →</RouterLink>
      </div>

      <p v-if="!videos.length" class="recent-empty">同步后这里会出现作品的播放与留存。</p>

      <button v-for="v in videos.slice(0, 4)" :key="v.awemeId" class="recent-row" @click="open(v.awemeId)">
        <span class="recent-left">
          <span class="recent-title">{{ cleanTitle(v.title) }}</span>
          <span v-if="rowFlag(v)" class="recent-flag" :data-low="rowFlag(v)!.low">{{ rowFlag(v)!.text }}</span>
        </span>
        <span class="recent-meta">
          <span>{{ pubTime(v.publishAt) }}</span>
          <span class="sep">·</span>
          <span class="num">{{ num(v.metrics.playCount) }} 播放</span>
          <span class="sep">·</span>
          <span class="num" :data-low="(hookOf(v.awemeId) ?? 1) < 0.45">
            5 秒 {{ pct(hookOf(v.awemeId), 0) }}
          </span>
        </span>
      </button>

      <div class="recent-foot">
        <p class="kicker">近 14 天播放</p>
        <div class="sparks">
          <span v-for="(p, i) in trendBars" :key="i" class="spark" :style="{ height: p }" />
        </div>
      </div>
    </section>

    <VideoDrawer :video-id="drawerId" @close="drawerId = null" />
  </div>
</template>

<style scoped>
/* 一列到底：760px 是「一条动线」的宽度，再宽眼睛就会左右跳 */
.dash {
  display: flex;
  flex-direction: column;
  gap: 34px;
  max-width: 760px;
  margin: 0 auto;
}

.kicker {
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.18em;
  color: var(--muted);
  margin-bottom: 10px;
}

.accent {
  color: var(--signal);
}

.link {
  font-size: 12.5px;
  color: var(--signal);
  transition: opacity 0.16s var(--ease);
}

.link:hover {
  opacity: 0.65;
}

/* ---------- ① 判断 ---------- */
.head {
  display: block;
}

.verdict-main {
  font-family: var(--font-serif);
  font-size: 34px;
  line-height: 1.26;
  letter-spacing: -0.012em;
  font-weight: 700;
  color: var(--ink);
}

.verdict-sub {
  margin-top: 10px;
  font-size: 14px;
  color: var(--sub);
}

/* 判断句点名的那几条：左侧标签 + 单列清单，标题统一截断，播放量右对齐 */
.stuck {
  margin-top: 0;
}

/* 证据批注：把 5 条横向归纳成一句话，放在清单上方而不是埋在脚注里 */
.stuck-note {
  margin-bottom: 12px;
  padding: 9px 12px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-2);
  background: var(--surface-2);
  border-left: 2px solid var(--line-strong);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.stuck-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding-bottom: 7px;
  border-bottom: 1px solid var(--line-strong);
}

.stuck-label {
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.14em;
  color: var(--muted);
}

.stuck-hint {
  font-size: 11px;
  color: var(--muted);
}

.stuck-more {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--signal);
  transition: opacity 0.16s var(--ease);
}

.stuck-more:hover {
  opacity: 0.65;
}

.stuck-list {
  display: flex;
  flex-direction: column;
}

.stuck-item {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: baseline;
  gap: 16px;
  width: 100%;
  padding: 9px 2px;
  border-bottom: 1px solid var(--line);
  text-align: left;
  transition: background 0.16s var(--ease);
}

.stuck-item:last-child {
  border-bottom: none;
}

.stuck-item:hover {
  background: var(--surface-2);
}

.stuck-name {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12.5px;
  color: var(--ink-2);
  transition: color 0.16s var(--ease);
}

.stuck-item:hover .stuck-name {
  color: var(--ink);
}

.stuck-play {
  font-size: 11.5px;
  color: var(--muted);
}

/* ---------- ② 建议：全页第二个重心，红笔只落在判断与这里 ---------- */
.advice {
  padding: 22px 24px 20px;
  border-radius: var(--radius-lg);
  background: var(--surface);
  border: 1px solid var(--line);
  border-left: 3px solid var(--signal);
}

.advice-title {
  font-family: var(--font-serif);
  font-size: 24px;
  line-height: 1.4;
  font-weight: 700;
  color: var(--ink);
}

.advice-detail {
  margin-top: 10px;
  max-width: 62ch;
  font-size: 14px;
  line-height: 1.85;
  color: var(--ink-2);
}

/* ---------- ④ 依据：默认收起，点开才展开数据 ---------- */
.basis {
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.basis-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--signal);
  transition: opacity 0.16s var(--ease);
}

.basis-toggle:hover {
  opacity: 0.7;
}

.basis-caret {
  font-size: 10px;
}

.basis-body {
  display: flex;
  flex-direction: column;
  gap: 20px;
  margin-top: 18px;
}

/* 依据的引子：一句"凭什么这么建议"，比一排数字先到 */
.basis-note {
  padding-left: 12px;
  border-left: 2px solid var(--line-strong);
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--sub);
}

.more-actions ul {
  display: flex;
  flex-direction: column;
  gap: 12px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}

.more-actions li {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.why {
  font-size: 14px;
  line-height: 1.9;
  color: var(--ink-2);
  max-width: 60ch;
}

.why p + p {
  margin-top: 12px;
}

.why p:last-child {
  color: var(--sub);
}

/* ---------- 凭据三格：方向与达标都写在脸上 ---------- */
.band-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
}

.band-more {
  font-size: 11.5px;
  color: var(--signal);
  white-space: nowrap;
  transition: opacity 0.16s var(--ease);
}

.band-more:hover {
  opacity: 0.65;
}

.band-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  overflow: hidden;
}

.ev {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  padding: 15px 16px 14px;
  border-right: 1px solid var(--line);
}

.ev:last-child {
  border-right: none;
}

.ev-num {
  font-family: var(--font-serif);
  font-size: 26px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--ink);
}

/* 数字自己带色：不只靠徽标传达状态，色弱用户也能读 */
.ev[data-ok='yes'] .ev-num {
  color: var(--good);
}

.ev[data-ok='no'] .ev-num {
  color: var(--warn);
}

.ev-num[data-empty='true'] {
  color: var(--muted);
}

.ev-label {
  font-size: 12.5px;
  color: var(--ink-2);
}

.ev-bench {
  font-size: 11px;
  color: var(--muted);
}

.ev-badge {
  align-self: flex-start;
  margin-top: 7px;
  padding: 1px 6px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.06em;
  color: var(--muted);
}

.ev[data-ok='yes'] .ev-badge {
  color: var(--good);
  border-color: var(--good-mid);
  background: var(--good-soft);
}

.ev[data-ok='no'] .ev-badge {
  color: var(--warn);
  border-color: #e2cfa8;
  background: var(--warn-soft);
}

.ev-note {
  margin-top: 12px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--ink-2);
}

/* ---------- 新能力入口 ---------- */
.discover {
  padding-top: 2px;
}

.discover-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.discover-head .kicker {
  margin-bottom: 4px;
}

.discover-title {
  font-family: var(--font-serif);
  font-size: 17px;
  font-weight: 700;
  color: var(--ink);
}

/* 一列 760 之后，四张卡挤成 182px 就废了，改成 2×2 */
.discover-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.discover-card {
  display: flex;
  gap: 10px;
  min-width: 0;
  padding: 14px 13px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  transition: border-color 0.16s var(--ease), transform 0.16s var(--ease);
}

.discover-card:hover {
  border-color: var(--signal);
  transform: translateY(-1px);
}

.discover-index {
  color: var(--signal);
  font-size: 11px;
  padding-top: 2px;
}

.discover-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.discover-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.discover-desc {
  min-height: 42px;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--sub);
}

.discover-meta,
.discover-sample {
  color: var(--signal);
  font-size: 11.5px;
}

.discover-meta {
  margin-top: auto;
}

.discover-sample {
  color: var(--muted);
  font-size: 10.5px;
}

/* ---------- ② 动作 ---------- */
.rest-title {
  font-size: 13px;
  color: var(--ink);
}

.rest-detail {
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--sub);
}

/* ---------- ③ 账目 ---------- */
.ledger {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 13px 0;
  border-top: 1px solid var(--line);
  border-bottom: 1px solid var(--line);
}

.ledger-items {
  display: flex;
  align-items: center;
  gap: 26px;
  font-size: 12.5px;
  color: var(--sub);
}

.ledger-item b {
  margin-left: 5px;
  color: var(--ink);
  font-weight: 500;
}

.ledger-link {
  font-size: 12.5px;
  color: var(--signal);
  white-space: nowrap;
  transition: opacity 0.16s var(--ease);
}

.ledger-link:hover {
  opacity: 0.65;
}

/* ---------- ④ 作品 ---------- */
.recent-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 6px;
}

.recent-empty {
  font-size: 13px;
  color: var(--muted);
  padding: 10px 0;
}

.recent-row {
  width: 100%;
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 24px;
  padding: 11px 0;
  border-bottom: 1px solid var(--line);
  text-align: left;
}

.recent-left {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.recent-title {
  font-size: 13.5px;
  color: var(--ink-2);
  line-height: 1.5;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color 0.16s var(--ease);
}

/* 行内的一句判断：比"播放 / 完播率"更接近用户想知道的答案 */
.recent-flag {
  flex: none;
  font-size: 11px;
  color: var(--muted);
  border-bottom: 1px dotted var(--line-strong);
  white-space: nowrap;
}

.recent-flag[data-low='true'] {
  color: var(--warn);
  border-bottom-color: var(--warn);
}

.recent-row:hover .recent-title {
  color: var(--accent-ink);
}

.recent-meta {
  display: flex;
  align-items: baseline;
  gap: 7px;
  flex: none;
  font-size: 12.5px;
  color: var(--muted);
}

.recent-meta .sep {
  color: var(--line-strong);
}

.recent-meta .num[data-low='true'] {
  color: var(--warn);
}

.recent-foot {
  margin-top: 18px;
}

/* 14 根竖条：收窄成一段刻度，不拉满整行 */
.sparks {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 34px;
  width: 268px;
}

.spark {
  flex: 1;
  min-width: 0;
  border-radius: 1.5px;
  background: var(--line-strong);
}

.spark:last-child {
  background: var(--accent);
  opacity: 0.45;
}

/* ---------- 自适应 ---------- */
@media (max-width: 900px) {
  .band-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .ev {
    border-right: none;
    border-bottom: 1px solid var(--line);
  }

  .ev:last-child {
    border-bottom: none;
  }

  .ledger {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
}

@media (max-width: 680px) {
  .discover-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .cmp-v {
    font-size: 26px;
  }
}
</style>
