<script setup lang="ts">
import type { FunnelStage } from '@shared/types'

defineProps<{ stages: FunnelStage[]; showNote?: boolean }>()

function pct(v: number | null): string {
  return v === null ? '—' : `${(v * 100).toFixed(0)}%`
}

function barWidth(v: number | null): string {
  if (v === null) return '0%'
  return `${Math.max(2, Math.min(100, v * 100))}%`
}
</script>

<template>
  <div class="funnel">
    <div v-for="(s, i) in stages" :key="s.key" class="stage">
      <div class="row-between head">
        <span class="row gap-2">
          <span class="idx num">{{ String(i + 1).padStart(2, '0') }}</span>
          <span class="t-sub">{{ s.label }}</span>
        </span>
        <span class="row gap-3">
          <span v-if="s.drop !== null && s.drop > 0.01" class="t-tiny drop">−{{ (s.drop * 100).toFixed(0) }}%</span>
          <span class="num rate">{{ pct(s.rate) }}</span>
        </span>
      </div>
      <div class="track">
        <div class="fill" :style="{ width: barWidth(s.rate) }" :data-empty="s.rate === null" />
      </div>
      <p v-if="showNote" class="t-tiny note">{{ s.note }}</p>
    </div>
  </div>
</template>

<style scoped>
.funnel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.head {
  align-items: baseline;
  margin-bottom: 6px;
}

.idx {
  font-size: 10.5px;
  color: var(--muted);
  letter-spacing: 0.08em;
}

.rate {
  font-size: 14px;
  color: var(--ink);
}

.drop {
  color: var(--bad);
  letter-spacing: 0;
}

.track {
  height: 8px;
  border-radius: 99px;
  background: var(--surface-3);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, #7f9cf5 0%, #3457d5 100%);
  opacity: 0.9;
  transition: width 0.6s var(--ease);
}

.fill[data-empty='true'] {
  background: repeating-linear-gradient(45deg, #eceff4, #eceff4 4px, #f7f8fa 4px, #f7f8fa 8px);
}

.note {
  margin-top: 5px;
  letter-spacing: 0;
}
</style>
