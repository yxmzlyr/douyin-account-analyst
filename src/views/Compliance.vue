<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { RiskGate, ReviewKind, Severity, TrackId } from '@shared/types'
import { TRACK_LIST } from '@shared/rules/profiles'
import { appState, notify, refresh, refreshMeta } from '../composables/useApp'
import { videosUi } from '../state/videosUi'
import { api } from '../api'
import { SEVERITY_TAG } from '../utils/format'
import {
  checked,
  checking,
  deep,
  deepLoading,
  text,
  textBoundaries,
  textFindings
} from '../state/complianceUi'
import Panel from '../components/Panel.vue'
import Ring from '../components/Ring.vue'
import Empty from '../components/Empty.vue'
import Icon from '../components/Icon.vue'
import ReadingOrder from '../components/ReadingOrder.vue'
import { judgeExpertise } from '@shared/core/expertise'
import { reviewVerdict } from '@shared/core/review'

const report = computed(() => appState.bundle?.compliance ?? null)

/** 平台侧的处罚记录：比本地文案检测更有说服力，单独一行放在页首 */
const review = computed(() => appState.bundle?.review ?? null)
const reviewText = computed(() => (review.value ? reviewVerdict(review.value) : ''))

/** 明细默认收起：多数账号是 0 条，不该常驻占版面 */
const showItems = ref(false)

const KIND_LABEL: Record<ReviewKind, string> = {
  deleted: '已删除',
  prohibited: '禁止推荐',
  abnormal: '限流',
  warn: '风险提示',
  reviewing: '审核中'
}

/** 排序按后果严重度，不按时间——先看最狠的那条 */
const KIND_ORDER: Record<ReviewKind, number> = { deleted: 0, prohibited: 1, abnormal: 2, warn: 3, reviewing: 4 }

const reviewItems = computed(() =>
  [...(review.value?.items ?? [])].sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind])
)

/** 明细里能对上本地作品的，给一个「查看」入口 */
const localIds = computed(() => new Set((appState.bundle?.videos ?? []).map((v) => v.awemeId)))
const router = useRouter()

function openVideo(id: string): void {
  videosUi.focusId = id
  void router.push({ name: 'videos' })
}
const tier = ref<'all' | Severity>('all')
/** 闸门筛选：必须改 / 影响推流。与严重度并存，不是替换 */
const gate = ref<'all' | RiskGate>('all')

const track = computed<TrackId>(() => appState.meta?.settings.track ?? 'general')
const trackLabel = computed(() => TRACK_LIST.find((t) => t.id === track.value)?.label ?? '通用版')

async function switchTrack(id: TrackId): Promise<void> {
  if (id === track.value) return
  await api.saveSettings({ track: id })
  await refresh()
  await refreshMeta()
  // 赛道换了，之前那次自测是用旧词表跑的，直接重跑，避免结果对不上
  if (checked.value && text.value.trim()) await checkText()
}

function passGate(f: { gate: RiskGate; severity: Severity }, g: 'all' | RiskGate, t: 'all' | Severity): boolean {
  if (g !== 'all' && f.gate !== g) return false
  if (t !== 'all' && f.severity !== t) return false
  return true
}

/** 词表命中：有违禁词 */
const wordFindings = computed(() =>
  (report.value?.findings ?? []).filter((f) => f.layer !== 'semantic' && passGate(f, gate.value, tier.value))
)
/** 语义命中：没有违禁词，但句子结构有问题 */
const semanticFindings = computed(() =>
  (report.value?.findings ?? []).filter((f) => f.layer === 'semantic' && passGate(f, gate.value, tier.value))
)

const textWord = computed(() => textFindings.value.filter((f) => f.layer !== 'semantic'))
const textSemantic = computed(() => textFindings.value.filter((f) => f.layer === 'semantic'))

/** 两块各自限制显示条数，避免一屏几百条把页面拉成瀑布 */
const shown = ref(6)
const wordShown = computed(() => wordFindings.value.slice(0, shown.value))
const semShown = computed(() => semanticFindings.value.slice(0, shown.value))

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

/** 内容专业度：合规看"会不会被限"，这里看"圈外人读不读得下去" */
const expertise = computed(() => (checked.value && text.value.trim() ? judgeExpertise(text.value) : null))
</script>

<template>
  <div v-if="report" class="cmp">
    <ReadingOrder
      :steps="[
        { label: '先看风险分', hint: '分数只说明文案没触发规则，不解释播放；高风险会直接压推荐' },
        { label: '再自测新文案', hint: '把标题和口播稿粘进来，改完再发，比事后删除便宜' },
        { label: '最后逐条改历史', hint: '按高风险 → 中风险 → 提示的顺序处理，先改导流与绝对化' }
      ]"
      note="只查风险"
    />

    <p class="platform-line">
      <span
        v-if="review"
        class="platform-dot"
        :data-bad="review.deleted + review.prohibited + review.abnormal > 0"
      />
      <span v-else class="platform-dot" data-empty="true" />
      <span class="platform-label">平台审核</span>
      <template v-if="review">
        {{ reviewText }}
        <span v-if="review.reviewing" class="platform-sub">· {{ review.reviewing }} 条审核中不计入违规</span>
      </template>
      <template v-else>
        尚未同步平台侧记录。同步一次后，这里会显示下架 / 禁止推荐 / 限流 / 审核中的条数，并参与合规分。
      </template>
    </p>

    <div v-if="review && reviewItems.length" class="review-block">
      <button class="review-toggle" :aria-expanded="showItems" @click="showItems = !showItems">
        <span class="review-caret">{{ showItems ? '▾' : '▸' }}</span>
        {{ showItems ? '收起明细' : `展开明细（${reviewItems.length} 条）` }}
      </button>

      <ul v-if="showItems" class="review-list">
        <li v-for="it in reviewItems" :key="it.id" class="review-row">
          <span class="review-kind" :data-kind="it.kind">{{ KIND_LABEL[it.kind] }}</span>
          <span class="review-main">
            <span class="review-title">{{ it.title || '（无标题）' }}</span>
            <span v-if="it.reason" class="review-reason">{{ it.reason }}</span>
          </span>
          <button v-if="localIds.has(it.id)" class="review-go" @click="openVideo(it.id)">查看</button>
        </li>
        <li v-if="reviewItems.length >= 40" class="review-more">
          明细只保留最近 40 条，共 {{ review.total }} 条作品
        </li>
      </ul>
    </div>

    <div class="grid-top">
      <Panel :padded="true">
        <p class="kicker">01 · 风险分</p>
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

            <!-- 两个维度并存：严重度说明"有多严重"，闸门说明"能不能发" -->
            <div class="gates">
              <div class="gate">
                <div class="gate-line">
                  <span class="gate-dot gate-must" />
                  <span class="gate-name">必须改</span>
                  <span class="num gate-num">{{ report.mustCount }}</span>
                </div>
                <p class="gate-hint">发了可能被处罚，改完再发</p>
              </div>
              <div class="gate">
                <div class="gate-line">
                  <span class="gate-dot gate-reach" />
                  <span class="gate-name">影响推流</span>
                  <span class="num gate-num">{{ report.reachCount }}</span>
                </div>
                <p class="gate-hint">能发，但会被压低推荐</p>
              </div>
            </div>

            <div class="track-line">
              <span class="t-tiny">语义词表</span>
              <div class="seg seg-sm">
                <button
                  v-for="t in TRACK_LIST"
                  :key="t.id"
                  class="seg-btn"
                  :class="{ on: track === t.id }"
                  :title="t.desc"
                  @click="switchTrack(t.id)"
                >
                  {{ t.label }}
                </button>
              </div>
            </div>
            <p class="t-tiny track-hint">换赛道只影响「语义组合」那一层，词表规则不变。</p>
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

      <Panel title="02 · 发布前自测" desc="把标题、文案、口播稿粘进来，改完再发">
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
        <div v-if="expertise" class="expertise" :data-level="expertise.level">
          <div class="row-between exp-head">
            <span class="kicker">内容专业度</span>
            <span class="exp-score num">{{ expertise.score }}<em>/100</em></span>
          </div>
          <p class="exp-label">{{ expertise.label }}</p>
          <p class="t-sub exp-advice">{{ expertise.advice }}</p>
          <div v-if="expertise.terms.length || expertise.params.length" class="exp-hits">
            <span v-for="t in expertise.terms.slice(0, 6)" :key="t.term" class="tag tag-warn">{{ t.term }} ×{{ t.count }}</span>
            <span v-for="p in expertise.params.slice(0, 4)" :key="p" class="tag">{{ p }}</span>
            <span v-for="a in expertise.acronyms.slice(0, 4)" :key="a" class="tag">{{ a }}</span>
          </div>
          <p class="t-tiny exp-rewrite">{{ expertise.rewrite }}</p>
        </div>

        <div v-if="checked" class="text-results">
          <p v-if="!textFindings.length" class="ok-line"><Icon name="check" :size="14" /> 词表和语义两层都没命中。可以发布，但看 24 小时数据：推荐占比、2 秒跳出才是判决书。</p>

          <!-- 第一块：词表命中 -->
          <div v-if="textWord.length" class="result-block">
            <p class="result-head">
              <span class="result-name">词表命中</span>
              <span class="num result-count">{{ textWord.length }}</span>
              <span class="t-tiny">写出来的敏感词，机器一眼能扫到</span>
            </p>
            <div v-for="(f, i) in textWord" :key="'w' + i" class="finding">
              <div class="row-between">
                <span class="t-sub">{{ f.ruleName }}<span v-if="f.evasion" class="tag tag-bad evasion">规避写法</span></span>
                <span class="row gap-2">
                  <span class="tag" :class="f.gate === 'must' ? 'tag-bad' : 'tag-warn'">
                    {{ f.gate === 'must' ? '必须改' : '影响推流' }}
                  </span>
                  <span class="tag" :class="SEVERITY_TAG[f.severity]">{{ SEV_TEXT[f.severity] }}</span>
                </span>
              </div>
              <p class="excerpt">“{{ f.excerpt }}”</p>
              <p class="t-tiny basis">{{ f.basis }}</p>
              <p class="t-tiny rewrite">{{ f.rewrite }}</p>
            </div>
          </div>

          <!-- 第二块：语义命中（没有违禁词也会出现在这里） -->
          <div v-if="textSemantic.length" class="result-block">
            <p class="result-head">
              <span class="result-name">语义命中</span>
              <span class="num result-count">{{ textSemantic.length }}</span>
              <span class="t-tiny">一个违禁词都没有，但句式构成了承诺 / 暗示 / 引导</span>
            </p>
            <div v-for="(f, i) in textSemantic" :key="'s' + i" class="finding">
              <div class="row-between">
                <span class="t-sub">{{ f.ruleName }}</span>
                <span class="row gap-2">
                  <span class="tag" :class="f.gate === 'must' ? 'tag-bad' : 'tag-warn'">
                    {{ f.gate === 'must' ? '必须改' : '影响推流' }}
                  </span>
                  <span class="tag" :class="SEVERITY_TAG[f.severity]">{{ SEV_TEXT[f.severity] }}</span>
                </span>
              </div>
              <p class="excerpt">“{{ f.excerpt }}”</p>
              <div v-if="f.evidence?.length" class="evidence">
                <span class="t-tiny evidence-label">判定成分</span>
                <span v-for="(e, k) in f.evidence" :key="k" class="chip">{{ e }}</span>
              </div>
              <p class="t-tiny basis">{{ f.explain }}</p>
              <p class="t-tiny rewrite">{{ f.rewrite }}</p>
            </div>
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

    <!-- 两块分开：词表查"写了什么"，语义查"怎么组织的" -->
    <section class="hist">
      <div class="hist-bar">
        <div class="hist-lead">
          <p class="kicker">03 · 历史作品命中</p>
          <p class="hist-sub">
            共 {{ report.findings.length }} 处，其中
            <b class="num">{{ report.semanticCount }}</b> 处是语义判定（文案里没有违禁词）
          </p>
        </div>
        <div class="row gap-2 wrap hist-filters">
          <span class="filter-label">闸门</span>
          <div class="seg seg-sm">
            <button class="seg-btn" :class="{ on: gate === 'all' }" @click="gate = 'all'">全部</button>
            <button class="seg-btn" :class="{ on: gate === 'must' }" @click="gate = 'must'">必须改</button>
            <button class="seg-btn" :class="{ on: gate === 'reach' }" @click="gate = 'reach'">影响推流</button>
          </div>
          <span class="filter-label">严重度</span>
          <div class="seg seg-sm">
            <button class="seg-btn" :class="{ on: tier === 'all' }" @click="tier = 'all'">全部</button>
            <button class="seg-btn" :class="{ on: tier === 'high' }" @click="tier = 'high'">高</button>
            <button class="seg-btn" :class="{ on: tier === 'mid' }" @click="tier = 'mid'">中</button>
            <button class="seg-btn" :class="{ on: tier === 'low' }" @click="tier = 'low'">提示</button>
          </div>
          <button class="btn btn-sm" :disabled="deepLoading || !aiReady" @click="runDeep">
            <Icon name="spark" :size="14" />
            {{ deepLoading ? '深检中…' : '语义深检' }}
          </button>
        </div>
      </div>

      <div class="blocks">
        <!-- 第一块：词表 -->
        <section class="block">
          <header class="block-head">
            <span class="block-name">词表检测</span>
            <span class="num block-count">{{ wordFindings.length }}</span>
            <span class="t-tiny block-desc">写出了敏感词，机器直接扫得到</span>
          </header>
          <div class="block-body">
            <div v-for="(f, i) in wordShown" :key="'w' + i" class="finding">
              <div class="find-head">
                <span class="find-name">{{ f.ruleName }}</span>
                <span class="find-tags">
                  <span class="tag" :class="f.gate === 'must' ? 'tag-bad' : 'tag-warn'">
                    {{ f.gate === 'must' ? '必须改' : '影响推流' }}
                  </span>
                  <span class="tag" :class="SEVERITY_TAG[f.severity]">{{ SEV_TEXT[f.severity] }}</span>
                </span>
              </div>
              <p class="find-meta">{{ f.videoTitle }} · {{ f.field }} · {{ f.category }}</p>
              <p class="excerpt">“{{ f.excerpt }}”</p>
              <p class="t-tiny rewrite">{{ f.rewrite }}</p>
            </div>
            <p v-if="!wordFindings.length" class="block-empty">这一档没有词表命中</p>
            <button v-if="wordFindings.length > shown" class="more" @click="shown += 6">
              还有 {{ wordFindings.length - shown }} 条 →
            </button>
          </div>
        </section>

        <!-- 第二块：语义 -->
        <section class="block">
          <header class="block-head">
            <span class="block-name">语义检测</span>
            <span class="num block-count">{{ semanticFindings.length }}</span>
            <span class="t-tiny block-desc">没有违禁词，但句式成了承诺 / 暗示 / 引导</span>
          </header>
          <div class="block-body">
            <div v-if="!aiReady && semanticFindings.length" class="block-note">
              想再深一层：配置大模型 Key 后可跑语义深检，读完整段语气与上下文。
              <RouterLink to="/settings" class="link">去设置</RouterLink>
            </div>
            <div v-if="deep?.items.length" class="deep">
              <p class="t-sub deep-title">语义深检发现 {{ deep.items.length }} 处</p>
              <div v-for="(d, i) in deep.items" :key="'d' + i" class="finding">
                <div class="find-head">
                  <span class="find-name">{{ appState.bundle?.videos.find((v) => v.awemeId === d.id)?.title ?? d.id }}</span>
                  <span class="tag" :class="SEVERITY_TAG[d.severity]">{{ SEV_TEXT[d.severity] }}</span>
                </div>
                <p class="t-body">{{ d.issue }}</p>
                <p class="t-tiny rewrite">改写：{{ d.rewrite }}</p>
              </div>
            </div>

            <div v-for="(f, i) in semShown" :key="'s' + i" class="finding">
              <div class="find-head">
                <span class="find-name">{{ f.ruleName }}</span>
                <span class="find-tags">
                  <span class="tag" :class="f.gate === 'must' ? 'tag-bad' : 'tag-warn'">
                    {{ f.gate === 'must' ? '必须改' : '影响推流' }}
                  </span>
                  <span class="tag" :class="SEVERITY_TAG[f.severity]">{{ SEV_TEXT[f.severity] }}</span>
                </span>
              </div>
              <p class="find-meta">{{ f.videoTitle }} · {{ f.field }} · {{ f.category }}</p>
              <p class="excerpt">“{{ f.excerpt }}”</p>
              <div v-if="f.evidence?.length" class="evidence">
                <span class="t-tiny evidence-label">判定成分</span>
                <span v-for="(e, k) in f.evidence" :key="k" class="chip">{{ e }}</span>
              </div>
              <p class="t-tiny rewrite">{{ f.rewrite }}</p>
            </div>
            <p v-if="!semanticFindings.length" class="block-empty">这一档没有语义命中</p>
            <button v-if="semanticFindings.length > shown" class="more" @click="shown += 6">
              还有 {{ semanticFindings.length - shown }} 条 →
            </button>
          </div>
        </section>
      </div>
    </section>
  </div>
  <Empty v-else icon="shield" title="还没有合规检测结果" desc="同步作品后自动扫描全部标题、文案与话题" />
</template>

<style scoped>
.cmp {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.kicker {
  font-family: var(--font-mono);
  font-size: 10.5px;
  letter-spacing: 0.16em;
  color: var(--muted);
  margin-bottom: 10px;
}

.grid-top {
  display: grid;
  grid-template-columns: 1.12fr 1fr;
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

.seg-sm .seg-btn {
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
}

/* ---------- 双档闸门 ---------- */
.gates {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 14px;
  margin-top: 4px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-2);
}

.gate {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.gate-line {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.gate-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex: none;
  transform: translateY(-2px);
}

.gate-must {
  background: var(--bad);
}

.gate-reach {
  background: var(--warn);
}

.gate-name {
  font-size: 12.5px;
  color: var(--ink);
}

.gate-num {
  font-size: 15px;
  color: var(--ink);
}

.gate-hint {
  font-size: 11px;
  line-height: 1.5;
  color: var(--muted);
  padding-left: 12px;
}

/* ---------- 赛道切换 ---------- */
.track-line {
  display: flex;
  align-items: center;
  gap: 9px;
  flex-wrap: wrap;
  margin-top: 6px;
}

.track-hint {
  margin-top: 2px;
  color: var(--muted);
}

/* ---------- 自测结果分块 ---------- */
.result-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.result-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--line-strong);
}

.result-name {
  font-size: 12.5px;
  color: var(--ink);
}

.result-count {
  font-size: 15px;
  color: var(--ink);
}

.result-head .t-tiny {
  margin-left: auto;
  color: var(--muted);
  text-align: right;
}

.evidence {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  margin: 2px 0;
}

.evidence-label {
  color: var(--muted);
}

.chip {
  padding: 1px 7px;
  border-radius: 4px;
  background: var(--surface-3);
  color: var(--ink-2);
  font-size: 11px;
}

/* ---------- 历史命中：两块并排 ---------- */
.hist {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.hist-bar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
}

.hist-lead .kicker {
  margin-bottom: 4px;
}

.hist-sub {
  font-size: 12.5px;
  color: var(--sub);
}

.hist-sub b {
  color: var(--signal);
  font-weight: 600;
}

.hist-filters {
  align-items: center;
}

.filter-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  color: var(--muted);
}

.blocks {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
  align-items: start;
}

@media (max-width: 1100px) {
  .blocks {
    grid-template-columns: 1fr;
  }
}

.block {
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  min-width: 0;
}

.block-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 14px 16px 10px;
  border-bottom: 1px solid var(--line);
}

.block-name {
  font-size: 13px;
  color: var(--ink);
  font-weight: 600;
}

.block-count {
  font-size: 17px;
  color: var(--ink);
}

.block-desc {
  margin-left: auto;
  color: var(--muted);
  text-align: right;
}

.block-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 16px 14px;
}

.block-empty {
  font-size: 12.5px;
  color: var(--muted);
  padding: 10px 0;
}

.block-note {
  font-size: 12px;
  line-height: 1.65;
  color: var(--sub);
  padding: 9px 11px;
  border-left: 2px solid var(--line-strong);
  background: var(--surface-2);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.find-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.find-name {
  font-size: 12.5px;
  color: var(--ink);
  line-height: 1.5;
}

.find-tags {
  display: flex;
  gap: 5px;
  flex: none;
}

.find-meta {
  font-size: 11px;
  color: var(--muted);
  margin-top: 2px;
}

.more {
  align-self: flex-start;
  margin-top: 2px;
  font-size: 12px;
  color: var(--signal);
}

.more:hover {
  opacity: 0.65;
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
  color: var(--on-accent-soft);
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
  color: var(--on-accent-soft);
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (max-width: 1150px) {
  .grid-top {
    grid-template-columns: 1fr;
  }
}

/* ---------- 内容专业度：和合规分开放，一个查风险，一个查"读不读得下去" ---------- */
.expertise {
  margin-top: 14px;
  padding: 12px 14px;
  border-left: 2px solid var(--line-strong);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
  background: var(--surface-2);
}

.expertise[data-level='expert'] {
  border-left-color: var(--warn);
}

.exp-head {
  align-items: baseline;
}

.exp-score {
  font-family: var(--font-serif);
  font-size: 22px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1;
}

.exp-score em {
  margin-left: 2px;
  font-size: 10.5px;
  font-style: normal;
  font-weight: 400;
  color: var(--muted);
}

.exp-label {
  margin-top: 4px;
  font-size: 13px;
  color: var(--ink);
}

.exp-advice {
  margin-top: 6px;
  line-height: 1.75;
}

.exp-hits {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.exp-rewrite {
  margin-top: 9px;
  line-height: 1.7;
  color: var(--muted);
}

/* 平台侧记录：一行事实，不参与下面的风险分级 */
.platform-line {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 14px 0 18px;
  padding: 9px 14px;
  border-left: 2px solid var(--line);
  font-size: 12.5px;
  color: var(--ink-2);
  line-height: 1.6;
}

.platform-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ink-3);
  flex: none;
}

.platform-dot[data-bad='true'] {
  background: var(--bad, #b5342a);
}

.platform-dot[data-empty='true'] {
  background: transparent;
  box-shadow: inset 0 0 0 1px var(--ink-3);
}

.platform-label {
  font-size: 11.5px;
  letter-spacing: 0.04em;
  color: var(--ink-3);
}

.platform-sub {
  color: var(--ink-3);
}

/* 明细：默认收起，展开后行高与作品列表一致，靠左侧色标区分后果 */
.review-block {
  margin: -6px 0 18px;
}

.review-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: none;
  border: 0;
  padding: 0;
  font-size: 12px;
  color: var(--ink-3);
  cursor: pointer;
}

.review-caret {
  font-size: 10px;
  line-height: 1;
  color: var(--ink-3);
}

.review-toggle:hover,
.review-toggle:hover .review-caret {
  color: var(--ink-1);
}

.review-list {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  border-top: 1px solid var(--line);
}

.review-row {
  display: grid;
  grid-template-columns: 72px 1fr 44px;
  align-items: baseline;
  gap: 12px;
  padding: 9px 2px;
  border-bottom: 1px solid var(--line);
}

.review-kind {
  font-size: 11.5px;
  letter-spacing: 0.02em;
  color: var(--ink-2);
}

.review-kind[data-kind='deleted'],
.review-kind[data-kind='prohibited'] {
  color: var(--bad, #b5342a);
}

.review-kind[data-kind='abnormal'] {
  color: var(--warn, #b07a12);
}

.review-kind[data-kind='reviewing'] {
  color: var(--ink-3);
}

.review-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.review-title {
  font-size: 13px;
  color: var(--ink-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-reason {
  font-size: 11.5px;
  color: var(--ink-3);
}

.review-go {
  background: none;
  border: 0;
  padding: 0;
  font-size: 12px;
  color: var(--ink-3);
  cursor: pointer;
  text-align: right;
}

.review-go:hover {
  color: var(--accent);
}

.review-more {
  padding: 9px 2px;
  font-size: 11.5px;
  color: var(--ink-3);
}
</style>
