<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { appState, notify } from '../composables/useApp'
import { api } from '../api'
import { videosUi } from '../state/videosUi'
import Panel from '../components/Panel.vue'
import Ring from '../components/Ring.vue'
import Icon from '../components/Icon.vue'
import {
  ADVICE_BY_KEY,
  DIAGNOSIS_TABLE,
  SCORE_BY_KEY,
  SCORE_DIMENSIONS,
  SCORE_RULE_NOTE,
  buildScoreAdvice,
  computeAccountScore,
  scoreVideo,
  type MatrixScoreRow,
  type ScoreIndicatorDef,
  type ScoreItem,
  type ScoreKey,
  type ScoreSnapshot,
  type ScoreStatus,
  type VideoScoreResult
} from '@shared/core/monthlyScore'
import { num } from '../utils/format'

const router = useRouter()

function currentPeriod(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

const period = ref(currentPeriod())
const snapshot = ref<ScoreSnapshot | null>(null)
const matrix = ref<MatrixScoreRow[]>([])
const loading = ref(true)

const result = computed(() =>
  computeAccountScore((snapshot.value?.values ?? {}) as Parameters<typeof computeAccountScore>[0])
)

const advice = computed(() => buildScoreAdvice(result.value))

const missing = computed(() => result.value.items.filter((i) => i.status === 'missing'))

const videoScores = computed<VideoScoreResult[]>(() => {
  const list = appState.bundle?.videos ?? []
  return list
    .map((v) => scoreVideo(v))
    .sort((a, b) => {
      // 有数据的排前面；同分时播放低的优先（更值得复盘）
      const am = a.items.some((i) => i.score !== null)
      const bm = b.items.some((i) => i.score !== null)
      if (am !== bm) return am ? -1 : 1
      if (Math.abs(a.score - b.score) > 0.01) return a.score - b.score
      return a.playCount - b.playCount
    })
})

const videoShown = computed(() => videoScores.value.slice(0, 12))

async function loadSnapshot(): Promise<void> {
  try {
    snapshot.value = await api.scoreGet(period.value)
  } catch (err) {
    notify(err instanceof Error ? err.message : '评分数据读取失败')
  }
}

async function loadMatrix(): Promise<void> {
  try {
    matrix.value = await api.scoreMatrix(period.value)
  } catch {
    matrix.value = []
  }
}

async function loadAll(): Promise<void> {
  loading.value = true
  await Promise.all([loadSnapshot(), loadMatrix()])
  loading.value = false
}

onMounted(loadAll)

// 同步/切换账号后 bundle 会换一份，评分跟着重算
watch(
  () => appState.bundle,
  () => {
    void loadAll()
  }
)

/* ---------------- 手工补录 ---------------- */

const editing = ref<ScoreKey | ''>('')
const editValue = ref('')
const saving = ref(false)

function isManual(key: ScoreKey): boolean {
  return Boolean(snapshot.value?.manual && key in snapshot.value.manual)
}

function sourceText(item: ScoreItem): string {
  if (isManual(item.def.key)) return '手工补录'
  if (item.value === null) return item.def.manual ? '需手工补录' : '未采集'
  return snapshot.value?.derived.notes[item.def.key] ?? item.def.source
}

function beginEdit(item: ScoreItem): void {
  const def = item.def
  // 从整改清单点「补录 / 修正」时切到明细页签，再滚到对应行
  tab.value = 'detail'
  editing.value = def.key
  if (item.value === null) {
    editValue.value = ''
  } else {
    editValue.value =
      def.unit === 'ratio'
        ? String(Number((item.value * 100).toFixed(2)))
        : String(Number(item.value.toFixed(2)))
  }
  // 从整改清单点「补录 / 修正」时把明细表里对应的那一行滚进视野
  void nextTick(() => {
    document
      .querySelector(`.score-tbl tr[data-key="${def.key}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

async function commitEdit(): Promise<void> {
  if (!editing.value || saving.value) return
  const def = SCORE_BY_KEY[editing.value]
  const raw = editValue.value.trim()
  saving.value = true
  try {
    if (!raw) {
      snapshot.value = await api.scoreSetManual(period.value, def.key, null)
    } else {
      const n = Number(raw)
      if (!Number.isFinite(n)) {
        notify('请输入数字')
        return
      }
      const value = def.unit === 'ratio' ? n / 100 : n
      snapshot.value = await api.scoreSetManual(period.value, def.key, value)
    }
    editing.value = ''
    await loadMatrix()
  } catch (err) {
    notify(err instanceof Error ? err.message : '保存失败')
  } finally {
    saving.value = false
  }
}

async function clearManual(key: ScoreKey): Promise<void> {
  try {
    snapshot.value = await api.scoreSetManual(period.value, key, null)
    await loadMatrix()
  } catch (err) {
    notify(err instanceof Error ? err.message : '清除失败')
  }
}

function cancelEdit(): void {
  editing.value = ''
}

function editHint(def: ScoreIndicatorDef): string {
  return def.unit === 'ratio' ? '填百分比，如 12 表示 12%' : def.unit === 'times' ? '填次数' : '填数量'
}

/* ---------------- 展示 ---------------- */

function fmt(def: ScoreIndicatorDef, v: number | null): string {
  if (v === null || v === undefined) return '—'
  if (def.unit === 'ratio') return `${(v * 100).toFixed(1)}%`
  if (def.unit === 'count') return num(Math.round(v))
  return String(Math.round(v))
}

function statusLabel(s: ScoreStatus): string {
  if (s === 'missing') return '未采集'
  if (s === 'excellent') return '优秀'
  if (s === 'good') return '良好'
  if (s === 'pass') return '合格'
  return '待改进'
}

function statusClass(s: ScoreStatus): string {
  if (s === 'missing') return 'tag'
  if (s === 'fail') return 'tag tag-bad'
  if (s === 'pass') return 'tag tag-warn'
  return 'tag tag-good'
}

function rateColor(rate: number | null): string {
  if (rate === null) return 'var(--line)'
  if (rate >= 0.8) return 'var(--good)'
  if (rate >= 0.6) return 'var(--good-mid)'
  if (rate >= 0.4) return 'var(--warn)'
  return 'var(--bad)'
}

function gradeClass(g: string): string {
  if (g === 'A') return 'tag tag-good'
  if (g === 'B') return 'tag tag-warn'
  if (g === 'C') return 'tag tag-warn'
  return 'tag tag-bad'
}

function openVideo(id: string): void {
  videosUi.focusId = id
  void router.push({ name: 'videos' })
}

function pubDate(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

const weakestDim = computed(() => {
  const list = result.value.dimensions.filter((d) => d.rate !== null)
  return [...list].sort((a, b) => (a.rate as number) - (b.rate as number))[0] ?? null
})

const missingManual = computed(() =>
  SCORE_DIMENSIONS.map((d) => ({
    dim: d,
    items: missing.value.filter((i) => i.def.dim === d.key)
  })).filter((g) => g.items.length)
)

const dimOf = (key: string) => SCORE_DIMENSIONS.find((d) => d.key === key)

/* ---------------- 分页签 ---------------- */

type ScoreTab = 'overview' | 'detail' | 'advice' | 'videos' | 'matrix' | 'diag'

const tab = ref<ScoreTab>('overview')

const TABS: { key: ScoreTab; label: string }[] = [
  { key: 'overview', label: '总览' },
  { key: 'detail', label: '指标明细' },
  { key: 'advice', label: '整改清单' },
  { key: 'videos', label: '作品评分' },
  { key: 'matrix', label: '矩阵汇总' },
  { key: 'diag', label: '诊断表' }
]

function tabBadge(key: ScoreTab): string {
  if (key === 'detail') return missing.value.length ? `缺 ${missing.value.length}` : ''
  if (key === 'advice') return advice.value.length ? String(advice.value.length) : ''
  if (key === 'videos') return videoScores.value.length ? String(videoScores.value.length) : ''
  if (key === 'matrix') return matrix.value.length ? String(matrix.value.length) : ''
  return ''
}
</script>

<template>
  <div class="score-page">
    <header class="page-head">
      <div>
        <p class="t-tiny kicker">月度评分 · 抖音矩阵账号</p>
        <h1 class="page-title">这个月账号拿多少分</h1>
        <p class="t-sub head-desc">
          15 项指标 · 4 个维度 · 满分 100，口径照《抖音矩阵账号月度评分表》；统计周期 {{ period }}（近 30 天）。
          自动能取的数已填好，取不到的（铁粉占比、同城占比、差评率等）点「补录」填上即可。
        </p>
      </div>
    </header>

    <nav class="score-tabs" role="tablist" aria-label="评分页签">
      <button
        v-for="t in TABS"
        :key="t.key"
        class="score-tab"
        :class="{ on: tab === t.key }"
        role="tab"
        :aria-selected="tab === t.key"
        @click="tab = t.key"
      >
        {{ t.label }}
        <span v-if="tabBadge(t.key)" class="tab-badge">{{ tabBadge(t.key) }}</span>
      </button>
    </nav>

    <!-- 总览 · 总分与维度 -->
    <Panel v-if="tab === 'overview'" :padded="true" class="score-card">
      <div class="score-body">
        <Ring :value="Math.round(result.scaled)" :size="132" label="月度评分" />
        <div class="col gap-2 grow">
          <div class="row baseline gap-2">
            <span class="grade">{{ result.grade.grade }}</span>
            <span class="grade-label">{{ result.grade.label }}</span>
            <span class="t-tiny">折算分 {{ result.scaled.toFixed(1) }} / 100</span>
          </div>
          <p class="t-sub">{{ result.grade.hint }}</p>
          <p class="t-tiny">
            已填 {{ result.present }} / {{ result.items.length }} 项 · 数据完整度 {{ Math.round(result.complete * 100) }}%
            · 已填项得分 {{ result.total.toFixed(1) }} / {{ result.max }}
            <template v-if="weakestDim"> · 最弱维度：{{ weakestDim.def.label }}（{{ Math.round((weakestDim.rate ?? 0) * 100) }}%）</template>
          </p>
        </div>
      </div>

      <div class="dims">
        <div v-for="d in result.dimensions" :key="d.def.key" class="dim">
          <div class="row-between dim-head">
            <span class="dim-name">{{ d.def.label }}</span>
            <span class="num dim-score">
              {{ d.score.toFixed(1) }}<span class="t-tiny"> / {{ d.scoredMax }}</span>
            </span>
          </div>
          <div class="track">
            <div
              class="fill"
              :style="{ width: `${Math.min(100, (d.rate ?? 0) * 100)}%`, background: rateColor(d.rate) }"
            />
          </div>
          <p class="t-tiny dim-hint">{{ d.def.hint }} · 满分 {{ d.def.max }}（{{ d.present }}/{{ d.total }} 项已填）</p>
        </div>
      </div>

      <p class="rule-note t-tiny">{{ SCORE_RULE_NOTE }}</p>
    </Panel>

    <!-- 02 · 15 项明细 -->
    <Panel v-if="tab === 'detail'" title="15 项指标明细" desc="按评分表逐项算分；点「补录 / 修正」可改任意一项，清空即恢复自动值">
      <div class="tbl-wrap">
        <table class="score-tbl">
          <thead>
            <tr>
              <th>指标</th>
              <th class="ta-r">实际值</th>
              <th class="ta-r">合格线</th>
              <th class="ta-r">优秀线</th>
              <th class="ta-r">得分</th>
              <th>状态</th>
              <th>取数来源</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in result.items" :key="item.def.key" :data-key="item.def.key" :class="{ missing: item.status === 'missing' }">
              <td>
                <span class="ind-name">{{ item.def.label }}</span>
                <span class="t-tiny dim-tag">{{ dimOf(item.def.dim)?.label }}</span>
              </td>
              <td class="ta-r">
                <template v-if="editing === item.def.key">
                  <input
                    v-model="editValue"
                    class="edit-input"
                    type="number"
                    step="any"
                    :placeholder="editHint(item.def)"
                    @keyup.enter="commitEdit"
                    @keyup.esc="cancelEdit"
                  />
                </template>
                <template v-else>
                  <span class="num ind-val">{{ fmt(item.def, item.value) }}</span>
                </template>
              </td>
              <td class="ta-r num t-tiny">{{ fmt(item.def, item.def.pass) }}</td>
              <td class="ta-r num t-tiny">{{ fmt(item.def, item.def.excellent) }}</td>
              <td class="ta-r">
                <span class="num ind-score">{{ item.score === null ? '—' : item.score.toFixed(1) }}</span>
                <span class="t-tiny"> / {{ item.def.max }}</span>
              </td>
              <td>
                <span :class="statusClass(item.status)">{{ statusLabel(item.status) }}</span>
                <span v-if="item.rate !== null" class="t-tiny rate-txt">{{ Math.round(item.rate * 100) }}%</span>
              </td>
              <td class="src-cell t-tiny">{{ sourceText(item) }}</td>
              <td class="ops">
                <template v-if="editing === item.def.key">
                  <button class="btn btn-xs btn-primary" :disabled="saving" @click="commitEdit">保存</button>
                  <button class="btn btn-xs" @click="cancelEdit">取消</button>
                </template>
                <template v-else>
                  <button class="btn btn-xs" @click="beginEdit(item)">
                    {{ item.value === null ? '补录' : '修正' }}
                  </button>
                  <button v-if="isManual(item.def.key)" class="btn btn-xs" @click="clearManual(item.def.key)">
                    清除
                  </button>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-if="missingManual.length" class="t-tiny missing-note">
        <Icon name="info" :size="12" />
        还缺 {{ missing.length }} 项：
        <template v-for="(g, gi) in missingManual" :key="g.dim.key">
          <span v-if="gi">、</span>{{ g.items.map((i) => i.def.label).join('、') }}
        </template>
        —— 缺失项不计分，会拉低数据完整度；补上后总分与等级会跟着变。
      </p>
    </Panel>

    <!-- 03 · 整改清单 -->
    <Panel v-if="tab === 'advice'" title="整改清单" desc="按失分从大到小排：低于合格线的排最前，动作取自《指标优化方法》">
      <div v-if="advice.length" class="advice-list">
        <article v-for="a in advice" :key="a.key" class="advice-card">
          <div class="row-between advice-head">
            <div class="row gap-2 baseline">
              <span class="tag" :class="a.level === 'urgent' ? 'tag-bad' : 'tag-warn'">
                {{ a.level === 'urgent' ? '重点整改' : '可优化' }}
              </span>
              <b class="advice-title">{{ a.indicator }}</b>
              <span class="t-tiny">{{ a.dimLabel }} · 得分率 {{ Math.round(a.rate * 100) }}% · 失分 {{ a.lost.toFixed(1) }}</span>
            </div>
            <button class="btn btn-xs" @click="beginEdit(result.items.find((i) => i.def.key === a.key) as ScoreItem)">
              补录 / 修正
            </button>
          </div>
          <div class="advice-grid">
            <div><span class="lab">现象</span><p>{{ a.phenomenon }}</p></div>
            <div><span class="lab">优先排查</span><p>{{ a.check }}</p></div>
            <div class="wide"><span class="lab">直接动作</span><p>{{ a.action }}</p></div>
            <div><span class="lab">验证方式</span><p>{{ a.verify }}</p></div>
          </div>
        </article>
      </div>
      <p v-else class="t-sub empty-line">
        已填项都在良好线以上，这个月没有必须整改的指标；把缺失项补齐后再看完整分数。
      </p>
    </Panel>

    <!-- 04 · 作品评分 -->
    <Panel v-if="tab === 'videos'" title="作品评分" desc="把评分表里能落到单条作品的 6 项（5 秒留存、完播、点赞、评论、收藏、转发）按同一套分数线打分，折算成百分制；分数低的排前面">
      <div v-if="videoShown.length" class="tbl-wrap">
        <table class="score-tbl video-tbl">
          <thead>
            <tr>
              <th>作品</th>
              <th class="ta-r">播放</th>
              <th class="ta-r">5秒留存</th>
              <th class="ta-r">完播</th>
              <th class="ta-r">作品分</th>
              <th>等级</th>
              <th>最弱一项</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="v in videoShown" :key="v.awemeId">
              <td class="v-title">
                <span class="v-name">{{ v.title || '（无标题）' }}</span>
                <span class="t-tiny">{{ pubDate(v.publishAt) }}<template v-if="v.lowSample"> · 样本不足 100 播放</template></span>
              </td>
              <td class="ta-r num">{{ num(v.playCount) }}</td>
              <td class="ta-r num t-tiny">{{ fmt(SCORE_BY_KEY.finish5s, v.items.find((i) => i.def.key === 'finish5s')?.value ?? null) }}</td>
              <td class="ta-r num t-tiny">{{ fmt(SCORE_BY_KEY.finishRate, v.items.find((i) => i.def.key === 'finishRate')?.value ?? null) }}</td>
              <td class="ta-r">
                <span class="num v-score">{{ v.score.toFixed(1) }}</span>
              </td>
              <td>
                <span :class="gradeClass(v.grade.grade)">{{ v.grade.grade }} · {{ v.grade.label }}</span>
              </td>
              <td class="t-tiny">
                <template v-if="v.weakest">
                  {{ v.weakest.def.label }}
                  <span :class="v.weakest.status === 'fail' ? 'weak-bad' : ''">{{ Math.round((v.weakest.rate ?? 0) * 100) }}%</span>
                  <span class="weak-advice">{{ ADVICE_BY_KEY[v.weakest.def.key].check }}</span>
                </template>
                <template v-else>—</template>
              </td>
              <td><button class="btn btn-xs" @click="openVideo(v.awemeId)">查看</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="t-sub empty-line">还没有作品数据：先在「数据源」同步一次。</p>
      <p v-if="videoScores.length > videoShown.length" class="t-tiny more-line">
        共 {{ videoScores.length }} 条，这里列最低的 {{ videoShown.length }} 条；其余在「作品」页逐条看。
      </p>
    </Panel>

    <!-- 05 · 矩阵汇总 -->
    <Panel v-if="tab === 'matrix'" title="矩阵汇总" desc="每个账号按同一套口径算一遍，得分率低 + 达标率低的指标就是下个月全矩阵统一整改的重点">
      <div v-if="matrix.length" class="tbl-wrap">
        <table class="score-tbl matrix-tbl">
          <thead>
            <tr>
              <th>账号</th>
              <th class="ta-r">已填项得分</th>
              <th class="ta-r">得分率</th>
              <th>等级</th>
              <th class="ta-r">数据完整度</th>
              <th>最短板</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="m in matrix" :key="m.profileId" :class="{ me: m.profileId === snapshot?.profileId }">
              <td>
                <span class="ind-name">{{ m.name }}</span>
                <span v-if="m.profileId === snapshot?.profileId" class="t-tiny dim-tag">当前账号</span>
              </td>
              <td class="ta-r num">{{ m.total.toFixed(1) }} / {{ m.max }}</td>
              <td class="ta-r num">{{ Math.round(m.rate * 100) }}%</td>
              <td><span :class="gradeClass(m.grade)">{{ m.grade }} · {{ m.gradeLabel }}</span></td>
              <td class="ta-r num">{{ Math.round(m.complete * 100) }}%</td>
              <td class="t-tiny">
                <template v-if="m.weakest">{{ m.weakest.label }}（{{ Math.round(m.weakest.rate * 100) }}%）</template>
                <template v-else>—</template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="t-sub empty-line">还没有可汇总的账号。</p>
    </Panel>

    <!-- 06 · 复盘诊断表 -->
    <Panel v-if="tab === 'diag'" title="复盘诊断表" desc="后台现象 → 优先排查 → 直接动作 → 验证方式（《指标优化方法》第 5 页）">
      <div class="tbl-wrap">
        <table class="score-tbl diag-tbl">
          <thead>
            <tr>
              <th>后台现象</th>
              <th>优先排查</th>
              <th>直接动作</th>
              <th>验证方式</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(r, i) in DIAGNOSIS_TABLE" :key="i">
              <td class="diag-ph">{{ r.phenomenon }}</td>
              <td>{{ r.check }}</td>
              <td>{{ r.action }}</td>
              <td>{{ r.verify }}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  </div>
</template>

<style scoped>
.score-page {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-bottom: 24px;
}

/* ---- 页签 ---- */
.score-tabs {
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

.score-tab {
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
  transition: background 0.16s var(--ease, ease), color 0.16s var(--ease, ease);
}

.score-tab:hover {
  color: var(--ink);
}

.score-tab.on {
  background: var(--surface);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.06);
}

.tab-badge {
  padding: 0 6px;
  border-radius: 99px;
  background: var(--surface-3);
  font-size: 10.5px;
  font-weight: 500;
  color: var(--muted);
  line-height: 17px;
}

.score-tab.on .tab-badge {
  background: var(--accent-soft);
  color: var(--on-accent-soft);
}

.page-head .kicker {
  letter-spacing: 0.04em;
  color: var(--muted);
}

.page-title {
  margin: 6px 0 4px;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.head-desc {
  max-width: 88ch;
  line-height: 1.75;
}

/* ---- 总分卡 ---- */
.score-body {
  display: flex;
  align-items: center;
  gap: 22px;
}

.grade {
  font-size: 40px;
  font-weight: 700;
  line-height: 1;
  color: var(--ink);
}

.grade-label {
  font-size: 16px;
  font-weight: 600;
  color: var(--ink-2);
}

.dims {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
  margin-top: 18px;
}

.dim {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface-2);
}

.dim-head {
  align-items: baseline;
}

.dim-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.dim-score {
  font-size: 18px;
  font-weight: 600;
}

.dim-hint {
  line-height: 1.55;
}

.track {
  height: 6px;
  border-radius: 4px;
  background: var(--surface-4);
  overflow: hidden;
}

.fill {
  height: 100%;
  border-radius: 4px;
  transition: width 0.2s var(--ease, ease);
}

.rule-note {
  margin-top: 14px;
  line-height: 1.7;
  color: var(--muted);
}

/* ---- 表格 ---- */
.tbl-wrap {
  overflow-x: auto;
}

.score-tbl {
  width: 100%;
  border-collapse: collapse;
  font-size: 12.5px;
}

.score-tbl th {
  padding: 8px 10px;
  text-align: left;
  font-weight: 500;
  font-size: 11.5px;
  color: var(--muted);
  border-bottom: 1px solid var(--line);
  white-space: nowrap;
}

.score-tbl td {
  padding: 9px 10px;
  border-bottom: 1px solid var(--line);
  vertical-align: middle;
  color: var(--ink-2);
}

.score-tbl tbody tr:last-child td {
  border-bottom: none;
}

.score-tbl tr.missing td {
  background: var(--surface-2);
}

.ind-name {
  font-weight: 600;
  color: var(--ink);
}

.dim-tag {
  margin-left: 6px;
  color: var(--muted);
}

.ind-val {
  font-size: 13px;
}

.ind-score {
  font-weight: 600;
  color: var(--ink);
}

.rate-txt {
  margin-left: 5px;
  color: var(--muted);
}

.src-cell {
  max-width: 260px;
  line-height: 1.5;
  color: var(--muted);
}

.ops {
  white-space: nowrap;
  text-align: right;
}

.ops .btn {
  margin-left: 4px;
}

.btn-xs {
  padding: 3px 9px;
  font-size: 11.5px;
  height: auto;
}

.edit-input {
  width: 92px;
  height: 26px;
  padding: 0 6px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm, 6px);
  background: var(--surface);
  color: var(--ink);
  font-size: 12px;
  text-align: right;
}

.edit-input:focus {
  outline: 2px solid var(--accent-soft);
  border-color: var(--accent);
}

.missing-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 12px;
  line-height: 1.7;
  color: var(--muted);
}

.empty-line {
  padding: 8px 0;
}

.more-line {
  margin-top: 10px;
  color: var(--muted);
}

/* ---- 整改清单 ---- */
.advice-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.advice-card {
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 12px 14px;
  background: var(--surface-2);
}

.advice-head {
  align-items: center;
  gap: 10px;
}

.advice-title {
  font-size: 13.5px;
  color: var(--ink);
}

.advice-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 18px;
  margin-top: 10px;
}

.advice-grid .wide {
  grid-column: 1 / -1;
}

.advice-grid .lab {
  display: block;
  font-size: 11px;
  color: var(--muted);
  margin-bottom: 2px;
}

.advice-grid p {
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--ink-2);
}

/* ---- 作品评分 ---- */
.v-name {
  display: block;
  max-width: 340px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink);
  font-weight: 500;
}

.v-score {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.weak-bad {
  color: var(--bad);
  font-weight: 600;
}

.weak-advice {
  display: block;
  margin-top: 2px;
  color: var(--muted);
  max-width: 260px;
  line-height: 1.45;
}

.matrix-tbl tr.me td {
  background: var(--accent-soft, var(--surface-2));
}

.diag-ph {
  font-weight: 600;
  color: var(--ink);
}

.diag-tbl td {
  line-height: 1.6;
  vertical-align: top;
}

@media (max-width: 1100px) {
  .dims {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .advice-grid {
    grid-template-columns: 1fr;
  }
}
</style>
