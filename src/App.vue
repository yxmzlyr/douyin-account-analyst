<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import Icon from './components/Icon.vue'
import { api } from './api'
import { addProfile, appState, bootstrap, login, refresh, refreshMeta, runSync, switchProfile } from './composables/useApp'

const route = useRoute()
const router = useRouter()

const NAV = [
  { path: '/', label: '概览', icon: 'dashboard' },
  { path: '/videos', label: '作品', icon: 'video' },
  { path: '/diagnose', label: '诊断', icon: 'pulse' },
  { path: '/weight', label: '权重', icon: 'weight' },
  { path: '/positioning', label: '定位', icon: 'target' },
  { path: '/compliance', label: '合规', icon: 'shield' },
  { path: '/knowledge', label: '知识', icon: 'book' },
  { path: '/connect', label: '数据源', icon: 'plug' },
  { path: '/settings', label: '设置', icon: 'sliders' }
]

const title = computed(() => (route.meta.title as string) ?? '概览')
const desc = computed(() => (route.meta.desc as string) ?? '')
const account = computed(() => appState.bundle?.account ?? null)
const isDemo = computed(() => appState.bundle?.isDemo ?? false)
const version = computed(() => appState.meta?.version ?? '0.1.0')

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
  const now = Date.now()
  const diff = now - ts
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
  appState.toast = res.message
  appState.toastKey += 1
  setTimeout(() => (appState.toast = ''), 2800)
}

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
  await bootstrap()
  update.value = appState.meta?.update ?? null
  document.addEventListener('click', closeMenu)
})
</script>

<template>
  <div class="shell">
    <aside class="rail">
      <div class="brand" title="账号分析工作台">
        <svg width="26" height="26" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <rect x="2.5" y="18" width="5" height="11" rx="1.2" fill="#b5342a" opacity="0.32" />
          <rect x="10" y="12" width="5" height="17" rx="1.2" fill="#b5342a" opacity="0.58" />
          <rect x="17.5" y="6" width="5" height="23" rx="1.2" fill="#b5342a" />
          <circle cx="26" cy="9" r="3.2" stroke="#1c1b19" stroke-width="1.4" />
        </svg>
        <span class="brand-text">账号分析</span>
      </div>

      <nav class="nav">
        <RouterLink
          v-for="item in NAV"
          :key="item.path"
          :to="item.path"
          class="nav-item"
          :class="{ active: route.path === item.path }"
        >
          <Icon :name="item.icon" :size="18" />
          <span>{{ item.label }}</span>
          <span v-if="item.path === '/videos'" class="nav-new">分析</span>
          <span v-if="item.path === '/weight'" class="nav-new">预期</span>
          <span v-if="item.path === '/knowledge'" class="nav-new">规律</span>
        </RouterLink>
      </nav>

      <div class="rail-foot">
        <span class="t-tiny">v{{ version }}</span>
      </div>
    </aside>

    <div class="main">
      <header class="topbar" :class="{ 'topbar-page': route.path === '/' }">
        <div class="col grow" :class="{ 'head-gone': route.path === '/' }">
          <h1 class="t-title">{{ title }}</h1>
          <p class="t-sub">{{ desc }}</p>
        </div>
        <div class="row gap-3">
          <RouterLink v-if="isDemo" to="/connect" class="tag tag-warn demo-chip" title="连接账号后自动切换为真实数据">
            <Icon name="info" :size="12" />
            演示数据
          </RouterLink>

          <div class="account-wrap">
            <button class="account-pill" :class="{ busy: appState.switching || appState.adding }" @click.stop="menuOpen = !menuOpen">
              <span class="pill-avatar">{{ initial(currentProfile?.name) }}</span>
              <span class="pill-name truncate">{{ currentProfile?.name ?? '未连接账号' }}</span>
              <span class="pill-dot" :class="{ on: currentProfile?.loggedIn }" :title="currentProfile?.loggedIn ? '已登录' : '未登录'" />
              <Icon name="chevron" :size="12" class="pill-chev" />
            </button>

            <Transition name="menu">
              <div v-if="menuOpen" class="account-menu" @click.stop>
                <p class="menu-title t-tiny">切换账号</p>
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
          <span class="t-tiny sync-time">{{ fmtTime(lastSync) }}</span>
          <button class="btn btn-primary" :disabled="appState.syncing" @click="doSync">
            <Icon name="sync" :size="15" :class="{ spin: appState.syncing }" />
            {{ appState.syncing ? '同步中' : '同步数据' }}
          </button>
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

      <main class="content scroll">
        <div class="page">
          <div v-if="appState.loading" class="loading">
            <div class="skeleton" style="height: 118px; border-radius: 16px" />
            <div class="grid-load">
              <div class="skeleton" style="height: 220px; border-radius: 16px" />
              <div class="skeleton" style="height: 220px; border-radius: 16px" />
            </div>
          </div>
          <div v-else-if="appState.error" class="fatal">
            <p class="t-section">数据读取失败</p>
            <p class="t-sub">{{ appState.error }}</p>
            <p class="t-tiny">可尝试重启软件；若仍失败，请查看日志：{{ appState.meta?.logPath }}</p>
          </div>
          <RouterView v-else v-slot="{ Component }">
            <Transition name="page" mode="out-in">
              <component :is="Component" />
            </Transition>
          </RouterView>
        </div>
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
.shell {
  display: flex;
  height: 100vh;
  overflow: hidden;
}

/* ---------- 左侧导航 ---------- */
/* 导航是"目录"不是"侧边栏"：无底色、无高亮块，当前页只留一条红线 */
.rail {
  width: 92px;
  flex: none;
  background: transparent;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 20px 10px 14px;
}

.brand {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding-bottom: 16px;
}

.brand-text {
  font-family: var(--font-serif);
  font-size: 11px;
  color: var(--sub);
  letter-spacing: 0.16em;
}

.nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  margin-top: 4px;
}

.nav-item {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 10px 0 9px;
  border-radius: 0;
  color: var(--muted);
  font-size: 11.5px;
  transition: color 0.16s var(--ease);
}

.nav-item:hover {
  background: transparent;
  color: var(--ink-2);
}

.nav-item.active {
  background: transparent;
  color: var(--ink);
}

.nav-new {
  position: absolute;
  top: 5px;
  right: 5px;
  padding: 1px 3px;
  border-radius: 3px;
  color: var(--signal);
  background: var(--signal-soft);
  font-size: 8px;
  line-height: 1.2;
}

.nav-item.active::before {
  content: '';
  position: absolute;
  left: -10px;
  top: 50%;
  transform: translateY(-50%);
  width: 2px;
  height: 15px;
  border-radius: 0 2px 2px 0;
  background: var(--signal);
}

.rail-foot {
  margin-top: auto;
  padding-top: 12px;
}

/* ---------- 主区 ---------- */
.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.topbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  padding: 24px 32px 16px;
  flex: none;
}

/* 概览页顶栏：与内容左右边缘对齐，标题让位给 34px 判断句 */
.topbar-page {
  width: 100%;
  max-width: 1260px;
  margin: 0 auto;
  padding: 18px 32px 10px;
  justify-content: flex-end;
}

.head-gone {
  display: none;
}

.sync-time {
  min-width: 76px;
  text-align: right;
}

.demo-chip {
  cursor: pointer;
  transition: background 0.18s var(--ease);
}

.demo-chip:hover {
  background: var(--warn-soft);
}

/* ---------- 账号切换 ---------- */
.account-wrap {
  position: relative;
}

.account-pill {
  display: flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 10px 0 4px;
  border-radius: var(--radius);
  border: 1px solid var(--line-strong);
  background: var(--surface);
  max-width: 190px;
  transition: border-color 0.18s var(--ease), background 0.18s var(--ease);
}

.account-pill:hover {
  border-color: var(--ink-2);
  background: var(--surface);
}

.account-pill.busy {
  opacity: 0.7;
}

.pill-avatar {
  width: 24px;
  height: 24px;
  border-radius: var(--radius-sm);
  background: var(--ink);
  color: #fdfcfa;
  font-size: 11.5px;
  display: grid;
  place-items: center;
  flex: none;
}

.pill-name {
  font-size: 12.5px;
  color: var(--ink);
  max-width: 92px;
}

.pill-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--line-strong);
  flex: none;
}

.pill-dot.on {
  background: var(--good);
}

.pill-chev {
  color: var(--muted);
  flex: none;
}

.account-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 8px);
  width: 268px;
  padding: 8px;
  background: var(--surface);
  border-radius: var(--radius-lg);
  border: 1px solid var(--line);
  box-shadow: var(--shadow-3);
  z-index: 40;
}

.menu-title {
  padding: 4px 8px 6px;
  letter-spacing: 0.06em;
}

.menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: var(--radius-sm);
  text-align: left;
  transition: background 0.16s var(--ease);
}

.menu-item:hover {
  background: var(--surface-2);
}

.menu-item.active {
  background: var(--surface-3);
}

.menu-avatar {
  width: 30px;
  height: 30px;
  border-radius: var(--radius-sm);
  background: var(--ink);
  color: #fdfcfa;
  font-size: 13px;
  display: grid;
  place-items: center;
  flex: none;
}

.menu-avatar.off {
  background: var(--surface-4);
  color: var(--sub);
}

.menu-check {
  color: var(--accent);
}

.menu-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 4px 2px;
  margin-top: 4px;
  border-top: 1px solid var(--line);
}

.menu-enter-active,
.menu-leave-active {
  transition: opacity 0.16s var(--ease), transform 0.16s var(--ease);
}

.menu-enter-from,
.menu-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.sync-strip,
.update-strip {
  margin: 0 32px 8px;
  padding: 8px 12px;
  border-radius: var(--radius);
  font-size: 12.5px;
  display: flex;
  align-items: center;
  gap: 8px;
  background: var(--accent-soft);
  color: var(--accent-ink);
}

.update-strip {
  background: var(--surface-3);
  color: var(--sub);
}

.update-strip.downloaded {
  background: var(--good-soft);
  color: var(--good);
}

.update-strip.error {
  background: var(--bad-soft);
  color: var(--bad);
}

.dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { opacity: 0.35; }
  50% { opacity: 1; }
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.content {
  flex: 1;
  padding: 4px 32px 36px;
}

.page {
  max-width: 1260px;
  margin: 0 auto;
}

.loading {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.grid-load {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: 16px;
}

.fatal {
  padding: 60px 0;
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.toast {
  position: fixed;
  bottom: 28px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(28, 27, 25, 0.94);
  color: #fdfcfa;
  font-size: 13px;
  padding: 9px 16px;
  border-radius: var(--radius);
  box-shadow: var(--shadow-3);
  z-index: 60;
  max-width: 520px;
  text-align: center;
}

.toast-enter-active,
.toast-leave-active {
  transition: opacity 0.2s var(--ease), transform 0.2s var(--ease);
}

.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translate(-50%, 8px);
}

@media (max-width: 1200px) {
  .topbar,
  .content {
    padding-left: 22px;
    padding-right: 22px;
  }
  .sync-strip,
  .update-strip {
    margin-left: 22px;
    margin-right: 22px;
  }
}
</style>
