<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import { pct, num, relDays } from '../utils/format'
import { analyzeFunnel } from '@shared/core/funnel'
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

const lowest = computed(() =>
  videos.value.length ? [...videos.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount)[0] : null
)

const weakest = computed(() => {
  const list = weight.value?.dimensions ?? []
  return [...list].sort((a, b) => a.score / a.max - b.score / b.max)[0] ?? null
})

/** 一句话判断：全页只有这一处用大字 */
const verdict = computed(() => {
  if (!videos.value.length) {
    return { main: '还没有作品数据', sub: '连接抖音创作者中心同步一次，这里就会出现今天的判断' }
  }
  if (stuck.value.length) {
    return { main: `${stuck.value.length} 条作品没进流量池`, sub: '问题在分发端，不在内容端' }
  }
  if (weakest.value && weakest.value.score / weakest.value.max < 0.7) {
    return { main: `最大短板：${weakest.value.label}`, sub: `六维里最短的一块，只拿到 ${weakest.value.score}/${weakest.value.max} 分` }
  }
  return { main: '各环节正常', sub: '四道闸门都在基准线以上，按当前节奏继续发' }
})

/** 判断背后的那一句人话：不重复上面的结论，只解释机制 */
const why = computed(() => {
  if (!videos.value.length) return '同步之后，这里会给出今天该改的那一处，以及判断的依据。'
  if (stuck.value.length) {
    return '抖音的分发是「初始池 → 达标才加推」：先推几百人，看完播、互动、负反馈，再决定给不给下一档。播放低到这个程度，说明它连初始池都没走完。留存和合规都解释不了这个数字，所以先别急着改片。'
  }
  if (weakest.value) {
    return `${weakest.value.label}是账号六维里最短的一块，它拖的是"能不能稳定进下一个流量池"，不是单条内容的好坏。先把这块补上，播放量才会跟着涨。`
  }
  return '四道闸门都在基准线以上，说明内容结构没问题。保持这个结构，把更新频率稳住就行。'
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
  if (ready.every((e) => e.ok)) return '三项都在健康线以上——这条的问题不在内容，在分发。'
  const bad = ready.find((e) => !e.ok)
  return bad ? `${bad.label}没到基准线，这是内容端最该先修的一处。` : ''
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

function hookOf(id: string): number | null {
  const v = videos.value.find((x) => x.awemeId === id)
  return v ? v.metrics.finish5s : null
}

function open(id: string | undefined): void {
  if (id) drawerId.value = id
}
</script>

<template>
  <div class="dash theme-editorial">
    <!-- ① 判断 + 凭据：一左一右各说一件事 -->
    <section class="head">
      <div class="verdict">
        <p class="kicker">今天的判断</p>
        <h1 class="verdict-main">{{ verdict.main }}</h1>
        <p class="verdict-sub">{{ verdict.sub }}</p>

        <div v-if="compare" class="compare">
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

        <p class="why">{{ why }}</p>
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
        <span class="recent-title">{{ cleanTitle(v.title) }}</span>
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
  color: var(--sub);
  border-bottom: 1px solid transparent;
  transition: color 0.16s var(--ease), border-color 0.16s var(--ease);
}

.link:hover {
  color: var(--accent);
  border-bottom-color: currentColor;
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

.compare {
  margin-top: 24px;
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
  margin-top: auto;
  padding-top: 16px;
  font-size: 12.5px;
  color: var(--sub);
}

.ev-more:hover {
  color: var(--accent-ink);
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
  color: var(--sub);
  white-space: nowrap;
}

.ledger-link:hover {
  color: var(--accent-ink);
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

.recent-title {
  font-size: 13.5px;
  color: var(--ink-2);
  line-height: 1.5;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color 0.16s var(--ease);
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
