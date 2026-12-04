<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { VideoDetail } from '@shared/types'
import { cardsForMetric } from '@shared/knowledge/cards'
import { api } from '../api'
import { appState, notify } from '../composables/useApp'
import { videosUi } from '../state/videosUi'
import { pct, num, duration, pubTime, dateTime, timeUncertain } from '../utils/format'
import Icon from './Icon.vue'
import FunnelBars from './FunnelBars.vue'

const props = withDefaults(defineProps<{ videoId: string | null; inline?: boolean; backLabel?: string }>(), {
  inline: false,
  backLabel: '返回概览'
})
const emit = defineEmits<{ close: []; 'dirty-change': [dirty: boolean] }>()

const detail = ref<VideoDetail | null>(null)
const loading = ref(false)
const error = ref('')
const router = useRouter()

/** 曲线信息量比侧栏能放下的大得多，跳独立页看 */
function openCurves(): void {
  const id = props.videoId
  if (!id) return
  if (dirty.value) saveNotes(true)
  videosUi.focusId = id
  void router.push({ name: 'curves', query: { video: id } })
}

/* ---------------- 复盘记录：本地保存，不上传 ---------------- */
const notes = ref('')
const savedNotes = ref('')
const dirty = computed(() => notes.value !== savedNotes.value)

function storageKey(id: string): string {
  const profile = appState.meta?.activeProfileId ?? 'default'
  return `review:v1:${profile}:${id}`
}

function loadNotes(id: string | null): void {
  if (!id) {
    notes.value = ''
    savedNotes.value = ''
    return
  }
  try {
    const raw = localStorage.getItem(storageKey(id)) ?? ''
    notes.value = raw
    savedNotes.value = raw
  } catch {
    notes.value = ''
    savedNotes.value = ''
  }
}

function saveNotes(silent = false): void {
  if (!props.videoId) return
  try {
    localStorage.setItem(storageKey(props.videoId), notes.value)
    savedNotes.value = notes.value
    if (!silent) notify('复盘记录已保存到本机')
  } catch {
    notify('保存失败：本地存储不可用')
  }
}

function discardNotes(): void {
  notes.value = savedNotes.value
}

async function load(id: string | null): Promise<void> {
  if (!id) {
    detail.value = null
    return
  }
  loading.value = true
  error.value = ''
  try {
    detail.value = await api.videoDetail(id)
  } catch (err) {
    detail.value = null
    error.value = err instanceof Error ? err.message : String(err)
  } finally {
    loading.value = false
  }
}

watch(() => props.videoId, (id) => {
  loadNotes(id)
  void load(id)
}, { immediate: true })

watch(dirty, (v) => emit('dirty-change', v))

/** 父级在切换作品前调用：先把未保存的记录落盘 */
function flush(): void {
  if (dirty.value) saveNotes(true)
}

function reset(): void {
  discardNotes()
}

/* ---------------- 派生 ---------------- */

/** 流量层级 → 标签配色：只有"卡在初始池"需要用警示色 */
function poolClass(level: string): string {
  if (level === 'seed') return 'tag-warn'
  if (level === 'boost' || level === 'breakout') return 'tag-good'
  return 'tag-accent'
}

/** 一条留存指标都没有时，不摆一排空仪表，直接说清楚为什么 */
const noData = computed(() => {
  const m = detail.value?.video.metrics
  if (!m) return false
  return m.exit2s === null && m.finish5s === null && m.finishRate === null && m.avgPlaySec === null
})

const pubInfo = computed(() => {
  const v = detail.value?.video
  if (!v) return null
  const d = new Date(v.publishAt)
  const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()]
  return { exact: dateTime(v.publishAt), week, uncertain: timeUncertain(v.publishAt, v.capturedAt) }
})

/** 表现数字：只放后台真实有的字段，没有就写"—"并注明未采集 */
const stats = computed(() => {
  const m = detail.value?.video.metrics
  if (!m) return []
  return [
    { label: '播放', value: num(m.playCount), note: '' },
    { label: '点赞', value: num(m.likeCount), note: '' },
    { label: '赞播比', value: likeRate(), note: '' },
    { label: '2 秒跳出', value: pct(m.exit2s, 1), note: m.exit2s === null ? '次日回填' : '' },
    { label: '5 秒完播', value: pct(m.finish5s, 1), note: m.finish5s === null ? '次日回填' : '' },
    { label: '完播率', value: pct(m.finishRate, 1), note: m.finishRate === null ? '后台不开放' : '' },
    { label: '平均播放', value: m.avgPlaySec === null ? '—' : `${m.avgPlaySec.toFixed(1)}s`, note: m.avgPlaySec === null ? '未采集' : '' },
    { label: '互动率', value: interact(), note: '' }
  ]
})

/** 赞播比 = 点赞 ÷ 播放；播放为 0 时无意义，直接给横线 */
function likeRate(): string {
  const m = detail.value?.video.metrics
  if (!m || !m.playCount) return '—'
  return pct(m.likeCount / m.playCount, 2)
}

/**
 * 观众参与度四率：全部由本地已有的累计量相除得出，不需要额外接口。
 * 后台口径同样是"某项互动 ÷ 播放量"，所以这里的数和创作者中心应能对上。
 */
const engage = computed(() => {
  const m = detail.value?.video.metrics
  if (!m || !m.playCount) return [] as { label: string; value: string; raw: number }[]
  const play = m.playCount
  return [
    { label: '点赞率', value: pct(m.likeCount / play, 2), raw: m.likeCount },
    { label: '评论率', value: pct(m.commentCount / play, 2), raw: m.commentCount },
    { label: '分享率', value: pct(m.shareCount / play, 2), raw: m.shareCount },
    { label: '收藏率', value: pct(m.collectCount / play, 2), raw: m.collectCount }
  ]
})

function interact(): string {
  const m = detail.value?.video.metrics
  if (!m || !m.playCount) return '—'
  const sum = m.likeCount + m.commentCount + m.shareCount + m.collectCount
  const rate = sum / m.playCount
  return rate > 1 ? '—' : pct(rate, 2)
}

/** 建议一律来自真实诊断结果；没有就明说没有 */
const actions = computed(() => detail.value?.funnel.primary.actions ?? [])

/** 流失按百分点显示；不足 0.05 点就是没掉，不要写成 -0.0pt */
function dropText(drop: number | null): string {
  if (drop === null) return '—'
  const pt = drop * 100
  if (pt < 0.05) return '0.0pt'
  return `-${pt.toFixed(1)}pt`
}

function openOriginal(): void {
  const id = props.videoId
  if (!id) return
  void api.openPath(`https://www.douyin.com/video/${id}`)
}

function onKey(e: KeyboardEvent): void {
  if (!props.inline && e.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  document.body.style.overflow = ''
})

watch(detail, (d) => {
  if (!props.inline) document.body.style.overflow = d ? 'hidden' : ''
})

const noteEl = ref<HTMLTextAreaElement | null>(null)

/** 从父级触发聚焦，方便键盘用户直接开始写 */
function focusNotes(): void {
  void nextTick(() => noteEl.value?.focus())
}

defineExpose({ flush, reset, saveNotes, discardNotes, focusNotes })
</script>

<template>
  <div v-if="inline || videoId" :class="inline ? 'inline-root' : 'overlay'" @click.self="!inline && emit('close')">
    <aside class="panel" :class="{ flat: inline }">
      <header v-if="inline" class="d-head">
        <div class="d-head-main">
          <p class="d-crumb">
            {{ loading ? '读取中…' : detail ? `${pubTime(detail.video.publishAt)} · ${duration(detail.video.metrics.durationSec)} · 播放 ${num(detail.video.metrics.playCount)}` : '未找到作品' }}
          </p>
          <h2 class="d-title">{{ detail?.video.title ?? (loading ? '读取中…' : '这条作品已不在本地数据中') }}</h2>
        </div>
        <div class="d-actions">
          <button class="btn btn-sm btn-ghost" @click="emit('close')">
            <Icon name="chevron" :size="13" />
            {{ backLabel }}
          </button>
          <button class="btn btn-sm btn-ghost" :disabled="!detail" @click="openCurves">
            <Icon name="curve" :size="13" />
            曲线分析
          </button>
          <button class="btn btn-sm" :disabled="!detail" @click="openOriginal">
            <Icon name="external" :size="13" />
            查看原作品
          </button>
          <button class="btn btn-sm" :class="{ 'btn-primary': dirty }" :disabled="!detail || !dirty" @click="saveNotes()">
            {{ dirty ? '保存复盘记录' : notes ? '已保存' : '保存复盘记录' }}
          </button>
        </div>
      </header>

      <header v-else class="drawer-head">
        <div class="col grow">
          <p class="t-tiny">{{ loading ? '读取中…' : detail ? `${pubTime(detail.video.publishAt)} 发布 · ${duration(detail.video.metrics.durationSec)}` : '未找到作品' }}</p>
          <h2 class="drawer-title clamp-2">{{ detail?.video.title ?? '—' }}</h2>
        </div>
        <button class="btn btn-ghost btn-sm" aria-label="关闭" @click="emit('close')">
          <Icon name="close" :size="16" />
        </button>
      </header>

      <div class="body scroll">
        <!-- 加载失败：给原因和重试 -->
        <div v-if="error && !loading" class="state">
          <p class="state-title">读取这条作品失败</p>
          <p class="state-desc">{{ error }}</p>
          <button class="btn btn-sm" @click="load(videoId)">重试</button>
        </div>

        <template v-else-if="detail">
          <!-- 表现：预览 + 真实数字 -->
          <section class="row-top">
            <div class="preview">
              <img v-if="detail.video.cover" :src="detail.video.cover" alt="" class="cover" referrerpolicy="no-referrer" />
              <div v-else class="cover cover-empty">
                <Icon name="film" :size="18" />
                <span>本地未保存封面</span>
              </div>
              <div class="preview-foot">
                <span v-if="pubInfo" class="mono">{{ pubInfo.exact }} {{ pubInfo.week }}</span>
                <span v-if="pubInfo?.uncertain" class="tag tag-warn">时间未识别</span>
              </div>
            </div>

            <div class="stats">
              <div v-for="s in stats" :key="s.label" class="stat">
                <span class="stat-label">{{ s.label }}</span>
                <span class="stat-value mono">{{ s.value }}</span>
                <span v-if="s.note" class="stat-note">{{ s.note }}</span>
              </div>
            </div>
          </section>

          <div class="d-grid">
            <div class="d-main">
              <!-- 问题依据 -->
              <section class="block">
                <div class="block-head">
                  <h3 class="block-title">问题依据</h3>
                  <span v-if="detail.funnel.sample.level !== 'ok'" class="tag tag-warn">{{ detail.funnel.sample.label }}</span>
                </div>

                <p v-if="detail.funnel.sample.level !== 'ok'" class="sample-note">{{ detail.funnel.sample.note }}</p>

                <p class="headline">{{ detail.funnel.primary.headline }}</p>
                <p class="cause">{{ detail.funnel.primary.cause }}</p>

                <div v-if="noData" class="nodata">
                  <p>这条还没有留存指标</p>
                  <p class="t-tiny">抖音后台对当天发布的作品次日才计算 2 秒跳出与 5 秒完播。等一天再同步，或换一条已有数据的作品看。</p>
                </div>
                <div v-else class="gates">
                  <div class="gate-head">
                    <span>闸门</span>
                    <span class="ta-r">留存</span>
                    <span class="ta-r">流失</span>
                    <span>说明</span>
                  </div>
                  <div
                    v-for="s in detail.funnel.stages"
                    :key="s.key"
                    class="gate"
                    :class="{ primary: s.key === detail.funnel.primary.stage }"
                  >
                    <span class="gate-name">
                      {{ s.label }}
                      <b v-if="s.key === detail.funnel.primary.stage" class="gate-tag">主要漏点</b>
                    </span>
                    <span class="ta-r mono">{{ s.rate === null ? '—' : pct(s.rate, 1) }}</span>
                    <span class="ta-r mono gate-drop">{{ dropText(s.drop) }}</span>
                    <span class="gate-note">{{ s.note }}</span>
                  </div>
                  <p class="gate-foot">
                    闸门按每一段相对流失判定，结论以它为准；上方数字是后台原始口径，两者统计方式不同，不互相替代。
                  </p>
                </div>

                <p v-if="detail.funnel.missing.length" class="missing">
                  缺少 {{ detail.funnel.missing.join('、') }}。单条整体完播率与封面点击率后台不开放，不估算。
                </p>
              </section>

              <!-- 修改建议 -->
              <section class="block">
                <div class="block-head">
                  <h3 class="block-title">修改建议</h3>
                  <span class="block-note">按留存缺口给出，不含未采集的画面判断</span>
                </div>
                <ol v-if="actions.length" class="actions">
                  <li v-for="a in actions" :key="a.title">
                    <span class="act-title">{{ a.title }}</span>
                    <span class="act-detail">{{ a.detail }}</span>
                  </li>
                </ol>
                <p v-else class="nodata-line">这条没有可执行的修改建议：留存数据未回填，或各项均在基准线以上。</p>

                <div class="verify"><Icon name="check" :size="13" /> 验收：{{ detail.funnel.primary.verify }}</div>
                <p class="counter"><span class="counter-k">反例</span>{{ detail.funnel.primary.counterExample }}</p>
              </section>

              <!-- 复盘记录 -->
              <section class="block">
                <div class="block-head">
                  <h3 class="block-title">复盘记录</h3>
                  <span class="block-note">{{ dirty ? '有未保存的修改' : '已保存到本机' }}</span>
                </div>
                <textarea
                  ref="noteEl"
                  v-model="notes"
                  class="field note-field"
                  rows="4"
                  placeholder="写下这次改了什么、下次发布要验证什么。记录只存在本机，不会上传。"
                ></textarea>
                <div class="note-actions">
                  <button class="btn btn-sm btn-primary" :disabled="!dirty" @click="saveNotes()">保存</button>
                  <button class="btn btn-sm btn-ghost" :disabled="!dirty" @click="discardNotes()">撤销修改</button>
                  <span class="note-hint">切换作品前会提示保存</span>
                </div>
              </section>
            </div>

            <aside class="d-side">
              <section class="block tight">
                <h3 class="block-title">标题拆解</h3>
                <p class="side-strong">钩子覆盖 {{ detail.review.score }} / 100</p>
                <p class="side-text">{{ detail.review.comment }}</p>
                <div v-if="detail.review.hooks.length" class="hooks">
                  <span v-for="hook in detail.review.hooks" :key="hook.kind" class="tag" :title="hook.why">{{ hook.label }}</span>
                </div>
                <p v-else class="side-text muted">没有识别到明显的标题钩子。</p>
              </section>

              <section v-if="detail.pool" class="block tight">
                <h3 class="block-title">流量层级</h3>
                <p class="side-strong">
                  <span class="tag" :class="poolClass(detail.pool.level)">{{ detail.pool.label }}</span>
                  <span class="mono side-ratio">{{ detail.pool.ratio }}× 中位</span>
                </p>
                <p class="side-text">{{ detail.pool.note }}</p>
              </section>

              <section v-if="detail.band" class="block tight">
                <h3 class="block-title">在账号里的位置</h3>
                <p class="side-strong">超过 {{ detail.band.percentile }}% 的作品</p>
                <p class="side-text">用账号自己的中位数和波动范围判断，不拿别人的绝对播放量硬比。</p>
              </section>

              <section class="block tight">
                <h3 class="block-title">播放与点赞走势</h3>
                <p class="side-text">{{ detail.growth.headline }}</p>
                <div class="mini-trend">
                  <div class="mini-cell">
                    <span class="t-tiny">当前</span>
                    <b class="mono">{{ num(detail.video.metrics.playCount) }}</b>
                  </div>
                  <div class="mini-cell">
                    <span class="t-tiny">采样点</span>
                    <b class="mono">{{ detail.growth.points.length }}</b>
                  </div>
                </div>
                <button class="btn btn-sm curve-link" @click="openCurves">
                  <Icon name="curve" :size="13" />
                  查看完整曲线
                </button>
                <div class="tracking">
                  <div class="tracking-cell">
                    <span class="t-tiny">T+1</span>
                    <b class="mono">{{ detail.tracking.t1 ? num(detail.tracking.t1.playCount) : '—' }}</b>
                  </div>
                  <div class="tracking-cell">
                    <span class="t-tiny">T+7</span>
                    <b class="mono">{{ detail.tracking.t7 ? num(detail.tracking.t7.playCount) : '—' }}</b>
                  </div>
                </div>
                <p class="side-text muted">{{ detail.tracking.note }}</p>
              </section>

              <section class="block tight">
                <h3 class="block-title">观众参与度</h3>
                <div v-if="engage.length" class="engage">
                  <div v-for="e in engage" :key="e.label" class="engage-cell">
                    <span class="t-tiny">{{ e.label }}</span>
                    <b class="mono engage-val">{{ e.value }}</b>
                    <span class="engage-raw mono">{{ num(e.raw) }}</span>
                  </div>
                </div>
                <p v-else class="side-text muted">播放量还没有，算不出比率。</p>
              </section>

              <section class="block tight">
                <h3 class="block-title">转化漏斗</h3>
                <FunnelBars :stages="detail.funnel.stages" />
              </section>

              <section v-if="detail.findings.length" class="block tight">
                <h3 class="block-title">合规命中 {{ detail.findings.length }} 处</h3>
                <div v-for="(f, i) in detail.findings.slice(0, 4)" :key="i" class="finding">
                  <div class="finding-top">
                    <span class="finding-name">{{ f.ruleName }}</span>
                    <span class="tag" :class="f.severity === 'high' ? 'tag-bad' : f.severity === 'mid' ? 'tag-warn' : ''">
                      {{ f.severity === 'high' ? '高风险' : f.severity === 'mid' ? '中风险' : '提示' }}
                    </span>
                  </div>
                  <p class="finding-excerpt">“{{ f.excerpt }}”</p>
                  <p class="side-text muted">{{ f.rewrite }}</p>
                </div>
              </section>

              <section class="block tight">
                <h3 class="block-title">相关规则</h3>
                <div v-for="c in cardsForMetric(detail.funnel.primary.actions[0]?.metric ?? '完播率')" :key="c.id" class="tip">
                  <p class="tip-title">{{ c.title }}</p>
                  <p class="side-text muted">{{ c.insight }}</p>
                </div>
              </section>
            </aside>
          </div>
        </template>

        <div v-else-if="loading" class="state">
          <p class="state-desc">正在读取这条作品…</p>
        </div>
        <div v-else class="state">
          <p class="state-title">未选中作品</p>
          <p class="state-desc">从左侧列表选一条作品，这里会显示它的表现、问题依据和复盘记录。</p>
        </div>
      </div>
    </aside>
  </div>
</template>

<style scoped>
/* ---------- 两种外壳：内嵌面板 / 浮层抽屉 ---------- */
.inline-root {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
}

.overlay {
  position: fixed;
  inset: 0;
  background: rgba(10, 10, 10, 0.4);
  z-index: 50;
  display: flex;
  justify-content: flex-end;
}

.panel {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--bg);
}

.panel.flat {
  border-left: 1px solid var(--line);
}

.overlay .panel {
  flex: none;
  width: 620px;
  max-width: 94vw;
  background: var(--surface);
  box-shadow: -18px 0 48px -24px rgba(0, 0, 0, 0.5);
}

/* ---------- 复盘台顶部 ---------- */
.d-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
  padding: 14px 20px 13px;
  border-bottom: 1px solid var(--line);
  background: var(--surface);
  flex: none;
}

.d-head-main {
  min-width: 0;
}

.d-crumb {
  font-size: 11.5px;
  color: var(--muted);
  font-family: var(--font-num);
}

.d-title {
  margin-top: 4px;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.d-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.drawer-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 18px 20px 13px;
  border-bottom: 1px solid var(--line);
}

.drawer-title {
  margin-top: 4px;
  font-size: 16px;
  line-height: 1.5;
}

.body {
  flex: 1;
  min-height: 0;
  padding: 16px 20px 32px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

/* ---------- 表现 ---------- */
.row-top {
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr);
  gap: 16px;
  align-items: stretch;
}

.preview {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  background: var(--surface);
}

.cover {
  width: 100%;
  height: 132px;
  object-fit: cover;
  display: block;
  background: var(--surface-3);
}

.cover-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--muted);
}

.preview-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  font-size: 11px;
  color: var(--muted);
  border-top: 1px solid var(--line);
}

.stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
}

/* 窄屏放不下 4 列，退成两列，避免数字被压断行 */
@media (max-width: 520px) {
  .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* 观众参与度：两列四格，比率大写、原始量小字缀在后面 */
.engage {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  overflow: hidden;
  margin-top: 6px;
}

.engage-cell {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 7px 9px;
  background: var(--surface-2);
}

.engage-val {
  font-size: 15px;
  color: var(--ink);
}

.engage-raw {
  font-size: 10.5px;
  color: var(--muted);
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  background: var(--surface);
}

.stat-label {
  font-size: 11.5px;
  color: var(--muted);
}

.stat-value {
  font-size: 18px;
  font-weight: 500;
  color: var(--ink);
}

.stat-note {
  font-size: 10.5px;
  color: var(--muted);
}

/* ---------- 两栏 ---------- */
.d-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 20px;
  align-items: start;
}

.d-main {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.d-side {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-left: 18px;
  border-left: 1px solid var(--line);
}

.block {
  padding: 14px 15px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
}

.block.tight {
  padding: 12px 13px;
}

.block-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.block-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.block-note {
  font-size: 11px;
  color: var(--muted);
}

.headline {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.55;
  color: var(--ink);
}

.cause {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--ink-2);
}

.gates {
  margin-top: 12px;
  border-top: 1px solid var(--line);
}

.gate-head,
.gate {
  display: grid;
  grid-template-columns: 116px 72px 70px minmax(0, 1fr);
  gap: 10px;
  align-items: baseline;
}

.gate-head {
  padding: 8px 0 6px;
  font-size: 11px;
  color: var(--muted);
}

.gate {
  padding: 8px 0;
  border-top: 1px solid var(--line);
  font-size: 12.5px;
}

.gate-name {
  color: var(--ink-2);
}

.gate-drop {
  color: var(--ink-2);
}

.gate.primary .gate-name,
.gate.primary .mono {
  color: var(--signal);
}

.gate-tag {
  margin-left: 6px;
  padding: 0 4px;
  font-size: 9.5px;
  font-weight: 600;
  color: var(--signal);
  border: 1px solid currentColor;
  border-radius: 3px;
  white-space: nowrap;
}

.gate-note {
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--muted);
}

.ta-r {
  text-align: right;
}

.gate-foot {
  margin-top: 8px;
  font-size: 11px;
  line-height: 1.7;
  color: var(--muted);
}

.sample-note {
  margin-bottom: 10px;
  padding: 7px 9px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--ink-2);
  background: var(--surface-2);
  border-left: 2px solid var(--warn);
  border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
}

.nodata {
  margin-top: 12px;
  padding: 10px 12px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius);
  font-size: 12.5px;
  color: var(--ink-2);
}

.nodata p:last-child {
  margin-top: 4px;
  color: var(--sub);
  line-height: 1.7;
}

.missing {
  margin-top: 10px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--muted);
}

.actions {
  margin: 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.actions li::marker {
  color: var(--accent);
  font-size: 11px;
}

.act-title {
  display: block;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.act-detail {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--sub);
}

.nodata-line {
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--sub);
}

.verify {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
  font-size: 12px;
  color: var(--good);
}

.counter {
  margin-top: 8px;
  font-size: 12.5px;
  line-height: 1.75;
  color: var(--sub);
}

.counter-k {
  margin-right: 6px;
  padding: 1px 5px;
  font-size: 10.5px;
  color: var(--muted);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
}

.note-field {
  width: 100%;
  min-height: 92px;
  font-size: 13px;
  line-height: 1.75;
  resize: vertical;
  background: var(--surface-2);
}

.note-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}

.note-hint {
  margin-left: auto;
  font-size: 11px;
  color: var(--muted);
}

/* ---------- 侧栏 ---------- */
.side-strong {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink);
}

.side-ratio {
  font-size: 11.5px;
  color: var(--muted);
}

.side-text {
  margin-top: 5px;
  font-size: 12px;
  line-height: 1.75;
  color: var(--sub);
}

.side-text.muted {
  color: var(--muted);
}

.hooks {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 7px;
}

.tracking {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 8px;
}

.tracking-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
}

/* 侧栏不再塞图：点这里去独立曲线页看大图 */
.mini-trend {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1px;
  margin-top: 8px;
  background: var(--line);
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  overflow: hidden;
}

.mini-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 9px;
  background: var(--surface-2);
}

.mini-cell b {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.curve-link {
  width: 100%;
  justify-content: center;
  margin-top: 8px;
}

.tracking-cell b {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.finding {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}

.finding:first-of-type {
  border-top: 0;
  padding-top: 0;
}

.finding-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.finding-name {
  font-size: 12px;
  color: var(--ink-2);
}

.finding-excerpt {
  margin-top: 3px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--sub);
}

.tip + .tip {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--line);
}

.tip-title {
  font-size: 12px;
  color: var(--ink-2);
}

/* ---------- 状态 ---------- */
.state {
  margin: auto;
  max-width: 420px;
  padding: 28px 0;
  text-align: center;
}

.state-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
}

.state-desc {
  margin-top: 6px;
  font-size: 12.5px;
  line-height: 1.8;
  color: var(--sub);
}

.state .btn {
  margin-top: 12px;
}

.mono {
  font-family: var(--font-num);
  font-variant-numeric: tabular-nums;
}

/* ---------- 窄屏 ---------- */
@media (max-width: 1080px) {
  .d-grid {
    grid-template-columns: 1fr;
  }

  .d-side {
    padding-left: 0;
    border-left: 0;
    border-top: 1px solid var(--line);
    padding-top: 14px;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 12px;
  }
}

@media (max-width: 860px) {
  .row-top {
    grid-template-columns: 1fr;
  }

  .d-head {
    flex-direction: column;
    gap: 10px;
  }

  .d-side {
    grid-template-columns: 1fr;
  }
}
</style>
