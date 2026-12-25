<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { Video } from '@shared/types'
import { computeAccountScore, scoreVideo } from '@shared/core/monthlyScore'
import { appState } from '../composables/useApp'
import { api } from '../api'
import { BENTO_PALETTES, bentoTone, setSkin, skin } from '../state/skin'
import { videosUi } from '../state/videosUi'
import RollNumber, { type RollKind } from './RollNumber.vue'

/**
 * 便当花园 · 概览（Bento Bloom 0.13.0 起为默认皮肤的首页）
 *
 * 数据全部来自 appState.bundle + 月度评分快照（api.scoreGet）：
 *   - 评分卡：computeAccountScore（与「评分」页同一套口径）
 *   - 趋势图：近 14 天按发布时间聚合的播放 / 2 秒跳出 / 5 秒完播
 *   - 待复盘作品：平台审核异常、播放明显偏低、留存偏差的排在前面
 * 颜色全部走 styles/bento.css 的 --be-* 变量，右上角配色条 / 顶栏皮肤下拉都能切六套配色。
 */

const router = useRouter()
const bundle = computed(() => appState.bundle)
const videos = computed<Video[]>(() => bundle.value?.videos ?? [])
const playMedian = computed(() => bundle.value?.playMedian ?? 0)
const DAY = 86400000

/* ---------------- 格式化 ---------------- */
function wan(v: number): string {
  return v >= 10000 ? `${(v / 10000).toFixed(1)} 万` : Math.round(v).toLocaleString('zh-CN')
}
function pct0(v: number | null): string {
  return v === null ? '—' : `${Math.round(v * 100)}%`
}
function avg(list: (number | null)[]): number | null {
  const ok = list.filter((x): x is number => x !== null && Number.isFinite(x))
  return ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : null
}
const lastSync = computed(() => bundle.value?.profile?.lastSyncAt || appState.meta?.settings.lastSyncAt || 0)
const dataAge = computed(() => {
  const ts = lastSync.value
  if (!ts) return bundle.value?.isDemo ? '演示数据' : '尚未同步'
  const diff = Date.now() - ts
  if (diff < 60_000) return '数据刚刚更新'
  if (diff < 3_600_000) return `数据 ${Math.floor(diff / 60_000)} 分钟前更新`
  if (diff < 86_400_000) return `数据 ${Math.floor(diff / 3_600_000)} 小时前更新`
  return `数据 ${Math.floor(diff / 86_400_000)} 天前更新`
})

const avgExit = computed(() => avg(videos.value.map((v) => v.metrics.exit2s)))
const avgFinish = computed(() => avg(videos.value.map((v) => v.metrics.finish5s)))
const recentPublish = computed(() => videos.value.filter((v) => v.publishAt >= Date.now() - 30 * DAY).length)

const summaryLine = computed(() => {
  const n = videos.value.length
  if (!n) return `${dataAge.value} · 同步一次作品数据后，这里会出现判断`
  const median = playMedian.value > 0 ? wan(playMedian.value) : '—'
  return `${n} 条作品 · 中位播放 ${median} · ${dataAge.value}`
})

/** 5 秒完播卡里的 8 根小柱：最近 8 条有 5 秒完播数据的作品（旧 → 新） */
const finishBars = computed(() => {
  const list = videos.value
    .filter((v) => v.metrics.finish5s !== null)
    .slice(0, 8)
    .reverse()
  if (!list.length) return [18, 24, 22, 30, 34, 31, 40, 44]
  return list.map((v) => Math.max(8, Math.round((v.metrics.finish5s as number) * 100)))
})

/* ---------------- 月度评分（与评分页同口径） ---------------- */
const score = ref<ReturnType<typeof computeAccountScore> | null>(null)
let scoreReq = 0
function periodNow(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
async function loadScore(): Promise<void> {
  const req = ++scoreReq
  try {
    const snap = await api.scoreGet(periodNow())
    const res = computeAccountScore(snap.values as Parameters<typeof computeAccountScore>[0])
    if (req === scoreReq) score.value = res
  } catch {
    if (req === scoreReq) score.value = null
  }
}
watch(() => bundle.value, () => void loadScore())
const scoreReady = computed(() => Boolean(score.value && score.value.present > 0))

/* ---------------- 内容趋势（近 14 天） ---------------- */
type Metric = 'play' | 'exit' | 'finish'
const metric = ref<Metric>('play')
const METRICS: { key: Metric; label: string }[] = [
  { key: 'play', label: '播放' },
  { key: 'exit', label: '跳出' },
  { key: 'finish', label: '完播' }
]

interface TrendDay {
  label: string
  play: number
  exit: number | null
  finish: number | null
}

/** 按发布时间把近 14 天分成 14 个桶；跳出率 / 完播率用当天作品的播放加权均值（无数据为 null） */
const trendDays = computed<TrendDay[]>(() => {
  const end = new Date()
  end.setHours(0, 0, 0, 0)
  const days: (TrendDay & { key: string; exitW: number; finishW: number })[] = []
  for (let i = 13; i >= 0; i--) {
    const d = new Date(end.getTime() - i * DAY)
    days.push({
      label: `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`,
      key: `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`,
      play: 0,
      exit: null,
      finish: null,
      exitW: 0,
      finishW: 0
    })
  }
  const map = new Map(days.map((d) => [d.key, d]))
  for (const v of videos.value) {
    const d = new Date(v.publishAt)
    const slot = map.get(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`)
    if (!slot) continue
    const w = v.metrics.playCount || 0
    slot.play += w
    if (v.metrics.exit2s !== null && w > 0) slot.exitW += v.metrics.exit2s * w
    if (v.metrics.finish5s !== null && w > 0) slot.finishW += v.metrics.finish5s * w
  }
  // 加权均值需要同时记分母，用第二遍汇总
  const weights = new Map<string, { exit: number; finish: number }>()
  for (const v of videos.value) {
    const d = new Date(v.publishAt)
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    const slot = weights.get(key) ?? { exit: 0, finish: 0 }
    const w = v.metrics.playCount || 0
    if (v.metrics.exit2s !== null && w > 0) slot.exit += w
    if (v.metrics.finish5s !== null && w > 0) slot.finish += w
    weights.set(key, slot)
  }
  return days.map((d) => {
    const w = weights.get(d.key)
    return {
      label: d.label,
      play: d.play,
      exit: w && w.exit > 0 ? d.exitW / w.exit : null,
      finish: w && w.finish > 0 ? d.finishW / w.finish : null
    }
  })
})

const trendValues = computed<(number | null)[]>(() =>
  trendDays.value.map((d) => (metric.value === 'play' ? d.play : metric.value === 'exit' ? d.exit : d.finish))
)

const chartFill = computed(() =>
  metric.value === 'play' ? 'var(--be-lime)' : metric.value === 'exit' ? 'var(--be-coral)' : 'var(--be-lilac)'
)

/** 图表几何：按容器实际像素画（ResizeObserver 跟窗口尺寸） */
const chartHost = ref<HTMLElement | null>(null)
const chartSize = ref({ w: 0, h: 0 })
let ro: ResizeObserver | null = null

function smoothPath(pts: { x: number; y: number }[]): string {
  if (!pts.length) return ''
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[i + 2] || p2
    const c1x = p1.x + (p2.x - p0.x) / 6
    const c1y = p1.y + (p2.y - p0.y) / 6
    const c2x = p2.x - (p3.x - p1.x) / 6
    const c2y = p2.y - (p3.y - p1.y) / 6
    d += ` C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  return d
}

const chart = computed(() => {
  const { w, h } = chartSize.value
  const vals = trendValues.value
  const valid = vals.filter((v): v is number => v !== null)
  if (!w || !h || !valid.length) return null
  const padL = 6
  const padR = 6
  const padT = 12
  const padB = 22
  const plotW = Math.max(10, w - padL - padR)
  const plotH = Math.max(10, h - padT - padB)
  let lo = Math.min(...valid)
  let hi = Math.max(...valid)
  if (metric.value === 'play') {
    lo = 0
    hi = Math.max(hi, 1)
  } else {
    const span = hi - lo
    const pad = span > 0 ? span * 0.25 : 0.05
    lo = Math.max(0, lo - pad)
    hi = Math.min(1, hi + pad)
    if (hi - lo < 0.02) hi = Math.min(1, lo + 0.02)
  }
  const range = hi - lo || 1
  const n = vals.length
  const xs = vals.map((_, i) => padL + plotW * (i / Math.max(1, n - 1)))
  // 没有作品发布的日子：播放量是真实的 0；跳出率 / 完播率没有样本（null）——
  // 折线只连有数据的那几天，不把缺口画成断线，也不拿 0 冒充跳出率。
  const pts = vals
    .map((v, i) => (v === null ? null : { x: xs[i], y: padT + plotH * (1 - (v - lo) / range), v }))
    .filter((p): p is { x: number; y: number; v: number } => p !== null)
  const baseY = padT + plotH
  const linePaths: string[] = []
  const areaPaths: string[] = []
  if (pts.length) {
    const d = smoothPath(pts)
    linePaths.push(d)
    if (pts.length > 1) {
      areaPaths.push(
        `${d} L ${pts[pts.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
      )
    }
  }
  const labelIdx = [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1].filter((v, i, a) => a.indexOf(v) === i)
  const labels = labelIdx.map((i) => ({
    x: xs[i],
    y: h - 5,
    text: trendDays.value[i].label,
    anchor: i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'
  }))
  const dots = pts
    .filter((p): p is { x: number; y: number; v: number } => p !== null)
    .map((p, i) => ({ x: p.x, y: p.y, delay: 0.22 + i * 0.03 }))
  return { w, h, padL, padR, padT, padB, baseY, linePaths, areaPaths, labels, dots }
})

const chartSummary = computed<{ value: number | null; kind: RollKind; sub: string }>(() => {
  const days = trendDays.value
  const hasData = videos.value.length > 0
  if (metric.value === 'play') {
    const total = days.reduce((s, d) => s + d.play, 0)
    return { value: hasData ? total : null, kind: 'compact', sub: '近 14 天发布的作品累计播放' }
  }
  const key = metric.value
  let wSum = 0
  let wPlay = 0
  const values: number[] = []
  for (const d of days) {
    const v = d[key]
    if (v === null) continue
    values.push(v)
    if (d.play > 0) {
      wSum += v * d.play
      wPlay += d.play
    }
  }
  const mean = wPlay > 0 ? wSum / wPlay : values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
  return {
    value: mean,
    kind: 'pct1',
    sub: key === 'exit' ? '近 14 天 · 2 秒跳出均值（按播放加权）' : '近 14 天 · 5 秒完播均值（按播放加权）'
  }
})

/* ---------------- 待复盘作品 ---------------- */
type Tone = 'bad' | 'good' | 'warn'
interface WorkRow {
  v: Video
  id: string
  title: string
  play: string
  exitTxt: string
  f5Txt: string
  tag: string
  tone: Tone
}

const reviewMap = computed(() => {
  const m = new Map<string, string>()
  for (const it of bundle.value?.review?.items ?? []) m.set(it.id, it.kind)
  return m
})

function rowOf(v: Video): WorkRow {
  const m = v.metrics
  const pm = playMedian.value
  const kind = reviewMap.value.get(v.awemeId)
  let tone: Tone = 'good'
  let tag = '稳定'
  if (kind && ['deleted', 'prohibited', 'abnormal'].includes(kind)) {
    tone = 'bad'
    tag = '需复盘'
  } else if (m.playCount === 0) {
    // 0 播放多半是还没分发、仅自己可见或已隐藏，不能拿留存去判断内容好坏
    tone = 'warn'
    tag = '待核对'
  } else if (pm > 0 && m.playCount < pm * 0.5) {
    tone = 'bad'
    tag = '需复盘'
  } else if ((m.exit2s !== null && m.exit2s > 0.5) || (m.finish5s !== null && m.finish5s < 0.3)) {
    tone = 'bad'
    tag = '需复盘'
  } else if (m.exit2s === null && m.finish5s === null) {
    tone = 'warn'
    tag = '待核对'
  }
  return {
    v,
    id: v.awemeId,
    title: v.title || '（无标题）',
    play: wan(m.playCount || 0),
    exitTxt: pct0(m.exit2s),
    f5Txt: pct0(m.finish5s),
    tag,
    tone
  }
}

const allRows = computed<WorkRow[]>(() => {
  const order: Record<Tone, number> = { bad: 0, warn: 1, good: 2 }
  return videos.value
    .map(rowOf)
    .sort((a, b) => {
      if (a.tone !== b.tone) return order[a.tone] - order[b.tone]
      if (a.tone === 'bad') return (a.v.metrics.playCount || 0) - (b.v.metrics.playCount || 0)
      return b.v.publishAt - a.v.publishAt
    })
})
const needCount = computed(() => allRows.value.filter((r) => r.tone === 'bad').length)

type Filter = 'all' | 'bad' | 'good'
const filter = ref<Filter>('all')
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'bad', label: '需复盘' },
  { key: 'good', label: '稳定' }
]
const filteredRows = computed<WorkRow[]>(() => {
  const f = filter.value
  return allRows.value.filter((r) => f === 'all' || r.tone === f).slice(0, 6)
})
function setFilter(f: Filter): void {
  filter.value = f
}

/* ---------------- 优先建议 ---------------- */
const topAdvice = computed(() => bundle.value?.advice?.[0] ?? null)
const adviceTitle = computed(() => topAdvice.value?.title || (videos.value.length ? '目前没有需要优先处理的问题' : '同步一次作品数据，便当会给出判断'))
const adviceBody = computed(() =>
  topAdvice.value
    ? topAdvice.value.why || topAdvice.value.how
    : videos.value.length
      ? '保持当前节奏，继续观察下一条作品的数据变化。'
      : '连接抖音创作者中心并同步一次，这里会把最该先处理的一条放到最前面。'
)

/* ---------------- 作品复盘弹层 ---------------- */
const selected = ref<WorkRow | null>(null)
const selectedScore = computed(() => {
  if (!selected.value) return '—'
  const sv = scoreVideo(selected.value.v)
  return sv.max > 0 ? sv.score.toFixed(1) : '—'
})
const selectedAdvice = computed(() => (selected.value ? adviceFor(selected.value.v) : ''))

function adviceFor(v: Video): string {
  const m = v.metrics
  const kind = reviewMap.value.get(v.awemeId)
  if (kind && ['deleted', 'prohibited', 'abnormal'].includes(kind)) {
    return '平台已对这条作品做过处理（下架 / 禁推 / 限流）。先到「合规」核对平台通知里的原因，再决定改稿还是申诉。'
  }
  if (m.playCount === 0) {
    return '这条显示 0 播放：先确认它是不是刚发布还没开始分发、仅自己可见或已隐藏。等后台有播放数据后再复盘开头；没播放的作品，跳出率与完播率都只是小样本。'
  }
  const parts: string[] = []
  if (m.exit2s !== null && m.exit2s > 0.5) {
    parts.push('2 秒跳出偏高：前 2 秒还没给出结果。把成品画面提到第一帧，再用同一版中段素材做一条对照。')
  } else if (m.finish5s !== null && m.finish5s < 0.3) {
    parts.push('5 秒完播偏低：前 5 秒信息给得太慢或镜头停留太久。压缩开头节奏，关键信息前置。')
  } else if (m.exit2s !== null && m.exit2s > 0.4) {
    parts.push('2 秒跳出略高于参考线（40%）：开头可以再直接一点，先抛结果再讲过程。')
  } else if (m.finish5s !== null && m.finish5s < 0.45) {
    parts.push('5 秒完播低于参考线（45%）：检查开头 5 秒是否有停顿或空镜，尽量每 2–3 秒给一个新信息。')
  }
  if (playMedian.value > 0 && m.playCount > 0 && m.playCount < playMedian.value * 0.5) {
    parts.push('播放明显低于账号平时中位：封面或标题的点击理由可能不够，先换封面/标题做对照。')
  }
  if (!parts.length) {
    parts.push(m.exit2s !== null || m.finish5s !== null ? '数据处于账号正常范围，保持当前结构，继续观察下一条。' : '这条还没有留存数据，等后台回填后再判断。')
  }
  return parts.join(' ')
}

function openWork(row: WorkRow): void {
  selected.value = row
}
function goWork(): void {
  if (!selected.value) return
  const id = selected.value.id
  selected.value = null
  videosUi.focusId = id
  void router.push({ name: 'videos' })
}
function goWorks(): void {
  selected.value = null
  void router.push({ name: 'videos' })
}
function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') selected.value = null
}

/* ---------------- 配色 & 卡片倾斜 ---------------- */
const activeTone = computed(() => bentoTone(skin.value))

function onTilt(e: PointerEvent): void {
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  const r = el.getBoundingClientRect()
  const px = (e.clientX - r.left) / r.width
  const py = (e.clientY - r.top) / r.height
  el.style.setProperty('--ry', `${((px - 0.5) * 5.5).toFixed(2)}deg`)
  el.style.setProperty('--rx', `${((0.5 - py) * 4.2).toFixed(2)}deg`)
  el.style.setProperty('--ty', '-3px')
  el.style.setProperty('--px', `${Math.round(px * 100)}%`)
  el.style.setProperty('--py', `${Math.round(py * 100)}%`)
}
function clearTilt(e: PointerEvent): void {
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  el.style.removeProperty('--rx')
  el.style.removeProperty('--ry')
  el.style.removeProperty('--ty')
}

/* ---------------- 跑马灯文案 ---------------- */
const marqueeItems = computed<string[]>(() => {
  if (!videos.value.length) return ['等待同步作品数据', '在「数据源」登录抖音创作者中心后点「同步数据」']
  const items = [
    `★ 账号中位播放 ${playMedian.value > 0 ? wan(playMedian.value) : '—'}`,
    `5 秒完播 ${pct0(avgFinish.value)}`,
    `2 秒跳出 ${pct0(avgExit.value)}`,
    `${needCount.value} 条作品待复盘`
  ]
  if (scoreReady.value && score.value) items.push(`月度评分 ${Math.round(score.value.scaled)}`)
  items.push(`近 30 天发布 ${recentPublish.value} 条`)
  return items
})

/* ---------------- 生命周期 ---------------- */
onMounted(() => {
  void loadScore()
  window.addEventListener('keydown', onKey)
  if (chartHost.value) {
    ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect
      if (r) chartSize.value = { w: Math.round(r.width), h: Math.round(r.height) }
    })
    ro.observe(chartHost.value)
  }
})
onBeforeUnmount(() => {
  ro?.disconnect()
  ro = null
  window.removeEventListener('keydown', onKey)
})
</script>

<template>
  <div class="bento-dash">
    <div class="be-hello">
      <div class="be-hello-main">
        <h1 class="be-title page-title">先看数据，再决定下一步<span>.</span></h1>
        <p>{{ summaryLine }}</p>
      </div>
      <div class="be-palette" role="group" aria-label="切换配色方案">
        <span class="be-palette-label">配色</span>
        <button
          v-for="p in BENTO_PALETTES"
          :key="p.id"
          type="button"
          class="be-pal-btn"
          :class="{ on: activeTone === p.id }"
          :title="p.label"
          @click="setSkin(p.skinId)"
        >
          <i :style="`--s1:${p.swatch[0]};--s2:${p.swatch[1]};--s3:${p.swatch[2]}`"></i>
          <span>{{ p.label }}</span>
        </button>
      </div>
    </div>

    <div class="be-grid">
      <!-- 月度评分 -->
      <article class="be-tile be-score" @pointermove="onTilt" @pointerleave="clearTilt">
        <div class="be-tile-top">
          <span class="be-kicker">月度评分 · MONTHLY</span>
          <span class="be-chip-dark">{{ periodNow() }}</span>
        </div>
        <div class="be-score-main">
          <div class="be-score-num">
            <b><RollNumber :value="scoreReady && score ? Math.round(score.scaled) : null" roll-in /></b>
            <small>/ 100</small>
          </div>
          <span class="be-grade">{{ scoreReady && score ? score.grade.grade : '–' }}</span>
        </div>
        <p class="be-score-sub">{{ scoreReady && score ? `${score.grade.label} · 已填 ${score.present} / ${score.items.length} 项` : '还没有评分数据' }}</p>
        <div v-if="scoreReady && score" class="be-dims">
          <div v-for="d in score.dimensions" :key="d.def.key">
            <span>{{ d.def.label }}</span>
            <i><u :style="{ width: `${Math.min(100, Math.round((d.rate ?? 0) * 100))}%` }"></u></i>
            <b>{{ d.score.toFixed(1) }} / {{ d.def.max }}</b>
          </div>
        </div>
        <p v-else class="be-score-sub">同步作品后自动按 15 项指标算分</p>
        <div class="be-score-foot">
          <span>{{ scoreReady && score ? `数据完整度 ${Math.round(score.complete * 100)}%` : '待同步' }}</span>
          <RouterLink to="/score" class="be-ghost-btn">看明细 →</RouterLink>
        </div>
      </article>

      <!-- 5 秒完播 -->
      <article class="be-tile be-lime" @pointermove="onTilt" @pointerleave="clearTilt">
        <div class="be-tile-top">
          <span class="be-kicker">5 秒完播</span>
          <span class="be-arrow">↗</span>
        </div>
        <div class="be-big">
          <b><RollNumber :value="avgFinish === null ? null : Math.round(avgFinish * 100)" roll-in /></b>
          <em v-if="avgFinish !== null">%</em>
        </div>
        <div class="be-bars" aria-hidden="true">
          <i v-for="(h, i) in finishBars" :key="i" :style="{ height: `${h}%` }"></i>
        </div>
        <p class="be-note">
          {{ avgFinish === null ? '还没有 5 秒完播数据' : avgFinish >= 0.45 ? '高于参考线 45%' : '低于参考线 45%' }}
        </p>
      </article>

      <!-- 2 秒跳出 -->
      <article class="be-tile be-coral" @pointermove="onTilt" @pointerleave="clearTilt">
        <div class="be-tile-top">
          <span class="be-kicker">2 秒跳出</span>
          <span class="be-arrow">↘</span>
        </div>
        <div class="be-big">
          <b><RollNumber :value="avgExit === null ? null : Math.round(avgExit * 100)" roll-in /></b>
          <em v-if="avgExit !== null">%</em>
        </div>
        <p class="be-note">
          {{ avgExit === null ? '还没有 2 秒跳出数据' : avgExit <= 0.4 ? '在参考线内 · ≤ 40%' : '高于参考线 · ≤ 40%' }}
        </p>
        <span class="be-orbit" aria-hidden="true"></span>
      </article>

      <!-- 内容趋势 -->
      <article class="be-tile be-chart" @pointermove="onTilt" @pointerleave="clearTilt">
        <div class="be-tile-top">
          <h3>内容趋势</h3>
          <div class="be-chips" role="group" aria-label="切换趋势指标">
            <button
              v-for="m in METRICS"
              :key="m.key"
              type="button"
              :class="{ on: metric === m.key }"
              @click="metric = m.key"
            >
              {{ m.label }}
            </button>
          </div>
        </div>
        <div class="be-chart-sum">
          <strong><RollNumber :value="chartSummary.value" :kind="chartSummary.kind" /></strong>
          <span>{{ chartSummary.sub }}</span>
        </div>
        <div ref="chartHost" class="be-chart-host">
          <svg
            v-if="chart"
            :key="metric"
            class="be-chart-svg"
            :viewBox="`0 0 ${chart.w} ${chart.h}`"
            preserveAspectRatio="none"
            role="img"
            :aria-label="`近 14 天 ${metric === 'play' ? '播放量' : metric === 'exit' ? '2 秒跳出率' : '5 秒完播率'}走势`"
          >
            <defs>
              <linearGradient id="beAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" :style="{ stopColor: chartFill, stopOpacity: metric === 'exit' ? 0.55 : 0.68 }" />
                <stop offset="1" :style="{ stopColor: chartFill, stopOpacity: 0 }" />
              </linearGradient>
            </defs>
            <line
              v-for="f in [0, 0.25, 0.5, 0.75, 1]"
              :key="f"
              class="gridline"
              :x1="chart.padL"
              :x2="chart.w - chart.padR"
              :y1="chart.padT + (chart.h - chart.padT - chart.padB) * f"
              :y2="chart.padT + (chart.h - chart.padT - chart.padB) * f"
            />
            <path v-for="(d, i) in chart.areaPaths" :key="`a${i}`" class="be-area" :d="d" fill="url(#beAreaGrad)" />
            <path
              v-for="(d, i) in chart.linePaths"
              :key="`l${i}`"
              class="be-line"
              pathLength="1"
              :d="d"
            />
            <circle
              v-for="(p, i) in chart.dots"
              :key="`d${i}`"
              class="be-dot"
              :cx="p.x"
              :cy="p.y"
              r="2.4"
              fill="var(--ink)"
              :style="{ animationDelay: `${p.delay}s` }"
            />
            <text
              v-for="(l, i) in chart.labels"
              :key="`t${i}`"
              class="axis-label"
              :x="l.x"
              :y="l.y"
              :text-anchor="l.anchor"
            >
              {{ l.text }}
            </text>
          </svg>
          <p v-if="!chart" class="be-chart-empty">
            {{ videos.length ? '近 14 天还没有这个指标的数据，等下次同步回填' : '同步作品数据后，这里会显示近 14 天趋势' }}
          </p>
        </div>
      </article>

      <!-- 待复盘作品 -->
      <article class="be-tile be-works" @pointermove="onTilt" @pointerleave="clearTilt">
        <div class="be-tile-top">
          <h3>待复盘作品</h3>
          <div class="be-chips" role="group" aria-label="筛选作品">
            <button
              v-for="f in FILTERS"
              :key="f.key"
              type="button"
              :class="{ on: filter === f.key }"
              @click="setFilter(f.key)"
            >
              {{ f.label }}
            </button>
          </div>
        </div>
        <div v-if="filteredRows.length" class="be-rows">
          <button
            v-for="(r, i) in filteredRows"
            :key="`${filter}-${r.id}`"
            type="button"
            class="be-row"
            :data-tag="r.tone"
            :style="{ animationDelay: `${(i * 0.04).toFixed(2)}s` }"
            @click="openWork(r)"
          >
            <span class="be-dot"></span>
            <span class="be-row-title">{{ r.title }}</span>
            <span class="be-row-meta">{{ r.play }} 播放 · 跳出 {{ r.exitTxt }}</span>
            <span class="be-row-tag" :class="r.tone">{{ r.tag }}</span>
          </button>
        </div>
        <p v-else class="be-empty">
          {{ videos.length ? '这个筛选下暂时没有作品' : '同步作品数据后，这里会列出需要先复盘的作品' }}
        </p>
      </article>

      <!-- 优先建议 -->
      <article class="be-tile be-advice" @pointermove="onTilt" @pointerleave="clearTilt">
        <span class="be-kicker">优先建议</span>
        <h3>{{ adviceTitle }}</h3>
        <p>{{ adviceBody }}</p>
        <button type="button" class="be-cta" @click="allRows.length ? openWork(allRows[0]) : goWorks()">
          {{ allRows.length ? '查看这条作品' : '去数据源' }} <span>→</span>
        </button>
      </article>

      <!-- 账号底子 -->
      <article class="be-tile be-mini" @pointermove="onTilt" @pointerleave="clearTilt">
        <span class="be-kicker">账号底子</span>
        <div class="be-mini-row">
          <div>
            <b>{{ bundle?.weight?.total ?? '—' }}</b>
            <span>账号权重</span>
          </div>
          <div>
            <b>{{ bundle?.positioning ? `${Math.round(bundle.positioning.consistency * 100)}%` : '—' }}</b>
            <span>定位一致度</span>
          </div>
          <button type="button" class="be-round-btn" aria-label="查看账号权重与定位" @click="router.push('/weight')">→</button>
        </div>
      </article>
    </div>

    <div class="be-marquee" aria-hidden="true">
      <div class="be-marquee-track">
        <div v-for="g in 2" :key="g" class="be-marq-g">
          <span v-for="(t, i) in marqueeItems" :key="i">{{ t }}</span>
        </div>
      </div>
    </div>

   <!-- 作品复盘弹层 -->
    <div v-if="selected" class="be-modal" role="dialog" aria-modal="true" aria-label="作品复盘详情" @click.self="selected = null">
      <div class="be-modal-card">
        <button type="button" class="be-modal-close" aria-label="关闭" @click="selected = null">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
        <span class="be-kicker">作品复盘 · {{ selected.tag }}</span>
        <h3>{{ selected.title }}</h3>
        <div class="be-modal-metrics">
          <div class="be-m-met"><span>播放</span><b>{{ selected.play }}</b></div>
          <div class="be-m-met"><span>2 秒跳出</span><b>{{ selected.exitTxt }}</b></div>
          <div class="be-m-met"><span>5 秒完播</span><b>{{ selected.f5Txt }}</b></div>
          <div class="be-m-met"><span>作品分</span><b>{{ selectedScore }}</b></div>
        </div>
        <p class="be-modal-advice">{{ selectedAdvice }}</p>
        <div class="be-modal-acts">
          <button type="button" class="be-cta" @click="goWork">打开这条作品 <span>→</span></button>
          <button type="button" class="be-ghost-btn" @click="selected = null">关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>
