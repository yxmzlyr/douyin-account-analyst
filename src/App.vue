<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from './components/Icon.vue'
import { api } from './api'
import { addProfile, appState, bootstrap, login, notify, refresh, refreshMeta, runSync, switchProfile } from './composables/useApp'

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
  { path: '/weight', label: '权重', icon: 'weight' },
  { path: '/positioning', label: '定位', icon: 'target' },
  { path: '/compliance', label: '合规', icon: 'shield' },
  { path: '/knowledge', label: '知识', icon: 'book' },
  { path: '/connect', label: '数据源', icon: 'plug' },
  { path: '/settings', label: '设置', icon: 'sliders' }
]

const isDemo = computed(() => appState.bundle?.isDemo ?? false)

/**
 * 主题：全站只有一个外壳，深浅两套 token 在 tokens.css 里各写一份，
 * 组件一律用变量取色，所以切换只需要改根节点的 data-theme。
 * 默认深色（复盘工作台是主场景），浅色是白天快速浏览用的第二形态。
 */
const THEME_KEY = 'aa.theme'
type Theme = 'dark' | 'light'

function readTheme(): Theme {
  return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'
}

const theme = ref<Theme>(readTheme())
const isDark = computed(() => theme.value === 'dark')
const isDesk = computed(() => route.name === 'videos')
const title = computed(() => (route.meta.title as string) ?? '概览')
const desc = computed(() => (route.meta.desc as string) ?? '')

const update = ref<{ status: string; message: string; percent?: number } | null>(null)
const menuOpen = ref(false)

const profiles = computed(() => appState.meta?.profiles ?? [])
const currentProfile = computed(
  () => profiles.value.find((p) => p.id === appState.meta?.activeProfileId) ?? profiles.value[0] ?? null
)

function initial(name: string | undefined): string {
  return (name ?? '账').trim().slice(0, 1) || '账'
}

function closeMenu(): void {
  menuOpen.value = false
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

/**
 * 主题写在 <html> 上，token 层统一覆盖，组件代码不感知明暗。
 * 同时把窗口底色一起换掉：否则拖动窗口边缘时会先露出另一套主题的颜色。
 */
function applyTheme(): void {
  document.documentElement.dataset.theme = theme.value
  void api.setWindowBg(theme.value === 'dark' ? '#17181a' : '#f6f4ef')
}

/**
 * 切主题时给全站 240ms 的颜色过渡，避免炭灰直接闪成暖白。
 * 过渡类只在切换瞬间挂上，常驻会让滚动和悬停都变钝。
 */
let themeTimer = 0
function setTheme(next: Theme): void {
  if (next === theme.value) return
  const root = document.documentElement
  root.classList.add('theme-switching')
  window.clearTimeout(themeTimer)
  themeTimer = window.setTimeout(() => root.classList.remove('theme-switching'), 240)
  theme.value = next
  localStorage.setItem(THEME_KEY, next)
  applyTheme()
}

function toggleTheme(): void {
  setTheme(isDark.value ? 'light' : 'dark')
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

/* 首帧之前就把主题定下来，避免先画深色再跳浅色 */
applyTheme()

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
  window.clearTimeout(themeTimer)
  offWindowMax?.()
})
</script>

<template>
  <div class="app" data-layout="desk">
    <!-- 窄导航栏：全站一致，顺序与名称不随页面变化 -->
    <aside class="rail">
      <RouterLink to="/" class="rail-brand" title="账号分析工作台">
        <svg width="22" height="22" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect width="32" height="32" rx="6" fill="var(--surface-3)" />
          <path d="M5.4 5.9h21.2L18.1 17.9v3.2h-4.2v-3.2L5.4 5.9Z" fill="var(--ink)" />
          <rect x="13.9" y="21.1" width="4.2" height="5.4" rx="1.4" fill="var(--accent)" />
        </svg>
      </RouterLink>
      <nav class="rail-nav" aria-label="主导航">
        <RouterLink
          v-for="item in NAV"
          :key="item.path"
          :to="item.path"
          class="rail-item"
          :class="{ active: item.path === '/' ? route.path === '/' : route.path.startsWith(item.path) }"
          :title="item.label"
        >
          <Icon :name="item.icon" :size="17" />
          <span>{{ item.label }}</span>
        </RouterLink>
      </nav>
      <div class="rail-foot">
        <!-- 主体色切换：两档并列，当前档位高亮，不做成滑块省得猜 -->
        <div class="theme-switch" role="group" aria-label="主题切换">
          <button
            class="theme-opt"
            :class="{ on: !isDark }"
            type="button"
            title="浅色主题"
            aria-label="浅色主题"
            :aria-pressed="!isDark"
            @click="setTheme('light')"
          >
            <Icon name="sun" :size="13" />
          </button>
          <button
            class="theme-opt"
            :class="{ on: isDark }"
            type="button"
            title="深色主题"
            aria-label="深色主题"
            :aria-pressed="isDark"
            @click="setTheme('dark')"
          >
            <Icon name="moon" :size="13" />
          </button>
        </div>
        <span class="rail-avatar" :title="currentProfile?.name ?? '未连接账号'">{{ initial(currentProfile?.name) }}</span>
      </div>
    </aside>

    <div class="main">
      <!-- 状态栏：每页都显示当前页名，右侧是账号、同步时间与同步按钮 -->
      <header class="deskbar" @dblclick="onBarDblClick">
        <div class="desk-crumb">
          <span class="crumb-page">{{ title }}</span>
          <span v-if="desc" class="crumb-desc">{{ desc }}</span>
        </div>
        <div class="desk-actions">
          <RouterLink v-if="isDemo" to="/connect" class="demo-chip" title="连接账号后自动切换为真实数据">
            演示数据
          </RouterLink>

          <div class="account-wrap">
            <button class="account-pill" :class="{ busy: appState.switching || appState.adding }" @click.stop="menuOpen = !menuOpen">
              <span class="pill-avatar">{{ initial(currentProfile?.name) }}</span>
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
                  <span class="menu-avatar" :class="{ off: !p.loggedIn }">{{ initial(p.name) }}</span>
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
          <button class="btn btn-sm" :disabled="appState.syncing" @click="doSync">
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

      <main class="content" :class="isDesk ? 'content-fixed' : 'content-flow'">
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
  display: flex;
  flex-direction: column;
}

/* ---------- 深色：窄导航栏 ---------- */
.rail {
  width: 72px;
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 0 14px;
  background: var(--surface);
  border-right: 1px solid var(--line);
  /* 无边框窗口：侧栏空白处也能拖动窗口，链接与按钮区域内恢复可点击 */
  -webkit-app-region: drag;
}

.rail-brand,
.rail-nav,
.rail-foot {
  -webkit-app-region: no-drag;
}

.rail-brand {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  margin-bottom: 14px;
}

.rail-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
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
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 8px 0 7px;
  font-size: 10.5px;
  color: var(--muted);
  transition: color 0.16s var(--ease), background 0.16s var(--ease);
}

.rail-item:hover {
  color: var(--ink-2);
  background: var(--surface-2);
}

.rail-item.active {
  color: var(--accent);
  background: var(--accent-soft);
}

.rail-item.active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 8px;
  bottom: 8px;
  width: 2px;
  background: var(--accent);
}

.rail-foot {
  margin-top: auto;
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

/* 主体色切换：两档并列、当前档高亮，比滑块更直观 */
.theme-switch {
  display: flex;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius);
  border: 1px solid var(--line);
  background: var(--surface-2);
}

.theme-opt {
  display: grid;
  place-items: center;
  width: 25px;
  height: 23px;
  border-radius: 3px;
  color: var(--muted);
  transition: color 0.16s var(--ease), background 0.16s var(--ease);
}

.theme-opt:hover {
  color: var(--ink-2);
}

.theme-opt.on {
  color: var(--accent);
  background: var(--accent-soft);
}

.rail-avatar {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  font-size: 11px;
  color: var(--ink-2);
  background: var(--surface-3);
  border: 1px solid var(--line);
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
  border-radius: var(--radius-sm);
  font-size: 10.5px;
  color: var(--ink-2);
  background: var(--surface-3);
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
  border-radius: var(--radius-sm);
  font-size: 11px;
  background: var(--accent-soft);
  color: var(--on-accent-soft);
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
</style>
