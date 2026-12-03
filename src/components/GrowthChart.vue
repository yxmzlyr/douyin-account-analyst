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
 * 播放增长曲线（Chart.js）。
 * 编辑台风格：细墨线、无网格、末点标红——只回答"在涨还是躺平"。
 */
const props = defineProps<{ points: GrowthPoint[] }>()

const canvas = ref<HTMLCanvasElement | null>(null)
let chart: Chart | null = null

function fmt(at: number): string {
  const d = new Date(at)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:00`
}

function render(): void {
  if (!canvas.value) return
  chart?.destroy()
  const pts = props.points
  if (pts.length < 2) {
    chart = null
    return
  }
  // 颜色从当前主题的 CSS 变量取，避免深色页上出现黑线
  const css = getComputedStyle(document.documentElement)
  const ink = css.getPropertyValue('--ink').trim() || '#ebe8e1'
  const red = css.getPropertyValue('--signal').trim() || '#cf8f78'
  const muted = css.getPropertyValue('--muted').trim() || '#8f8e87'
  const border = css.getPropertyValue('--line-strong').trim() || '#3d4146'
  const fill = css.getPropertyValue('--accent-soft').trim() || 'rgba(201,169,108,.14)'
  chart = new Chart(canvas.value, {
    type: 'line',
    data: {
      labels: pts.map((p) => fmt(p.capturedAt)),
      datasets: [
        {
          data: pts.map((p) => p.playCount),
          borderColor: ink,
          backgroundColor: fill,
          borderWidth: 1.5,
          pointRadius: pts.map((_, i) => (i === pts.length - 1 ? 3.5 : 0)),
          pointBackgroundColor: pts.map((_, i) => (i === pts.length - 1 ? red : ink)),
          fill: true,
          tension: 0.25
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          callbacks: { label: (c) => `播放 ${Number(c.parsed.y ?? 0).toLocaleString('zh-CN')}` }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: muted, font: { size: 10 }, maxTicksLimit: 5 },
          border: { color: border }
        },
        y: {
          grid: { display: false },
          ticks: { color: muted, font: { size: 10 }, maxTicksLimit: 4 },
          border: { display: false },
          beginAtZero: true
        }
      }
    }
  })
}

onMounted(render)
watch(() => props.points, render, { deep: true })
onBeforeUnmount(() => chart?.destroy())
</script>

<template>
  <div class="growth-chart">
    <canvas v-if="points.length >= 2" ref="canvas"></canvas>
    <p v-else class="t-tiny growth-empty">同步两次以上才能画出走势</p>
  </div>
</template>

<style scoped>
.growth-chart {
  height: 140px;
  position: relative;
}

.growth-empty {
  height: 100%;
  display: grid;
  place-items: center;
  color: var(--muted);
}
</style>
