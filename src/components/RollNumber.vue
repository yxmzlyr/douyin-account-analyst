<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import NumberFlow, { type Format } from '@number-flow/vue'

/**
 * 滚动数字（基于 @number-flow/vue）。
 *
 * 只在「数值真的变了」的时候滚：切换作品、切换趋势指标、同步回填后，
 * 每一位像计数器一样从旧值滚到新值，不再硬跳。
 * 没有值（null）就显示横线，不滚。
 *
 * - kind：展示格式。int 千分位整数 / compact 万·亿缩写 / pct* 百分比（入参是 0–1 的小数）/ sec1 一位小数的秒
 * - rollIn：首次拿到数值时从 0 滚上来（只给概览的评分与两张关键指标卡用，别处保持安静）
 * - prefers-reduced-motion：跳过滚动，直接显示终值（NumberFlow 自带 respectMotionPreference，这里再兜一层）
 */
export type RollKind = 'int' | 'compact' | 'pct0' | 'pct1' | 'pct2' | 'sec1'

const props = withDefaults(
  defineProps<{
    value: number | null | undefined
    kind?: RollKind
    rollIn?: boolean
    animated?: boolean
  }>(),
  { kind: 'int', rollIn: false, animated: true }
)

const FORMATS: Record<RollKind, Format> = {
  int: { maximumFractionDigits: 0 },
  // 占位：compact 的实际格式按数值大小在下面 format 里选（万以下保留千分位）
  compact: { maximumFractionDigits: 0 },
  pct0: { style: 'percent', maximumFractionDigits: 0 },
  pct1: { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 },
  pct2: { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 },
  sec1: { minimumFractionDigits: 1, maximumFractionDigits: 1 }
}

/** 滚动节奏：比库默认的 900ms 更利落，不拖住读数 */
const TIMING = {
  transform: { duration: 520, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' },
  spin: { duration: 640, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' },
  opacity: { duration: 200, easing: 'ease-out' }
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

function normalize(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

const shown = ref<number | null>(normalize(props.value))
let timer = 0

watch(
  () => props.value,
  (next, prev) => {
    window.clearTimeout(timer)
    const v = normalize(next)
    if (v === null) {
      shown.value = null
      return
    }
    // 首次拿到数值且允许 rollIn：先落 0，再给真值，让库把这一跳滚出来
    if (props.rollIn && normalize(prev) === null && !reducedMotion()) {
      shown.value = 0
      timer = window.setTimeout(() => {
        shown.value = v
      }, 90)
      return
    }
    shown.value = v
  },
  { immediate: true }
)

onBeforeUnmount(() => window.clearTimeout(timer))

/** 万以下用千分位（2,302），上万才缩写（14.2万），与原来的 num() 口径一致 */
const format = computed<Format>(() => {
  if (props.kind === 'compact') {
    const v = shown.value
    return v !== null && Math.abs(v) >= 10_000
      ? { notation: 'compact', maximumFractionDigits: 1 }
      : { maximumFractionDigits: 0 }
  }
  return FORMATS[props.kind]
})
const suffix = computed(() => (props.kind === 'sec1' ? 's' : undefined))
</script>

<template>
  <span v-if="shown === null" class="roll-empty">—</span>
  <NumberFlow
    v-else
    class="roll"
    :value="shown"
    locales="zh-CN"
    :format="format"
    :suffix="suffix"
    :animated="animated"
    :respect-motion-preference="true"
    :transform-timing="TIMING.transform"
    :spin-timing="TIMING.spin"
    :opacity-timing="TIMING.opacity"
  />
</template>

<style scoped>
.roll {
  display: inline-block;
  font: inherit;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}

.roll-empty {
  font: inherit;
  line-height: 1;
}
</style>
