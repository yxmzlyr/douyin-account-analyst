<script setup lang="ts">
import { computed } from 'vue'
import { appState } from '../composables/useApp'
import Panel from '../components/Panel.vue'
import Ring from '../components/Ring.vue'
import Empty from '../components/Empty.vue'
import Icon from '../components/Icon.vue'

const weight = computed(() => appState.bundle?.weight ?? null)

const sorted = computed(() => [...(weight.value?.dimensions ?? [])].sort((a, b) => b.max - a.max))

function scoreColor(score: number, max: number): string {
  const r = score / max
  if (r >= 0.8) return 'var(--good)'
  if (r >= 0.6) return 'var(--good-mid)'
  if (r >= 0.4) return 'var(--warn)'
  return 'var(--bad)'
}

const strongest = computed(() => {
  const list = weight.value?.dimensions ?? []
  return [...list].sort((a, b) => b.score / b.max - a.score / a.max)[0] ?? null
})

const weakest = computed(() => {
  const list = weight.value?.dimensions ?? []
  return [...list].sort((a, b) => a.score / a.max - b.score / b.max)[0] ?? null
})

const gradeHint = computed(() => {
  const g = weight.value?.grade
  if (g === 'S') return '各环节都在基准线以上，可以尝试放大与破圈'
  if (g === 'A') return '基础扎实，补一块短板就能明显提速'
  if (g === 'B') return '有强项也有明显短板，先把最短的板补到 70%'
  if (g === 'C') return '留存或合规存在硬伤，先做减法再谈增长'
  if (g === 'D') return '建议暂停发布，先修开头与合规，再恢复更新'
  return ''
})
</script>

<template>
  <div v-if="weight" class="weight-page">
    <div class="grid-top">
      <Panel :padded="true" class="score-card">
        <div class="score-body">
          <Ring :value="weight.total" :size="146" label="综合权重分" />
          <div class="col gap-2 grow">
            <div class="row gap-2 baseline">
              <span class="grade">{{ weight.grade }}</span>
              <span class="t-tiny">等级 · {{ weight.total }}/100</span>
            </div>
            <p class="t-sub summary">{{ weight.summary }}</p>
            <p class="t-tiny hint">{{ gradeHint }}</p>
          </div>
        </div>
        <div class="quick">
          <div class="q">
            <span class="t-tiny">最强项</span>
            <span class="q-val">{{ strongest?.label ?? '—' }}</span>
          </div>
          <div class="q">
            <span class="t-tiny">最短板</span>
            <span class="q-val">{{ weakest?.label ?? '—' }}</span>
          </div>
          <div class="q">
            <span class="t-tiny">样本</span>
            <span class="q-val">账号全部 {{ appState.bundle?.videos.length ?? 0 }} 条作品</span>
          </div>
        </div>
      </Panel>

      <Panel title="分数是怎么算的" desc="六个支点，每一项都能被数据验证">
        <div class="legs">
          <div v-for="d in sorted" :key="d.key" class="leg">
            <div class="row-between">
              <span class="t-sub">{{ d.label }}</span>
              <span class="num leg-score" :style="{ color: scoreColor(d.score, d.max) }">{{ d.score.toFixed(0) }}<span class="t-tiny">/{{ d.max }}</span></span>
            </div>
            <div class="track">
              <div class="fill" :style="{ width: (d.score / d.max) * 100 + '%', background: scoreColor(d.score, d.max) }" />
            </div>
            <p class="t-tiny evidence">{{ d.evidence }}</p>
          </div>
        </div>
      </Panel>
    </div>

    <Panel title="短板与对策" desc="按扣分多少排序，先改第一条">
      <div class="dims">
        <div v-for="d in sorted" :key="d.key" class="dim">
          <div class="dim-head">
            <span class="dim-name">{{ d.label }}</span>
            <span class="tag" :class="d.score / d.max >= 0.75 ? 'tag-good' : d.score / d.max >= 0.5 ? 'tag-warn' : 'tag-bad'">
              得分率 {{ ((d.score / d.max) * 100).toFixed(0) }}%
            </span>
          </div>
          <p class="t-sub">{{ d.evidence }}</p>
          <p class="t-body advice"><Icon name="spark" :size="13" />{{ d.advice }}</p>
        </div>
      </div>
    </Panel>

    <Panel title="30 天提升路径" desc="每一周只做一件事，做完再看数据">
      <ol class="roadmap">
        <li v-for="(r, i) in weight.roadmap" :key="i">
          <span class="num step">{{ String(i + 1).padStart(2, '0') }}</span>
          <span class="t-body">{{ r }}</span>
        </li>
      </ol>
      <p class="t-tiny footnote">
        权重不是平台给的一个数字，而是六个可观测支点的加权结果。把每一项的“证据”改好，分数自然会动。
      </p>
    </Panel>
  </div>
  <Empty v-else icon="weight" title="还没有权重数据" desc="同步作品后自动计算六维评分" />
</template>

<style scoped>
.weight-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.grid-top {
  display: grid;
  grid-template-columns: 1fr 1.25fr;
  gap: 16px;
  align-items: stretch;
}

.score-body {
  display: flex;
  align-items: center;
  gap: 22px;
  height: 100%;
  padding: 6px 0;
}

.grade {
  font-size: 40px;
  line-height: 1;
  color: var(--accent-ink);
}

.baseline {
  align-items: baseline;
}

.summary {
  font-size: 13px;
  line-height: 1.75;
}

.hint {
  line-height: 1.6;
}

.score-card :deep(.body) {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.quick {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px dashed var(--line);
}

.q {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.q-val {
  font-size: 13px;
  color: var(--ink);
}

.legs {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.leg {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.leg-score {
  font-size: 13px;
}

.track {
  height: 5px;
  border-radius: 2px;
  background: var(--surface-3);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 2px;
  transition: width 0.6s var(--ease);
  opacity: 0.85;
}

.evidence {
  letter-spacing: 0;
  line-height: 1.55;
}

.dims {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}

.dim {
  padding: 14px 15px;
  border-radius: var(--radius);
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dim-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.dim-name {
  font-size: 13.5px;
}

.advice {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-2);
}

.advice :deep(svg) {
  color: var(--accent);
  margin-top: 3px;
}

.roadmap {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.roadmap li {
  display: flex;
  gap: 12px;
  align-items: flex-start;
  padding: 9px 12px;
  border-radius: 9px;
  background: var(--surface-2);
}

.step {
  font-size: 10.5px;
  color: var(--muted);
  padding-top: 3px;
}

.footnote {
  margin-top: 14px;
  line-height: 1.7;
}

@media (max-width: 1150px) {
  .grid-top,
  .dims {
    grid-template-columns: 1fr;
  }
}
</style>
