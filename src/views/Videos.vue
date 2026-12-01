<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import type { Video } from '@shared/types'
import { pct, num, pubTime, dateTime, timeUncertain, duration, LEVEL_TAG } from '../utils/format'
import { benchmarkFor } from '@shared/core/benchmarks'
import { annotateVideos, type Tier, type ValueKind } from '@shared/core/title'
import Panel from '../components/Panel.vue'
import Icon from '../components/Icon.vue'
import Meter from '../components/Meter.vue'
import Empty from '../components/Empty.vue'
import VideoDrawer from '../components/VideoDrawer.vue'
import ReadingOrder from '../components/ReadingOrder.vue'

const query = ref('')
const sort = ref<'new' | 'play' | 'finish' | 'exit'>('new')
const filter = ref<'all' | 'good' | 'warn'>('all')
const drawerId = ref<string | null>(null)

const videos = computed(() => appState.bundle?.videos ?? [])
const annotations = computed(() => annotateVideos(videos.value, appState.bundle?.playMedian ?? 0))
const findingsByVideo = computed(() => {
  const map = new Map<string, number>()
  for (const f of appState.bundle?.compliance.findings ?? []) {
    map.set(f.videoId, (map.get(f.videoId) ?? 0) + 1)
  }
  return map
})

/** 5 秒完播是钩子的直接证据；老数据里可能只有整体完播率，按优先级兜底 */
function hookRate(v: Video): number | null {
  return v.metrics.finish5s ?? v.metrics.finishRate
}

/**
 * 互动率 = 互动数 / 播放数。
 * 播放为 0、或互动数反而超过播放数时，这组数据不可信（常见于混进来的别人的视频），
 * 直接显示空，而不是算出 26670100% 这种天文数字。
 */
function interactRate(v: Video): number | null {
  const play = v.metrics.playCount
  if (!play || play < 1) return null
  const sum = v.metrics.likeCount + v.metrics.commentCount + v.metrics.shareCount + v.metrics.collectCount
  const rate = sum / play
  return rate > 1 ? null : rate
}

function finishLevel(v: Video) {
  const m = hookRate(v)
  if (m === null) return 'unknown'
  const b = benchmarkFor(v.metrics.durationSec)
  if (m >= b.finish5sHealthy * 1.2) return 'good'
  if (m >= b.finish5sHealthy) return 'ok'
  if (m >= b.finish5sHealthy * 0.65) return 'warn'
  return 'bad'
}

function exitLevel(v: Video) {
  const m = v.metrics.exit2s
  if (m === null) return 'unknown'
  if (m <= 0.3) return 'good'
  if (m <= 0.4) return 'ok'
  if (m <= 0.5) return 'warn'
  return 'bad'
}

function annotation(v: Video) {
  return annotations.value.get(v.awemeId)
}

function tierClass(tier: Tier): string {
  return `tier-${tier}`
}

function valueClass(kind: ValueKind): string {
  return kind === 'utility' ? 'tag-good' : kind === 'emotion' ? 'tag-warn' : kind === 'balanced' ? 'tag-accent' : ''
}

const rows = computed(() => {
  const q = query.value.trim()
  let list = videos.value.filter((v) => (q ? v.title.includes(q) || v.tags.some((t) => t.includes(q)) : true))
  if (filter.value === 'good') list = list.filter((v) => finishLevel(v) === 'good' || finishLevel(v) === 'ok')
  if (filter.value === 'warn') list = list.filter((v) => ['warn', 'bad'].includes(String(finishLevel(v))) || ['warn', 'bad'].includes(String(exitLevel(v))))
  const sorted = [...list]
  if (sort.value === 'new') sorted.sort((a, b) => b.publishAt - a.publishAt)
  if (sort.value === 'play') sorted.sort((a, b) => b.metrics.playCount - a.metrics.playCount)
  if (sort.value === 'finish') sorted.sort((a, b) => (hookRate(a) ?? 9) - (hookRate(b) ?? 9))
  if (sort.value === 'exit') sorted.sort((a, b) => (b.metrics.exit2s ?? -1) - (a.metrics.exit2s ?? -1))
  return sorted
})

const counts = computed(() => ({
  all: videos.value.length,
  good: videos.value.filter((v) => ['good', 'ok'].includes(String(finishLevel(v)))).length,
  warn: videos.value.filter((v) => ['warn', 'bad'].includes(String(finishLevel(v))) || ['warn', 'bad'].includes(String(exitLevel(v)))).length
}))

/** 表格上方的一句话结论：先把"哪一类问题最多"说清楚，再让人往下筛 */
const summary = computed(() => {
  if (!videos.value.length) return ''
  const hookBad = videos.value.filter((v) => ['warn', 'bad'].includes(String(finishLevel(v)))).length
  const weak = videos.value.filter((v) => annotation(v)?.tier.tier === 'small').length
  const parts = [`${videos.value.length} 条作品`]
  if (counts.value.warn) parts.push(`${counts.value.warn} 条需关注`)
  if (hookBad) parts.push(`${hookBad} 条 5 秒完播没到健康线`)
  if (weak) parts.push(`${weak} 条播放偏弱`)
  const tail = hookBad > 0 ? '先修这些的开头，再谈选题' : '留存没问题，重点看分级和标题'
  return `${parts.join('，')}。${tail}。`
})
</script>

<template>
  <div class="videos-page">
    <ReadingOrder
      :steps="[
        { label: '先扫留存', hint: '5 秒完播低于 45%、或 2 秒跳出高于 50% 的，问题在开头' },
        { label: '再看分级', hint: '「偏弱」是低于账号中位数 60%，只和自己比' },
        { label: '点开单条', hint: '看标题钩子、卡在第几秒、T+1 与 T+7 有没有接住' }
      ]"
      note="先留存，后标题"
    />

    <p v-if="summary" class="summary-line">{{ summary }}</p>

    <Panel :padded="false">
    <div class="toolbar">
      <div class="seg">
        <button class="seg-btn" :class="{ on: filter === 'all' }" @click="filter = 'all'">全部 {{ counts.all }}</button>
        <button class="seg-btn" :class="{ on: filter === 'good' }" @click="filter = 'good'">留存达标 {{ counts.good }}</button>
        <button class="seg-btn" :class="{ on: filter === 'warn' }" @click="filter = 'warn'">需关注 {{ counts.warn }}</button>
      </div>
      <div class="row gap-2 grow search-wrap">
        <span class="search">
          <Icon name="search" :size="14" />
          <input v-model="query" class="field search-field" placeholder="搜索标题或话题" />
        </span>
        <select v-model="sort" class="field sort">
          <option value="new">按发布时间</option>
          <option value="play">按播放量</option>
          <option value="finish">5 秒完播从低到高</option>
          <option value="exit">2 秒跳出从高到低</option>
        </select>
      </div>
    </div>

    <div class="table-head">
      <span class="col-title">作品</span>
      <span class="col-num">播放</span>
      <span class="col-num">互动率</span>
      <span class="col-meter">5 秒完播</span>
      <span class="col-meter">2 秒跳出</span>
      <span class="col-badge">合规</span>
    </div>

    <div v-if="rows.length" class="list">
      <button v-for="v in rows" :key="v.awemeId" class="row" @click="drawerId = v.awemeId">
        <span class="col-title">
          <span class="thumb" :data-level="finishLevel(v)">
            <span class="num">{{ duration(v.metrics.durationSec) }}</span>
          </span>
          <span class="col grow gap-1">
            <span class="t-body title clamp-2">{{ v.title }}</span>
            <span class="row gap-2 meta">
              <span class="pub-time" :title="`发布时间：${dateTime(v.publishAt)}`">{{ pubTime(v.publishAt) }}</span>
              <span v-if="timeUncertain(v.publishAt, v.capturedAt)" class="tag tag-warn" title="接口里没带发布时间，显示的是同步时刻，建议重新同步一次确认">
                时间待确认
              </span>
              <span v-if="annotation(v)" class="tag tier-tag" :class="tierClass(annotation(v)!.tier.tier)" :title="`约为账号中位数的 ${annotation(v)!.tier.multiple.toFixed(1)} 倍`">
                {{ annotation(v)!.tier.label }}
              </span>
              <span v-if="annotation(v) && annotation(v)!.value.kind !== 'unknown'" class="tag" :class="valueClass(annotation(v)!.value.kind)" :title="annotation(v)!.value.note">
                {{ annotation(v)!.value.label }}
              </span>
              <span v-if="v.metrics.playCount < 100" class="tag tag-warn" title="播放太少，留存指标不能用于下结论">样本不足</span>
              <span v-for="t in v.tags.slice(0, 2)" :key="t" class="tag">#{{ t }}</span>
            </span>
          </span>
        </span>
        <span class="col-num num">{{ num(v.metrics.playCount) }}</span>
        <span class="col-num num">
          {{ pct(interactRate(v), 1) }}
        </span>
        <span class="col-meter">
          <Meter :label="''" :value="hookRate(v)" :level="finishLevel(v)" :display="pct(hookRate(v))" />
        </span>
        <span class="col-meter">
          <Meter :label="''" :value="v.metrics.exit2s" :level="exitLevel(v)" :display="pct(v.metrics.exit2s)" />
        </span>
        <span class="col-badge">
          <span v-if="findingsByVideo.get(v.awemeId)" class="tag tag-bad">{{ findingsByVideo.get(v.awemeId) }}</span>
          <span v-else class="tag tag-good">无</span>
        </span>
      </button>
    </div>
    <Empty v-else icon="search" title="没有匹配的作品" desc="换个关键词，或先同步一次真实数据" />

    <div class="foot">
      <span class="t-tiny">
        5 秒完播率按视频时长分档对比；单条整体完播率后台不开放，这里不估算、不编数。平均播放秒见详情。
      </span>
      <span class="t-tiny">共 {{ rows.length }} 条</span>
    </div>
  </Panel>

  <VideoDrawer :video-id="drawerId" @close="drawerId = null" />
  </div>
</template>

<style scoped>
.videos-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.summary-line {
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-2);
  padding-left: 2px;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 16px 22px;
  border-bottom: 1px solid var(--line);
  flex-wrap: wrap;
}

.seg {
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--surface-3);
}

.seg-btn {
  height: 28px;
  padding: 0 12px;
  border-radius: 8px;
  font-size: 12.5px;
  color: var(--sub);
  transition: background 0.18s var(--ease), color 0.18s var(--ease);
}

.seg-btn.on {
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-1);
}

.search-wrap {
  justify-content: flex-end;
}

.search {
  position: relative;
  display: flex;
  align-items: center;
  color: var(--muted);
}

.search :deep(svg) {
  position: absolute;
  left: 11px;
}

.search-field {
  width: 220px;
  padding-left: 32px;
  height: 34px;
}

.sort {
  width: 150px;
  height: 34px;
}

.table-head {
  display: grid;
  grid-template-columns: minmax(280px, 1fr) 78px 74px 116px 116px 64px;
  gap: 14px;
  padding: 10px 22px;
  font-size: 11.5px;
  color: var(--muted);
  letter-spacing: 0.04em;
  border-bottom: 1px solid var(--line);
  background: var(--surface-2);
}

.list {
  display: flex;
  flex-direction: column;
}

.row {
  display: grid;
  grid-template-columns: minmax(280px, 1fr) 78px 74px 116px 116px 64px;
  gap: 14px;
  align-items: center;
  padding: 12px 22px;
  text-align: left;
  border-bottom: 1px solid var(--line);
  transition: background 0.16s var(--ease);
}

.row:last-child {
  border-bottom: none;
}

.row:hover {
  background: var(--surface-2);
}

.col-title {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.thumb {
  width: 52px;
  height: 34px;
  border-radius: var(--radius-sm);
  flex: none;
  display: grid;
  place-items: center;
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.02em;
  color: var(--ink-2);
  background: var(--surface-3);
  border: 1px solid transparent;
}

.thumb[data-level='warn'] {
  background: var(--warn-soft);
  color: var(--warn);
}

.thumb[data-level='bad'] {
  background: var(--bad-soft);
  color: var(--bad);
}

.thumb[data-level='good'] {
  background: var(--good-soft);
  color: var(--good);
}

.title {
  line-height: 1.5;
}

.meta {
  gap: 6px;
  flex-wrap: wrap;
}

.pub-time {
  font-family: var(--font-num);
  font-size: 11.5px;
  letter-spacing: 0.01em;
  color: var(--sub);
  white-space: nowrap;
}

.tier-tag {
  font-weight: 600;
}

.tier-super,
.tier-big {
  color: var(--signal);
  background: var(--signal-soft);
}

.tier-mid {
  color: var(--gold);
  background: #f7f0e5;
}

.tier-normal {
  color: var(--sub);
  background: var(--surface-3);
}

.tier-small {
  color: var(--muted);
  background: var(--surface-3);
}

.col-num {
  font-size: 13px;
  color: var(--ink-2);
  text-align: right;
}

.table-head .col-num,
.table-head .col-meter,
.table-head .col-badge {
  text-align: right;
}

.col-meter {
  display: block;
}

.col-badge {
  text-align: right;
}

.foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 22px;
  border-top: 1px solid var(--line);
  background: var(--surface-2);
  border-radius: 0 0 var(--radius-lg) var(--radius-lg);
}

.foot .t-tiny {
  line-height: 1.6;
}

@media (max-width: 1100px) {
  .table-head {
    display: none;
  }
  .row {
    grid-template-columns: 1fr 90px 90px;
  }
  .col-meter:nth-of-type(4),
  .col-meter:nth-of-type(5),
  .col-badge {
    display: none;
  }
}
</style>
