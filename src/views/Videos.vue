<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { appState } from '../composables/useApp'
import type { ReviewKind, Video } from '@shared/types'
import { num } from '../utils/format'
import { benchmarkFor } from '@shared/core/benchmarks'
import Icon from '../components/Icon.vue'
import VideoDrawer from '../components/VideoDrawer.vue'
import { videosUi } from '../state/videosUi'

/**
 * 深色复盘台：左列作品、右侧诊断。
 * 一次只处理一条，列表负责切换，详情负责解释——不再用抽屉挡住上下文。
 */
const router = useRouter()

const detailRef = ref<InstanceType<typeof VideoDrawer> | null>(null)
const listEl = ref<HTMLElement | null>(null)
const dirty = ref(false)
const pendingId = ref<string | null>(null)

/** 窄屏分步：先列表，选中后进详情，返回时回到列表 */
const step = ref<'list' | 'detail'>('list')
const narrow = ref(false)

function syncNarrow(): void {
  narrow.value = window.matchMedia('(max-width: 1099px)').matches
  if (!narrow.value) step.value = 'detail'
}

/** 子组件只暴露这三个方法，这里按名字调用，避免 any */
function callDetail(method: 'flush' | 'reset'): void {
  const api = detailRef.value as unknown as Record<string, (() => void) | undefined> | null
  api?.[method]?.()
}

const videos = computed(() => appState.bundle?.videos ?? [])

/** 5 秒完播是钩子的直接证据；老数据里可能只有整体完播率，按优先级兜底 */
function hookRate(v: Video): number | null {
  return v.metrics.finish5s ?? v.metrics.finishRate
}

function finishLevel(v: Video): string {
  const m = hookRate(v)
  if (m === null) return 'unknown'
  const b = benchmarkFor(v.metrics.durationSec)
  if (m >= b.finish5sHealthy * 1.2) return 'good'
  if (m >= b.finish5sHealthy) return 'ok'
  if (m >= b.finish5sHealthy * 0.65) return 'warn'
  return 'bad'
}

function exitLevel(v: Video): string {
  const m = v.metrics.exit2s
  if (m === null) return 'unknown'
  if (m <= 0.3) return 'good'
  if (m <= 0.4) return 'ok'
  if (m <= 0.5) return 'warn'
  return 'bad'
}

function needsReview(v: Video): boolean {
  return ['warn', 'bad'].includes(finishLevel(v)) || ['warn', 'bad'].includes(exitLevel(v))
}

/**
 * 平台侧被处理过的作品：有这条标记，分数好坏都是次要的——
 * 内容再好，被限流就是没有分发。
 */
const limitMap = computed(() => {
  const map = new Map<string, ReviewKind>()
  for (const it of appState.bundle?.review?.items ?? []) map.set(it.id, it.kind)
  return map
})

const hasReview = computed(() => Boolean(appState.bundle?.review))

/** 审核中是"还没结论"，不算被限——它照样有分发，只是状态未定 */
function limitedKind(kind: ReviewKind | undefined): boolean {
  return Boolean(kind) && kind !== 'reviewing'
}

const counts = computed(() => ({
  all: videos.value.length,
  good: videos.value.filter((v) => ['good', 'ok'].includes(finishLevel(v))).length,
  warn: videos.value.filter(needsReview).length,
  limit: videos.value.filter((v) => limitedKind(limitMap.value.get(v.awemeId))).length
}))

const LIMIT_LABEL: Record<ReviewKind, string> = {
  deleted: '已删除',
  prohibited: '禁推',
  abnormal: '限流',
  warn: '提示',
  reviewing: '审核中'
}

function limitOf(v: Video): string | null {
  const kind = limitMap.value.get(v.awemeId)
  return kind ? LIMIT_LABEL[kind] : null
}

const rows = computed(() => {
  const q = videosUi.query.trim()
  let list = videos.value.filter((v) => (q ? v.title.includes(q) || v.tags.some((t) => t.includes(q)) : true))
  if (videosUi.filter === 'good') list = list.filter((v) => ['good', 'ok'].includes(finishLevel(v)))
  if (videosUi.filter === 'warn') list = list.filter(needsReview)
  if (videosUi.filter === 'limit') list = list.filter((v) => limitedKind(limitMap.value.get(v.awemeId)))
  const sorted = [...list]
  if (videosUi.sort === 'new') sorted.sort((a, b) => b.publishAt - a.publishAt)
  if (videosUi.sort === 'play') sorted.sort((a, b) => b.metrics.playCount - a.metrics.playCount)
  if (videosUi.sort === 'finish') sorted.sort((a, b) => (hookRate(a) ?? 9) - (hookRate(b) ?? 9))
  if (videosUi.sort === 'exit') sorted.sort((a, b) => (b.metrics.exit2s ?? -1) - (a.metrics.exit2s ?? -1))
  return sorted
})

/** 当前选中的作品；概览点进来时用记住的那条，否则用列表第一条 */
const currentId = computed<string | null>(() => {
  const id = videosUi.focusId
  if (id && rows.value.some((v) => v.awemeId === id)) return id
  return rows.value[0]?.awemeId ?? null
})

function select(id: string): void {
  if (id === currentId.value) {
    step.value = 'detail'
    return
  }
  // 有未保存的复盘记录时，先问一句，不静默丢内容
  if (dirty.value) {
    pendingId.value = id
    return
  }
  videosUi.focusId = id
  step.value = 'detail'
}

function applyPending(mode: 'save' | 'discard'): void {
  const id = pendingId.value
  if (!id) return
  if (mode === 'save') callDetail('flush')
  else callDetail('reset')
  pendingId.value = null
  dirty.value = false
  videosUi.focusId = id
  step.value = 'detail'
}

/** 窄屏：先退回列表；宽屏：直接回概览 */
function back(): void {
  if (dirty.value) {
    pendingId.value = '__back__'
    return
  }
  leave()
}

function leave(): void {
  if (narrow.value) {
    step.value = 'list'
    return
  }
  void router.push({ name: 'dashboard' })
}

function applyBack(mode: 'save' | 'discard'): void {
  if (mode === 'save') callDetail('flush')
  else callDetail('reset')
  dirty.value = false
  pendingId.value = null
  leave()
}

/** 滚动位置记在模块状态里，返回时不会跳回顶部 */
function onScroll(): void {
  if (listEl.value) videosUi.scrollTop = listEl.value.scrollTop
}

function rowFlag(v: Video): string {
  if (['warn', 'bad'].includes(finishLevel(v))) return '5 秒完播偏低'
  if (['warn', 'bad'].includes(exitLevel(v))) return '2 秒跳出偏高'
  if (hookRate(v) === null && v.metrics.exit2s === null) return '待核对'
  return '留存达标'
}

watch(currentId, () => {
  if (!listEl.value) return
  const el = listEl.value.querySelector<HTMLElement>('.item.sel')
  el?.scrollIntoView({ block: 'nearest' })
})

onMounted(async () => {
  syncNarrow()
  window.addEventListener('resize', syncNarrow)
  await nextTick()
  if (listEl.value) listEl.value.scrollTop = videosUi.scrollTop
})

/** 顶层返回：Esc 也能回到概览 */
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && !pendingId.value) back()
}
onMounted(() => window.addEventListener('keydown', onKey))
</script>

<template>
  <div class="desk" :data-step="step">
    <aside class="list-pane">
      <div class="pane-tools">
        <label class="search">
          <Icon name="search" :size="14" />
          <input v-model="videosUi.query" class="field search-field" placeholder="搜索标题或话题" />
        </label>
        <div class="tool-row">
          <select v-model="videosUi.sort" class="field sort">
            <option value="new">按发布时间</option>
            <option value="play">按播放量</option>
            <option value="finish">5 秒完播从低到高</option>
            <option value="exit">2 秒跳出从高到低</option>
          </select>
        </div>
        <div class="seg">
          <button class="seg-btn" :class="{ on: videosUi.filter === 'all' }" @click="videosUi.filter = 'all'">
            全部 <span class="num">{{ counts.all }}</span>
          </button>
          <button class="seg-btn" :class="{ on: videosUi.filter === 'warn' }" @click="videosUi.filter = 'warn'">
            需关注 <span class="num">{{ counts.warn }}</span>
          </button>
          <button
            class="seg-btn"
            :class="{ on: videosUi.filter === 'limit' }"
            :title="hasReview ? '平台侧已处理或仍在审核的作品' : '同步一次后统计'"
            @click="videosUi.filter = 'limit'"
          >
            被限 <span class="num">{{ hasReview ? counts.limit : '—' }}</span>
          </button>
          <button class="seg-btn" :class="{ on: videosUi.filter === 'good' }" @click="videosUi.filter = 'good'">
            达标 <span class="num">{{ counts.good }}</span>
          </button>
        </div>
      </div>

      <div ref="listEl" class="list scroll" @scroll="onScroll">
        <button
          v-for="v in rows"
          :key="v.awemeId"
          class="item"
          :class="{ sel: v.awemeId === currentId }"
          @click="select(v.awemeId)"
        >
          <span class="item-title">{{ v.title }}</span>
          <span class="item-meta">
            <span v-if="limitOf(v)" class="limit-tag" :data-kind="limitMap.get(v.awemeId)">{{ limitOf(v) }}</span>
            <span class="plays num">{{ num(v.metrics.playCount) }}</span>
            <span class="dot-sep">·</span>
            <span class="flag" :data-low="needsReview(v)">{{ rowFlag(v) }}</span>
          </span>
        </button>

        <p v-if="!rows.length" class="list-empty">
          <template v-if="videosUi.filter === 'limit' && !hasReview">
            还没有平台审核数据。同步一次之后，这里会列出被限流、禁止推荐、已下架与仍在审核的作品。
          </template>
          <template v-else-if="videosUi.filter === 'limit'">
            没有查到被平台处理的作品。这是好消息；审核中的作品仍会带标记出现在全部列表里。
          </template>
          <template v-else>没有匹配的作品。换个关键词，或先同步一次真实数据。</template>
        </p>
      </div>

      <div class="pane-foot">
        <span>共 {{ rows.length }} 条</span>
        <span>5 秒完播按时长分档对比</span>
      </div>

      <div v-if="pendingId" class="confirm" role="alertdialog" aria-label="未保存的复盘记录">
        <p class="confirm-text">
          {{ pendingId === '__back__' ? '这条作品的复盘记录还没保存。' : '当前作品的复盘记录还没保存。' }}
        </p>
        <div class="confirm-actions">
          <button class="btn btn-sm btn-primary" @click="pendingId === '__back__' ? applyBack('save') : applyPending('save')">保存并继续</button>
          <button class="btn btn-sm" @click="pendingId === '__back__' ? applyBack('discard') : applyPending('discard')">放弃修改</button>
          <button class="btn btn-sm btn-ghost" @click="pendingId = null">留在这条</button>
        </div>
      </div>
    </aside>

    <VideoDrawer
      ref="detailRef"
      inline
      :video-id="currentId"
      :back-label="narrow ? '返回列表' : '返回概览'"
      @close="back"
      @dirty-change="dirty = $event"
    />
  </div>
</template>

<style scoped>
.desk {
  flex: 1;
  min-height: 0;
  display: flex;
  overflow: hidden;
}

/* ---------- 左列 ---------- */
.list-pane {
  width: 316px;
  flex: none;
  min-height: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--line);
  background: var(--surface);
  position: relative;
}

.pane-tools {
  padding: 12px 12px 10px;
  border-bottom: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.search {
  position: relative;
  display: flex;
  align-items: center;
  color: var(--muted);
}

.search :deep(svg) {
  position: absolute;
  left: 9px;
}

.search-field {
  width: 100%;
  height: 30px;
  padding-left: 28px;
  font-size: 12.5px;
  background: var(--surface-2);
  border-color: var(--line);
}

.tool-row {
  display: flex;
  gap: 8px;
}

.sort {
  width: 100%;
  height: 30px;
  font-size: 12.5px;
  background: var(--surface-2);
  border-color: var(--line);
}

.seg {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius);
  background: var(--surface-2);
}

.seg-btn {
  flex: 1;
  height: 26px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  color: var(--ink-2);
  transition: background 0.16s var(--ease), color 0.16s var(--ease);
}

.seg-btn:hover {
  color: var(--ink);
}

.seg-btn.on {
  background: var(--surface-4);
  color: var(--ink);
  font-weight: 600;
}

.seg-btn .num {
  font-family: var(--font-num);
  font-size: 11px;
  color: var(--muted);
}

.seg-btn.on .num {
  color: var(--accent);
}

.list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.item {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  width: 100%;
  padding: 10px 12px 10px 13px;
  text-align: left;
  border-bottom: 1px solid var(--line);
  transition: background 0.14s var(--ease);
}

.item:hover {
  background: var(--surface-2);
}

.item.sel {
  background: var(--accent-soft);
}

.item.sel::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 3px;
  background: var(--accent);
}

.item-title {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.item-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  color: var(--muted);
}

.plays {
  font-family: var(--font-num);
  font-variant-numeric: tabular-nums;
  color: var(--sub);
}

.item.sel .plays {
  color: var(--accent);
}

.dot-sep {
  color: var(--line-strong);
}

.flag[data-low='true'] {
  color: var(--signal);
}

/* 平台侧处理标记：比"需关注"更硬的事实，给它一个块状底 */
.limit-tag {
  flex: none;
  padding: 1px 5px;
  border-radius: 2px;
  font-size: 10px;
  line-height: 1.5;
  letter-spacing: 0.02em;
  color: #fff;
  background: var(--muted);
}

.limit-tag[data-kind='deleted'],
.limit-tag[data-kind='prohibited'],
.limit-tag[data-kind='abnormal'] {
  background: var(--signal);
}

.limit-tag[data-kind='reviewing'] {
  background: transparent;
  color: var(--muted);
  box-shadow: inset 0 0 0 1px var(--line);
}

.list-empty {
  padding: 20px 14px;
  font-size: 12px;
  line-height: 1.8;
  color: var(--muted);
}

.pane-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 12px;
  border-top: 1px solid var(--line);
  font-size: 11px;
  color: var(--muted);
  background: var(--surface);
}

/* ---------- 未保存提示 ---------- */
.confirm {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 40px;
  padding: 10px 11px;
  border: 1px solid var(--accent);
  border-radius: var(--radius);
  background: var(--surface-3);
  box-shadow: var(--shadow-2);
  z-index: 5;
}

.confirm-text {
  font-size: 12px;
  line-height: 1.6;
  color: var(--ink-2);
}

.confirm-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

/* ---------- 窄屏：列表与详情分步 ---------- */
@media (max-width: 1099px) {
  .list-pane {
    width: 100%;
    border-right: 0;
  }

  /* 列表独占一屏时，搜索与排序并排，不各占一整行 */
  .pane-tools {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 148px;
    gap: 8px;
    align-items: center;
  }

  .search {
    grid-column: 1;
    grid-row: 1;
  }

  .tool-row {
    grid-column: 2;
    grid-row: 1;
  }

  .sort {
    width: 148px;
  }

  .seg {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .desk {
    flex-direction: column;
  }

    .desk[data-step='list'] :deep(.inline-root) {
    display: none;
  }

  .desk[data-step='detail'] .list-pane {
    display: none;
  }
}
</style>
