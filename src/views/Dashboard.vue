<script setup lang="ts">
import { computed, ref } from 'vue'
import { appState } from '../composables/useApp'
import { pct, num, relDays, LEVEL_TAG } from '../utils/format'
import { judgeVideo } from '@shared/core/benchmarks'
import Icon from '../components/Icon.vue'
import Panel from '../components/Panel.vue'
import Ring from '../components/Ring.vue'
import Meter from '../components/Meter.vue'
import FunnelBars from '../components/FunnelBars.vue'
import Sparkline from '../components/Sparkline.vue'
import Empty from '../components/Empty.vue'
import VideoDrawer from '../components/VideoDrawer.vue'

const bundle = computed(() => appState.bundle)
const account = computed(() => bundle.value?.account ?? null)
const weight = computed(() => bundle.value?.weight)
const overview = computed(() => bundle.value?.overview)
const advice = computed(() => bundle.value?.advice ?? [])
const focal = computed(() => bundle.value?.videos.find((v) => v.awemeId === focalId.value) ?? null)
const openAdvice = ref<string>('')
const drawerId = ref<string | null>(null)

const focalId = computed(() => {
  const videos = bundle.value?.videos ?? []
  return (videos.find((v) => v.metrics.exit2s !== null) ?? videos[0])?.awemeId ?? ''
})

const focalFunnel = computed(() => bundle.value?.focalFunnel ?? null)

const kpis = computed(() => {
  const v = bundle.value?.videos ?? []
  const exits = v.map((x) => x.metrics.exit2s).filter((x): x is number => x !== null)
  // 单条整体完播率后台不开放，这里看 5 秒完播（钩子的直接证据）
  const hooks = v.map((x) => x.metrics.finish5s ?? x.metrics.finishRate).filter((x): x is number => x !== null)
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null)
  return [
    {
      label: '平均 2 秒跳出',
      value: pct(avg(exits)),
      hint: exits.length ? `样本 ${exits.length} 条 · 健康线 ≤40%` : '当天发布的作品次日才有留存'
    },
    {
      label: '平均 5 秒完播',
      value: pct(avg(hooks)),
      hint: hooks.length ? `样本 ${hooks.length} 条 · 按时长分档对比` : '当天发布的作品次日才有留存'
    },
    { label: '近 7 天播放', value: num(weekPlay.value), hint: '按发布时间统计' },
    { label: '作品总数', value: String(overview.value?.totalVideos ?? 0), hint: `本地已收录` }
  ]
})

const weekPlay = computed(() => {
  const since = Date.now() - 7 * 86400000
  return (bundle.value?.videos ?? []).filter((v) => v.publishAt >= since).reduce((s, v) => s + v.metrics.playCount, 0)
})

const recent = computed(() => (bundle.value?.videos ?? []).slice(0, 5))

const trendValues = computed(() => {
  const t = overview.value?.trend ?? []
  return t.length ? t.map((x) => x.play) : [0, 0]
})

const trendTotal = computed(() => (overview.value?.trend ?? []).reduce((s, x) => s + x.play, 0))

function toggleAdvice(id: string): void {
  openAdvice.value = openAdvice.value === id ? '' : id
}

function mettersOf(id: string) {
  const v = bundle.value?.videos.find((x) => x.awemeId === id)
  return v ? judgeVideo(v.metrics).slice(0, 3) : []
}

const gradeText = computed(() => weight.value?.grade ?? '—')
</script>

<template>
  <div class="dash">
    <div class="row-1">
      <Panel class="account-card" :padded="false">
        <div class="account">
          <div class="avatar">
            <img v-if="account?.avatar" :src="account.avatar" alt="" />
            <span v-else>{{ (account?.nickname ?? '账')[0] }}</span>
          </div>
          <div class="col grow gap-1">
            <div class="row gap-2">
              <span class="name">{{ account?.nickname ?? '尚未连接账号' }}</span>
              <span v-if="bundle?.isDemo" class="tag tag-warn">演示</span>
            </div>
            <p class="t-sub sign">{{ account?.signature || '连接抖音创作者中心后，这里会显示你的账号简介' }}</p>
            <div class="stats">
              <div class="stat">
                <span class="num stat-num">{{ num(account?.followerCount ?? 0) }}</span>
                <span class="t-tiny">粉丝</span>
              </div>
              <div class="stat">
                <span class="num stat-num">{{ num(account?.totalLike ?? 0) }}</span>
                <span class="t-tiny">获赞</span>
              </div>
              <div class="stat">
                <span class="num stat-num">{{ overview?.totalVideos ?? 0 }}</span>
                <span class="t-tiny">收录作品</span>
              </div>
            </div>
          </div>
          <RouterLink to="/connect" class="btn btn-sm">
            <Icon name="plug" :size="14" />
            数据源
          </RouterLink>
        </div>
      </Panel>

      <Panel title="账号权重" :desc="weight?.summary ? '' : '六维评分'" class="weight-card">
        <template #actions>
          <RouterLink to="/weight" class="btn btn-sm btn-ghost">看六维</RouterLink>
        </template>
        <div class="weight-body">
          <Ring :value="weight?.total ?? 0" :size="118" label="综合分" />
          <div class="col gap-2 grow">
            <div class="row gap-2">
              <span class="grade">{{ gradeText }}</span>
              <span class="t-tiny">等级</span>
            </div>
            <p class="t-sub weight-sum">{{ weight?.summary ?? '同步数据后生成' }}</p>
          </div>
        </div>
      </Panel>
    </div>

    <div class="row-kpi">
      <div v-for="k in kpis" :key="k.label" class="card card-pad kpi">
        <span class="t-tiny">{{ k.label }}</span>
        <span class="num kpi-num">{{ k.value }}</span>
        <span class="t-tiny kpi-hint">{{ k.hint }}</span>
      </div>
    </div>

    <div class="row-2">
      <Panel title="今天的优先动作" desc="按“能不能立刻改、改完影响多大”排序">
        <template #actions>
          <RouterLink to="/knowledge" class="btn btn-sm btn-ghost">知识库</RouterLink>
        </template>
        <div v-if="advice.length" class="advice">
          <div v-for="(a, i) in advice" :key="a.id" class="advice-item" :class="{ open: openAdvice === a.id }">
            <button class="advice-head" @click="toggleAdvice(a.id)">
              <span class="idx num">{{ String(i + 1).padStart(2, '0') }}</span>
              <span class="col grow gap-1">
                <span class="advice-title">{{ a.title }}</span>
                <span class="t-sub clamp-2">{{ a.why }}</span>
              </span>
              <Icon name="chevron" :size="14" class="chev" />
            </button>
            <div v-if="openAdvice === a.id" class="advice-how">
              <p class="t-sub">{{ a.how || '按上方建议逐项调整。' }}</p>
              <div class="row gap-2 how-foot">
                <span class="tag tag-accent">{{ a.metric }}</span>
                <span class="t-tiny">{{ a.source === 'compliance' ? '来自合规检测' : a.source === 'weight' ? '来自权重短板' : a.source === 'positioning' ? '来自定位分析' : '来自漏斗诊断' }}</span>
              </div>
            </div>
          </div>
        </div>
        <Empty v-else icon="check" title="暂时没有需要处理的项" desc="数据同步后会生成优先动作" />
      </Panel>

      <Panel title="最该先改的一条" :desc="focal?.title ?? '暂无作品'" tone="accent">
        <template #actions>
          <button v-if="focal" class="btn btn-sm" @click="drawerId = focal.awemeId">完整诊断</button>
        </template>
        <div v-if="focalFunnel && focal" class="col gap-4">
          <FunnelBars :stages="focalFunnel.stages" />
          <div class="diag-box">
            <p class="diag-head">{{ focalFunnel.primary.headline }}</p>
            <p class="t-sub diag-cause clamp-2">{{ focalFunnel.primary.cause }}</p>
            <div class="row wrap gap-2">
              <span class="tag" :class="focalFunnel.overall === 'critical' ? 'tag-bad' : focalFunnel.overall === 'attention' ? 'tag-warn' : 'tag-good'">
                {{ focalFunnel.overall === 'critical' ? '急需调整' : focalFunnel.overall === 'attention' ? '需要优化' : '整体健康' }}
              </span>
              <span class="t-tiny">主要动作：{{ focalFunnel.primary.actions[0]?.title }}</span>
            </div>
          </div>
        </div>
        <Empty v-else icon="pulse" title="还没有可用于诊断的作品" desc="同步作品数据后，会自动计算前 5 秒漏斗" />
      </Panel>
    </div>

    <div class="row-3">
      <Panel title="近 14 天播放走势" :desc="`按发布日汇总，共 ${num(trendTotal)} 次播放`">
        <Sparkline :values="trendValues" :height="70" />
        <div class="row-between trend-foot">
          <span class="t-tiny">{{ overview?.trend[0]?.date ?? '—' }}</span>
          <span class="t-tiny">{{ overview?.trend[overview.trend.length - 1]?.date ?? '—' }}</span>
        </div>
      </Panel>

      <Panel title="最近作品" desc="点开看逐项判读">
        <template #actions>
          <RouterLink to="/videos" class="btn btn-sm btn-ghost">全部</RouterLink>
        </template>
        <div class="recent">
          <button v-for="v in recent" :key="v.awemeId" class="recent-row" @click="drawerId = v.awemeId">
            <span class="col grow gap-1">
              <span class="t-body truncate">{{ v.title }}</span>
              <span class="t-tiny">{{ relDays(v.publishAt) }} · 播放 {{ num(v.metrics.playCount) }}</span>
            </span>
            <span class="row gap-2">
              <span v-for="m in mettersOf(v.awemeId)" :key="m.key" class="tag" :class="LEVEL_TAG[m.level]" :title="m.label">
                {{ m.display }}
              </span>
              <Icon name="chevron" :size="14" class="chev-muted" />
            </span>
          </button>
        </div>
      </Panel>
    </div>

    <VideoDrawer :video-id="drawerId" @close="drawerId = null" />
  </div>
</template>

<style scoped>
.dash {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.row-1 {
  display: grid;
  grid-template-columns: 1.6fr 1fr;
  gap: 16px;
}

.account-card {
  overflow: hidden;
}

.account {
  display: flex;
  align-items: flex-start;
  gap: 18px;
  padding: 22px;
  background: radial-gradient(120% 140% at 0% 0%, #f4f7ff 0%, #ffffff 55%);
}

.avatar {
  width: 54px;
  height: 54px;
  border-radius: 16px;
  background: linear-gradient(145deg, #3457d5, #6f8bf0);
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 22px;
  flex: none;
  overflow: hidden;
}

.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.name {
  font-size: 18px;
  letter-spacing: -0.01em;
}

.sign {
  max-width: 92%;
}

.stats {
  display: flex;
  gap: 26px;
  margin-top: 8px;
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.stat-num {
  font-size: 21px;
  line-height: 1.2;
}

.weight-body {
  display: flex;
  align-items: center;
  gap: 18px;
}

.grade {
  font-size: 30px;
  line-height: 1;
  color: var(--accent-ink);
}

.weight-sum {
  font-size: 12.5px;
  line-height: 1.65;
}

.row-kpi {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 16px;
}

.kpi {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.kpi-num {
  font-size: 26px;
  line-height: 1.35;
}

.kpi-hint {
  letter-spacing: 0;
}

.row-2 {
  display: grid;
  grid-template-columns: 1.15fr 1fr;
  gap: 16px;
  align-items: start;
}

.advice {
  display: flex;
  flex-direction: column;
}

.advice-item {
  border-bottom: 1px solid var(--line);
}

.advice-item:last-child {
  border-bottom: none;
}

.advice-head {
  width: 100%;
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 12px 0;
  text-align: left;
  transition: background 0.16s var(--ease);
  border-radius: 8px;
}

.advice-head:hover {
  background: var(--surface-2);
}

.idx {
  font-size: 10.5px;
  color: var(--muted);
  padding-top: 3px;
  letter-spacing: 0.06em;
}

.advice-title {
  font-size: 13.5px;
  color: var(--ink);
  line-height: 1.55;
}

.chev {
  color: var(--muted);
  margin-top: 4px;
  transition: transform 0.2s var(--ease);
}

.advice-item.open .chev {
  transform: rotate(90deg);
}

.advice-how {
  padding: 0 0 14px 32px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.advice-how p {
  line-height: 1.7;
}

.how-foot {
  align-items: center;
}

.diag-box {
  padding: 14px;
  border-radius: var(--radius);
  background: var(--surface-2);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.diag-head {
  font-size: 14px;
  line-height: 1.55;
}

.diag-cause {
  line-height: 1.68;
}

.row-3 {
  display: grid;
  grid-template-columns: 1.05fr 1fr;
  gap: 16px;
}

.trend-foot {
  margin-top: 6px;
}

.recent {
  display: flex;
  flex-direction: column;
}

.recent-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
  text-align: left;
  transition: color 0.16s var(--ease);
}

.recent-row:last-child {
  border-bottom: none;
}

.recent-row:hover .t-body {
  color: var(--accent-ink);
}

.chev-muted {
  color: var(--muted);
}

@media (max-width: 1180px) {
  .row-1,
  .row-2,
  .row-3 {
    grid-template-columns: 1fr;
  }
  .row-kpi {
    grid-template-columns: 1fr 1fr;
  }
}
</style>
