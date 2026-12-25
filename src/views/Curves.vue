<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { CurvesShot, ShotKind, VideoCurves } from '@shared/types'
import { appState, notify } from '../composables/useApp'
import { api } from '../api'
import { videosUi } from '../state/videosUi'
import { num, pct } from '../utils/format'
import { benchmarkFor } from '@shared/core/benchmarks'
import { sampleRetention } from '@shared/core/retention'
import { confidenceLabel, describeReadout } from '@shared/core/readout'
import Icon from '../components/Icon.vue'
import CurveChart from '../components/CurveChart.vue'
import ShotInput from '../components/ShotInput.vue'
import RollNumber, { type RollKind } from '../components/RollNumber.vue'
import type { CurveSeries } from '../components/curve'

/**
 * 曲线页：把三条走势和跳出分析摊开看。
 *
 * 复盘台右栏只有 300px，走势图挤在那里只能看"有没有涨"；
 * 播放、跳出、完播三条线各自的变化节奏才是判断该改开头还是该改选题的依据，
 * 所以单独开一页，给足高度。
 *
 * 两条互不替代的证据并存：
 *   1. 接口采样（每次同步一个点）——可靠，但第一天只有一个点，画不成线；
 *   2. 后台截图读数（读图得到）——能补出逐秒与逐日的形状，但可能读错，必须标注。
 * 前者是"我们的记录"，后者是"平台的图上写的"，界面上分开画、分开说。
 */
const route = useRoute()
const router = useRouter()

const videos = computed(() => appState.bundle?.videos ?? [])
const loading = ref(false)
const curves = ref<VideoCurves | null>(null)

/** 选中作品：从复盘台带过来的优先，否则挑播放波动最大的那条 */
const selectedId = computed<string | null>(() => {
  const fromQuery = typeof route.query.video === 'string' ? route.query.video : ''
  if (fromQuery && videos.value.some((v) => v.awemeId === fromQuery)) return fromQuery
  const fallback = appState.bundle?.curveDefaultId ?? ''
  if (fallback && videos.value.some((v) => v.awemeId === fallback)) return fallback
  return videos.value[0]?.awemeId ?? null
})

const video = computed(() => videos.value.find((v) => v.awemeId === selectedId.value) ?? null)

function pick(id: string): void {
  videosUi.focusId = id
  void router.replace({ name: 'curves', query: { video: id } })
}

async function load(id: string | null): Promise<void> {
  if (!id) {
    curves.value = null
    return
  }
  loading.value = true
  try {
    curves.value = await api.videoCurves(id)
  } catch {
    curves.value = null
  } finally {
    loading.value = false
  }
}

watch(selectedId, (id) => void load(id), { immediate: true })

/* ---------------- 走势 ---------------- */

function sampleLabel(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const labels = computed(() => (curves.value?.samples ?? []).map((s) => sampleLabel(s.capturedAt)))

const playSeries = computed<CurveSeries[]>(() => [
  {
    label: '播放量',
    data: (curves.value?.samples ?? []).map((s) => s.playCount),
    tone: 'ink',
    fill: true
  },
  {
    label: '点赞',
    data: (curves.value?.samples ?? []).map((s) => s.likeCount),
    tone: 'accent',
    dash: true,
    axis: 'y1'
  }
])

const benchmarks = computed(() => benchmarkFor(video.value?.metrics.durationSec ?? 0))

const exitSeries = computed<CurveSeries[]>(() => {
  const list = curves.value?.samples ?? []
  return [
    {
      label: '2 秒跳出率',
      data: list.map((s) => s.exit2s),
      tone: 'signal',
      fill: true
    },
    {
      label: `健康线 ${pct(benchmarks.value.exit2sHealthy, 0)}`,
      data: list.map(() => benchmarks.value.exit2sHealthy),
      tone: 'muted',
      dash: true
    }
  ]
})

const finishSeries = computed<CurveSeries[]>(() => {
  const list = curves.value?.samples ?? []
  return [
    {
      label: '5 秒完播率',
      data: list.map((s) => s.finish5s),
      tone: 'good',
      fill: true
    },
    {
      label: `健康线 ${pct(benchmarks.value.finish5sHealthy, 0)}`,
      data: list.map(() => benchmarks.value.finish5sHealthy),
      tone: 'muted',
      dash: true
    }
  ]
})

/** 曲线只画到已有节点：缺一项就少一段，不补假点 */
const retention = computed(() => (curves.value ? sampleRetention(curves.value.retention) : []))

/** 实测段与推算尾段的分界（秒）：最后一个后台节点 */
const measuredEnd = computed(() => {
  const a = curves.value?.retention.anchors ?? []
  return a.length ? a[a.length - 1].sec : 0
})

const retentionLabels = computed(() =>
  retention.value.map((p) => (p.sec >= 60 ? `${Math.round(p.sec / 6) / 10}分` : `${Math.round(p.sec)}s`))
)

/** 最近一次留存读数（同类型取最新一条） */
function latestShot(kind: ShotKind): CurvesShot | null {
  return (curves.value?.shots ?? []).find((s) => s.kind === kind) ?? null
}

const retentionShot = computed(() => latestShot('retention'))

const retentionSeries = computed<CurveSeries[]>(() => {
  const list = retention.value
  const anchors = curves.value?.retention.anchors ?? []
  const cut = measuredEnd.value
  // 实测段实线、推算尾段虚线：两种证据强度不能画成同一条线
  const solid = list.map((p) => (p.sec <= cut ? p.keep : null))
  const dotted = list.map((p) => (p.sec >= cut ? p.keep : null))
  const anchorData = list.map((p) => {
    const hit = anchors.find((a) => Math.abs(a.sec - p.sec) < 0.05)
    return hit ? hit.keep : null
  })
  const avg = curves.value?.retention.avgPlaySec ?? null
  const avgIndex =
    avg === null ? -1 : list.reduce((best, p, i) => (Math.abs(p.sec - avg) < Math.abs(list[best].sec - avg) ? i : best), 0)
  const avgData = list.map((_, i) => (i === avgIndex ? list[i].keep : null))

  const out: CurveSeries[] = [
    { label: '后台节点之间·实测连线', data: solid, tone: 'accent', fill: true },
    { label: '5 秒后·按平均播放推算', data: dotted, tone: 'accent', dash: true },
    { label: '后台实测节点', data: anchorData, tone: 'ink', pointsOnly: true }
  ]
  if (avg !== null && avgIndex >= 0) out.push({ label: `平均播放 ${avg.toFixed(1)}s`, data: avgData, tone: 'signal', pointsOnly: true })
  return out
})

/** 有读图结果时，把读数与推算叠在同一张坐标里对比 */
const retentionMerged = computed(() => {
  const shot = retentionShot.value
  if (!shot || !retention.value.length) return null
  const endSec = Math.max(retention.value[retention.value.length - 1].sec, shot.points[shot.points.length - 1]?.x ?? 0)
  const total = 96
  const labelsMerged: string[] = []
  for (let i = 0; i <= total; i += 1) {
    const sec = (endSec * i) / total
    labelsMerged.push(sec >= 60 ? `${Math.round(sec / 6) / 10}分` : `${Math.round(sec)}s`)
  }
  const derived = labelsMerged.map((_, i) => {
    const sec = (endSec * i) / total
    let best = retention.value[0]
    for (const p of retention.value) if (Math.abs(p.sec - sec) < Math.abs(best.sec - sec)) best = p
    return best.keep
  })
  const read = labelsMerged.map((_, i) => {
    const sec = (endSec * i) / total
    const pts = shot.points
    if (!pts.length) return null
    if (sec < pts[0].x - 0.01 || sec > pts[pts.length - 1].x + 0.01) return null
    for (let k = 1; k < pts.length; k += 1) {
      if (sec <= pts[k].x) {
        const a = pts[k - 1]
        const b = pts[k]
        const span = b.x - a.x || 1
        return a.v + ((b.v - a.v) * (sec - a.x)) / span
      }
    }
    return pts[pts.length - 1].v
  })
  return {
    labels: labelsMerged,
    series: [
      { label: '按接口口径推算', data: derived, tone: 'accent', dash: true },
      { label: '后台截图读数', data: read, tone: 'signal' }
    ] as CurveSeries[]
  }
})

const drops = computed(() => curves.value?.retention.drops ?? [])

const sampleCount = computed(() => curves.value?.samples.length ?? 0)
const coverage = computed(() => curves.value?.coverage ?? { samples: 0, rateSamples: 0, playSamples: 0 })

/**
 * "第一天"的判断：只有一次采样，就谈不上走势。
 * 这时页面该做的是：把这一次的值完整呈现（单点图 + 当前值），
 * 并明确告诉用户"再同步一次才会有线"，而不是给四张空图。
 */
const singlePoint = computed(() => sampleCount.value === 1)
const noSamples = computed(() => sampleCount.value === 0)

/** 留存率不是每次同步都有：没有值的采样画出来是空的，要直说，而不是让图自己空着 */
const hasExit = computed(() => (curves.value?.samples ?? []).some((s) => s.exit2s !== null))
const hasFinish = computed(() => (curves.value?.samples ?? []).some((s) => s.finish5s !== null))

/**
 * 线从第几次采样开始。
 *
 * 早期同步只落播放量、留存率那一趟没成功，于是图上左边是一大片空白——
 * 用户不知道那段"本来就没数"还是"画失败了"。这里把起点找出来，
 * 在图上直接说清"线从哪一次同步开始有值、前面几次缺什么"。
 */
function firstIndexWith(key: 'exit2s' | 'finish5s'): number {
  return (curves.value?.samples ?? []).findIndex((s) => s[key] !== null)
}

const exitStart = computed(() => firstIndexWith('exit2s'))
const finishStart = computed(() => firstIndexWith('finish5s'))

const exitGapNote = computed(() => {
  const list = curves.value?.samples ?? []
  const i = exitStart.value
  if (i <= 0 || i >= list.length) return ''
  return `前 ${i} 次同步没记到 2 秒跳出率（${sampleLabel(list[0].capturedAt)} 到 ${sampleLabel(list[i - 1].capturedAt)}），所以线从 ${sampleLabel(list[i].capturedAt)} 才开始。那段留白不是画丢了，是当时确实没采到这个数。`
})

const finishGapNote = computed(() => {
  const list = curves.value?.samples ?? []
  const i = finishStart.value
  if (i <= 0 || i >= list.length) return ''
  return `前 ${i} 次同步没记到 5 秒完播率（${sampleLabel(list[0].capturedAt)} 到 ${sampleLabel(list[i - 1].capturedAt)}），线从 ${sampleLabel(list[i].capturedAt)} 开始。`
})

/** 单点时纵轴要留白：只有一个值，刻度压在同一个数上会看不出高低 */
const singleExitSeries = computed<CurveSeries[]>(() => {
  const m = video.value?.metrics
  if (!m || m.exit2s === null) return []
  return [
    { label: '2 秒跳出率（当前值）', data: [m.exit2s], tone: 'signal', pointsOnly: true },
    { label: `健康线 ${pct(benchmarks.value.exit2sHealthy, 0)}`, data: [benchmarks.value.exit2sHealthy], tone: 'muted', pointsOnly: true }
  ]
})

const singleFinishSeries = computed<CurveSeries[]>(() => {
  const m = video.value?.metrics
  if (!m || m.finish5s === null) return []
  return [
    { label: '5 秒完播率（当前值）', data: [m.finish5s], tone: 'good', pointsOnly: true },
    { label: `健康线 ${pct(benchmarks.value.finish5sHealthy, 0)}`, data: [benchmarks.value.finish5sHealthy], tone: 'muted', pointsOnly: true }
  ]
})

const singlePlaySeries = computed<CurveSeries[]>(() => {
  const s = curves.value?.samples?.[0]
  if (!s) return []
  return [
    { label: '播放量（当前值）', data: [s.playCount], tone: 'ink', pointsOnly: true },
    { label: '点赞（当前值）', data: [s.likeCount], tone: 'accent', pointsOnly: true, axis: 'y1' }
  ]
})

function dropPct(v: number): string {
  return `${(v * 100).toFixed(1)}pt`
}

/** 作品概览：抖音数据后台「投稿概览」那种一排数字卡 */
const stats = computed(() => {
  const m = video.value?.metrics
  if (!m) return []
  // 原始数值 + 格式，交给 RollNumber 滚：换作品时八格数字从旧值滚到新值
  return [
    { label: '播放量', raw: m.playCount, kind: 'compact' as RollKind, tone: '' },
    { label: '点赞', raw: m.likeCount, kind: 'compact' as RollKind, tone: '' },
    { label: '评论', raw: m.commentCount, kind: 'compact' as RollKind, tone: '' },
    { label: '分享', raw: m.shareCount, kind: 'compact' as RollKind, tone: '' },
    { label: '2 秒跳出率', raw: m.exit2s, kind: 'pct1' as RollKind, tone: 'bad' },
    { label: '5 秒完播率', raw: m.finish5s, kind: 'pct1' as RollKind, tone: 'good' },
    { label: '完播率', raw: m.finishRate, kind: 'pct1' as RollKind, tone: '' },
    { label: '平均播放', raw: m.avgPlaySec, kind: 'sec1' as RollKind, tone: '' }
  ]
})

/* ---------------- 趋势：指标切换（一条线一张图，像数据后台） ---------------- */

type TrendKey = 'play' | 'exit2s' | 'finish5s' | 'finishRate'
const TREND_TABS: { key: TrendKey; label: string }[] = [
  { key: 'play', label: '播放量' },
  { key: 'exit2s', label: '2 秒跳出率' },
  { key: 'finish5s', label: '5 秒完播率' },
  { key: 'finishRate', label: '完播率' }
]
const trendTab = ref<TrendKey>('play')

const trendFormat = computed<'num' | 'pct'>(() => (trendTab.value === 'play' ? 'num' : 'pct'))
const trendYMax = computed<number | undefined>(() => (trendTab.value === 'play' ? undefined : 1))

const trendSeries = computed<CurveSeries[]>(() => {
  const list = curves.value?.samples ?? []
  const bm = benchmarks.value
  if (trendTab.value === 'exit2s') {
    return [
      { label: '2 秒跳出率', data: list.map((s) => s.exit2s), tone: 'signal', fill: true },
      { label: `健康线 ${pct(bm.exit2sHealthy, 0)}`, data: list.map(() => bm.exit2sHealthy), tone: 'muted', dash: true }
    ]
  }
  if (trendTab.value === 'finish5s') {
    return [
      { label: '5 秒完播率', data: list.map((s) => s.finish5s), tone: 'good', fill: true },
      { label: `健康线 ${pct(bm.finish5sHealthy, 0)}`, data: list.map(() => bm.finish5sHealthy), tone: 'muted', dash: true }
    ]
  }
  if (trendTab.value === 'finishRate') {
    return [
      { label: '完播率', data: list.map((s) => s.finishRate), tone: 'accent', fill: true },
      { label: `基准 ${pct(bm.finishBaseline, 0)}`, data: list.map(() => bm.finishBaseline), tone: 'muted', dash: true }
    ]
  }
  return [
    { label: '播放量', data: list.map((s) => s.playCount), tone: 'ink', fill: true },
    { label: '点赞', data: list.map((s) => s.likeCount), tone: 'accent', dash: true, axis: 'y1' }
  ]
})

const trendNote = computed(() => {
  if (sampleCount.value === 0) return ''
  if (sampleCount.value === 1) return '第一次同步只记到 1 个点；每同步一次多一个点，两个点就连成线。'
  if (trendTab.value === 'exit2s' && exitGapNote.value) return exitGapNote.value
  if (trendTab.value === 'finish5s' && finishGapNote.value) return finishGapNote.value
  return ''
})

/* ---------------- 账号趋势：平台给的逐日序列，换号第一天就有 ---------------- */

const ACCOUNT_TABS: { key: string; label: string }[] = [
  { key: 'play', label: '播放量' },
  { key: 'digg', label: '点赞' },
  { key: 'comment', label: '评论' },
  { key: 'share', label: '分享' },
  { key: 'fans', label: '粉丝数' },
  { key: 'new_fans', label: '新增粉丝' },
  { key: 'profile', label: '主页访问' },
  { key: 'account_search', label: '账号搜索' },
  { key: 'post_search', label: '作品搜索' }
]

const accountExtra = computed(() => (appState.bundle?.panels?.extra ?? []).filter((m) => (m.series?.length ?? 0) > 0))
const accountTabs = computed(() => ACCOUNT_TABS.filter((t) => accountExtra.value.some((m) => m.key === t.key)))
const accountHasSeries = computed(() => accountTabs.value.length > 0)
const accountTab = ref('play')
/** 选中的指标没有逐日序列时退回第一个有数据的：bundle 先到、组件后挂载，watch 等不到变化 */
const activeAccountTab = computed(() =>
  accountTabs.value.some((t) => t.key === accountTab.value) ? accountTab.value : (accountTabs.value[0]?.key ?? '')
)

const accountMetric = computed(() => accountExtra.value.find((m) => m.key === activeAccountTab.value) ?? null)
const accountLabels = computed(() => (accountMetric.value?.series ?? []).map((p) => p.date.slice(5)))
const accountSeries = computed<CurveSeries[]>(() => {
  const m = accountMetric.value
  if (!m?.series?.length) return []
  const label = ACCOUNT_TABS.find((t) => t.key === activeAccountTab.value)?.label ?? '数值'
  return [{ label, data: m.series.map((p) => p.count), tone: 'accent', fill: true }]
})

function openDetail(): void {
  if (!selectedId.value) return
  videosUi.focusId = selectedId.value
  void router.push({ name: 'videos' })
}

/* ---------------- 读图取数 ---------------- */

const reading = ref<ShotKind | ''>('')
const aiReady = computed(() => Boolean(appState.meta?.settings.ai.enabled && appState.meta?.settings.ai.hasKey))

const SHOT_PANELS: { kind: ShotKind; label: string; hint: string }[] = [
  {
    kind: 'retention',
    label: '观众留存曲线',
    hint: '数据后台「作品数据 → 观众留存/播放完成度」那张图。截完整图表区域，含纵轴刻度。'
  },
  {
    kind: 'play',
    label: '播放量走势',
    hint: '数据中心的播放量趋势图。横轴日期要带年份，否则无法定位到具体哪天。'
  },
  {
    kind: 'exit2s',
    label: '2 秒跳出率走势',
    hint: '同上，截跳出率那张。纵轴刻度一起截进来，否则只能得到比例。'
  },
  {
    kind: 'finish5s',
    label: '5 秒完播率走势',
    hint: '同上，截完播率那张。一张图一条线，不要多条叠在一起。'
  }
]

/** 走势三张图（播放 / 跳出 / 完播）的读图入口：留存在下面单独一块 */
const TREND_SHOTS = SHOT_PANELS.filter((p) => p.kind !== 'retention')

async function readShot(kind: ShotKind, dataUrl: string): Promise<void> {
  if (!selectedId.value || reading.value) return
  reading.value = kind
  try {
    const res = await api.readShot({
      dataUrl,
      videoId: selectedId.value,
      kind,
      durationSec: video.value?.metrics.durationSec ?? null,
      playMax: video.value?.metrics.playCount ?? null
    })
    notify(res.message)
    if (res.ok) await load(selectedId.value)
  } catch (err) {
    notify(err instanceof Error ? err.message : '读图失败')
  } finally {
    reading.value = ''
  }
}

/** 从深度采集窗口直接抓画面读图：抓图在主进程做，拿到 dataUrl 后走和上传同一套解析 */
const grabbing = ref<ShotKind | ''>('')

async function grabShot(kind: ShotKind): Promise<void> {
  if (!selectedId.value || reading.value || grabbing.value) return
  grabbing.value = kind
  try {
    const res = await api.grabCapture(kind)
    if (!res.ok || !res.dataUrl) {
      notify(res.message || '没有抓到画面')
      return
    }
    grabbing.value = ''
    await readShot(kind, res.dataUrl)
  } catch (err) {
    notify(err instanceof Error ? err.message : '抓取采集窗口失败')
  } finally {
    grabbing.value = ''
  }
}

async function removeShot(id: number): Promise<void> {
  await api.deleteShot(id)
  if (selectedId.value) await load(selectedId.value)
}

const shotList = computed(() => curves.value?.shots ?? [])

function shotTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const KIND_NAME: Record<ShotKind, string> = {
  retention: '留存曲线',
  play: '播放量',
  exit2s: '2 秒跳出',
  finish5s: '5 秒完播'
}
</script>

<template>
  <div class="curves-page">
    <section v-if="!videos.length" class="empty-state">
      <p class="empty-title">还没有作品数据</p>
      <p class="empty-desc">先在「数据源」登录并同步一次，这里才会有曲线可看。</p>
    </section>

    <template v-else>
      <!-- 顶部：选作品 -->
      <section class="head card">
        <div class="head-main">
          <div class="pick">
            <label class="pick-label t-tiny" for="curve-video">作品</label>
            <select
              id="curve-video"
              class="field pick-select"
              :value="selectedId ?? ''"
              @change="pick(($event.target as HTMLSelectElement).value)"
            >
              <option v-for="v in videos" :key="v.awemeId" :value="v.awemeId">
                {{ v.title.slice(0, 42) }}
              </option>
            </select>
          </div>
        </div>
        <div class="head-actions">
          <button class="btn btn-sm btn-ghost" @click="openDetail">
            <Icon name="video" :size="13" />
            到复盘台
          </button>
        </div>
      </section>

      <p v-if="curves?.isDemo" class="demo-note">
        <Icon name="info" :size="13" />
        当前是演示数据：曲线按固定的演示形状生成，真实同步后替换为实际采样。
      </p>

      <!-- 作品概览：对齐抖音数据后台的「投稿概览」 -->
      <section class="card overview">
        <div class="stat-grid">
          <div v-for="s in stats" :key="s.label" class="stat">
            <span class="stat-label">{{ s.label }}</span>
            <b class="stat-value" :class="s.tone"><RollNumber :value="s.raw" :kind="s.kind" /></b>
          </div>
        </div>
      </section>

      <!-- 趋势：一条线一张图，指标用 tab 切 -->
      <section class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">趋势</h2>
            <p class="block-desc">每次同步记一个点。平台按天累计，这里按同步时刻采样，所以线是台阶状的。</p>
          </div>
          <span class="tag">{{ sampleCount }} 次采样</span>
        </header>
        <div class="metric-tabs">
          <button
            v-for="t in TREND_TABS"
            :key="t.key"
            class="metric-tab"
            :class="{ active: trendTab === t.key }"
            @click="trendTab = t.key"
          >
            {{ t.label }}
          </button>
        </div>
        <CurveChart
          :labels="labels"
          :series="trendSeries"
          :height="330"
          :format="trendFormat"
          :y-max="trendYMax"
          empty-text="还没有采样点，同步一次后开始记录"
        />
        <p v-if="trendNote" class="hint-line">{{ trendNote }}</p>
        <div class="shot-strip">
          <ShotInput
            v-for="p in TREND_SHOTS"
            :key="p.kind"
            :kind="p.kind"
            :label="p.label"
            :hint="p.hint"
            :ready="aiReady"
            :busy="reading === p.kind"
            :grabbing="grabbing === p.kind"
            :disabled="Boolean(reading || grabbing) || !selectedId"
            @read="(url) => readShot(p.kind, url)"
            @grab="grabShot(p.kind)"
            @paste-error="notify"
          />
        </div>
      </section>

      <!-- 账号趋势：平台给的逐日序列，换号第一天就有 -->
      <section v-if="accountHasSeries" class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">账号趋势</h2>
            <p class="block-desc">
              创作者中心「数据总览」给的逐日数据，换号第一次同步就有；和上面按作品采样的曲线不是同一口径。
            </p>
          </div>
          <span class="tag">近 {{ accountLabels.length }} 天</span>
        </header>
        <div class="metric-tabs">
          <button
            v-for="t in accountTabs"
            :key="t.key"
            class="metric-tab"
            :class="{ active: activeAccountTab === t.key }"
            @click="accountTab = t.key"
          >
            {{ t.label }}
          </button>
        </div>
        <CurveChart :labels="accountLabels" :series="accountSeries" :height="260" format="num" empty-text="这个指标没有逐日数据" />
      </section>


      <!-- 04 跳出分析 -->
      <section class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">观众留存</h2>
            <p class="block-desc">
              横轴是看到第几秒，纵轴是还在看的人占比。实线连接后台给出的真实节点，虚线是 5 秒之后按平均播放时长反推的形状，两者不能当成同一种证据。
            </p>
          </div>
          <span class="tag" :class="curves?.retention.complete ? 'tag-good' : 'tag-warn'">
            {{ curves?.retention.complete ? '节点齐全' : '节点不全' }}
          </span>
        </header>

        <div v-if="curves && retention.length >= 2" class="retention-wrap">
          <CurveChart :labels="retentionLabels" :series="retentionSeries" :height="380" format="pct" :y-max="1" />
          <div class="drops">
            <div class="drop-head">
              <span>流失段</span>
              <span class="ta-r">走掉</span>
            </div>
            <div v-for="d in drops" :key="d.label" class="drop-row">
              <div class="drop-label">
                <span class="mono">
                  {{ d.label }}
                  <em v-if="d.note.includes('推算')" class="calc-tag">推算</em>
                </span>
                <span class="t-tiny drop-note">{{ d.note }}</span>
              </div>
              <div class="drop-bar">
                <span class="drop-fill" :style="{ width: `${Math.min(100, d.loss * 100)}%` }" />
              </div>
              <span class="mono ta-r drop-val">{{ dropPct(d.loss) }}</span>
            </div>
            <p class="t-tiny drop-note2">{{ curves.retention.note }}</p>
          </div>
        </div>
        <p v-else class="hint-line">这条作品的留存节点不够（缺 2 秒跳出或 5 秒完播），画不出曲线。等后台回填后再同步一次。</p>

        <!-- 读图：把后台那张图读成一条真实曲线，与上面的推算并排核对 -->
        <div class="read-block">
          <div class="read-head">
            <span class="cell-title">后台截图读数</span>
            <span class="t-tiny">
              {{
                retentionShot
                  ? `${describeReadout('retention', retentionShot.points)} · ${confidenceLabel(retentionShot.confidence)}`
                  : '没有读过图。接口没有逐秒留存，只能从截图里读。'
              }}
            </span>
          </div>
          <ShotInput
            kind="retention"
            label="观众留存曲线"
            :hint="SHOT_PANELS[0].hint"
            :ready="aiReady"
            :busy="reading === 'retention'"
            :grabbing="grabbing === 'retention'"
            :disabled="Boolean(reading || grabbing) || !selectedId"
            @read="(url) => readShot('retention', url)"
            @grab="grabShot('retention')"
            @paste-error="notify"
          />
          <div v-if="retentionMerged" class="merged">
            <CurveChart :labels="retentionMerged.labels" :series="retentionMerged.series" :height="330" format="pct" :y-max="1" />
            <p class="t-tiny merged-note">
              两条线的差距就是"推算错在哪"：贴着走说明按平均播放反推的形状可用；差得远说明台后那条曲线中段另有拐点，以后以读数为准。
            </p>
          </div>
        </div>
      </section>

      <!-- 读图记录 -->
      <section v-if="shotList.length" class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">读图记录</h2>
            <p class="block-desc">每张截图只存读数与图片指纹，原图不落盘。读数有修正时一并列出，方便你核对。</p>
          </div>
          <span class="tag">{{ shotList.length }} 张</span>
        </header>
        <div class="shot-list">
          <div v-for="s in shotList" :key="s.id" class="shot-row">
            <div class="shot-main">
              <span class="shot-kind">{{ KIND_NAME[s.kind] }}</span>
              <span class="mono t-tiny">{{ shotTime(s.capturedAt) }}</span>
              <span class="t-tiny">{{ describeReadout(s.kind, s.points) }}</span>
              <span class="t-tiny shot-conf">{{ confidenceLabel(s.confidence) }}</span>
            </div>
            <p v-if="s.note" class="t-tiny shot-note">{{ s.note }}</p>
            <p v-if="s.repairs.length" class="t-tiny shot-repair">修正：{{ s.repairs.join('，') }}</p>
            <button class="btn btn-xs shot-del" @click="removeShot(s.id)">删除</button>
          </div>
        </div>
      </section>

      <!-- 采样明细 -->
      <section v-if="curves && sampleCount" class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">采样明细</h2>
            <p class="block-desc">曲线上每一个点的原始值。后台数字没变化时，相邻采样会完全一样。</p>
          </div>
        </header>
        <div class="table">
          <div class="tr th">
            <span>同步时刻</span>
            <span class="ta-r">播放</span>
            <span class="ta-r">点赞</span>
            <span class="ta-r">2 秒跳出</span>
            <span class="ta-r">5 秒完播</span>
            <span class="ta-r">平均播放</span>
          </div>
          <div v-for="s in [...curves.samples].reverse()" :key="s.capturedAt" class="tr">
            <span class="mono">{{ sampleLabel(s.capturedAt) }}</span>
            <span class="ta-r mono">{{ num(s.playCount) }}</span>
            <span class="ta-r mono">{{ num(s.likeCount) }}</span>
            <span class="ta-r mono">{{ pct(s.exit2s, 1) }}</span>
            <span class="ta-r mono">{{ pct(s.finish5s, 1) }}</span>
            <span class="ta-r mono">{{ s.avgPlaySec === null ? '—' : `${s.avgPlaySec.toFixed(1)}s` }}</span>
          </div>
        </div>
      </section>
      <p v-if="loading" class="t-tiny loading">读取曲线中…</p>
    </template>
  </div>
</template>

<style scoped>
.curves-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
}

.head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding: 16px 20px;
}

.head-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.pick {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pick-label {
  flex: none;
  color: var(--muted);
}

.pick-select {
  width: 100%;
  max-width: 720px;
  height: 32px;
  font-size: 12.5px;
  background: var(--surface-2);
  border-color: var(--line);
}

.spots {
  display: flex;
  flex-wrap: wrap;
  gap: 28px;
}

.spot {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.spot b {
  font-size: 21px;
  font-weight: 500;
  color: var(--ink);
}

.spot b.bad {
  color: var(--signal);
}

.spot b.good {
  color: var(--good);
}

.head-actions {
  flex: none;
  padding-bottom: 2px;
}

/* 作品概览：抖音数据后台「投稿概览」那种一格一个数的排法 */
.overview {
  padding: 14px 20px;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  padding: 12px 16px;
  background: var(--surface);
}

.stat-label {
  font-size: 11.5px;
  color: var(--muted);
}

.stat-value {
  font-size: 22px;
  font-weight: 600;
  line-height: 1.2;
  color: var(--ink);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
}

.stat-value.bad {
  color: var(--signal);
}

.stat-value.good {
  color: var(--good);
}

/* 指标切换：一条线一张图，指标用 tab 切 */
.metric-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  width: fit-content;
  max-width: 100%;
  margin-bottom: 12px;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.metric-tab {
  padding: 5px 12px;
  border: 0;
  border-radius: calc(var(--radius) - 2px);
  background: transparent;
  font-family: inherit;
  font-size: 12px;
  color: var(--ink-2);
  cursor: pointer;
}

.metric-tab:hover {
  color: var(--ink);
}

.metric-tab.active {
  background: var(--surface);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

/* 走势读图：三张截图入口并排放在趋势图下面 */
.shot-strip {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.demo-note {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 9px 14px;
  font-size: 12px;
  color: var(--on-accent-soft);
  background: var(--accent-soft);
  border-radius: var(--radius);
}

.block {
  padding: 18px 20px 16px;
}

.block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.block-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.block-desc {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--muted);
}

.hint-line {
  margin-top: 8px;
  font-size: 11.5px;
  color: var(--muted);
}

/* 缺数说明要点出来：用户看到大片空白第一反应是"图坏了" */
.hint-line.gap {
  padding: 8px 11px;
  color: var(--warn);
  background: var(--warn-soft);
  border-radius: var(--radius);
  line-height: 1.7;
}

/* 第一天：三个当前值并排，高度压到 150，不占满一屏 */
.first-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.first-cell {
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-2);
}

.cell-title {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--ink-2);
}

.cell-empty {
  padding: 22px 0;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted);
}

.first-shot {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.shot-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin-top: 10px;
}

.retention-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 20px;
  align-items: start;
}

.read-block {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--line);
}

.read-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 14px;
  margin-bottom: 10px;
}

.read-head .t-tiny {
  color: var(--muted);
}

.merged {
  margin-top: 14px;
}

.merged-note {
  margin-top: 8px;
  line-height: 1.7;
  color: var(--muted);
}

.drops {
  padding: 12px 13px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-2);
}

.drop-head {
  display: flex;
  justify-content: space-between;
  padding-bottom: 7px;
  font-size: 11px;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
}

.drop-row {
  padding: 9px 0;
  border-bottom: 1px solid var(--line);
}

.drop-label {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.drop-label .mono {
  font-size: 12px;
  color: var(--ink-2);
}

.drop-note {
  font-size: 10.5px;
  line-height: 1.5;
  color: var(--muted);
}

.drop-bar {
  height: 5px;
  margin-top: 6px;
  border-radius: 99px;
  background: var(--surface-4);
  overflow: hidden;
}

.drop-fill {
  display: block;
  height: 100%;
  border-radius: 99px;
  background: var(--signal);
  opacity: 0.75;
}

.drop-val {
  display: block;
  margin-top: 4px;
  font-size: 12.5px;
  color: var(--signal);
}

/* 推算行与实测行必须一眼分开，否则会把推算当成后台数字 */
.calc-tag {
  margin-left: 5px;
  padding: 0 4px;
  font-size: 9.5px;
  font-style: normal;
  color: var(--warn);
  border: 1px solid currentColor;
  border-radius: 3px;
}

.drop-note2 {
  margin-top: 8px;
  line-height: 1.6;
}

/* 读图记录 */
.shot-list {
  display: flex;
  flex-direction: column;
  gap: 0;
}

.shot-row {
  position: relative;
  padding: 11px 0;
  border-top: 1px solid var(--line);
}

.shot-row:first-child {
  border-top: 0;
}

.shot-main {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 12px;
  padding-right: 56px;
}

.shot-kind {
  font-size: 12px;
  color: var(--ink);
}

.shot-conf {
  color: var(--muted);
}

.shot-note,
.shot-repair {
  margin-top: 4px;
  line-height: 1.6;
  color: var(--muted);
}

.shot-repair {
  color: var(--warn);
}

.shot-del {
  position: absolute;
  top: 10px;
  right: 0;
}

.btn-xs {
  padding: 3px 9px;
  font-size: 11.5px;
}

/* 明细表：固定列宽，数字右对齐，方便上下对比 */
.table {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}

.tr {
  display: grid;
  grid-template-columns: 1.2fr repeat(5, minmax(0, 1fr));
  gap: 10px;
  padding: 7px 12px;
  font-size: 12px;
  color: var(--ink-2);
  border-top: 1px solid var(--line);
}

.tr.th {
  border-top: 0;
  font-size: 11px;
  color: var(--muted);
  background: var(--surface-2);
}

.tr:nth-child(even):not(.th) {
  background: var(--surface-2);
}

.ta-r {
  text-align: right;
}

.empty-state {
  padding: 48px 0;
  text-align: center;
}

.empty-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.empty-desc {
  margin-top: 6px;
  font-size: 12.5px;
  color: var(--sub);
}

.loading {
  color: var(--muted);
}

@media (max-width: 1180px) {
  .stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .retention-wrap {
    grid-template-columns: 1fr;
  }

  .first-grid {
    grid-template-columns: 1fr;
  }

  .shot-grid {
    grid-template-columns: 1fr;
  }

  .head {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
