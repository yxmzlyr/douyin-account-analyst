<script setup lang="ts">
import { computed } from 'vue'
import { appState } from '../composables/useApp'
import Panel from '../components/Panel.vue'
import Meter from '../components/Meter.vue'
import Empty from '../components/Empty.vue'
import Icon from '../components/Icon.vue'
import ReadingOrder from '../components/ReadingOrder.vue'

const pos = computed(() => appState.bundle?.positioning ?? null)

const maxCount = computed(() => Math.max(1, ...(pos.value?.tags.map((t) => t.count) ?? [1])))

function sizeOf(count: number): string {
  const ratio = count / maxCount.value
  return `${(12 + ratio * 7).toFixed(1)}px`
}

function driftText(d: { direction: string; recent: number; before: number }): string {
  if (d.direction === 'gone') return `近 10 条未出现（此前 ${d.before} 次）`
  if (d.direction === 'new') return `新出现 ${d.recent} 次`
  if (d.direction === 'up') return `从 ${d.before} 次升到 ${d.recent} 次`
  return `从 ${d.before} 次降到 ${d.recent} 次`
}

function opacityOf(count: number): number {
  return 0.45 + (count / maxCount.value) * 0.55
}
</script>

<template>
  <div v-if="pos" class="pos-page">
    <ReadingOrder
      :steps="[
        { label: '先看系统怎么定义你', hint: '一句话定位和主赛道，是推荐系统给你的标签' },
        { label: '再对两个指标', hint: '垂直度低于 70%、一致度低于 50%，标签就在变模糊' },
        { label: '最后看漂移', hint: '主动破圈是有意为之，随机漂移会让推荐变差' }
      ]"
      note="先确认标签"
    />

    <Panel :padded="true" class="head-card" tone="accent">
      <div class="head-body">
        <div class="col gap-2 grow">
          <p class="t-tiny">01 · 系统眼里的你</p>
          <h2 class="headline">{{ pos.headline }}</h2>
          <p class="t-sub">{{ pos.audience }}</p>
        </div>
        <div class="track-box">
          <span class="tag tag-accent">{{ pos.mainTrack }}</span>
        </div>
      </div>
    </Panel>

    <div class="grid-2">
      <Panel title="02 · 两个关键指标" desc="垂直度看集中，一致性看是否在漂移">
        <div class="meters">
          <Meter
            label="选题垂直度"
            :value="pos.verticality"
            :level="pos.verticality >= 0.7 ? 'good' : pos.verticality >= 0.45 ? 'warn' : 'bad'"
            :mark="0.7"
            benchmark="健康线 ≥70%：多数作品落在同一赛道"
          />
          <Meter
            label="近 10 条与前 30 条的一致度"
            :value="pos.consistency"
            :level="pos.consistency >= 0.5 ? 'good' : pos.consistency >= 0.3 ? 'warn' : 'bad'"
            :mark="0.5"
            benchmark="低于 50% 说明选题在漂移"
          />
        </div>
        <div class="advice">
          <p v-for="(a, i) in pos.advice" :key="i" class="t-body item">
            <Icon name="spark" :size="13" />{{ a }}
          </p>
        </div>
      </Panel>

      <Panel title="高频选题词" desc="字号越大，出现得越多">
        <div class="cloud">
          <span
            v-for="t in pos.tags"
            :key="t.term"
            class="word"
            :style="{ fontSize: sizeOf(t.count), opacity: opacityOf(t.count) }"
          >
            {{ t.term }}
            <i class="count num">{{ t.count }}</i>
          </span>
        </div>
        <Empty v-if="!pos.tags.length" icon="target" title="选题词还不够多" desc="至少同步 5 条作品才能看出方向" />
      </Panel>
    </div>

    <Panel title="03 · 内容漂移" desc="近期新出现的话题，与消失的话题">
      <div v-if="pos.drift.length" class="drift">
        <div v-for="d in pos.drift" :key="d.term + d.direction" class="drift-item">
          <Icon :name="d.direction === 'gone' || d.direction === 'down' ? 'down' : 'up'" :size="13" :class="d.direction === 'gone' || d.direction === 'down' ? 'gone' : 'new'" />
          <span class="term">{{ d.term }}</span>
          <span class="t-tiny">{{ driftText(d) }}</span>
        </div>
      </div>
      <p v-else class="t-sub">近 10 条与前 30 条的选题词高度重合，没有明显漂移。</p>
      <p class="t-tiny footnote">
        “漂移”本身不是错误。破圈时会有意漂移；但如果漂移是随机的，系统就会持续给你模糊标签，推荐精度下降。
      </p>
    </Panel>
  </div>
  <Empty v-else icon="target" title="还没有定位分析" desc="同步足够作品后自动生成" />
</template>

<style scoped>
.pos-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.head-body {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
}

.headline {
  font-size: 20px;
  line-height: 1.45;
  letter-spacing: -0.01em;
}

.track-box {
  padding-top: 4px;
}

.grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  align-items: start;
}

.meters {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.advice {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.item {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-2);
}

.item :deep(svg) {
  color: var(--accent);
  margin-top: 3px;
}

.cloud {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px 16px;
  padding: 4px 0 2px;
}

.word {
  color: var(--on-accent-soft);
  line-height: 1.3;
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
}

.count {
  font-size: 10px;
  color: var(--muted);
}

.drift {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 20px;
}

.drift-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 11px;
  border-radius: 9px;
  background: var(--surface-2);
}

.term {
  font-size: 13px;
}

.new {
  color: var(--good);
}

.gone {
  color: var(--muted);
}

.footnote {
  margin-top: 14px;
  line-height: 1.7;
}

@media (max-width: 1100px) {
  .grid-2,
  .drift {
    grid-template-columns: 1fr;
  }
}
</style>
