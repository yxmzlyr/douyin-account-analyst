<script setup lang="ts">
import { computed, useId } from 'vue'

const props = withDefaults(defineProps<{ values: number[]; height?: number; tone?: string }>(), {
  height: 56,
  tone: 'var(--accent)'
})

const uid = useId()
const W = 300

const points = computed(() => {
  const values = props.values.length ? props.values : [0, 0]
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  return values.map((v, i) => {
    const x = values.length === 1 ? W / 2 : (i / (values.length - 1)) * W
    const y = props.height - 6 - ((v - min) / span) * (props.height - 14)
    return [x, y] as const
  })
})

const line = computed(() => points.value.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' '))
const area = computed(() => {
  const pts = points.value
  if (pts.length < 2) return ''
  const first = pts[0]
  const last = pts[pts.length - 1]
  return `${line.value} L${last[0].toFixed(1)},${props.height} L${first[0].toFixed(1)},${props.height} Z`
})
const lastPoint = computed(() => points.value[points.value.length - 1])
</script>

<template>
  <svg :viewBox="`0 0 ${W} ${height}`" preserveAspectRatio="none" class="spark" :style="{ height: height + 'px' }">
    <defs>
      <linearGradient :id="`grad-${uid}`" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" :stop-color="tone" stop-opacity="0.18" />
        <stop offset="100%" :stop-color="tone" stop-opacity="0" />
      </linearGradient>
    </defs>
    <path v-if="area" :d="area" :fill="`url(#grad-${uid})`" />
    <path :d="line" fill="none" :stroke="tone" stroke-width="1.6" vector-effect="non-scaling-stroke" stroke-linejoin="round" />
    <circle v-if="lastPoint" :cx="lastPoint[0]" :cy="lastPoint[1]" r="2.6" :fill="tone" vector-effect="non-scaling-stroke" />
  </svg>
</template>

<style scoped>
.spark {
  width: 100%;
  display: block;
}
</style>
