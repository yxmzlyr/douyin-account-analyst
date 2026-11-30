<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import { pct, num, relDays } from '../utils/format'
import { analyzeFunnel } from '@shared/core/funnel'
import type { Video } from '@shared/types'
import Icon from '../components/Icon.vue'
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
const showRest = ref(false)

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

/** 留存是否过关。这是判断"内容好不好"的唯一依据，别拿播放量反推内容 */
function retentionOk(v: Video): boolean {
  const { exit2s, finish5s } = v.metrics
  return exit2s !== null && finish5s !== null && exit2s <= 0.4 && finish5s >= 0.45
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
    if (retentionOk(low)) {
      return {
        main: '不是内容差，是这条太挑人了',
        sub: '内容点的人群太精准，这类流量池就这么大'
      }
    }
    const ratio = playMedian.value ? Math.round((low.metrics.playCount / playMedian.value) * 100) : 0
    return {
      main: `${stuck.value.length} 条作品播放明显偏低`,
      sub: `只有账号中位数的 ${ratio}%，而且推进来的人也没留住`
    }
  }
  if (weakest.value && weakest.value.score / weakest.value.max < 0.7) {
    return { main: `最大短板：${weakest.value.label}`, sub: `六维里最短的一块，只拿到 ${weakest.value.score}/${weakest.value.max} 分` }
  }
  return { main: '各环节正常', sub: '四项都在基准线以上，按当前节奏继续发' }
})

/**
 * 判断背后的那几句人话。
 * 不用"初始池""达标加推""负反馈"这类行话——那些词解释起来比结论还长。
 */
const why = computed<string[]>(() => {
  if (!videos.value.length) return ['同步之后，这里会给出今天该改的那一处，以及判断的依据。']

  if (stuck.value.length && worstVideo.value) {
    const low = worstVideo.value
    const best = bestVideo.value
    const gapLine =
      best && best.awemeId !== low.awemeId && low.metrics.playCount > 0
        ? `同一批内容里，播放最高那条是 ${num(best.metrics.playCount)}，差了 ${Math.round(best.metrics.playCount / Math.max(1, low.metrics.playCount))} 倍。`
        : ''

    if (retentionOk(low)) {
      const lines = [
        `这条 ${num(low.metrics.playCount)} 播放，但刷到的人基本都留下了：${pct(low.metrics.exit2s, 0)} 两秒内划走、${pct(low.metrics.finish5s, 0)} 看完了前 5 秒。片子本身没问题。`,
        `差的不是质量，是人数。这条视频点的人群太精准——真正关心这个话题的就那么一小圈人，这类流量池就这么大，所以播放只有这么多。不是被限流，也不是拍得不好。`,
        gapLine + '想让数字涨，把入口放宽一圈（标题、封面、切入角度往大众靠一点），别动内容本身。'
      ]
      if (thinSample.value) {
        lines.push(
          `另外说明一句：你现在只有 ${sampleCount.value} 条作品，上面那个"账号中位数"其实就是这几条的平均值，用它比高低不太成立。攒到 5 条以上，这里的判断才稳。`
        )
      }
      return lines
    }

    const lines = [
      `这条 ${num(low.metrics.playCount)} 播放，2 秒跳出 ${pct(low.metrics.exit2s, 0)}、5 秒完播 ${pct(low.metrics.finish5s, 0)}，两项都没到健康线：平台其实推了，但推来的人没留住。`,
      '这种情况先别动选题——前 5 秒修好，同样的选题能多活一倍。第一帧直接上结果，删掉开场白，第 4–5 秒放一句反常识的判断。'
    ]
    if (thinSample.value) {
      lines.push(`你现在只有 ${sampleCount.value} 条作品，样本偏少，这条结论先当方向看，攒够 5 条再校准。`)
    }
    return lines
  }

  if (weakest.value) {
    return [
      `${weakest.value.label}是账号六维里最短的一块，它影响的是"能不能稳定进下一档推荐"，不是单条内容的好坏。`,
      '先把这块补上，同样的内容会拿到更多的量。'
    ]
  }
  return ['四项都在基准线以上，说明内容结构没问题。保持这个结构，把更新频率稳住就行。']
})

/** 只有"没进流量池"时才展示的对比：这条 vs 账号中位数 */
const compare = computed(() => {
  const low = lowest.value
  if (!stuck.value.length || !low || !playMedian.value) return null
  return {
    a: num(low.metrics.playCount),
    b: num(Math.round(playMedian.value)),
    ratio: Math.round((low.metrics.playCount / playMedian.value) * 100)
  }
})

const avg = (arr: number[]) => (arr.length ? arr.reduce((x, y) => x + y, 0) / arr.length : null)

/** 三条留存凭据：数字 + 标签 + 基准，健康与否只用一个小勾表示 */
const evidence = computed(() => {
  const v = videos.value
  const exits = avg(v.map((x) => x.metrics.exit2s).filter((x): x is number => x !== null))
  const hooks = avg(v.map((x) => x.metrics.finish5s).filter((x): x is number => x !== null))
  const finish = avg(v.map((x) => x.metrics.finishRate).filter((x): x is number => x !== null))
  return [
    { key: 'exit2s', label: '2 秒跳出', value: exits, bench: '健康 ≤40%', ok: exits !== null && exits <= 0.4, count: v.filter((x) => x.metrics.exit2s !== null).length },
    { key: 'finish5s', label: '5 秒完播', value: hooks, bench: '健康 ≥45%', ok: hooks !== null && hooks >= 0.45, count: v.filter((x) => x.metrics.finish5s !== null).length },
    { key: 'finish', label: '完播率', value: finish, bench: '同时长基准', ok: finish !== null && finish >= 0.06, count: v.filter((x) => x.metrics.finishRate !== null).length }
  ]
})

/** 凭据区的一句收束：直接回答"都没问题，为什么还是没流量" */
const evidenceNote = computed(() => {
  const ready = evidence.value.filter((e) => e.value !== null)
  if (!ready.length) return '留存数据次日才算，今天先看播放和来源。'
  if (ready.every((e) => e.ok)) return '三项都过了健康线：内容不用改，是看得见它的人本来就少。'
  const bad = ready.find((e) => !e.ok)
  return bad ? `${bad.label}没到健康线，这是眼下最该先修的一处。` : ''
})

const focusVideo = computed(() => {
  if (stuck.value.length) return [...stuck.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount)[0]
  return videos.value.find((v) => v.metrics.exit2s !== null) ?? videos.value[0] ?? null
})

const focusFunnel = computed(() =>
  focusVideo.value ? analyzeFunnel(focusVideo.value.metrics, { medianPlay: playMedian.value }) : null
)

const actions = computed(() => focusFunnel.value?.primary.actions ?? [])
const leadAction = computed(() => actions.value[0] ?? null)
const restActions = computed(() => actions.value.slice(1))

const focusTitle = computed(() => (focusVideo.value?.title ?? '').split('#')[0].trim())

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
  if (!retentionOk(v)) return { text: '开头劝退', low: true }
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
    <!-- ① 判断 + 凭据：一左一右各说一件事 -->
    <section class="head">
      <div class="verdict">
        <p class="kicker">今天的判断</p>
        <h1 class="verdict-main">{{ verdict.main }}</h1>
        <p class="verdict-sub">{{ verdict.sub }}</p>

        <!-- 说哪条就是哪条：点进去看这条的完整分析。只列前 5 条，再多就顶掉判断句 -->
        <div v-if="stuckSorted.length" class="stuck-list">
          <span class="stuck-label">就是这几条：</span>
          <button v-for="v in stuckSorted.slice(0, 5)" :key="v.awemeId" class="stuck-item" @click="open(v.awemeId)">
            {{ cleanTitle(v.title) }}
            <span class="stuck-play num">{{ num(v.metrics.playCount) }}</span>
          </button>
          <RouterLink v-if="stuckSorted.length > 5" to="/videos" class="stuck-more">
            等 {{ stuckSorted.length }} 条 →
          </RouterLink>
        </div>

        <div v-if="compare" class="compare-wrap">
          <div class="compare">
            <div class="cmp">
              <span class="cmp-num num">{{ compare.a }}</span>
              <span class="cmp-label">这条播放</span>
            </div>
            <div class="cmp-mid">
              <span class="cmp-ratio num">{{ compare.ratio }}%</span>
              <span class="cmp-ratio-label">占比</span>
            </div>
            <div class="cmp">
              <span class="cmp-num num">{{ compare.b }}</span>
              <span class="cmp-label">账号中位数</span>
            </div>
          </div>
          <p class="cmp-foot">
            中位数取自 {{ sampleCount }} 条作品{{ thinSample ? '，样本偏少，只看相对高低' : '' }}
          </p>
        </div>

        <div class="why">
          <p v-for="(line, i) in why" :key="i">{{ line }}</p>
        </div>
      </div>

      <aside class="evidence">
        <p class="kicker">留存凭据</p>
        <div class="ev-list">
          <div v-for="e in evidence" :key="e.key" class="ev">
            <span class="ev-num num" :data-empty="e.value === null">
              {{ e.value === null ? '—' : pct(e.value, 0) }}
            </span>
            <span class="ev-body">
              <span class="ev-label">{{ e.label }}</span>
              <span class="ev-bench">{{ e.value === null ? '次日才有' : e.bench }}</span>
            </span>
            <Icon v-if="e.value !== null && e.ok" name="check" :size="13" class="ev-ok" />
          </div>
        </div>
        <p class="ev-note">{{ evidenceNote }}</p>
        <RouterLink to="/videos" class="ev-more">逐条看 →</RouterLink>
      </aside>
    </section>

    <!-- ② 动作：全页唯一一张卡，也是唯一要求你动手的地方 -->
    <section v-if="leadAction" class="todo">
      <p class="kicker accent">先做这一件</p>
      <h2 class="todo-title">{{ leadAction.title }}</h2>
      <p class="todo-detail">{{ leadAction.detail }}</p>

      <div class="todo-foot">
        <button v-if="restActions.length" class="link" @click="showRest = !showRest">
          {{ showRest ? '收起' : `另外 ${restActions.length} 条` }}
        </button>
        <button class="link" @click="open(focusVideo?.awemeId)">
          {{ focusTitle ? '完整诊断 →' : '去同步 →' }}
        </button>
      </div>

      <ul v-if="showRest" class="todo-rest">
        <li v-for="a in restActions" :key="a.title">
          <span class="rest-title">{{ a.title }}</span>
          <span class="rest-detail">{{ a.detail }}</span>
        </li>
      </ul>
    </section>

    <!-- ③ 账目：三个次要分数压成一行，只有一条分隔线 -->
    <section class="ledger">
      <div class="ledger-items">
        <span v-for="it in ledger" :key="it.label" class="ledger-item">
          {{ it.label }} <b class="num">{{ it.value }}</b>
        </span>
      </div>
      <RouterLink v-if="pendingNotes" to="/compliance" class="ledger-link">另有 {{ pendingNotes }} 条提醒 →</RouterLink>
    </section>

    <!-- ④ 作品：安静的一行行 -->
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
          <span>{{ relDays(v.publishAt) }}</span>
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
.dash {
  display: flex;
  flex-direction: column;
  gap: 30px;
  max-width: 960px;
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
  border-bottom: 1px solid var(--signal);
  padding-bottom: 1px;
  transition: opacity 0.16s var(--ease);
}

.link:hover {
  opacity: 0.75;
}

/* ---------- ① 判断 ---------- */
.head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 250px;
  gap: 44px;
  align-items: stretch;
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

/* 判断句点名的那几条：可点进分析，朱红+下划线让它一眼可辨 */
.stuck-list {
  margin-top: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
}

.stuck-label {
  font-size: 12.5px;
  color: var(--muted);
}

.stuck-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  font-size: 12.5px;
  color: var(--signal);
  border-bottom: 1px solid var(--signal);
  padding-bottom: 1px;
  transition: opacity 0.16s var(--ease);
}

.stuck-item:hover {
  opacity: 0.75;
}

.stuck-play {
  font-size: 11.5px;
  color: var(--muted);
}

.stuck-more {
  font-size: 12.5px;
  color: var(--signal);
  border-bottom: 1px solid var(--signal);
  padding-bottom: 1px;
}

.compare-wrap {
  margin-top: 24px;
}

.compare {
  display: flex;
  align-items: stretch;
  gap: 26px;
  padding: 18px 22px;
  border-radius: var(--radius-lg);
  background: var(--surface);
  border: 1px solid var(--line);
  width: fit-content;
  min-width: 340px;
}

.cmp-foot {
  margin-top: 8px;
  font-size: 11px;
  color: var(--muted);
}

.cmp {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cmp-num {
  font-family: var(--font-serif);
  font-size: 28px;
  font-weight: 700;
  line-height: 1.1;
  color: var(--ink);
}

.cmp-label {
  font-size: 11.5px;
  color: var(--muted);
}

.cmp-mid {
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  align-items: center;
  gap: 3px;
  padding: 8px 22px 0;
  border-left: 1px solid var(--line);
  border-right: 1px solid var(--line);
}

.cmp-ratio {
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  color: var(--signal);
}

.cmp-ratio-label {
  font-size: 11px;
  color: var(--muted);
}

.why {
  margin-top: 22px;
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

/* ---------- ① 凭据 ---------- */
.evidence {
  padding-top: 2px;
  display: flex;
  flex-direction: column;
  height: 100%;
}

.ev-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ev {
  display: grid;
  grid-template-columns: 66px minmax(0, 1fr) 14px;
  align-items: center;
  gap: 12px;
  padding: 13px 0;
  border-bottom: 1px solid var(--line);
}

.ev:first-child {
  border-top: 1px solid var(--line);
}

.ev-num {
  font-family: var(--font-serif);
  font-size: 24px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.15;
}

.ev-num[data-empty='true'] {
  color: var(--muted);
}

.ev-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.ev-label {
  font-size: 12.5px;
  color: var(--ink-2);
}

.ev-bench {
  font-size: 11px;
  color: var(--muted);
}

.ev-ok {
  color: var(--good);
}

.ev-note {
  margin-top: 20px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--ink-2);
}

.ev-more {
  display: inline-block;
  margin-top: 14px;
  font-size: 12.5px;
  color: var(--signal);
  border-bottom: 1px solid var(--signal);
  padding-bottom: 1px;
  transition: opacity 0.16s var(--ease);
}

.ev-more:hover {
  opacity: 0.75;
}

/* ---------- ② 动作 ---------- */
.todo {
  padding: 24px 26px 20px 26px;
  border-radius: var(--radius-lg);
  background: var(--surface);
  border: 1px solid var(--line);
  border-left: 3px solid var(--signal);
}

.todo-title {
  font-family: var(--font-serif);
  font-size: 19px;
  line-height: 1.45;
  font-weight: 700;
  color: var(--ink);
}

.todo-detail {
  margin-top: 9px;
  font-size: 13.5px;
  line-height: 1.8;
  color: var(--sub);
}

.todo-foot {
  margin-top: 16px;
  display: flex;
  align-items: center;
  gap: 22px;
}

.todo-rest {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.todo-rest li {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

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
  border-bottom: 1px solid var(--signal);
  padding-bottom: 1px;
  white-space: nowrap;
  transition: opacity 0.16s var(--ease);
}

.ledger-link:hover {
  opacity: 0.75;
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
  .head {
    grid-template-columns: minmax(0, 1fr);
    gap: 26px;
  }

  .evidence {
    padding-top: 0;
  }

  .compare {
    width: 100%;
    min-width: 0;
  }

  .ledger {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
  }
}
</style>
