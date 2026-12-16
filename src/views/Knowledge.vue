<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { KNOWLEDGE_CARDS, KNOWLEDGE_GROUPS } from '@shared/knowledge/cards'
import { PLAIN_TERMS } from '@shared/knowledge/plain'
import type { TitleWordReport } from '@shared/types'
import { api } from '../api'
import { num } from '../utils/format'
import Panel from '../components/Panel.vue'
import Icon from '../components/Icon.vue'
import Empty from '../components/Empty.vue'

/** 你自己的标题用词规律（segmentit 分词，主进程算完传过来） */
const words = ref<TitleWordReport | null>(null)
onMounted(async () => {
  try {
    words.value = await api.titleWords()
  } catch {
    words.value = null
  }
})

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

const methodCards = [
  { title: '先看留存，再解释播放', text: '播放低不等于内容差。先看 2 秒跳出和 5 秒完播：人留下了，才讨论是不是人群太窄；人没留下，先修开头。' },
  { title: '用账号自己的基线', text: '每个账号的常态不同。作品页的爆款分级、统计位置和播放预期，都只和你自己的历史作品比。' },
  { title: '每次只改一个变量', text: '标题、封面、开头不要一起换。一次只动一个入口，下一次同步对比，才能知道到底是哪一步起作用。' }
]

/* ---------------- 分类页签 ---------------- */

type KbTab = 'cards' | 'terms' | 'words' | 'method'

const tab = ref<KbTab>('cards')

const TABS: { key: KbTab; label: string }[] = [
  { key: 'cards', label: '知识卡片' },
  { key: 'terms', label: '说人话' },
  { key: 'words', label: '你的规律' },
  { key: 'method', label: '判断方法' }
]

function tabCount(key: KbTab): number {
  if (key === 'cards') return KNOWLEDGE_CARDS.length
  if (key === 'terms') return PLAIN_TERMS.length
  if (key === 'words') return words.value?.stats?.length ?? 0
  return methodCards.length
}
</script>

<template>
  <div class="kb">
    <nav class="kb-tabs" role="tablist" aria-label="知识库分类">
      <button
        v-for="t in TABS"
        :key="t.key"
        class="kb-tab"
        :class="{ on: tab === t.key }"
        role="tab"
        :aria-selected="tab === t.key"
        @click="tab = t.key"
      >
        {{ t.label }}
        <span class="count num">{{ tabCount(t.key) }}</span>
      </button>
    </nav>

    <!-- 知识卡片：搜索 + 分组筛选 + 卡片 -->
    <template v-if="tab === 'cards'">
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
    </template>

    <!-- 说人话：把后台和教程里那些词翻成人能听懂的一句 -->
    <Panel v-if="tab === 'terms'" :padded="false" class="plain-card">
      <div class="plain">
        <div class="plain-head">
          <span class="plain-kicker">说人话</span>
          <span class="plain-sub">这些词在后台和教程里反复出现，先按这里的理解，再往下看卡片</span>
        </div>
        <div class="plain-list">
          <div v-for="t in PLAIN_TERMS" :key="t.term" class="plain-row">
            <span class="plain-term">{{ t.term }}</span>
            <span class="plain-text">{{ t.text }}</span>
          </div>
        </div>
      </div>
    </Panel>

    <!-- 你自己的规律：知识卡片是别人总结的，这里是从你的高播放标题里跑出来的 -->
    <Panel v-if="tab === 'words' && words?.stats?.length" :padded="false" class="plain-card">
      <div class="plain">
        <div class="plain-head">
          <span class="plain-kicker">你自己的规律</span>
          <span class="plain-sub">
            高播放标题（≥{{ num(words.threshold) }}，共 {{ words.highCount }} 条）里反复出现、低播放组几乎不用的词
          </span>
        </div>
        <div class="word-list">
          <div v-for="w in words.stats" :key="w.word" class="word-row">
            <span class="word-term">{{ w.word }}</span>
            <span class="word-text">
              高播放组 <b>{{ w.high }}</b> 条用它，平均播放 <b>{{ num(w.avgPlay) }}</b>
              <span class="word-low">低播放组仅 {{ w.low }} 条</span>
            </span>
          </div>
        </div>
        <p class="t-tiny word-note">这是从你账号自己的作品里算出来的，不是通用模板。下一条标题优先考虑用上这些词。</p>
      </div>
    </Panel>
    <Empty
      v-else-if="tab === 'words'"
      icon="book"
      title="还没有足够的标题样本"
      desc="同步更多作品后，这里会列出你高播放标题里反复出现的词"
    />

    <Panel v-if="tab === 'method'" :padded="false" class="plain-card method-card">
      <div class="plain">
        <div class="plain-head">
          <span class="plain-kicker">这套工具怎么判断</span>
          <span class="plain-sub">先讲方法，避免把数字看成结论</span>
        </div>
        <div class="method-list">
          <div v-for="(m, i) in methodCards" :key="m.title" class="method-row">
            <span class="method-index num">0{{ i + 1 }}</span>
            <div>
              <p class="method-title">{{ m.title }}</p>
              <p class="t-sub method-text">{{ m.text }}</p>
            </div>
          </div>
        </div>
      </div>
    </Panel>
  </div>
</template>

<style scoped>
.kb {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ---------- 分类页签 ---------- */
.kb-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  width: fit-content;
  max-width: 100%;
  padding: 3px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.kb-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: 0;
  border-radius: calc(var(--radius) - 2px);
  background: transparent;
  font-family: inherit;
  font-size: 12.5px;
  color: var(--ink-2);
  cursor: pointer;
  transition: background 0.16s var(--ease), color 0.16s var(--ease);
}

.kb-tab:hover {
  color: var(--ink);
}

.kb-tab.on {
  background: var(--surface);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.kb-tab.on .count {
  opacity: 0.85;
}

/* ---------- 说人话 ---------- */
.plain {
  padding: 18px 20px 20px;
}

.plain-head {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 14px;
}

.plain-kicker {
  font-family: var(--font-serif);
  font-size: 15px;
  font-weight: 700;
  color: var(--ink);
}

.plain-sub {
  font-size: 12.5px;
  color: var(--muted);
}

.plain-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 32px;
}

.plain-row {
  display: grid;
  grid-template-columns: 90px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
  padding-bottom: 9px;
  border-bottom: 1px solid var(--line);
}

.word-list {
  padding: 0 18px;
}

.word-row {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 12px;
  align-items: baseline;
  padding: 9px 0;
  border-bottom: 1px solid var(--line);
}

.word-row:last-of-type {
  border-bottom: none;
}

.word-term {
  font-family: var(--font-serif);
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.word-text {
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.7;
}

.word-text b {
  color: var(--signal);
  font-weight: 700;
}

.word-low {
  margin-left: 10px;
  color: var(--muted);
}

.word-note {
  padding: 10px 18px 14px;
  line-height: 1.7;
}

.plain-term {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  line-height: 1.75;
}

.plain-text {
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--sub);
}

@media (max-width: 900px) {
  .plain-list {
    grid-template-columns: minmax(0, 1fr);
  }
}

.method-list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
}

.method-row {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.method-index {
  color: var(--signal);
  font-size: 12px;
  padding-top: 2px;
}

.method-title {
  color: var(--ink);
  font-size: 13px;
  font-weight: 600;
  margin-bottom: 3px;
}

.method-text {
  line-height: 1.7;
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
  color: var(--on-accent-soft);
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
  .method-list {
    grid-template-columns: 1fr;
  }

  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
