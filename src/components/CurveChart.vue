<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  CategoryScale,
  Chart,
  type ChartOptions,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from 'chart.js'

import type { CurveSeries } from './curve'

Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip, Filler)

const props = withDefaults(
  defineProps<{
    labels: string[]
    series: CurveSeries[]
    height?: number
    /** 轴与 tooltip 的数值格式 */
    format?: 'num' | 'pct'
    /** 右轴格式，缺省与 format 一致 */
    format1?: 'num' | 'pct'
    /** 纵轴从 0 起；留存率这类 0–100% 的图需要固定到 100 */
    yMax?: number
    emptyText?: string
  }>(),
  { height: 300, format: 'num', emptyText: '还没有采样点' }
)

const canvas = ref<HTMLCanvasElement | null>(null)
let chart: Chart | null = null
let observer: MutationObserver | null = null

function cssVar(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

function toneColor(tone: CurveSeries['tone']): string {
  if (tone === 'accent') return cssVar('--accent', '#c9a96c')
  if (tone === 'signal') return cssVar('--signal', '#cf8f78')
  if (tone === 'good') return cssVar('--good', '#8fac93')
  if (tone === 'muted') return cssVar('--muted', '#8f8e87')
  return cssVar('--ink', '#ebe8e1')
}

function fmt(v: number, mode: 'num' | 'pct'): string {
  if (mode === 'pct') {
    const n = v * 100
    if (n === 0) return '0%'
    return `${n.toFixed(n >= 10 ? 0 : 1)}%`
  }
  if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(1)}万`
  return Math.round(v).toLocaleString('zh-CN')
}

function render(): void {
  if (!canvas.value) return
  chart?.destroy()
  chart = null
  if (!props.series.length || !props.labels.length) return

  const border = cssVar('--line-strong', '#3d4146')
  const muted = cssVar('--muted', '#8f8e87')
  const grid = cssVar('--line', '#2e3135')
  const total = props.labels.length

  const datasets = props.series.map((s) => {
    const color = toneColor(s.tone)
    return {
      label: s.label,
      data: s.data,
      borderColor: color,
      backgroundColor: s.fill ? color : 'transparent',
      borderWidth: s.pointsOnly ? 0 : 2,
      borderDash: s.dash ? [5, 4] : undefined,
      pointRadius: s.pointsOnly ? 4 : total <= 8 ? 3 : total <= 24 ? 2 : 0,
      pointHoverRadius: 5,
      pointBackgroundColor: color,
      pointBorderWidth: s.pointsOnly ? 2 : 0,
      pointBorderColor: cssVar('--surface', '#1e1f22'),
      fill: s.fill ? ('origin' as const) : false,
      tension: 0.3,
      spanGaps: false,
      showLine: !s.pointsOnly,
      yAxisID: s.axis ?? 'y'
    }
  })

  // 填充太重会把线压没：面积只留一层很淡的色
  for (const d of datasets) {
    if (d.fill) {
      const ctx = canvas.value.getContext('2d')
      if (ctx) {
        const g = ctx.createLinearGradient(0, 0, 0, props.height)
        const base = d.borderColor as string
        g.addColorStop(0, hexAlpha(base, 0.22))
        g.addColorStop(1, hexAlpha(base, 0.02))
        d.backgroundColor = g as unknown as string
      }
    }
  }

  const usesRight = props.series.some((s) => s.axis === 'y1')
  const scales: ChartOptions<'line'>['scales'] = {
    x: {
      grid: { display: false },
      ticks: {
        color: muted,
        font: { size: 10.5 },
        maxTicksLimit: 7,
        maxRotation: 0,
        autoSkip: true
      },
      border: { color: border }
    },
    y: {
      position: 'left',
      beginAtZero: true,
      suggestedMax: props.yMax,
      grid: { color: grid, drawTicks: false },
      ticks: {
        color: muted,
        font: { size: 10.5 },
        maxTicksLimit: 5,
        callback: (v: string | number) => fmt(Number(v), props.format)
      },
      border: { display: false }
    }
  }
  // 只有真的用到右轴才建它：否则 Chart.js 会画一条 0–100% 的空轴，把左轴刻度挤乱
  if (usesRight) {
    scales.y1 = {
      position: 'right',
      beginAtZero: true,
      grid: { display: false },
      ticks: {
        color: muted,
        font: { size: 10.5 },
        maxTicksLimit: 5,
        callback: (v: string | number) => fmt(Number(v), props.format1 ?? props.format)
      },
      border: { display: false }
    }
  }

  chart = new Chart(canvas.value, {
    type: 'line',
    data: { labels: props.labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 8, right: 4 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: true,
          padding: 10,
          callbacks: {
            label: (c) => {
              const v = c.parsed.y
              if (v === null || v === undefined) return `${c.dataset.label} 未采集`
              const mode = c.dataset.yAxisID === 'y1' ? (props.format1 ?? props.format) : props.format
              return `${c.dataset.label} ${fmt(Number(v), mode)}`
            }
          }
        }
      },
      scales
    }
  })
}

/** 把 #rrggbb / rgb() 统一转成带透明度的色 */
function hexAlpha(color: string, alpha: number): string {
  const hex = color.trim()
  if (hex.startsWith('#')) {
    const h = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex
    const r = parseInt(h.slice(1, 3), 16)
    const g = parseInt(h.slice(3, 5), 16)
    const b = parseInt(h.slice(5, 7), 16)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  const m = hex.match(/rgba?\(([^)]+)\)/)
  if (m) {
    const [r, g, b] = m[1].split(',').map((x) => Number(x.trim()))
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
  }
  return `rgba(201, 169, 108, ${alpha})`
}

onMounted(() => {
  render()
  observer = new MutationObserver(() => render())
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
})
// flush: 'post' 是必须的：canvas 由 v-if 控制，默认 pre 时机在 DOM 更新前触发，
// 那时 ref 还是 null，render() 直接返回，图就永远空着。
watch(() => [props.labels, props.series, props.height], render, { deep: true, flush: 'post' })
onBeforeUnmount(() => {
  observer?.disconnect()
  chart?.destroy()
})
</script>

<template>
  <div class="curve">
    <div v-if="series.length" class="legend">
      <span v-for="s in series" :key="s.label" class="key">
        <i class="swatch" :class="[s.tone ?? 'ink', { dashed: s.dash }]" />
        {{ s.label }}
      </span>
    </div>
    <div class="plot" :style="{ height: `${height}px` }">
      <canvas v-if="series.length && labels.length" ref="canvas"></canvas>
      <p v-else class="empty t-tiny">{{ emptyText }}</p>
    </div>
  </div>
</template>

<style scoped>
.curve {
  min-width: 0;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
  margin-bottom: 8px;
  font-size: 11.5px;
  color: var(--sub);
}

.key {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.swatch {
  width: 14px;
  height: 0;
  border-top-width: 2px;
  border-top-style: solid;
  border-top-color: var(--ink);
}

.swatch.accent {
  border-top-color: var(--accent);
}

.swatch.signal {
  border-top-color: var(--signal);
}

.swatch.good {
  border-top-color: var(--good);
}

.swatch.muted {
  border-top-color: var(--muted);
}

.swatch.dashed {
  border-top-style: dashed;
}

/* Chart.js 的 responsive 需要一个确定高度的父级，否则按宽度把画布撑成方形 */
.plot {
  position: relative;
  width: 100%;
}

canvas {
  display: block;
  width: 100% !important;
  height: 100% !important;
}

.empty {
  display: grid;
  place-items: center;
  height: 100%;
  color: var(--muted);
}
</style>
