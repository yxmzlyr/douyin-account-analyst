<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { RawCaptureView, SyncRun } from '@shared/types'
import {
  addProfile,
  appState,
  login,
  logout,
  notify,
  refreshMeta,
  removeProfile,
  runSync,
  switchProfile
} from '../composables/useApp'
import { api } from '../api'
import { dateTime, relDays } from '../utils/format'
import Panel from '../components/Panel.vue'
import Icon from '../components/Icon.vue'
import Empty from '../components/Empty.vue'

const meta = computed(() => appState.meta)
const account = computed(() => appState.bundle?.account ?? null)
const profiles = computed(() => appState.meta?.profiles ?? [])
const activeId = computed(() => appState.meta?.activeProfileId ?? '')
const current = computed(() => profiles.value.find((p) => p.id === activeId.value) ?? null)
const pendingRemove = ref('')
const runs = ref<SyncRun[]>([])
const caps = ref<RawCaptureView[]>([])
const loadingCaps = ref(false)
const showToken = ref(false)

const apiUrl = computed(() => `http://127.0.0.1:${meta.value?.apiPort ?? 17890}`)
const curl = computed(
  () => `curl -H "X-Api-Token: ${meta.value?.apiToken ?? ''}" ${apiUrl.value}/api/overview`
)

onMounted(async () => {
  runs.value = await api.runs()
})

async function doLogin(): Promise<void> {
  const ok = await login()
  if (ok) runs.value = await api.runs()
}

async function doAdd(): Promise<void> {
  await addProfile()
  runs.value = await api.runs()
}

async function pick(id: string): Promise<void> {
  await switchProfile(id)
  runs.value = await api.runs()
}

async function askRemove(id: string): Promise<void> {
  if (pendingRemove.value !== id) {
    pendingRemove.value = id
    setTimeout(() => {
      if (pendingRemove.value === id) pendingRemove.value = ''
    }, 4000)
    return
  }
  pendingRemove.value = ''
  await removeProfile(id)
}

function initial(name: string): string {
  return (name || '账').trim().slice(0, 1)
}

async function doSync(): Promise<void> {
  await runSync()
  runs.value = await api.runs()
}

async function openCapture(): Promise<void> {
  await api.openCapture()
  notify('已打开采集窗，点开任意作品的数据页即可自动记录')
}

async function loadCaps(): Promise<void> {
  loadingCaps.value = true
  try {
    caps.value = await api.captures()
    if (!caps.value.length) notify('还没有接口记录，先同步一次')
  } finally {
    loadingCaps.value = false
  }
}

async function copyDiag(): Promise<void> {
  const payload = {
    版本: meta.value?.version,
    账号: current.value?.name,
    已登录: meta.value?.loggedIn,
    分区: current.value?.partition,
    作品数: current.value?.videoCount,
    接口数: caps.value.length,
    接口地址: caps.value.slice(0, 20).map((c) => `${c.status} ${c.url}`),
    同步记录: runs.value.slice(0, 3).map((r) => `${r.status} 作品${r.videosFound}/接口${r.captures} ${r.message}`)
  }
  await copy(JSON.stringify(payload, null, 2), '诊断信息')
}

async function copy(text: string, label: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
    notify(`${label}已复制`)
  } catch {
    notify('复制失败，请手动选择')
  }
}

async function checkUpdate(): Promise<void> {
  const res = await api.checkUpdate()
  notify(res.message)
  await refreshMeta()
}
</script>

<template>
  <div class="connect">
    <Panel title="账号" :desc="`${profiles.length} 个账号，每个账号独立登录、独立数据`">
      <template #actions>
        <button class="btn btn-sm btn-primary" :disabled="appState.adding" @click="doAdd">
          <Icon name="plus" :size="13" />
          {{ appState.adding ? '等待扫码…' : '添加账号' }}
        </button>
      </template>
      <div class="plist">
        <div v-for="p in profiles" :key="p.id" class="prow" :class="{ on: p.id === activeId }">
          <span class="pavatar" :class="{ off: !p.loggedIn }">{{ initial(p.name) }}</span>
          <div class="col grow gap-1">
            <div class="row gap-2">
              <span class="t-body">{{ p.name }}</span>
              <span v-if="p.id === activeId" class="tag tag-accent">当前</span>
              <span class="tag" :class="p.loggedIn ? 'tag-good' : ''">{{ p.loggedIn ? '已登录' : '未登录' }}</span>
            </div>
            <span class="t-tiny">
              {{ p.videoCount }} 条作品 · 粉丝 {{ p.followerCount.toLocaleString('zh-CN') }}
              {{ p.lastSyncAt ? ` · ${dateTime(p.lastSyncAt)} 同步` : ' · 尚未同步' }}
            </span>
          </div>
          <div class="row gap-2">
            <button v-if="p.id !== activeId" class="btn btn-sm" @click="pick(p.id)">切换</button>
            <button v-else class="btn btn-sm" @click="doSync">同步</button>
            <button class="btn btn-sm btn-ghost" :class="{ 'btn-danger': pendingRemove === p.id }" @click="askRemove(p.id)">
              {{ pendingRemove === p.id ? '确认删除' : '删除' }}
            </button>
          </div>
        </div>
      </div>
      <p class="t-tiny pnote">
        每个账号使用独立的登录分区（persist:douyin-*），切换不会串号；删除只清理本机数据与登录态，不影响抖音上的内容。
      </p>
    </Panel>

    <div class="grid">
      <Panel title="当前账号登录态" :desc="current ? `「${current.name}」${meta?.loggedIn ? '已登录' : '未登录'}` : '未登录'">
        <template #actions>
          <button v-if="meta?.loggedIn" class="btn btn-sm" @click="logout">退出登录</button>
          <button v-else class="btn btn-primary btn-sm" @click="doLogin">
            <Icon name="lock" :size="14" />
            扫码登录
          </button>
        </template>
        <div class="account-row">
          <span class="dot" :class="{ on: meta?.loggedIn }" />
          <div class="col grow gap-1">
            <span class="t-body">{{ meta?.loggedIn ? (current?.name || account?.nickname || '登录已生效') : '尚未连接账号' }}</span>
            <span class="t-tiny">{{ meta?.loggedIn ? '登录态保存在独立分区，与系统浏览器互不影响' : '登录后会弹出一个窗口，用抖音扫码即可' }}</span>
          </div>
        </div>
        <ul class="notes">
          <li>不保存账号密码，只保留登录凭据（cookie），仅存在本机。</li>
          <li>分区名固定为 persist:douyin，与其他软件隔离，不会串号。</li>
          <li>退出登录只清凭据，不清本地已同步的分析数据。</li>
        </ul>
      </Panel>

      <Panel title="数据同步" :desc="meta?.settings.lastSyncAt ? `上次同步 ${dateTime(meta.settings.lastSyncAt)}` : '尚未同步过'">
        <template #actions>
          <button class="btn btn-primary btn-sm" :disabled="appState.syncing" @click="doSync">
            <Icon name="sync" :size="14" />
            {{ appState.syncing ? '同步中…' : '立即同步' }}
          </button>
        </template>
        <div class="deep-row">
          <div class="col gap-1 grow">
            <span class="t-body">深度采集：手动补采（同步已自动补齐，这里用于临时核对）</span>
            <span class="t-tiny">打开内置浏览器后，点开任意作品的数据页，数据会自动记录并入库。</span>
          </div>
          <button class="btn btn-sm" @click="openCapture">打开采集窗</button>
        </div>
        <div class="runs">
          <p class="t-tiny section">最近同步记录</p>
          <div v-if="runs.length" class="run-list">
            <div v-for="r in runs.slice(0, 4)" :key="r.id" class="run">
              <span class="dot" :class="{ on: r.status === 'ok', warn: r.status === 'partial' }" />
              <span class="t-sub grow">{{ r.message || '—' }}</span>
              <span class="t-tiny">{{ r.videosFound }} 条 / {{ r.captures }} 接口</span>
              <span class="t-tiny">{{ relDays(r.startedAt) }}</span>
            </div>
          </div>
          <p v-else class="t-tiny">还没有记录</p>
        </div>
      </Panel>

      <Panel title="对外接口" desc="给其他软件或脚本读取同一份分析结果">
        <div class="kv">
          <span class="t-tiny">地址</span>
          <span class="mono">{{ apiUrl }}/api/overview</span>
        </div>
        <div class="kv">
          <span class="t-tiny">Token</span>
          <span class="mono grow truncate">{{ showToken ? meta?.apiToken : '••••••••••••••••' }}</span>
          <button class="btn btn-sm btn-ghost" @click="showToken = !showToken">{{ showToken ? '隐藏' : '显示' }}</button>
          <button class="btn btn-sm btn-ghost" @click="copy(meta?.apiToken ?? '', 'Token')">
            <Icon name="copy" :size="13" />
          </button>
        </div>
        <pre class="code">{{ curl }}</pre>
        <div class="row gap-2 wrap">
          <button class="btn btn-sm" @click="copy(curl, '示例命令')">复制示例</button>
          <button class="btn btn-sm btn-ghost" @click="api.openPath(apiUrl)">在浏览器打开</button>
        </div>
        <p class="t-tiny note">
          接口只监听 127.0.0.1，不带 token 的请求会被拒绝。可用接口：/api/overview、/api/videos、/api/analysis、/api/advice、/api/text-check。
        </p>
      </Panel>

      <Panel title="版本更新" :desc="`当前 v${meta?.version ?? '—'}`">
        <template #actions>
          <button class="btn btn-sm" @click="checkUpdate">检查更新</button>
        </template>
        <div class="kv">
          <span class="t-tiny">更新源</span>
          <span class="mono truncate">{{ meta?.updateFeed }}</span>
        </div>
        <div class="kv">
          <span class="t-tiny">状态</span>
          <span class="t-sub">{{ meta?.update.message ?? '尚未检查' }}</span>
        </div>
        <p class="t-tiny note">
          更新源固定不变，老版本才能找到新版本。软件启动后会自动静默检查，下载完成后提示重启生效，不需要手动下载安装包。
        </p>
        <p class="t-tiny note">{{ meta?.updateFeed.includes('github.com') ? '更新包托管在 GitHub Releases，安装包与版本清单同源。' : '' }}</p>
      </Panel>
    </div>

    <Panel title="原始接口留档" desc="抖音改版时，这里是唯一的排查入口">
      <template #actions>
        <button class="btn btn-sm" :disabled="loadingCaps" @click="loadCaps">{{ loadingCaps ? '读取中…' : '加载最近记录' }}</button>
        <button class="btn btn-sm btn-ghost" @click="copyDiag">复制诊断信息</button>
      </template>
      <div v-if="caps.length" class="caps">
        <div v-for="(c, i) in caps" :key="i" class="cap">
          <span class="mono truncate grow">{{ c.url }}</span>
          <span class="t-tiny">{{ c.status }}</span>
          <span class="t-tiny">{{ (c.size / 1024).toFixed(1) }} KB</span>
        </div>
      </div>
      <Empty
        v-else
        icon="film"
        title="还没有加载接口记录"
        desc="每次同步都会留存最近的 JSON 响应；如果识别不到作品字段，把这里的地址发给我，就能适配新结构"
      />
    </Panel>
  </div>
</template>

<style scoped>
.connect {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
  align-items: start;
}

.plist {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.prow {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 11px;
  background: var(--surface-2);
  border: 1px solid transparent;
  transition: border-color 0.18s var(--ease), background 0.18s var(--ease);
}

.prow.on {
  background: var(--surface);
  border-color: var(--line-strong);
  box-shadow: inset 2px 0 0 var(--ink);
}

.pavatar {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: var(--ink);
  color: var(--bg);
  font-size: 14px;
  display: grid;
  place-items: center;
  flex: none;
}

.pavatar.off {
  background: var(--surface-4);
  color: var(--sub);
}

.pnote {
  margin-top: 12px;
  line-height: 1.7;
}

.btn-danger {
  color: var(--bad);
  border-color: var(--bad);
  background: var(--bad-soft);
}

.account-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-2);
}

.dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--line-strong);
  flex: none;
}

.dot.on {
  background: var(--good);
  box-shadow: 0 0 0 3px var(--good-soft);
}

.dot.warn {
  background: var(--warn);
  box-shadow: 0 0 0 3px var(--warn-soft);
}

.notes {
  margin: 12px 0 0;
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11.5px;
  color: var(--muted);
  line-height: 1.7;
}

.deep-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--surface-2);
}

.runs {
  margin-top: 14px;
}

.section {
  margin-bottom: 6px;
}

.run-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.run {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--surface-2);
}

.kv {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px dashed var(--line);
}

.kv > .t-tiny {
  flex: none;
  white-space: nowrap;
}

.kv:last-of-type {
  border-bottom: none;
}

.mono {
  font-family: "Cascadia Mono", "Consolas", monospace;
  font-size: 11.5px;
  color: var(--ink-2);
}

.code {
  margin: 10px 0;
  padding: 10px 12px;
  border-radius: 9px;
  background: var(--surface-2);
  border: 1px solid var(--line);
  font-family: "Cascadia Mono", "Consolas", monospace;
  font-size: 11px;
  color: var(--ink-2);
  white-space: pre-wrap;
  word-break: break-all;
  line-height: 1.7;
}

.note {
  margin-top: 10px;
  line-height: 1.7;
}

.caps {
  display: flex;
  flex-direction: column;
}

.cap {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
}

.cap:last-child {
  border-bottom: none;
}

@media (max-width: 1150px) {
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
