<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { VideoDetail } from '@shared/types'
import { judgeVideo, pct as pctStr } from '@shared/core/benchmarks'
import { cardsForMetric } from '@shared/knowledge/cards'
import { api } from '../api'
import { pct, num, duration, dateShort } from '../utils/format'
import Icon from './Icon.vue'
import Meter from './Meter.vue'
import FunnelBars from './FunnelBars.vue'
import GrowthChart from './GrowthChart.vue'

const props = defineProps<{ videoId: string | null }>()
const emit = defineEmits<{ close: [] }>()

const detail = ref<VideoDetail | null>(null)
const loading = ref(false)

async function load(id: string | null): Promise<void> {
  if (!id) {
    detail.value = null
    return
  }
  loading.value = true
  try {
    detail.value = await api.videoDetail(id)
  } finally {
    loading.value = false
  }
}

watch(() => props.videoId, load, { immediate: true })
watch(detail, (d) => {
  document.body.style.overflow = d ? 'hidden' : ''
})

/** 一条留存指标都没有时，不摆一排空仪表，直接说清楚为什么 */
const noData = computed(() => {
  const m = detail.value?.video.metrics
  if (!m) return false
  return m.exit2s === null && m.finish5s === null && m.finishRate === null && m.avgPlaySec === null
})

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})
</script>

<template>
  <Transition name="drawer">
    <div v-if="videoId" class="overlay" @click.self="emit('close')">
      <aside class="panel">
        <header class="head">
          <div class="col grow">
            <p class="t-tiny">{{ loading ? '读取中…' : detail ? `${dateShort(detail.video.publishAt)} · ${duration(detail.video.metrics.durationSec)} · 播放 ${num(detail.video.metrics.playCount)}` : '未找到作品' }}</p>
            <h2 class="title clamp-2">{{ detail?.video.title ?? '—' }}</h2>
          </div>
          <button class="btn btn-ghost btn-sm" aria-label="关闭" @click="emit('close')">
            <Icon name="close" :size="16" />
          </button>
        </header>

        <div class="body scroll">
          <template v-if="detail">
            <div class="tags row wrap gap-2">
              <span v-for="t in detail.video.tags" :key="t" class="tag">#{{ t }}</span>
            </div>

            <section class="block">
              <p class="block-title">播放走势</p>
              <p class="growth-head">{{ detail.growth.headline }}</p>
              <p class="t-tiny growth-detail">{{ detail.growth.detail }}</p>
              <GrowthChart :points="detail.growth.points" />
            </section>

            <section class="block">
              <div class="row-between">
                <p class="block-title">指标判读</p>
                <span v-if="detail.funnel.sample.level !== 'ok'" class="tag tag-warn">{{ detail.funnel.sample.label }}</span>
              </div>
              <p v-if="detail.funnel.sample.level !== 'ok'" class="sample-note">{{ detail.funnel.sample.note }}</p>
              <div v-if="noData" class="nodata">
                <p class="t-sub">这条还没有留存指标</p>
                <p class="t-tiny">抖音后台对当天发布的作品次日才计算 2 秒跳出与 5 秒完播。等一天再同步，或换一条已有数据的作品看。</p>
              </div>
              <div v-else class="meters">
                <Meter
                  v-for="m in judgeVideo(detail.video.metrics)"
                  :key="m.key"
                  :label="m.label"
                  :value="m.value"
                  :display="m.display"
                  :level="m.level"
                  :benchmark="m.benchmark"
                />
              </div>
            </section>

            <section class="block">
              <p class="block-title">转化漏斗</p>
              <FunnelBars :stages="detail.funnel.stages" />
              <p v-if="detail.funnel.missing.length" class="t-tiny warn-line">
                缺少 {{ detail.funnel.missing.join('、') }}。其中单条整体完播率与封面点击率后台不开放，不估算；其余指标下一次同步会自动补上。
              </p>
            </section>

            <section class="block diag">
              <p class="block-title">主要漏点</p>
              <p class="headline">{{ detail.funnel.primary.headline }}</p>
              <p class="t-body cause">{{ detail.funnel.primary.cause }}</p>
              <ol class="actions">
                <li v-for="a in detail.funnel.primary.actions" :key="a.title">
                  <span class="act-title">{{ a.title }}</span>
                  <span class="t-sub act-detail">{{ a.detail }}</span>
                </li>
              </ol>
              <p class="counter"><span class="t-tiny">反例</span>{{ detail.funnel.primary.counterExample }}</p>
              <p class="t-sub verify"><Icon name="check" :size="13" /> 验收：{{ detail.funnel.primary.verify }}</p>
            </section>

            <section v-if="detail.findings.length" class="block">
              <p class="block-title">合规命中 {{ detail.findings.length }} 处</p>
              <div class="findings">
                <div v-for="(f, i) in detail.findings.slice(0, 6)" :key="i" class="finding">
                  <div class="row-between">
                    <span class="t-sub">{{ f.ruleName }}</span>
                    <span class="tag" :class="f.severity === 'high' ? 'tag-bad' : f.severity === 'mid' ? 'tag-warn' : ''">
                      {{ f.severity === 'high' ? '高风险' : f.severity === 'mid' ? '中风险' : '提示' }}
                    </span>
                  </div>
                  <p class="excerpt">“{{ f.excerpt }}”</p>
                  <p class="t-tiny">{{ f.rewrite }}</p>
                </div>
              </div>
            </section>

            <section class="block">
              <p class="block-title">顺手学一手</p>
              <div class="tips">
                <div v-for="c in cardsForMetric(detail.funnel.primary.actions[0]?.metric ?? '完播率')" :key="c.id" class="tip">
                  <p class="t-sub">{{ c.title }}</p>
                  <p class="t-tiny">{{ c.insight }}</p>
                </div>
              </div>
            </section>
          </template>
          <p v-else-if="!loading" class="t-sub">该作品已不在本地数据中，请重新同步。</p>
        </div>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(17, 24, 39, 0.26);
  backdrop-filter: blur(2px);
  z-index: 50;
  display: flex;
  justify-content: flex-end;
}

.panel {
  width: 520px;
  max-width: 92vw;
  height: 100%;
  background: var(--surface);
  box-shadow: -18px 0 48px -24px rgba(17, 24, 39, 0.4);
  display: flex;
  flex-direction: column;
  border-radius: 18px 0 0 18px;
}

.head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 20px 22px 14px;
  border-bottom: 1px solid var(--line);
}

.title {
  font-size: 16px;
  line-height: 1.5;
  margin-top: 4px;
}

.body {
  flex: 1;
  padding: 18px 22px 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.block-title {
  font-size: 12px;
  color: var(--muted);
  letter-spacing: 0.1em;
}

.growth-head {
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 700;
  color: var(--ink);
  margin-bottom: 4px;
}

.growth-detail {
  margin-bottom: 10px;
  line-height: 1.7;
}

.sample-note {
  margin: -2px 0 12px;
  padding: 8px 11px;
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: var(--surface-2);
  border-left: 2px solid var(--warn);
  color: var(--ink-2);
  font-size: 12px;
  line-height: 1.7;
}

.nodata {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 12px 14px;
  border-radius: 11px;
  background: var(--surface-2);
  border: 1px dashed var(--line-strong);
  line-height: 1.7;
}

.meters {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px 18px;
  padding: 14px;
  background: var(--surface-2);
  border-radius: var(--radius);
}

.diag {
  padding: 16px;
  border-radius: var(--radius);
  background: var(--surface);
  border: 1px solid var(--line);
}

.headline {
  font-size: 15px;
  line-height: 1.5;
  color: var(--ink);
}

.cause {
  font-size: 13px;
  line-height: 1.72;
}

.actions {
  margin: 2px 0 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.actions li::marker {
  color: var(--muted);
  font-size: 11px;
}

.act-title {
  display: block;
  font-size: 13px;
  color: var(--ink);
}

.act-detail {
  display: block;
  font-size: 12.5px;
  line-height: 1.65;
}

.counter {
  font-size: 12.5px;
  color: var(--sub);
  padding: 9px 11px;
  border-left: 2px solid var(--line-strong);
  background: var(--surface-2);
  border-radius: 0 8px 8px 0;
}

.counter .t-tiny {
  display: block;
  margin-bottom: 2px;
}

.verify {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--good);
}

.warn-line {
  color: var(--warn);
  line-height: 1.6;
}

.findings {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.finding {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.excerpt {
  font-size: 12.5px;
  color: var(--ink-2);
}

.tips {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tip {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-3);
}

.drawer-enter-active,
.drawer-leave-active {
  transition: opacity 0.22s var(--ease);
}

.drawer-enter-active .panel,
.drawer-leave-active .panel {
  transition: transform 0.3s var(--ease);
}

.drawer-enter-from,
.drawer-leave-to {
  opacity: 0;
}

.drawer-enter-from .panel,
.drawer-leave-to .panel {
  transform: translateX(28px);
}
</style>
