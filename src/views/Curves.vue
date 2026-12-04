<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { VideoCurves } from '@shared/types'
import { appState } from '../composables/useApp'
import { api } from '../api'
import { videosUi } from '../state/videosUi'
import { num, pct } from '../utils/format'
import { benchmarkFor } from '@shared/core/benchmarks'
import { sampleRetention } from '@shared/core/retention'
import Icon from '../components/Icon.vue'
import CurveChart from '../components/CurveChart.vue'
import type { CurveSeries } from '../components/curve'

/**
 * 曲线页：把三条走势和跳出分析摊开看。
 *
 * 复盘台右栏只有 300px，走势图挤在那里只能看"有没有涨"；
 * 播放、跳出、完播三条线各自的变化节奏才是判断该改开头还是该改选题的依据，
 * 所以单独开一页，给足高度。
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

const drops = computed(() => curves.value?.retention.drops ?? [])

const sampleCount = computed(() => curves.value?.samples.length ?? 0)

/** 留存率不是每次同步都有：没有值的采样画出来是空的，要直说，而不是让图自己空着 */
const hasExit = computed(() => (curves.value?.samples ?? []).some((s) => s.exit2s !== null))
const hasFinish = computed(() => (curves.value?.samples ?? []).some((s) => s.finish5s !== null))

function dropPct(v: number): string {
  return `${(v * 100).toFixed(1)}pt`
}

const spot = computed(() => {
  const m = video.value?.metrics
  if (!m) return []
  return [
    { label: '播放', value: num(m.playCount), tone: '' },
    { label: '2 秒跳出', value: pct(m.exit2s, 1), tone: 'bad' },
    { label: '5 秒完播', value: pct(m.finish5s, 1), tone: 'good' },
    { label: '平均播放', value: m.avgPlaySec === null ? '—' : `${m.avgPlaySec.toFixed(1)}s`, tone: '' }
  ]
})

function openDetail(): void {
  if (!selectedId.value) return
  videosUi.focusId = selectedId.value
  void router.push({ name: 'videos' })
}
</script>

<template>
  <div class="curves-page">
    <section v-if="!videos.length" class="empty-state">
      <p class="empty-title">还没有作品数据</p>
      <p class="empty-desc">先在「数据源」登录并同步一次，这里才会有曲线可看。</p>
    </section>

    <template v-else>
      <!-- 顶部：选作品 + 当前四个数 -->
      <section class="head card">
        <div class="head-main">
          <div class="pick">
            <label class="pick-label t-tiny" for="curve-video">作品</label>
            <select id="curve-video" class="field pick-select" :value="selectedId ?? ''" @change="pick(($event.target as HTMLSelectElement).value)">
              <option v-for="v in videos" :key="v.awemeId" :value="v.awemeId">
                {{ v.title.slice(0, 42) }}
              </option>
            </select>
          </div>
          <div class="spots">
            <div v-for="s in spot" :key="s.label" class="spot">
              <span class="t-tiny">{{ s.label }}</span>
              <b class="mono" :class="s.tone">{{ s.value }}</b>
            </div>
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

      <!-- 01 播放量 -->
      <section class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">01 · 播放量走势</h2>
            <p class="block-desc">每次同步记一个点。平台按天累计，这里按同步时刻采样，所以线是台阶状的。</p>
          </div>
          <span class="tag">{{ sampleCount }} 次采样</span>
        </header>
        <CurveChart
          :labels="labels"
          :series="playSeries"
          :height="330"
          format="num"
          empty-text="还没有采样点，同步一次后开始记录"
        />
        <p v-if="sampleCount === 1" class="hint-line">只有 1 个采样点，再同步一次才能连成线。</p>
      </section>

      <!-- 02 跳出率 -->
      <section class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">02 · 2 秒跳出率</h2>
            <p class="block-desc">越低越好。虚线是按视频时长分档的健康线，超过它说明第一帧没留住人。</p>
          </div>
          <span class="tag tag-warn">越低越好</span>
        </header>
        <CurveChart
          :labels="labels"
          :series="exitSeries"
          :height="300"
          format="pct"
          empty-text="还没有 2 秒跳出率的采样"
        />
        <p v-if="sampleCount && !hasExit" class="hint-line">
          这 {{ sampleCount }} 次采样都没带 2 秒跳出率。留存率只在深度采集成功时才有，下一次同步后这里会补上。
        </p>
      </section>

      <!-- 03 完播率 -->
      <section class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">03 · 5 秒完播率</h2>
            <p class="block-desc">越高越好。和跳出率反着看：跳出没降、完播却升，说明问题在中段而不是开头。</p>
          </div>
          <span class="tag tag-good">越高越好</span>
        </header>
        <CurveChart
          :labels="labels"
          :series="finishSeries"
          :height="300"
          format="pct"
          :y-max="1"
          empty-text="还没有 5 秒完播率的采样"
        />
        <p v-if="sampleCount && !hasFinish" class="hint-line">
          这 {{ sampleCount }} 次采样都没带 5 秒完播率。留存率只在深度采集成功时才有，下一次同步后这里会补上。
        </p>
      </section>

      <!-- 04 跳出分析 -->
      <section class="card block">
        <header class="block-head">
          <div>
            <h2 class="block-title">04 · 跳出分析 · 观众留存</h2>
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
      </section>

      <!-- 05 采样明细 -->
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

.retention-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 20px;
  align-items: start;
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

@media (max-width: 1080px) {
  .retention-wrap {
    grid-template-columns: 1fr;
  }

  .head {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
