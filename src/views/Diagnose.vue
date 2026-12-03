<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import { analyzeFunnel, retentionPath } from '@shared/core/funnel'
import { cardsForMetric } from '@shared/knowledge/cards'
import { diagnoseTags, tagImpact } from '@shared/core/tags'
import { reviewTitle } from '@shared/core/title'
import { pct, num, relDays, duration } from '../utils/format'
import Panel from '../components/Panel.vue'
import Icon from '../components/Icon.vue'
import FunnelBars from '../components/FunnelBars.vue'
import Empty from '../components/Empty.vue'
import VideoDrawer from '../components/VideoDrawer.vue'
import ReadingOrder from '../components/ReadingOrder.vue'

const selected = ref<string>('')
const drawerId = ref<string | null>(null)

const videos = computed(() => appState.bundle?.videos ?? [])

/** 有留存数据的作品才能诊断；默认落到第一条有数据的，避免一进来就是一张空表 */
function hasData(v: { metrics: { exit2s: number | null; finish5s: number | null; finishRate: number | null } }): boolean {
  return v.metrics.exit2s !== null || v.metrics.finish5s !== null || v.metrics.finishRate !== null
}

const fallback = computed(() => videos.value.find(hasData) ?? videos.value[0] ?? null)
const current = computed(() => videos.value.find((v) => v.awemeId === selected.value) ?? fallback.value)
const report = computed(() =>
  current.value ? analyzeFunnel(current.value.metrics, { medianPlay: appState.bundle?.playMedian ?? 0 }) : null
)
const path = computed(() => (current.value ? retentionPath(current.value.metrics) : []))
const cards = computed(() => (report.value ? cardsForMetric(report.value.primary.actions[0]?.metric ?? '2 秒跳出率', 3) : []))

/** 标题钩子 + 标签重复，都是"能不能被搜到、被点开"的问题，和留存分开看 */
const titleReview = computed(() => (current.value ? reviewTitle(current.value.title) : null))
const tagDiag = computed(() => (current.value ? diagnoseTags(current.value) : null))
const impact = computed(() => tagImpact(videos.value))
/** 分档条形：以最高的一档为满格，只比相对高低 */
const bucketMax = computed(() => Math.max(...impact.value.buckets.map((b) => b.medianPlay), 1))
function barWidth(play: number): string {
  return `${Math.max(2, Math.round((play / bucketMax.value) * 100))}%`
}

function pick(id: string): void {
  selected.value = id
}

/** 结论面板的副标题要跟着归因走，别在"人少"的问题上说"流失明显" */
const verdictDesc = computed(() => {
  const stage = report.value?.primary.stage
  if (stage === 'distribution') return '先看有多少人刷得到它'
  if (stage === 'sample') return '样本不足，先攒播放'
  if (!report.value) return ''
  if (report.value.overall === 'critical') return '流失明显，优先修这一段'
  if (report.value.overall === 'attention') return '还有可优化空间'
  return '整体健康'
})
</script>

<template>
  <div class="diag-wrap">
    <ReadingOrder
      :steps="[
        { label: '先读结论', hint: '左侧一句话说清这条卡在哪：开头、留存还是分发' },
        { label: '再对闸门', hint: '看右侧四段哪一段掉人最多，差距和时长基准比' },
        { label: '最后按顺序改', hint: '只改第一件，改完同步，看这条数据有没有动' }
      ]"
      note="结论在左"
    />

    <div class="diag-page">
      <Panel class="picker" :padded="false">
      <div class="picker-head">
        <span class="t-sub">选择作品</span>
        <span class="t-tiny">{{ videos.length }} 条</span>
      </div>
      <div class="picker-list scroll">
        <button
          v-for="v in videos.slice(0, 60)"
          :key="v.awemeId"
          class="pick-row"
          :class="{ on: current?.awemeId === v.awemeId }"
          @click="pick(v.awemeId)"
        >
          <span class="t-body truncate">{{ v.title }}</span>
          <span class="row gap-1 meta">
            <span class="t-tiny">{{ relDays(v.publishAt) }}</span>
            <span class="t-tiny">·</span>
            <span class="t-tiny" :class="{ bad: (v.metrics.exit2s ?? 0) > 0.5 }">跳出 {{ pct(v.metrics.exit2s, 0) }}</span>
          </span>
        </button>
      </div>
    </Panel>

    <div v-if="current && report" class="detail col gap-4">
      <Panel :padded="true">
        <div class="row-between head">
          <div class="col gap-1 grow">
            <p class="t-tiny">
              {{ relDays(current.publishAt) }} · {{ duration(current.metrics.durationSec) }} · 播放 {{ num(current.metrics.playCount) }}
              <span v-if="appState.bundle?.playMedian"> · 账号中位数 {{ num(appState.bundle.playMedian) }}</span>
            </p>
            <h2 class="v-title clamp-2">{{ current.title }}</h2>
          </div>
          <button class="btn btn-sm" @click="drawerId = current.awemeId">完整数据</button>
        </div>

        <div v-if="report.sample.level !== 'ok'" class="sample-warn" :data-level="report.sample.level">
          <Icon name="alert" :size="14" />
          <span><em>{{ report.sample.label }}</em>{{ report.sample.note }}</span>
        </div>

        <div class="path">
          <div v-for="(s, i) in path" :key="s.step" class="path-step">
            <div class="path-box" :data-first="i === 0" :data-last="i === path.length - 1">
              <span class="num path-num">{{ num(s.people) }}</span>
              <span class="t-tiny">{{ s.step }}</span>
            </div>
            <Icon v-if="i < path.length - 1" name="chevron" :size="13" class="path-arrow" />
          </div>
        </div>
        <p class="t-tiny path-note">按 1000 次曝光折算，方便看清每一道闸门损失了多少人。</p>
      </Panel>

      <div class="grid-split">
        <Panel title="01 · 诊断结论" :desc="verdictDesc" class="verdict-panel">
          <div class="verdict" :data-level="report.overall">
            <Icon :name="report.overall === 'healthy' ? 'check' : 'alert'" :size="17" />
            {{ report.primary.headline }}
          </div>
          <p class="t-body cause">{{ report.primary.cause }}</p>
          <div class="row wrap gap-2 mt">
            <span class="tag tag-accent">主要动作：{{ report.primary.actions[0]?.metric }}</span>
          </div>
          <p class="verify-line"><Icon name="check" :size="14" /> 验收：{{ report.primary.verify }}</p>
        </Panel>
        <Panel title="02 · 四道闸门" desc="每一段与基准的差距" class="gates-panel">
          <FunnelBars :stages="report.stages" show-note />
          <p v-if="report.sample.level === 'insufficient'" class="t-tiny missing">
            样本不足时，上面的比例只当"有没有异常"的线索，不能当结论——多走一个人就会变。
          </p>
          <p v-if="report.missing.length" class="t-tiny missing">
            未采集到：{{ report.missing.join('、') }}。可到「数据源」用深度采集，在软件里打开作品数据页即可自动补齐。
          </p>
        </Panel>

      </div>

      <!-- 03 标题与标签：留存放一边，这里只看"能不能被搜到、被点开" -->
      <Panel v-if="titleReview && tagDiag" title="03 · 标题与标签" desc="标题给不给点击理由，标签给不给搜索入口">
        <div class="tt-grid">
          <div class="tt-col">
            <p class="kicker">这条的标题 · {{ titleReview.score }} 分</p>
            <div v-if="titleReview.hooks.length" class="row wrap gap-2">
              <span v-for="h in titleReview.hooks" :key="h.kind" class="tag tag-accent">{{ h.label }}</span>
            </div>
            <p v-else class="t-tiny">没有识别到明显钩子。</p>
            <p class="t-sub tt-note">{{ titleReview.comment }}</p>
          </div>

          <div class="tt-col">
            <p class="kicker">这条的标签 · {{ tagDiag.tags.length }} 个</p>

            <p v-if="!tagDiag.tags.length" class="t-sub">
              这条没有标签。至少留 2 个：一个说是什么（3D打印），一个说给谁用（仪器件 / 夹具）。
            </p>

            <template v-else>
              <div v-if="tagDiag.groups.length" class="dup-list">
                <div v-for="(g, i) in tagDiag.groups" :key="i" class="dup-row">
                  <div class="row wrap gap-2">
                    <span v-for="t in g.tags" :key="t" class="tag tag-warn">#{{ t }}</span>
                  </div>
                  <p class="t-tiny dup-why">{{ g.why }}</p>
                  <p class="t-sub dup-advice">{{ g.advice }}</p>
                </div>
              </div>
              <p v-else class="tt-ok"><Icon name="check" :size="13" /> 没有意思重复的标签。</p>

              <p class="t-sub tt-note">{{ tagDiag.countNote }}</p>
              <p class="t-sub tt-note">{{ tagDiag.vagueNote }}</p>
            </template>
          </div>
        </div>

        <div class="tt-impact">
          <p class="kicker">标签数量与播放 · 账号 {{ impact.sample }} 条</p>
          <div class="impact-rows">
            <div v-for="b in impact.buckets" :key="b.label" class="impact-row">
              <span class="impact-label">{{ b.label }}</span>
              <span class="impact-bar">
                <span class="impact-fill" :style="{ width: barWidth(b.medianPlay) }" />
              </span>
              <span class="num impact-num">{{ b.count ? num(b.medianPlay) : '—' }}</span>
              <span class="t-tiny impact-count">{{ b.count }} 条</span>
            </div>
          </div>
          <div class="impact-split">
            <span>有重复标签 <b class="num">{{ impact.dup.count }}</b> 条 · 中位 <b class="num">{{ num(impact.dup.medianPlay) }}</b></span>
            <span>无重复 <b class="num">{{ impact.clean.count }}</b> 条 · 中位 <b class="num">{{ num(impact.clean.medianPlay) }}</b></span>
          </div>
          <p class="t-tiny impact-verdict">{{ impact.verdict }}</p>
        </div>
      </Panel>

      <Panel title="04 · 按这个顺序改" desc="从最容易改、见效最快的一条开始">
        <div class="acts">
          <div v-for="(a, i) in report.primary.actions" :key="a.title" class="act">
            <span class="act-idx num">{{ String(i + 1).padStart(2, '0') }}</span>
            <div class="col gap-1">
              <span class="act-title">{{ a.title }}</span>
              <span class="t-sub act-detail">{{ a.detail }}</span>
            </div>
            <span class="tag">{{ a.metric }}</span>
          </div>
        </div>
        <div class="counter">
          <span class="t-tiny">反例</span>
          <p class="t-sub">{{ report.primary.counterExample }}</p>
        </div>
      </Panel>

      <div class="grid-2">
        <Panel v-if="report.secondary" title="次要漏点" :desc="'第 2 顺位：' + report.secondary.stage">
          <p class="t-body">{{ report.secondary.headline }}</p>
          <p class="t-sub mt-2">{{ report.secondary.cause }}</p>
          <ul class="mini-actions">
            <li v-for="a in report.secondary.actions.slice(0, 2)" :key="a.title">{{ a.title }}</li>
          </ul>
        </Panel>

        <Panel title="顺手学一手" desc="和你这条视频的问题直接相关">
          <div class="cards">
            <div v-for="c in cards" :key="c.id" class="kcard">
              <p class="t-body">{{ c.title }}</p>
              <p class="t-sub">{{ c.insight }}</p>
              <p class="t-tiny">{{ c.action }}</p>
            </div>
          </div>
        </Panel>
      </div>
    </div>

    <Empty v-else icon="pulse" title="还没有可诊断的作品" desc="先连接账号并同步一次数据" />

    <VideoDrawer :video-id="drawerId" @close="drawerId = null" />
    </div>
  </div>
</template>

<style scoped>
.diag-wrap {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.diag-page {
  display: grid;
  grid-template-columns: 300px 1fr;
  gap: 16px;
  align-items: start;
}

.picker {
  position: sticky;
  top: 0;
  max-height: calc(100vh - 150px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.picker-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 18px;
  border-bottom: 1px solid var(--line);
}

.picker-list {
  flex: 1;
  overflow-y: auto;
  padding: 6px;
}

.pick-row {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 11px;
  border-radius: 9px;
  text-align: left;
  transition: background 0.16s var(--ease);
}

.pick-row:hover {
  background: var(--surface-2);
}

.pick-row.on {
  background: var(--accent-soft);
}

.pick-row.on .t-body {
  color: var(--on-accent-soft);
}

.meta {
  align-items: center;
}

.bad {
  color: var(--bad);
}

.detail {
  min-width: 0;
}

.head {
  align-items: flex-start;
  gap: 16px;
}

.v-title {
  font-size: 16px;
  line-height: 1.55;
  margin-top: 2px;
}

.path {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 18px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.path-step {
  display: flex;
  align-items: center;
  gap: 6px;
}

.path-box {
  min-width: 92px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 1px;
  border: 1px solid transparent;
}

.path-box[data-last='true'] {
  background: var(--accent-soft);
  border-color: var(--accent);
}

.path-num {
  font-size: 20px;
  line-height: 1.3;
}

.path-arrow {
  color: var(--muted);
}

.path-note {
  margin-top: 8px;
  letter-spacing: 0;
}

.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  align-items: start;
}

/* 诊断结论是主要的，四道闸门只是证据：结论占大头 */
.grid-split {
  display: grid;
  grid-template-columns: minmax(0, 4fr) minmax(0, 7fr);
  gap: 16px;
  align-items: start;
}

.gates-panel {
  opacity: 0.92;
}

.verdict {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-family: var(--font-serif);
  font-size: 18px;
  font-weight: 700;
  line-height: 1.45;
  color: var(--warn);
  margin-bottom: 10px;
}

.verdict[data-level='healthy'] {
  color: var(--good);
}

.verdict[data-level='critical'] {
  color: var(--bad);
}

.cause {
  font-size: 14px;
  line-height: 1.85;
  color: var(--ink-2);
}

.mt {
  margin-top: 12px;
}

.sample-warn {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 14px;
  padding: 10px 12px;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-left: 2px solid var(--warn);
  color: var(--ink-2);
  font-size: 12.5px;
  line-height: 1.7;
}

.sample-warn[data-level='insufficient'] {
  background: var(--surface-2);
  border-color: var(--line);
  border-left-color: var(--bad);
}

.sample-warn em {
  font-style: normal;
  color: var(--ink);
  font-weight: 600;
  margin-right: 6px;
}

.sample-warn :deep(svg) {
  margin-top: 3px;
  flex: none;
  color: var(--warn);
}

.sample-warn[data-level='insufficient'] :deep(svg) {
  color: var(--bad);
}

.verify-line {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 10px;
  font-size: 12.5px;
  color: var(--good);
  line-height: 1.65;
}

.verify-line :deep(svg) {
  margin-top: 2px;
}

.mt-2 {
  margin-top: 6px;
}

.missing {
  margin-top: 10px;
  color: var(--warn);
  line-height: 1.6;
}

.acts {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.act {
  display: grid;
  grid-template-columns: 26px 1fr auto;
  gap: 10px;
  align-items: start;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-2);
}

.act-idx {
  font-size: 10.5px;
  color: var(--muted);
  padding-top: 2px;
}

.act-title {
  font-size: 13.5px;
}

.act-detail {
  font-size: 12.5px;
  line-height: 1.7;
}

.counter {
  margin-top: 14px;
  padding: 10px 12px;
  border-left: 2px solid var(--line-strong);
  background: var(--surface-3);
  border-radius: 0 9px 9px 0;
}

.counter .t-tiny {
  display: block;
  margin-bottom: 3px;
}

.mini-actions {
  margin: 10px 0 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12.5px;
  color: var(--sub);
}

.cards {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.kcard {
  padding: 11px 13px;
  border-radius: 10px;
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

@media (max-width: 1200px) {
  .diag-page {
    grid-template-columns: 1fr;
  }
  .picker {
    position: static;
    max-height: 240px;
  }
  .grid-2 {
    grid-template-columns: 1fr;
  }
}

/* ---------- 03 标题与标签 ---------- */
.tt-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 20px;
}

.tt-col {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.tt-note {
  line-height: 1.75;
}

.tt-ok {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--good);
}

.dup-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 一组重复标签：标签本身用 warn 色，不当成错误，只当"占位不干活" */
.dup-row {
  padding: 10px 12px;
  border-left: 2px solid var(--warn);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: var(--surface-2);
}

.dup-why {
  margin-top: 6px;
  color: var(--muted);
}

.dup-advice {
  margin-top: 3px;
  color: var(--ink-2);
}

.tt-impact {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.impact-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 8px;
}

.impact-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) 62px 46px;
  align-items: center;
  gap: 10px;
}

.impact-label {
  font-size: 12px;
  color: var(--sub);
}

.impact-bar {
  height: 8px;
  border-radius: 2px;
  background: var(--surface-3);
  overflow: hidden;
}

.impact-fill {
  display: block;
  height: 100%;
  background: var(--muted);
}

.impact-num {
  font-size: 12.5px;
  color: var(--ink);
  text-align: right;
}

.impact-count {
  text-align: right;
}

.impact-split {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  margin-top: 12px;
  font-size: 12px;
  color: var(--sub);
}

.impact-split b {
  color: var(--ink);
  font-weight: 500;
}

.impact-verdict {
  margin-top: 8px;
  line-height: 1.7;
  color: var(--muted);
}

@media (max-width: 1000px) {
  .tt-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
