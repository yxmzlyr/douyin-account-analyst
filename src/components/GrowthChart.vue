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
  const ink = '#1c1b19'
  const red = '#b5342a'
  chart = new Chart(canvas.value, {
    type: 'line',
    data: {
      labels: pts.map((p) => fmt(p.capturedAt)),
      datasets: [
        {
          data: pts.map((p) => p.playCount),
          borderColor: ink,
          backgroundColor: 'rgba(28, 27, 25, 0.05)',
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
          ticks: { color: '#8a8780', font: { size: 10 }, maxTicksLimit: 5 },
          border: { color: '#d8d3c9' }
        },
        y: {
          grid: { display: false },
          ticks: { color: '#8a8780', font: { size: 10 }, maxTicksLimit: 4 },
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
