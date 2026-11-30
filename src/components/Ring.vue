<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ value: number; max?: number; size?: number; label?: string; caption?: string }>(), {
  max: 100,
  size: 132,
  label: '综合分'
})

const radius = computed(() => (props.size - 18) / 2)
const circumference = computed(() => 2 * Math.PI * radius.value)
const ratio = computed(() => Math.max(0, Math.min(1, props.value / props.max)))
const offset = computed(() => circumference.value * (1 - ratio.value))

const color = computed(() => {
  if (ratio.value >= 0.85) return 'var(--good)'
  if (ratio.value >= 0.7) return 'var(--good-mid)'
  if (ratio.value >= 0.55) return 'var(--warn)'
  return 'var(--bad)'
})
</script>

<template>
  <div class="ring" :style="{ width: size + 'px' }">
    <svg :width="size" :height="size" :viewBox="`0 0 ${size} ${size}`">
      <circle :cx="size / 2" :cy="size / 2" :r="radius" fill="none" stroke="var(--line)" :stroke-width="9" />
      <circle
        :cx="size / 2"
        :cy="size / 2"
        :r="radius"
        fill="none"
        :stroke="color"
        :stroke-width="9"
        stroke-linecap="round"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="offset"
        :transform="`rotate(-90 ${size / 2} ${size / 2})`"
        class="progress"
      />
    </svg>
    <div class="center" :style="{ height: size + 'px' }">
      <span class="num value">{{ Math.round(value) }}</span>
      <span class="t-tiny label">{{ label }}</span>
    </div>
    <p v-if="caption" class="t-tiny caption">{{ caption }}</p>
  </div>
</template>

<style scoped>
.ring {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.center {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1px;
}

.value {
  font-size: 34px;
  line-height: 1;
  letter-spacing: -0.03em;
}

.label {
  letter-spacing: 0.06em;
}

.caption {
  margin-top: 8px;
  text-align: center;
}

.progress {
  transition: stroke-dashoffset 0.7s var(--ease), stroke 0.4s var(--ease);
}
</style>
