<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BoundaryHit, DeepCheckResult, Finding, Severity } from '@shared/types'
import { appState, notify } from '../composables/useApp'
import { api } from '../api'
import { SEVERITY_TAG } from '../utils/format'
import Panel from '../components/Panel.vue'
import Ring from '../components/Ring.vue'
import Empty from '../components/Empty.vue'
import Icon from '../components/Icon.vue'

const report = computed(() => appState.bundle?.compliance ?? null)
const tier = ref<'all' | Severity>('all')
const text = ref('')
const textFindings = ref<Finding[]>([])
const textBoundaries = ref<BoundaryHit[]>([])
const checked = ref(false)
const checking = ref(false)
const deep = ref<DeepCheckResult | null>(null)
const deepLoading = ref(false)

const filtered = computed(() => {
  const list = report.value?.findings ?? []
  return tier.value === 'all' ? list : list.filter((f) => f.severity === tier.value)
})

const aiReady = computed(() => Boolean(appState.meta?.settings.ai.enabled && appState.meta?.settings.ai.hasKey))

async function checkText(): Promise<void> {
  if (!text.value.trim()) return
  checking.value = true
  try {
    const res = await api.textCheck(text.value)
    textFindings.value = res.findings
    textBoundaries.value = res.boundaries
    checked.value = true
  } finally {
    checking.value = false
  }
}

async function runDeep(): Promise<void> {
  deepLoading.value = true
  try {
    const videos = (appState.bundle?.videos ?? []).slice(0, 8).map((v) => ({ id: v.awemeId, title: v.title, desc: v.desc }))
    deep.value = await api.deepCheck(videos)
    notify(deep.value.message)
  } finally {
    deepLoading.value = false
  }
}

const SEV_TEXT: Record<Severity, string> = { high: '高风险', mid: '中风险', low: '提示' }
</script>

<template>
  <div v-if="report" class="cmp">
    <div class="grid-top">
      <Panel :padded="true">
        <div class="score-body">
          <Ring :value="report.score" :size="132" label="合规健康分" />
          <div class="col gap-2 grow">
            <div class="row gap-2">
              <span class="tag" :class="report.level === 'safe' ? 'tag-good' : report.level === 'notice' ? 'tag-warn' : 'tag-bad'">
                {{ report.levelText }}
              </span>
              <span class="t-tiny">已检测 {{ report.checkedVideos }} 条作品</span>
            </div>
            <div class="counts">
              <div class="count">
                <span class="num count-num bad">{{ report.highCount }}</span>
                <span class="t-tiny">高风险</span>
              </div>
              <div class="count">
                <span class="num count-num warn">{{ report.midCount }}</span>
                <span class="t-tiny">中风险</span>
              </div>
              <div class="count">
                <span class="num count-num">{{ report.lowCount }}</span>
                <span class="t-tiny">提示</span>
              </div>
            </div>
            <p class="t-tiny note">高风险项会直接压制推荐。优先改“导流、绝对化、医疗功效”三类。</p>
            <p class="t-tiny note">
              这个分数只说明文案没触发规则库，<b>不能解释播放量</b>。播放低多半是看的人本来就少——到「诊断」看这条的判断依据。
            </p>
            <div class="sources">
              <p class="t-tiny sources-title">规则出处</p>
              <div v-for="s in report.sources" :key="s.doc" class="source-row">
                <span class="source-doc">{{ s.doc }}</span>
                <span class="num source-count">{{ s.count }} 条</span>
              </div>
              <p class="t-tiny sources-foot">
                平台只公开条文，不公开审核词表与判定阈值。所以这里做到"条文级可追溯"，不假装是官方词库。
              </p>
            </div>
          </div>
        </div>
      </Panel>

      <Panel title="发布前自测" desc="把标题、文案、口播稿粘进来，改完再发">
        <textarea v-model="text" class="field ta" rows="5" placeholder="例：这是最好用的剪辑顺序，100% 提升完播，加V领取模板" />
        <div class="row gap-2 mt">
          <button class="btn btn-primary btn-sm" :disabled="checking || !text.trim()" @click="checkText">
            {{ checking ? '检测中…' : '开始检测' }}
          </button>
          <button class="btn btn-sm btn-ghost" :disabled="!text.trim()" @click="text = ''; textFindings = []; textBoundaries = []; checked = false">清空</button>
          <span class="t-tiny">
            内容层 {{ report?.activeRuleCount ?? 0 }} 条 / 全库 {{ report?.ruleCount ?? 0 }} 条 · 含谐音与符号规避识别
          </span>
        </div>
        <div v-if="checked" class="text-results">
          <p v-if="!textFindings.length" class="ok-line"><Icon name="check" :size="14" /> 未命中规则库，不等于平台不会判定。可以发布，但看 24 小时数据：推荐占比、2 秒跳出才是判决书。</p>
          <div v-for="(f, i) in textFindings" :key="i" class="finding">
            <div class="row-between">
              <span class="t-sub">{{ f.ruleName }}<span v-if="f.evasion" class="tag tag-bad evasion">规避写法</span></span>
              <span class="tag" :class="SEVERITY_TAG[f.severity]">{{ SEV_TEXT[f.severity] }}</span>
            </div>
            <p class="excerpt">“{{ f.excerpt }}”</p>
            <p class="t-tiny basis">{{ f.basis }}</p>
            <p class="t-tiny rewrite">{{ f.rewrite }}</p>
          </div>

          <div v-if="textBoundaries.length" class="bounds">
            <p class="bounds-title">
              边界表述 {{ textBoundaries.length }} 处
              <span class="t-tiny">字面会被机检扫到，语义上不构成违规 —— 列出是为了让你知道"为什么这次没判"</span>
            </p>
            <div v-for="(b, i) in textBoundaries" :key="i" class="bound">
              <p class="bound-head"><span class="bound-word">“{{ b.word }}”</span><span class="t-tiny">{{ b.excerpt }}</span></p>
              <p class="t-tiny bound-reason">{{ b.reason }}</p>
              <p class="t-tiny bound-advice">{{ b.advice }}</p>
            </div>
          </div>
        </div>
      </Panel>
    </div>

    <Panel
      title="历史作品命中"
      :desc="`共 ${report.findings.length} 处 · 内容层 ${report.activeRuleCount}/${report.ruleCount} 条规则生效`"
    >
      <template #actions>
        <div class="seg">
          <button class="seg-btn" :class="{ on: tier === 'all' }" @click="tier = 'all'">全部</button>
          <button class="seg-btn" :class="{ on: tier === 'high' }" @click="tier = 'high'">高风险</button>
          <button class="seg-btn" :class="{ on: tier === 'mid' }" @click="tier = 'mid'">中风险</button>
          <button class="seg-btn" :class="{ on: tier === 'low' }" @click="tier = 'low'">提示</button>
        </div>
        <button class="btn btn-sm" :disabled="deepLoading || !aiReady" @click="runDeep">
          <Icon name="spark" :size="14" />
          {{ deepLoading ? '语义检测中…' : '语义深检' }}
        </button>
      </template>

      <div v-if="!aiReady" class="ai-hint">
        <Icon name="info" :size="14" />
        语义深检需要大模型 Key。它抓的是规则词表抓不到的东西：暗示性承诺、包装过的导流、上下文诱导。
        <RouterLink to="/settings" class="link">去设置</RouterLink>
      </div>

      <div v-if="deep?.items.length" class="deep">
        <p class="t-sub deep-title">语义深检发现 {{ deep.items.length }} 处</p>
        <div v-for="(d, i) in deep.items" :key="i" class="finding">
          <div class="row-between">
            <span class="t-sub">{{ appState.bundle?.videos.find((v) => v.awemeId === d.id)?.title ?? d.id }}</span>
            <span class="tag" :class="SEVERITY_TAG[d.severity]">{{ SEV_TEXT[d.severity] }}</span>
          </div>
          <p class="t-body">{{ d.issue }}</p>
          <p class="t-tiny rewrite">改写：{{ d.rewrite }}</p>
        </div>
      </div>

      <div v-if="filtered.length" class="list">
        <div v-for="(f, i) in filtered" :key="i" class="finding">
          <div class="row-between">
            <span class="row gap-2 wrap">
              <span class="t-sub">{{ f.ruleName }}</span>
              <span class="tag">{{ f.category }}</span>
              <span class="t-tiny">{{ f.field }}</span>
              <span v-if="f.evasion" class="tag tag-bad">规避写法</span>
            </span>
            <span class="tag" :class="SEVERITY_TAG[f.severity]">{{ SEV_TEXT[f.severity] }}</span>
          </div>
          <p class="excerpt">“{{ f.excerpt }}”</p>
          <p class="t-tiny">依据：{{ f.basis }}</p>
          <p class="t-tiny rewrite">建议：{{ f.rewrite }}</p>
        </div>
      </div>
      <Empty v-else icon="shield" title="这一档没有命中" desc="换个档位看看，或同步更多作品" />
    </Panel>
  </div>
  <Empty v-else icon="shield" title="还没有合规检测结果" desc="同步作品后自动扫描全部标题、文案与话题" />
</template>

<style scoped>
.cmp {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.grid-top {
  display: grid;
  grid-template-columns: 1fr 1.35fr;
  gap: 16px;
  align-items: stretch;
}

.score-body {
  display: flex;
  /* 分数环顶对齐：右列加了规则出处后变高，居中会让环掉到卡片中间 */
  align-items: flex-start;
  gap: 22px;
  height: 100%;
}

.counts {
  display: flex;
  gap: 22px;
  margin: 2px 0;
}

.count {
  display: flex;
  flex-direction: column;
}

.count-num {
  font-size: 22px;
  line-height: 1.25;
}

.bad {
  color: var(--bad);
}

.warn {
  color: var(--warn);
}

.note {
  line-height: 1.6;
}

.ta {
  min-height: 96px;
}

.mt {
  margin-top: 10px;
}

.seg {
  display: flex;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: var(--surface-3);
}

.seg-btn {
  height: 26px;
  padding: 0 10px;
  border-radius: 7px;
  font-size: 12px;
  color: var(--sub);
}

.seg-btn.on {
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-1);
}

.text-results {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ok-line {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--good);
  line-height: 1.6;
}

.list,
.deep {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.deep {
  margin-bottom: 14px;
  padding-bottom: 14px;
  border-bottom: 1px dashed var(--line-strong);
}

.deep-title {
  margin-bottom: 2px;
}

.sources {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed var(--line-strong);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sources-title {
  color: var(--muted);
  margin-bottom: 2px;
}

.source-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.source-doc {
  font-size: 12px;
  color: var(--ink-2);
}

.source-count {
  font-size: 11.5px;
  color: var(--muted);
}

.sources-foot {
  margin-top: 4px;
  color: var(--muted);
  line-height: 1.6;
}

.basis {
  color: var(--muted);
  line-height: 1.6;
  margin-top: 2px;
}

.bounds {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px dashed var(--line-strong);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bounds-title {
  font-size: 12.5px;
  color: var(--warn);
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
}

.bounds-title .t-tiny {
  color: var(--muted);
}

.bound {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--warn-soft);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.bound-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink);
}

.bound-word {
  color: var(--warn);
}

.bound-reason,
.bound-advice {
  line-height: 1.65;
}

.bound-advice {
  color: var(--ink-2);
}

.finding {
  padding: 12px 14px;
  border-radius: 10px;
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.excerpt {
  font-size: 13px;
  color: var(--ink);
  line-height: 1.6;
}

.rewrite {
  color: var(--accent-ink);
  line-height: 1.6;
}

.evasion {
  margin-left: 6px;
}

.ai-hint {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 9px 12px;
  border-radius: 9px;
  background: var(--surface-3);
  color: var(--sub);
  font-size: 12.5px;
  margin-bottom: 14px;
}

.link {
  color: var(--accent-ink);
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 1150px) {
  .grid-top {
    grid-template-columns: 1fr;
  }
}
</style>
