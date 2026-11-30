<script setup lang="ts">
import { computed } from 'vue'
import type { Level } from '@shared/types'

const props = withDefaults(
  defineProps<{
    label?: string
    value: number | null
    display?: string
    level?: Level
    benchmark?: string
    mark?: number | null
    minWidth?: number
  }>(),
  { level: 'unknown', mark: null, minWidth: 3 }
)

const COLORS: Record<Level, string> = {
  good: 'var(--good)',
  ok: 'var(--good-mid)',
  warn: 'var(--warn)',
  bad: 'var(--bad)',
  unknown: 'var(--line-strong)'
}

const width = computed(() => {
  if (props.value === null) return 0
  return Math.max(props.minWidth, Math.min(100, props.value * 100))
})

const text = computed(() => props.display ?? (props.value === null ? '—' : `${(props.value * 100).toFixed(1)}%`))

const markLeft = computed(() => (props.mark === null ? null : Math.max(0, Math.min(100, props.mark * 100))))
</script>

<template>
  <div class="meter">
    <div class="row-between head">
      <span class="t-sub">{{ label }}</span>
      <span class="num value" :style="{ color: COLORS[level] }">{{ text }}</span>
    </div>
    <div class="track">
      <div class="fill" :style="{ width: width + '%', background: COLORS[level] }" />
      <span v-if="markLeft !== null" class="mark" :style="{ left: markLeft + '%' }" />
    </div>
    <p v-if="benchmark" class="t-tiny bench">{{ benchmark }}</p>
  </div>
</template>

<style scoped>
.meter {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.head {
  align-items: baseline;
}

.value {
  font-size: 13px;
}

.track {
  position: relative;
  height: 5px;
  border-radius: 2px;
  background: var(--surface-3);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 2px;
  transition: width 0.5s var(--ease), background 0.3s var(--ease);
  opacity: 0.9;
}

.mark {
  position: absolute;
  top: -2px;
  width: 1px;
  height: 10px;
  background: var(--ink);
  opacity: 0.28;
}

.bench {
  letter-spacing: 0;
}
</style>
