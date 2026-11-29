<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import { pct, num, relDays } from '../utils/format'
import { analyzeFunnel } from '@shared/core/funnel'
import Icon from '../components/Icon.vue'
import Sparkline from '../components/Sparkline.vue'
import Empty from '../components/Empty.vue'
import VideoDrawer from '../components/VideoDrawer.vue'

/**
 * 概览的职责只有一个：告诉用户「今天先改什么」。
 * 所以版面按 报头 → 主线 → 底账 三段排，不再用一堆同等重量的卡片并列。
 */

const bundle = computed(() => appState.bundle)
const account = computed(() => bundle.value?.account ?? null)
const weight = computed(() => bundle.value?.weight)
const compliance = computed(() => bundle.value?.compliance)
const positioning = computed(() => bundle.value?.positioning)
const overview = computed(() => bundle.value?.overview)
const videos = computed(() => bundle.value?.videos ?? [])
const playMedian = computed(() => bundle.value?.playMedian ?? 0)
const drawerId = ref<string | null>(null)

/** 没进流量池：播放低于账号中位数 40% */
const stuck = computed(() => videos.value.filter((v) => playMedian.value > 0 && v.metrics.playCount < playMedian.value * 0.3))

const lowest = computed(() =>
  videos.value.length ? [...videos.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount)[0] : null
)

const weakest = computed(() => {
  const list = weight.value?.dimensions ?? []
  return [...list].sort((a, b) => a.score / a.max - b.score / b.max)[0] ?? null
})

const statusLine = computed(() => {
  if (!videos.value.length) return '还没有作品数据'
  if (stuck.value.length) return `${stuck.value.length} 条作品没进流量池`
  if (weakest.value && weakest.value.score / weakest.value.max < 0.7) return `最大短板：${weakest.value.label}`
  return '各环节正常，按当前节奏发'
})

const statusWhy = computed(() => {
  if (!videos.value.length) return '连接抖音创作者中心后同步一次，这里会出现今日判断。'
  if (stuck.value.length) {
    return `播放中位数 ${num(playMedian.value)}，最低一条只有 ${num(lowest.value?.metrics.playCount ?? 0)}。这是分发端的问题，不是内容端——先查来源，再改内容。`
  }
  if (weakest.value) {
    return `${weakest.value.label} 只拿到 ${weakest.value.score}/${weakest.value.max} 分，是六维里最短的一块。`
  }
  return '四道闸门都在基准线以上，保持当前结构继续发。'
})

const figures = computed(() => {
  const v = videos.value
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null)
  const exits = v.map((x) => x.metrics.exit2s).filter((x): x is number => x !== null)
  const hooks = v.map((x) => x.metrics.finish5s).filter((x): x is number => x !== null)
  const since = Date.now() - 7 * 86400000
  return [
    { label: '粉丝', value: num(account.value?.followerCount ?? 0), note: `获赞 ${num(account.value?.totalLike ?? 0)}` },
    {
      label: '近 7 天播放',
      value: num(v.filter((x) => x.publishAt >= since).reduce((s, x) => s + x.metrics.playCount, 0)),
      note: '按发布时间'
    },
    { label: '平均 2 秒跳出', value: pct(avg(exits)), note: exits.length ? `健康 ≤40% · ${exits.length} 条` : '次日才有' },
    { label: '平均 5 秒完播', value: pct(avg(hooks)), note: hooks.length ? `健康 ≥45% · ${hooks.length} 条` : '次日才有' }
  ]
})

const focusVideo = computed(() => {
  if (stuck.value.length) return [...stuck.value].sort((a, b) => a.metrics.playCount - b.metrics.playCount)[0]
  return videos.value.find((v) => v.metrics.exit2s !== null) ?? videos.value[0] ?? null
})

const focusFunnel = computed(() =>
  focusVideo.value ? analyzeFunnel(focusVideo.value.metrics, { medianPlay: playMedian.value }) : null
)

const focusStages = computed(() =>
  (focusFunnel.value?.stages ?? []).filter((s) => s.key !== 'ctr' && s.rate !== null)
)

const focusActions = computed(() => (focusFunnel.value?.primary.actions ?? []).slice(0, 3))

/** 标题只留人话部分：话题标签在这里是噪音，完整标题在抽屉里看 */
const focusTitle = computed(() => (focusVideo.value?.title ?? '').split('#')[0].trim())

/** 账号级但不属于漏斗的提醒（合规、权重、定位），避免和主线讲同一件事 */
const otherNotes = computed(() =>
  (bundle.value?.advice ?? []).filter((a) => a.source !== 'funnel').slice(0, 2)
)

const trendValues = computed(() => {
  const t = overview.value?.trend ?? []
  return t.length ? t.map((x) => x.play) : [0, 0]
})
const trendTotal = computed(() => (overview.value?.trend ?? []).reduce((s, x) => s + x.play, 0))

const dims = computed(() => (weight.value?.dimensions ?? []).slice(0, 5))

/** 列表里同样去掉话题标签：一行只留人话，标签在抽屉里看 */
function cleanTitle(t: string): string {
  return t.split('#')[0].trim() || t
}

function hookOf(id: string): number | null {
  const v = videos.value.find((x) => x.awemeId === id)
  return v ? v.metrics.finish5s : null
}
</script>

<template>
  <div class="dash">
    <!-- 报头：一句话判断 + 数字行。没有卡片框，靠一条细线收口 -->
    <header class="masthead">
      <div class="verdict">
        <p class="eyebrow">今天的判断</p>
        <h1 class="verdict-line">{{ statusLine }}</h1>
        <p class="verdict-why">{{ statusWhy }}</p>
      </div>
      <dl class="figures">
        <div v-for="f in figures" :key="f.label" class="fig">
          <dt>{{ f.label }}</dt>
          <dd class="num">{{ f.value }}</dd>
          <span v-if="f.note" class="fig-note">{{ f.note }}</span>
        </div>
      </dl>
    </header>

    <div class="spread">
      <!-- 主线：唯一带强调色的一块 -->
      <section v-if="focusVideo && focusFunnel" class="focus">
        <div class="focus-head">
          <p class="eyebrow accent-ink">今天先改这一条</p>
          <button class="text-link" @click="drawerId = focusVideo.awemeId">完整诊断</button>
        </div>

        <p class="focus-meta clamp-1">{{ focusTitle }}</p>
        <h2 class="focus-verdict">{{ focusFunnel.primary.headline }}</h2>
        <p class="focus-cause">{{ focusFunnel.primary.cause }}</p>

        <div class="ribbon">
          <div v-for="s in focusStages" :key="s.key" class="ribbon-row">
            <span class="ribbon-label">{{ s.label }}</span>
            <span class="ribbon-track">
              <span class="ribbon-fill" :style="{ width: `${Math.max(2, Math.min(100, (s.rate ?? 0) * 100))}%` }" />
            </span>
            <span class="ribbon-val num">{{ pct(s.rate, 0) }}</span>
            <span class="ribbon-drop num">{{ s.drop !== null && s.drop > 0.01 ? `−${(s.drop * 100).toFixed(0)}%` : '' }}</span>
          </div>
          <p v-if="focusFunnel.sample.level !== 'ok'" class="ribbon-note">
            {{ focusFunnel.sample.note }}，上面的比例只作线索。
          </p>
        </div>

        <ol class="acts">
          <li v-for="(a, i) in focusActions" :key="a.title" class="act" :data-lead="i === 0">
            <span class="act-dot" aria-hidden="true" />
            <span class="act-body">
              <span class="act-title">{{ a.title }}</span>
              <span class="act-detail">{{ a.detail }}</span>
            </span>
          </li>
        </ol>

        <p class="verify"><Icon name="check" :size="13" /> {{ focusFunnel.primary.verify }}</p>
      </section>

      <Empty v-else icon="pulse" title="还没有可诊断的作品" desc="同步作品数据后，这里会出现今天该改的那一条" />

      <!-- 账目：无卡片、左侧一条细线，全部中性灰 -->
      <aside class="ledger">
        <p class="eyebrow">体检账目</p>

        <div class="score">
          <span class="score-num num">{{ weight?.total ?? '—' }}</span>
          <span class="score-den num">/100</span>
          <span class="score-grade">{{ weight?.grade ?? '—' }} 级</span>
        </div>

        <div class="dims">
          <div v-for="d in dims" :key="d.key" class="dim">
            <span class="dim-label">{{ d.label }}</span>
            <span class="dim-track"><span class="dim-fill" :style="{ width: `${(d.score / d.max) * 100}%` }" /></span>
            <span class="dim-val num">{{ d.score }}<span class="dim-max">/{{ d.max }}</span></span>
          </div>
        </div>

        <div class="ledger-line">
          <span>合规 <b class="num">{{ compliance?.score ?? '—' }}</b></span>
          <span class="dot" aria-hidden="true">·</span>
          <span>定位一致度 <b class="num">{{ pct(positioning?.consistency ?? null, 0) }}</b></span>
        </div>

        <div v-if="otherNotes.length" class="others">
          <p class="eyebrow">其余提醒</p>
          <p v-for="n in otherNotes" :key="n.id" class="other">{{ n.title }}</p>
        </div>

        <div class="trend">
          <div class="row-between">
            <p class="eyebrow">近 14 天播放</p>
            <span class="t-tiny">{{ num(trendTotal) }}</span>
          </div>
          <Sparkline :values="trendValues" :height="42" />
        </div>

        <div class="ledger-links">
          <RouterLink to="/weight" class="text-link">看六维</RouterLink>
          <RouterLink to="/compliance" class="text-link">看合规</RouterLink>
        </div>
      </aside>
    </div>

    <!-- 底账：安静的一行行，不抢注意力 -->
    <section class="footer">
      <div class="recent">
        <div class="row-between recent-head">
          <p class="eyebrow">最近作品</p>
          <RouterLink to="/videos" class="text-link">全部 {{ videos.length }} 条</RouterLink>
        </div>
        <div class="recent-row recent-labels">
          <span />
          <span class="t-tiny">发布</span>
          <span class="t-tiny">播放</span>
          <span class="t-tiny">5 秒完播</span>
        </div>
        <div v-for="v in videos.slice(0, 5)" :key="v.awemeId" class="recent-row">
          <button class="recent-title" @click="drawerId = v.awemeId">{{ cleanTitle(v.title) }}</button>
          <span class="recent-time t-tiny">{{ relDays(v.publishAt) }}</span>
          <span class="recent-play num">{{ num(v.metrics.playCount) }}</span>
          <span class="recent-hook">
            <span class="t-tiny">5 秒</span>
            <span class="num" :data-low="(hookOf(v.awemeId) ?? 1) < 0.45">{{ pct(hookOf(v.awemeId), 0) }}</span>
          </span>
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
  gap: 26px;
  max-width: 1180px;
}

/* ---------- 报头 ---------- */
.masthead {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: end;
  gap: 28px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--line);
}

.eyebrow {
  font-size: 10.5px;
  letter-spacing: 0.16em;
  color: var(--muted);
  margin-bottom: 8px;
}

.accent-ink {
  color: var(--accent-ink);
}

.verdict-line {
  font-size: 25px;
  line-height: 1.35;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.verdict-why {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--sub);
  max-width: 46ch;
}

.figures {
  display: flex;
  align-items: flex-end;
  gap: 0;
}

.fig {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 18px;
  border-left: 1px solid var(--line);
}

.fig:first-child {
  padding-left: 0;
  border-left: none;
}

.fig:last-child {
  padding-right: 0;
}

.fig dt {
  font-size: 11px;
  color: var(--muted);
  letter-spacing: 0.02em;
}

.fig dd {
  font-size: 21px;
  line-height: 1.3;
  color: var(--ink);
}

.fig-note {
  font-size: 10.5px;
  color: var(--muted);
  white-space: nowrap;
}

/* ---------- 主线 + 账目 ---------- */
.spread {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  gap: 34px;
  align-items: start;
}

.focus {
  border-left: 2px solid var(--accent);
  padding: 2px 0 2px 20px;
}

.focus-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.text-link {
  font-size: 12px;
  color: var(--sub);
  border-bottom: 1px solid transparent;
  transition: color 0.16s var(--ease), border-color 0.16s var(--ease);
}

.text-link:hover {
  color: var(--accent-ink);
  border-bottom-color: currentColor;
}

.focus-meta {
  margin-top: 2px;
  max-width: 100%;
  font-size: 12px;
  color: var(--muted);
  letter-spacing: 0.01em;
}

.focus-verdict {
  margin-top: 10px;
  font-size: 17px;
  line-height: 1.55;
  color: var(--ink);
}

.focus-cause {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--sub);
  max-width: 60ch;
}

.ribbon {
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.ribbon-row {
  display: grid;
  grid-template-columns: 84px minmax(0, 1fr) 38px 40px;
  align-items: center;
  gap: 10px;
}

.ribbon-label {
  font-size: 11.5px;
  color: var(--sub);
}

.ribbon-track {
  height: 3px;
  border-radius: 99px;
  background: var(--surface-3);
  overflow: hidden;
}

.ribbon-fill {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--accent);
}

.ribbon-val {
  font-size: 11.5px;
  color: var(--ink-2);
  text-align: right;
}

.ribbon-drop {
  font-size: 10.5px;
  color: var(--bad);
  text-align: right;
}

.ribbon-note {
  margin-top: 2px;
  font-size: 11px;
  color: var(--warn);
  line-height: 1.6;
}

.acts {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.act {
  display: grid;
  grid-template-columns: 12px minmax(0, 1fr);
  gap: 10px;
  align-items: start;
}

.act-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  margin-top: 6px;
  background: var(--muted);
}

.act[data-lead='true'] .act-dot {
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.act-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.act-title {
  font-size: 13.5px;
  color: var(--ink);
  line-height: 1.55;
}

.act-detail {
  font-size: 12px;
  color: var(--sub);
  line-height: 1.7;
}

.verify {
  margin-top: 16px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--good);
}

.verify :deep(svg) {
  margin-top: 2px;
  flex: none;
}

/* ---------- 账目 ---------- */
.ledger {
  border-left: 1px solid var(--line);
  padding-left: 28px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.score {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.score-num {
  font-size: 30px;
  line-height: 1;
  color: var(--ink);
}

.score-den {
  font-size: 12px;
  color: var(--muted);
}

.score-grade {
  margin-left: auto;
  font-size: 12px;
  color: var(--sub);
}

.dims {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dim {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) 44px;
  align-items: center;
  gap: 10px;
}

.dim-label {
  font-size: 11.5px;
  color: var(--sub);
}

.dim-track {
  height: 3px;
  border-radius: 99px;
  background: var(--surface-3);
  overflow: hidden;
}

.dim-fill {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--ink-2);
  opacity: 0.55;
}

.dim-val {
  font-size: 11.5px;
  color: var(--ink-2);
  text-align: right;
}

.dim-max {
  color: var(--muted);
}

.ledger-line {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  font-size: 12px;
  color: var(--sub);
}

.ledger-line b {
  color: var(--ink);
  font-size: 13px;
}

.dot {
  color: var(--line-strong);
}

.others {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.others .eyebrow,
.trend .eyebrow {
  margin-bottom: 2px;
}

.other {
  font-size: 12px;
  color: var(--ink-2);
  line-height: 1.55;
}

.trend {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ledger-links {
  display: flex;
  gap: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--line);
}

/* ---------- 底账 ---------- */
.footer {
  border-top: 1px solid var(--line);
  padding-top: 16px;
}

.recent-head {
  margin-bottom: 4px;
}

.recent-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 56px 62px 62px;
  align-items: center;
  gap: 14px;
  padding: 9px 0;
  border-bottom: 1px solid var(--line);
}

.recent-row:last-child {
  border-bottom: none;
}

.recent-labels {
  padding: 0 0 6px;
  border-bottom: none;
}

.recent-labels span {
  text-align: right;
}

.recent-labels span:first-child {
  text-align: left;
}

.recent-title {
  text-align: left;
  font-size: 13px;
  color: var(--ink-2);
  line-height: 1.5;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  transition: color 0.16s var(--ease);
}

.recent-title:hover {
  color: var(--accent-ink);
}

.recent-time {
  text-align: right;
}

.recent-play {
  font-size: 12.5px;
  color: var(--ink-2);
  text-align: right;
}

.recent-hook {
  display: flex;
  align-items: baseline;
  justify-content: flex-end;
  gap: 5px;
}

.recent-hook .num {
  font-size: 12.5px;
  color: var(--ink-2);
}

.recent-hook .num[data-low='true'] {
  color: var(--warn);
}

/* ---------- 自适应 ---------- */
@media (max-width: 1080px) {
  .masthead {
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 16px;
  }

  .figures {
    flex-wrap: wrap;
    row-gap: 12px;
  }

  .fig:first-child {
    padding-left: 0;
  }

  .spread {
    grid-template-columns: minmax(0, 1fr);
    gap: 28px;
  }

  .ledger {
    border-left: none;
    border-top: 1px solid var(--line);
    padding-left: 0;
    padding-top: 20px;
  }
}
</style>
