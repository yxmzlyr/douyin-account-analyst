<script setup lang="ts">
import { computed, ref } from 'vue'
import { KNOWLEDGE_CARDS, KNOWLEDGE_GROUPS } from '@shared/knowledge/cards'
import Panel from '../components/Panel.vue'
import Icon from '../components/Icon.vue'
import Empty from '../components/Empty.vue'

const group = ref('全部')
const query = ref('')

const groups = ['全部', ...KNOWLEDGE_GROUPS]

const filtered = computed(() => {
  const q = query.value.trim()
  return KNOWLEDGE_CARDS.filter((c) => {
    const inGroup = group.value === '全部' || c.group === group.value
    const inQuery = !q || `${c.title}${c.insight}${c.detail}${c.tags.join('')}`.includes(q)
    return inGroup && inQuery
  })
})

const counts = computed(() => {
  const map = new Map<string, number>()
  for (const c of KNOWLEDGE_CARDS) map.set(c.group, (map.get(c.group) ?? 0) + 1)
  return map
})
</script>

<template>
  <div class="kb">
    <Panel :padded="false" class="toolbar-card">
      <div class="toolbar">
        <div class="chips">
          <button
            v-for="g in groups"
            :key="g"
            class="chip"
            :class="{ on: group === g }"
            @click="group = g"
          >
            {{ g }}
            <span class="count num">{{ g === '全部' ? KNOWLEDGE_CARDS.length : counts.get(g) }}</span>
          </button>
        </div>
        <span class="search">
          <Icon name="search" :size="14" />
          <input v-model="query" class="field search-field" placeholder="搜索：完播 / 导流 / 标签 / 投流" />
        </span>
      </div>
    </Panel>

    <div v-if="filtered.length" class="grid">
      <article v-for="c in filtered" :key="c.id" class="card card-pad kcard card-hover">
        <div class="row-between head">
          <span class="t-tiny">{{ c.group }}</span>
          <span class="tag tag-accent">{{ c.metric }}</span>
        </div>
        <h3 class="k-title">{{ c.title }}</h3>
        <p class="insight">{{ c.insight }}</p>
        <p class="t-body detail">{{ c.detail }}</p>
        <div class="action">
          <Icon name="spark" :size="13" />
          <span class="t-sub">{{ c.action }}</span>
        </div>
        <div class="row wrap gap-2 tags">
          <span v-for="t in c.tags" :key="t" class="tag">#{{ t }}</span>
        </div>
      </article>
    </div>
    <Empty v-else icon="book" title="没有匹配的知识卡片" desc="换个关键词试试，比如“2 秒”“收藏”“限流”" />
  </div>
</template>

<style scoped>
.kb {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 20px;
  padding: 14px 20px;
  flex-wrap: wrap;
}

.chips {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  flex: 1;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 29px;
  padding: 0 12px;
  border-radius: 99px;
  font-size: 12.5px;
  color: var(--sub);
  background: var(--surface-3);
  transition: background 0.18s var(--ease), color 0.18s var(--ease);
}

.chip:hover {
  background: var(--surface-4);
}

.chip.on {
  background: var(--accent-soft);
  color: var(--accent-ink);
}

.count {
  font-size: 10.5px;
  opacity: 0.62;
}

.search {
  position: relative;
  display: flex;
  align-items: center;
  color: var(--muted);
}

.search :deep(svg) {
  position: absolute;
  left: 11px;
}

.search-field {
  width: 260px;
  height: 32px;
  padding-left: 32px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
}

.kcard {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.head {
  align-items: center;
}

.k-title {
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.45;
  letter-spacing: -0.005em;
  color: var(--ink);
}

.insight {
  font-size: 14px;
  color: var(--ink);
  line-height: 1.7;
  padding: 9px 11px;
  background: var(--surface-2);
  border-left: 2px solid var(--line-strong);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.detail {
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--sub);
}

.action {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: auto;
  padding-top: 6px;
  border-top: 1px dashed var(--line);
}

.action :deep(svg) {
  color: var(--good);
  margin-top: 3px;
  flex: none;
}

.action .t-sub {
  font-size: 12px;
  line-height: 1.7;
}

.tags {
  gap: 5px;
}

@media (max-width: 1240px) {
  .grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

@media (max-width: 900px) {
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
