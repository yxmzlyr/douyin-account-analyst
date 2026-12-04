<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  CategoryScale,
  Chart,
  Filler,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip
} from 'chart.js'
import type { GrowthPoint } from '@shared/types'

Chart.register(LineController, LineElement, PointElement, CategoryScale, LinearScale, Tooltip, Filler)

/**
 * 播放与点赞的双线走势。
 * 左轴是播放、右轴是点赞——两者量级差一个数量级，共用一根轴会把点赞压成一条贴底的直线。
 * 末点单独强调，其余点不画圆点，避免点多时变成一串糖葫芦。
 */
const props = defineProps<{ points: GrowthPoint[] }>()

const canvas = ref<HTMLCanvasElement | null>(null)
let chart: Chart | null = null
let themeObserver: MutationObserver | null = null

function fmt(at: number): string {
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function render(): void {
  if (!canvas.value) return
  chart?.destroy()
  chart = null
  const pts = props.points
  if (!pts.length) return

  // 颜色从当前主题的 CSS 变量取，切换深浅色时不会残留上一套主题的线色
  const css = getComputedStyle(document.documentElement)
  const ink = css.getPropertyValue('--ink').trim() || '#ebe8e1'
  const accent = css.getPropertyValue('--accent').trim() || '#c9a96c'
  const muted = css.getPropertyValue('--muted').trim() || '#8f8e87'
  const border = css.getPropertyValue('--line-strong').trim() || '#3d4146'
  const fill = css.getPropertyValue('--accent-soft').trim() || 'rgba(201,169,108,.14)'

  const lastIndex = pts.length - 1
  const radii = pts.map((_, i) => (i === lastIndex ? 3.5 : pts.length <= 6 ? 2 : 0))

  chart = new Chart(canvas.value, {
    type: 'line',
    data: {
      labels: pts.map((p) => fmt(p.capturedAt)),
      datasets: [
        {
          label: '播放',
          data: pts.map((p) => p.playCount),
          borderColor: ink,
          backgroundColor: fill,
          borderWidth: 1.6,
          pointRadius: radii,
          pointBackgroundColor: pts.map((_, i) => (i === lastIndex ? accent : ink)),
          pointBorderWidth: 0,
          fill: true,
          tension: 0.3,
          yAxisID: 'y'
        },
        {
          label: '点赞',
          data: pts.map((p) => p.likeCount),
          borderColor: accent,
          backgroundColor: 'transparent',
          borderWidth: 1.4,
          borderDash: [4, 3],
          pointRadius: radii,
          pointBackgroundColor: accent,
          pointBorderWidth: 0,
          fill: false,
          tension: 0.3,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 4 } },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: true,
          callbacks: {
            label: (c) => {
              const v = Number(c.parsed.y ?? 0)
              return `${c.dataset.label} ${v.toLocaleString('zh-CN')}`
            },
            // 悬停时顺手给出这一时刻的赞播比，省得自己拿计算器
            footer: (items) => {
              const i = items[0]?.dataIndex ?? 0
              const p = pts[i]
              if (!p || !p.playCount) return ''
              const rate = (p.likeCount / p.playCount) * 100
              return `赞播比 ${rate.toFixed(2)}%`
            }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: muted, font: { size: 10 }, maxTicksLimit: 4, maxRotation: 0 },
          border: { color: border }
        },
        y: {
          position: 'left',
          grid: { color: border, drawTicks: false },
          ticks: {
            color: muted,
            font: { size: 10 },
            maxTicksLimit: 4,
            callback: (v) => Number(v).toLocaleString('zh-CN')
          },
          border: { display: false },
          beginAtZero: true
        },
        y1: {
          position: 'right',
          grid: { display: false },
          ticks: { color: accent, font: { size: 10 }, maxTicksLimit: 4 },
          border: { display: false },
          beginAtZero: true
        }
      }
    }
  })
}

function watchTheme(): void {
  themeObserver = new MutationObserver(() => render())
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
}

onMounted(() => {
  render()
  watchTheme()
})
watch(() => props.points, render, { deep: true })
onBeforeUnmount(() => {
  themeObserver?.disconnect()
  chart?.destroy()
})
</script>

<template>
  <div class="growth-chart">
    <div v-if="points.length" class="legend">
      <span class="key"><i class="swatch play"></i>播放</span>
      <span class="key"><i class="swatch like"></i>点赞</span>
      <span class="unit">左轴播放 · 右轴点赞</span>
    </div>
    <div class="chart-box">
      <canvas v-if="points.length" ref="canvas"></canvas>
      <p v-else class="t-tiny growth-empty">同步两次以上才能画出走势</p>
    </div>
    <p v-if="points.length === 1" class="t-tiny growth-hint">只有 1 个采样点，再同步一次就能连线</p>
    <p v-else-if="points.length === 2" class="t-tiny growth-hint">目前 2 个采样点，同步次数多了曲线才成形</p>
  </div>
</template>

<style scoped>
.growth-chart {
  position: relative;
}

.legend {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
  font-size: 10.5px;
  color: var(--muted);
}

.key {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.swatch {
  width: 12px;
  height: 0;
  border-top-width: 1.6px;
  border-top-style: solid;
}

.swatch.play {
  border-top-color: var(--ink);
}

.swatch.like {
  border-top-color: var(--accent);
  border-top-style: dashed;
}

.unit {
  margin-left: auto;
  font-size: 10px;
  opacity: 0.75;
}

canvas {
  display: block;
  width: 100% !important;
  height: 100% !important;
}

/* Chart.js 的 responsive 需要一个有确定高度的父级，否则会按宽度把画布撑成方的 */
.chart-box {
  position: relative;
  height: 200px;
}

.growth-empty {
  height: 100px;
  display: grid;
  place-items: center;
  color: var(--muted);
}

.growth-hint {
  margin-top: 4px;
  color: var(--muted);
  opacity: 0.8;
}
</style>
