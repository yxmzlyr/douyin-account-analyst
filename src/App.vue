<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from './components/Icon.vue'
import { api } from './api'
import { addProfile, appState, bootstrap, login, notify, refresh, refreshMeta, runSync, switchProfile } from './composables/useApp'
import { SKIN_GROUPS, applySkinDom, isSkin, setSkin, skin, skinBase } from './state/skin'

const route = useRoute()
const router = useRouter()

/**
 * 导航只有这一份。浅色概览用横向排列，深色复盘台用窄栏纵向排列，
 * 顺序、名称、图标完全一致——换页面不该让用户重新找位置。
 */
const NAV = [
  { path: '/', label: '概览', icon: 'dashboard' },
  { path: '/videos', label: '作品', icon: 'video' },
  { path: '/curves', label: '曲线', icon: 'curve' },
  { path: '/diagnose', label: '诊断', icon: 'pulse' },
  { path: '/score', label: '评分', icon: 'score' },
  { path: '/weight', label: '权重', icon: 'weight' },
  { path: '/positioning', label: '定位', icon: 'target' },
  { path: '/compliance', label: '合规', icon: 'shield' },
  { path: '/knowledge', label: '知识', icon: 'book' },
  { path: '/connect', label: '数据源', icon: 'plug' },
  { path: '/settings', label: '设置', icon: 'sliders' }
]
const isBento = computed(() => skinBase(skin.value) === 'bento')

/** 便当花园的顶栏常驻：概览 / 作品 / 曲线 / 诊断 / 评分，其余进「更多」 */
const TOP_NAV = computed(() =>
  NAV.filter((item) => ['/', '/videos', '/curves', '/diagnose', '/score'].includes(item.path))
)
const MORE_NAV = computed(() => NAV.filter((item) => !TOP_NAV.value.includes(item)))

const isDemo = computed(() => appState.bundle?.isDemo ?? false)

const isDesk = computed(() => route.name === 'videos')
const isBentoDashboard = computed(() => isBento.value && route.name === 'dashboard')
const title = computed(() => (route.meta.title as string) ?? '概览')
const desc = computed(() => (route.meta.desc as string) ?? '')

const update = ref<{ status: string; message: string; percent?: number } | null>(null)
const menuOpen = ref(false)
const moreNavOpen = ref(false)

const profiles = computed(() => appState.meta?.profiles ?? [])
const currentProfile = computed(
  () => profiles.value.find((p) => p.id === appState.meta?.activeProfileId) ?? profiles.value[0] ?? null
)

function initial(name: string | undefined): string {
  return (name ?? '账').trim().slice(0, 1) || '账'
}

function closeMenu(): void {
  menuOpen.value = false
  moreNavOpen.value = false
}

async function pickProfile(id: string): Promise<void> {
  closeMenu()
  await switchProfile(id)
}

async function newProfile(): Promise<void> {
  closeMenu()
  await addProfile()
}

const showUpdate = computed(() => {
  const s = update.value?.status
  return s === 'available' || s === 'downloading' || s === 'downloaded' || s === 'error'
})

function fmtTime(ts: number | undefined): string {
  if (!ts) return '尚未同步'
  const d = new Date(ts)
  const diff = Date.now() - ts
  if (diff < 60_000) return '刚刚同步'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前同步`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前同步`
  return `${d.getMonth() + 1}月${d.getDate()}日同步`
}

const lastSync = computed(() => appState.bundle?.profile?.lastSyncAt || appState.meta?.settings.lastSyncAt || 0)

async function doSync(): Promise<void> {
  if (!appState.meta?.loggedIn) {
    const ok = await login()
    if (!ok) return
  }
  await runSync()
}

async function doUpdateCheck(): Promise<void> {
  const res = await api.checkUpdate()
  update.value = res
  // 走统一的 notify：停留时长按字数算，不再各处写死 2800ms
  notify(res.message)
}

function onSkinChange(event: Event): void {
  const value = (event.target as HTMLSelectElement).value
  if (isSkin(value)) setSkin(value)
}
/* ---------- 自绘标题栏 ---------- */
const maximized = ref(false)
let offWindowMax: (() => void) | null = null

function winMinimize(): void {
  void api.windowMinimize()
}

function winToggleMax(): void {
  void api.windowToggleMax().then((r) => {
    if (r) maximized.value = Boolean(r.maximized)
  })
}

function winClose(): void {
  void api.windowClose()
}

/** 双击标题栏空白处切换最大化；落在按钮、链接、账号菜单上时不响应 */
function onBarDblClick(e: MouseEvent): void {
  const el = e.target as HTMLElement | null
  if (el?.closest('button, a, input, textarea, select, .account-wrap')) return
  winToggleMax()
}

/* 首帧之前就应用完整皮肤，避免先画出默认配色再切换。 */
applySkinDom(skin.value)

onMounted(async () => {
  api.onNav?.((path) => router.push(path))
  api.onAppChanged?.(async () => {
    await refresh()
    await refreshMeta()
  })
  api.onUpdateStatus?.((p) => {
    update.value = p
    if (p.status === 'downloaded') {
      appState.toast = p.message
      appState.toastKey += 1
    }
  })
  offWindowMax = api.onWindowMax?.((v) => (maximized.value = Boolean(v))) ?? null
  void api.windowIsMax().then((v) => (maximized.value = Boolean(v))).catch(() => {})
  await bootstrap()
  update.value = appState.meta?.update ?? null
  document.addEventListener('click', closeMenu)
})

onBeforeUnmount(() => {
  offWindowMax?.()
})
</script>

<template>
  <div class="app" data-layout="desk" :data-skin="skinBase(skin)">
    <!-- 窄导航栏：全站一致，顺序与名称不随页面变化 -->
    <aside class="rail">
      <RouterLink to="/" class="rail-brand" title="账号分析工作台">
        <svg width="22" height="22" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect width="32" height="32" rx="6" fill="var(--surface-3)" />
          <path d="M5.4 5.9h21.2L18.1 17.9v3.2h-4.2v-3.2L5.4 5.9Z" fill="var(--ink)" />
          <rect x="13.9" y="21.1" width="4.2" height="5.4" rx="1.4" fill="var(--accent)" />
        </svg>
        <span class="bn">账号分析</span>
      </RouterLink>
      <nav class="rail-nav" aria-label="主导航">
        <RouterLink
          v-for="item in NAV"
          :key="item.path"
          :to="item.path"
          class="rail-item"
          :class="{ active: item.path === '/' ? route.path === '/' : route.path.startsWith(item.path) }"
          :title="item.label"
          :aria-label="item.label"
        >
          <Icon :name="item.icon" :size="17" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>
      <div class="rail-foot">
        <span
          class="rail-avatar"
          :class="{ off: !currentProfile?.loggedIn }"
          :title="currentProfile?.name ?? '未连接账号'"
        >
          <img v-if="currentProfile?.avatar" :src="currentProfile.avatar" alt="" />
          <span v-else>{{ initial(currentProfile?.name) }}</span>
        </span>
      </div>
    </aside>

    <div class="main">
      <!-- 状态栏：每页都显示当前页名，右侧是账号、同步时间与同步按钮 -->
      <header class="deskbar" @dblclick="onBarDblClick">
        <div class="desk-crumb">
          <span class="crumb-page">{{ title }}</span>
          <span v-if="desc" class="crumb-desc">{{ desc }}</span>
        </div>
        <RouterLink to="/" class="desk-brand" title="账号分析工作台">
          <svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true">
            <rect width="32" height="32" rx="7" fill="var(--accent)" />
            <path d="M5.4 5.9h21.2L18.1 17.9v3.2h-4.2v-3.2L5.4 5.9Z" fill="var(--accent-ink)" />
            <rect x="13.9" y="21.1" width="4.2" height="5.4" rx="1.4" fill="var(--accent-ink)" />
          </svg>
          <span>账号分析</span>
          <span v-if="isBento" class="bento-ver">BENTO</span>
        </RouterLink>
        <nav v-if="isBento" class="top-nav" aria-label="主导航">
          <RouterLink
            v-for="item in TOP_NAV"
            :key="item.path"
            :to="item.path"
            :class="{ active: item.path === '/' ? route.path === '/' : route.path.startsWith(item.path) }"
            :title="item.label"
          >
            <Icon :name="item.icon" :size="14" />
            <span>{{ item.label }}</span>
          </RouterLink>
          <div class="top-more-wrap" @click.stop>
            <button class="top-more" :aria-expanded="moreNavOpen" @click="moreNavOpen = !moreNavOpen">
              更多 <Icon name="chevron" :size="12" />
            </button>
            <Transition name="menu">
              <div v-if="moreNavOpen" class="top-more-menu">
                <RouterLink
                  v-for="item in MORE_NAV"
                  :key="item.path"
                  :to="item.path"
                  @click="moreNavOpen = false"
                >
                  <Icon :name="item.icon" :size="14" />
                  {{ item.label }}
                </RouterLink>
              </div>
            </Transition>
          </div>
        </nav>
        <div class="desk-actions">
          <label class="skin-control" title="切换界面皮肤">
            <Icon name="sliders" :size="13" />
            <select aria-label="界面皮肤" :value="skin" @change="onSkinChange">
              <optgroup v-for="group in SKIN_GROUPS" :key="group.label" :label="group.label">
                <option v-for="option in group.items" :key="option.id" :value="option.id">{{ option.label }}</option>
              </optgroup>
            </select>
          </label>
          <RouterLink v-if="isDemo" to="/connect" class="demo-chip" title="连接账号后自动切换为真实数据">
            演示数据
          </RouterLink>

          <div class="account-wrap">
            <button class="account-pill" :class="{ busy: appState.switching || appState.adding }" @click.stop="menuOpen = !menuOpen">
              <span class="pill-avatar">
                <img v-if="currentProfile?.avatar" :src="currentProfile.avatar" alt="" />
                <template v-else>{{ initial(currentProfile?.name) }}</template>
              </span>
              <span class="pill-name truncate">{{ currentProfile?.name ?? '未连接账号' }}</span>
              <span class="pill-dot" :class="{ on: currentProfile?.loggedIn }" />
              <Icon name="chevron" :size="12" class="pill-chev" />
            </button>

            <Transition name="menu">
              <div v-if="menuOpen" class="account-menu" @click.stop>
                <p class="menu-title">切换账号</p>
                <button
                  v-for="p in profiles"
                  :key="p.id"
                  class="menu-item"
                  :class="{ active: p.id === currentProfile?.id }"
                  @click="pickProfile(p.id)"
                >
                  <span class="menu-avatar" :class="{ off: !p.loggedIn }">
                    <img v-if="p.avatar" :src="p.avatar" alt="" />
                    <template v-else>{{ initial(p.name) }}</template>
                  </span>
                  <span class="col grow gap-1">
                    <span class="t-body truncate">{{ p.name }}</span>
                    <span class="t-tiny">{{ p.videoCount }} 条作品 · {{ p.loggedIn ? '已登录' : '未登录' }}</span>
                  </span>
                  <Icon v-if="p.id === currentProfile?.id" name="check" :size="14" class="menu-check" />
                </button>
                <div class="menu-foot">
                  <button class="btn btn-sm" :disabled="appState.adding" @click="newProfile">
                    <Icon name="plus" :size="13" />
                    {{ appState.adding ? '等待扫码…' : '添加账号' }}
                  </button>
                  <RouterLink to="/connect" class="btn btn-sm btn-ghost" @click="closeMenu">管理</RouterLink>
                </div>
              </div>
            </Transition>
          </div>

          <span class="sync-time">{{ fmtTime(lastSync) }}</span>
          <button class="btn btn-sm sync-btn" :disabled="appState.syncing" @click="doSync">
            <Icon name="sync" :size="13" :class="{ spin: appState.syncing }" />
            {{ appState.syncing ? '同步中' : '同步数据' }}
          </button>

          <!-- 窗口按钮自绘：原生边框已去掉，这里接管最小化 / 最大化 / 关闭 -->
          <div class="win-ctrls">
            <button class="win-btn" type="button" title="最小化" aria-label="最小化" @click="winMinimize">
              <Icon name="minimize" :size="11" />
            </button>
            <button
              class="win-btn"
              type="button"
              :title="maximized ? '还原' : '最大化'"
              :aria-label="maximized ? '还原' : '最大化'"
              @click="winToggleMax"
            >
              <Icon :name="maximized ? 'restore' : 'maximize'" :size="11" />
            </button>
            <button class="win-btn close" type="button" title="关闭" aria-label="关闭" @click="winClose">
              <Icon name="close" :size="12" />
            </button>
          </div>
        </div>
      </header>

      <div v-if="appState.syncing && appState.syncStage" class="sync-strip">
        <span class="dot" />
        {{ appState.syncStage }}
      </div>

      <div v-if="update && showUpdate" class="update-strip" :class="update.status">
        <Icon :name="update.status === 'error' ? 'alert' : update.status === 'downloaded' ? 'check' : 'spark'" :size="13" />
        <span class="grow">{{ update.message }}</span>
        <button v-if="update.status === 'downloaded'" class="btn btn-sm" @click="api.installUpdate()">重启并安装</button>
        <button v-else-if="update.status !== 'checking'" class="btn btn-sm btn-ghost" @click="doUpdateCheck">检查更新</button>
      </div>

      <main class="content" :class="[isDesk ? 'content-fixed' : 'content-flow', { 'content-bento': isBentoDashboard }]">
        <div v-if="appState.loading" class="loading">
          <div class="skeleton" style="height: 96px; border-radius: 8px" />
          <div class="skeleton" style="height: 220px; border-radius: 8px" />
        </div>
        <div v-else-if="appState.error" class="fatal">
          <p class="t-section">数据读取失败</p>
          <p class="t-sub">{{ appState.error }}</p>
          <p class="t-tiny">可尝试重启软件；若仍失败，请查看日志：{{ appState.meta?.logPath }}</p>
          <button class="btn btn-sm" style="margin-top: 12px" @click="refresh()">重新读取</button>
        </div>
        <RouterView v-else v-slot="{ Component }">
          <Transition name="page" mode="out-in">
            <component :is="Component" />
          </Transition>
        </RouterView>
      </main>
    </div>

    <Transition name="toast">
      <div v-if="appState.toast" :key="appState.toastKey" class="toast">
        {{ appState.toast }}
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

/* 复盘台：整窗固定，滚动交给左右两栏自己 */
.app[data-layout='desk'] {
  flex-direction: row;
  height: 100vh;
  overflow: hidden;
}

.main {
  flex: 1;
  min-width: 0;
  /* 列方向 flex 子项默认 min-height:auto 会被内容撑高，.content-flow 就失去滚动空间；
     必须显式归零，滚动才交给内容区自己 */
  min-height: 0;
  display: flex;
  flex-direction: column;
}

/* ---------- 深色：窄导航栏 ---------- */
.rail {
  width: 236px;
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  padding: 14px 12px 14px;
  background: var(--surface-3);
  border-right: 0;
  /* 无边框窗口：侧栏空白处也能拖动窗口，链接与按钮区域内恢复可点击 */
  -webkit-app-region: drag;
}

.rail-brand,
.rail-nav,
.rail-foot {
  -webkit-app-region: no-drag;
}

.rail-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  margin: 0 6px 18px;
  padding: 4px 0;
}

.rail-brand .bn {
  font-family: var(--font-serif);
  font-size: 15px;
  color: var(--ink);
  letter-spacing: 0.01em;
}

.rail-foot {
  margin-top: auto;
  padding-top: 10px;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
}

.rail-nav {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
  /* 条目变多以后，窗口高度不够时导航自己滚，不能把底部的主题键挤出屏幕 */
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
}

.rail-nav::-webkit-scrollbar {
  display: none;
}

.rail-item {
  flex: none;
}

.rail-item {
  position: relative;
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  height: 40px;
  padding: 0 12px;
  border-radius: var(--radius);
  font-size: 13.5px;
  color: var(--ink-2);
  transition: color 0.16s var(--ease), background 0.16s var(--ease);
}

.rail-item:hover {
  color: var(--ink);
  background: var(--surface);
}

/* 当前所在板块：暖色底 + 左侧竖条 + 加粗，一眼能看出点在哪 */
.rail-item.active {
  color: var(--ink);
  background: var(--accent-soft);
  font-weight: 600;
  box-shadow: none;
}

.rail-item.active :deep(svg) {
  color: var(--on-accent-soft);
}

.rail-item.active::before {
  position: absolute;
  left: 0;
  top: 50%;
  width: 3px;
  height: 18px;
  border-radius: 2px;
  background: var(--accent);
  transform: translateY(-50%);
  content: '';
}

.rail-foot {
  margin-top: auto;
  padding-top: 10px;
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

/* 账号头像圆框：有头像图就显示图，没有就退回名字首字 */
.rail-avatar {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  flex: none;
  overflow: hidden;
  border-radius: 50%;
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-2);
  background: var(--surface);
  border: 1px solid var(--line-strong);
  box-shadow: 0 0 0 2px var(--surface-3);
}

.rail-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.rail-avatar.off {
  opacity: 0.55;
}

/* ---------- 深色：顶部状态栏 ---------- */
.deskbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 44px;
  padding: 0 12px 0 16px;
  flex: none;
  border-bottom: 1px solid var(--line);
  background: var(--bg);
  /* 整条状态栏就是标题栏，空白处可拖动窗口 */
  -webkit-app-region: drag;
}

.desk-actions > * {
  -webkit-app-region: no-drag;
}

/* 窗口按钮：贴右边，与系统习惯一致；关闭键悬停变红 */
.win-ctrls {
  display: flex;
  align-items: center;
  gap: 1px;
  margin-left: 2px;
  padding-left: 10px;
  border-left: 1px solid var(--line);
}

.win-btn {
  display: grid;
  place-items: center;
  width: 30px;
  height: 26px;
  border-radius: var(--radius-sm);
  color: var(--sub);
  transition: background 0.14s var(--ease), color 0.14s var(--ease);
}

.win-btn:hover {
  background: var(--surface-3);
  color: var(--ink);
}

.win-btn.close:hover {
  background: #c42b1c;
  color: #fff;
}

.desk-crumb {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.crumb-page {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
}

.crumb-desc {
  font-size: 11.5px;
  color: var(--muted);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.desk-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.skin-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--line);
  border-radius: var(--radius);
  background: var(--surface);
  color: var(--sub);
  -webkit-app-region: no-drag;
}

.skin-control select {
  max-width: 96px;
  padding: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink-2);
  font-size: 11px;
  cursor: pointer;
}

.desk-brand,
.top-nav {
  display: none;
}

.top-more-wrap {
  position: relative;
}

.top-more {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  color: var(--sub);
  font-size: 12px;
  white-space: nowrap;
}

.top-more:hover,
.top-more[aria-expanded='true'] {
  background: var(--surface-2);
  color: var(--ink);
}

.top-more-menu {
  position: absolute;
  top: 39px;
  right: 0;
  z-index: 45;
  width: 184px;
  padding: 5px;
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: var(--shadow-3);
}

.top-more-menu a {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 34px;
  padding: 0 9px;
  border-radius: var(--radius-sm);
  color: var(--sub);
  font-size: 12px;
}

.top-more-menu a:hover,
.top-more-menu a.router-link-active {
  background: var(--accent-soft);
  color: var(--on-accent-soft);
}

.desk-account {
  font-size: 12px;
  color: var(--sub);
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- 内容区 ---------- */
.content {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.content-flow {
  display: block;
  overflow-y: auto;
  padding: 20px 24px 56px;
}

.content-flow > * {
  max-width: 1180px;
  margin: 0 auto;
  width: 100%;
}

.content-fixed {
  overflow: hidden;
}

.loading {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 8px 0;
}

.fatal {
  padding: 24px 0;
}

.sync-strip,
.update-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 32px;
  font-size: 12px;
  border-bottom: 1px solid var(--line);
  background: var(--accent-soft);
  color: var(--on-accent-soft);
  flex: none;
}

.update-strip.error {
  background: var(--bad-soft);
  color: var(--bad);
}

.sync-strip .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}

/* ---------- 账号切换 ---------- */
.account-wrap {
  position: relative;
}

.account-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 9px 0 3px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--surface);
  max-width: 180px;
  transition: border-color 0.18s var(--ease);
}

.account-pill:hover {
  border-color: var(--line-strong);
}

.pill-avatar {
  display: grid;
  place-items: center;
  width: 23px;
  height: 23px;
  flex: none;
  overflow: hidden;
  border-radius: 50%;
  font-size: 10.5px;
  color: var(--ink-2);
  background: var(--surface-3);
}

.pill-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pill-name {
  font-size: 12.5px;
  color: var(--ink);
}

.pill-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--muted);
}

.pill-dot.on {
  background: var(--good);
}

.pill-chev {
  color: var(--muted);
  transform: rotate(90deg);
}

.account-menu {
  position: absolute;
  top: 38px;
  right: 0;
  width: 262px;
  padding: 6px;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius-lg);
  box-shadow: var(--shadow-3);
  z-index: 40;
}

.menu-title {
  padding: 6px 8px 8px;
  font-size: 11.5px;
  color: var(--muted);
}

.menu-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  text-align: left;
  transition: background 0.16s var(--ease);
}

.menu-item:hover {
  background: var(--surface-3);
}

.menu-avatar {
  display: grid;
  place-items: center;
  width: 26px;
  height: 26px;
  flex: none;
  overflow: hidden;
  border-radius: 50%;
  font-size: 11px;
  background: var(--accent-soft);
  color: var(--on-accent-soft);
}

.menu-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.menu-avatar.off {
  background: var(--surface-3);
  color: var(--muted);
}

.menu-check {
  color: var(--accent);
}

.menu-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 4px 2px;
  border-top: 1px solid var(--line);
  margin-top: 4px;
}

/* ---------- 过渡与反馈 ---------- */
.menu-enter-active,
.menu-leave-active {
  transition: opacity 0.14s var(--ease), transform 0.14s var(--ease);
}

.menu-enter-from,
.menu-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.toast {
  position: fixed;
  left: 50%;
  bottom: 28px;
  transform: translateX(-50%);
  padding: 9px 16px;
  border-radius: var(--radius);
  background: var(--ink);
  color: var(--bg);
  font-size: 12.5px;
  z-index: 90;
  box-shadow: var(--shadow-2);
  /**
   * 读图被拒时的提示会写清"缺哪个刻度、怎么重截"，长到 80–100 字。
   * 不限宽会横向拉满整个窗口，一行长句扫不动；限宽换行后读起来是几行字。
   */
  max-width: min(520px, calc(100vw - 48px));
  line-height: 1.6;
  text-align: left;
  white-space: normal;
  word-break: break-word;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s var(--ease), transform 0.2s var(--ease);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 6px);
}

.page-enter-active,
.page-leave-active {
  transition: opacity 0.16s var(--ease);
}

.page-enter-from,
.page-leave-to {
  opacity: 0;
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* ═══════════════════════════════════════════════════════════════
   便当花园皮肤（data-skin="bento"）：无侧栏、顶栏圆角胶囊、点阵底
   颜色全部来自 styles/bento.css 的 --be-* 变量，6 种配色自动跟随。
   ═══════════════════════════════════════════════════════════════ */
.app[data-skin='bento'] {
  flex-direction: column;
  background-color: var(--bg);
  background-image: radial-gradient(var(--be-dot) 1px, transparent 1.3px);
  background-size: 22px 22px;
}

.app[data-skin='bento'] .rail {
  display: none;
}

.app[data-skin='bento'] .deskbar {
  position: relative;
  z-index: 30;
  height: 66px;
  padding: 0 28px;
  gap: 14px;
  background: transparent;
  border-bottom: 0;
}

.app[data-skin='bento'] .desk-crumb {
  display: none;
}

.app[data-skin='bento'] .desk-brand {
  display: flex;
  align-items: center;
  gap: 9px;
  flex: none;
  color: var(--ink);
  font-size: 14px;
  font-weight: 800;
  letter-spacing: -0.01em;
  white-space: nowrap;
  -webkit-app-region: no-drag;
}

.app[data-skin='bento'] .desk-brand svg rect {
  fill: var(--be-strong);
}

.app[data-skin='bento'] .desk-brand svg path {
  fill: var(--be-mark-fg);
}

.bento-ver {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 7px;
  border-radius: 99px;
  border: 1px solid var(--be-border-strong);
  color: var(--be-muted);
  font-size: 8.5px;
  font-weight: 800;
  letter-spacing: 0.1em;
}

.app[data-skin='bento'] .top-nav {
  display: flex;
  align-items: center;
  gap: 2px;
  margin-left: 10px;
  padding: 4px;
  border-radius: 99px;
  background: var(--be-nav-bg);
  border: 1px solid var(--be-nav-border);
  flex: 0 1 auto;
  min-width: 0;
  /* 不能设 overflow:auto：「更多」的下拉菜单是定位在导航条里的子元素，会被裁掉看不见 */
  overflow: visible;
  -webkit-app-region: no-drag;
}

.app[data-skin='bento'] .top-nav::-webkit-scrollbar {
  display: none;
}

.app[data-skin='bento'] .top-nav > a {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 31px;
  padding: 0 15px;
  border-radius: 99px;
  font-size: 12px;
  font-weight: 500;
  color: var(--be-nav-fg);
  white-space: nowrap;
  transition: background 0.18s var(--ease), color 0.18s var(--ease);
}

.app[data-skin='bento'] .top-nav > a :deep(svg) {
  display: none;
}

.app[data-skin='bento'] .top-nav > a:hover {
  color: var(--ink);
  background: var(--be-hover);
}

.app[data-skin='bento'] .top-nav > a.active {
  color: var(--be-on-strong);
  background: var(--be-strong);
  font-weight: 600;
}

.app[data-skin='bento'] .top-more {
  height: 31px;
  padding: 0 13px;
  border-radius: 99px;
  color: var(--be-nav-fg);
  font-size: 12px;
}

.app[data-skin='bento'] .top-more:hover,
.app[data-skin='bento'] .top-more[aria-expanded='true'] {
  background: var(--be-hover);
  color: var(--ink);
}

.app[data-skin='bento'] .top-more :deep(svg) {
  display: none;
}

.app[data-skin='bento'] .top-more-menu {
  top: 40px;
  border-radius: var(--radius-lg);
  border-color: var(--be-border);
  background: var(--be-paper);
  box-shadow: var(--shadow-3);
}

.app[data-skin='bento'] .top-more-menu a {
  border-radius: 99px;
  color: var(--be-nav-fg);
}

.app[data-skin='bento'] .top-more-menu a:hover,
.app[data-skin='bento'] .top-more-menu a.router-link-active {
  background: var(--be-hover);
  color: var(--ink);
}

.app[data-skin='bento'] .desk-actions {
  margin-left: auto;
  flex: none;
  gap: 8px;
}

.app[data-skin='bento'] .sync-time {
  display: none;
}

.app[data-skin='bento'] .skin-control {
  height: 32px;
  padding: 0 10px;
  gap: 5px;
  border-radius: 99px;
  border-color: var(--be-border);
  background: var(--be-paper);
  color: var(--sub);
}

.app[data-skin='bento'] .skin-control select {
  max-width: 126px;
  font-weight: 500;
  color: var(--ink-2);
}

.app[data-skin='bento'] .demo-chip {
  border-radius: 99px;
  background: var(--be-paper);
  color: var(--sub);
}

.app[data-skin='bento'] .account-pill {
  height: 32px;
  padding: 0 12px 0 4px;
  border-radius: 99px;
  border-color: var(--be-border);
  background: var(--be-paper);
}

.app[data-skin='bento'] .pill-avatar {
  width: 24px;
  height: 24px;
  background: var(--be-coral);
  color: var(--be-tile-ink);
}

.app[data-skin='bento'] .pill-name {
  font-weight: 600;
}

.app[data-skin='bento'] .account-menu {
  border-radius: var(--radius-lg);
  border-color: var(--be-border);
  background: var(--be-paper);
}

.app[data-skin='bento'] .menu-item {
  border-radius: 14px;
}

.app[data-skin='bento'] .btn {
  height: 32px;
  border-radius: 99px;
}

.app[data-skin='bento'] .desk-actions .btn:not(.btn-primary) {
  background: var(--be-paper);
  border-color: var(--be-border);
}

.app[data-skin='bento'] .btn-primary {
  background: var(--be-strong);
  border-color: var(--be-strong);
  color: var(--be-on-strong);
}

.app[data-skin='bento'] .win-ctrls {
  border-left-color: var(--be-border);
}

.app[data-skin='bento'] .win-btn {
  border-radius: 99px;
}

.app[data-skin='bento'] .win-btn:hover {
  background: var(--be-hover);
  color: var(--ink);
}

.app[data-skin='bento'] .content-flow {
  padding: 2px 0 30px;
}

.app[data-skin='bento'] .content-flow > * {
  max-width: 1272px;
  padding-left: 24px;
  padding-right: 24px;
}

.app[data-skin='bento'] .content-flow:not(.content-bento) {
  padding: 10px 24px 38px;
}

.app[data-skin='bento'] .content-flow:not(.content-bento) > * {
  max-width: 1224px;
  padding-left: 0;
  padding-right: 0;
}

</style>
