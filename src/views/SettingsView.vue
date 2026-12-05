<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { appState, notify, saveSettings, refreshMeta } from '../composables/useApp'
import { api } from '../api'
import Panel from '../components/Panel.vue'
import Toggle from '../components/Toggle.vue'
import Icon from '../components/Icon.vue'

const settings = computed(() => appState.meta?.settings)
const local = reactive({
  autoCheckUpdate: true,
  autoSyncOnLaunch: true,
  syncIntervalHours: 6,
  demoMode: true
})

watch(
  settings,
  (s) => {
    if (!s) return
    local.autoCheckUpdate = s.autoCheckUpdate
    local.autoSyncOnLaunch = s.autoSyncOnLaunch
    local.syncIntervalHours = s.syncIntervalHours
    local.demoMode = s.demoMode
  },
  { immediate: true }
)

const ai = reactive({ enabled: false, baseUrl: '', model: '', visionModel: '', key: '' })
watch(
  settings,
  (s) => {
    if (!s) return
    ai.enabled = s.ai.enabled
    ai.baseUrl = s.ai.baseUrl
    ai.model = s.ai.model
    ai.visionModel = s.ai.visionModel
  },
  { immediate: true }
)

const confirmClear = ref(false)
const saving = ref(false)

async function patch(key: 'autoCheckUpdate' | 'autoSyncOnLaunch' | 'demoMode', value: boolean): Promise<void> {
  local[key] = value
  await saveSettings({ [key]: value } as never)
}

async function patchInterval(value: number): Promise<void> {
  local.syncIntervalHours = value
  await saveSettings({ syncIntervalHours: value })
}

async function saveAi(): Promise<void> {
  saving.value = true
  try {
    await saveSettings({
      ai: {
        ...settings.value!.ai,
        enabled: ai.enabled,
        baseUrl: ai.baseUrl.trim(),
        model: ai.model.trim(),
        visionModel: ai.visionModel.trim() || ai.model.trim()
      }
    })
    if (ai.key.trim()) {
      await api.setAiKey(ai.key.trim())
      ai.key = ''
      await refreshMeta()
      notify('Key 已加密保存')
    }
  } finally {
    saving.value = false
  }
}

const exporting = ref(false)

async function doExport(): Promise<void> {
  exporting.value = true
  try {
    const res = await api.exportExcel()
    notify(res.message)
  } finally {
    exporting.value = false
  }
}

async function clearData(): Promise<void> {
  if (!confirmClear.value) {
    confirmClear.value = true
    setTimeout(() => (confirmClear.value = false), 4000)
    return
  }
  await api.clearData()
  confirmClear.value = false
  notify('本地数据已清空')
  await refreshMeta()
}

/* ---------- 手动检测更新 ----------
   启动时的自动检查可能因为网络问题悄悄失败，用户需要一个能自己按的地方。 */
const upd = reactive<{ status: string; message: string; percent?: number }>({ status: 'idle', message: '' })
const checking = ref(false)
let offUpdate: (() => void) | undefined

const updHint = computed(() => {
  switch (upd.status) {
    case 'checking':
      return '正在连接更新源…'
    case 'none':
      return '已是最新版本'
    case 'available':
      return upd.message || '发现新版本，正在后台下载'
    case 'downloading':
      return `正在下载 ${upd.percent ? upd.percent.toFixed(0) : 0}%，可以先用着，完成后提示重启`
    case 'downloaded':
      return upd.message || '新版本已下载，重启后生效'
    case 'error':
      return upd.message || '检测失败，检查网络后重试'
    case 'dev':
      return '开发模式下不检查更新'
    default:
      return '检测一次，看更新源上有没有新版本'
  }
})

const updTone = computed(() => {
  if (upd.status === 'error') return 'tone-bad'
  if (upd.status === 'none' || upd.status === 'downloaded') return 'tone-good'
  return ''
})

onMounted(async () => {
  try {
    const s = await api.updateStatus()
    upd.status = s.status
    upd.message = s.message
  } catch {
    /* 拿不到就保持 idle，不影响按钮可用 */
  }
  offUpdate = api.onUpdateStatus?.((p) => {
    upd.status = p.status
    upd.message = p.message
    upd.percent = p.percent
    if (p.status !== 'checking') checking.value = false
  })
})

onUnmounted(() => offUpdate?.())

async function checkUpdate(): Promise<void> {
  if (checking.value) return
  checking.value = true
  try {
    const res = await api.checkUpdate()
    upd.status = res.status
    upd.message = res.message
  } catch (err) {
    upd.status = 'error'
    upd.message = err instanceof Error ? err.message : String(err)
  } finally {
    checking.value = false
  }
}

async function installNow(): Promise<void> {
  await api.installUpdate()
}
</script>

<template>
  <div class="settings">
    <div class="grid">
      <Panel title="更新与同步" desc="更新源固定，启动后自动静默检查">
        <div class="row-item">
          <div class="col gap-1 grow">
            <span class="t-body">启动时检查更新</span>
            <span class="t-tiny">发现新版本后台下载，完成后提示重启生效</span>
          </div>
          <Toggle :model-value="local.autoCheckUpdate" @update:model-value="(v) => patch('autoCheckUpdate', v)" />
        </div>
        <div class="row-item">
          <div class="col gap-1 grow">
            <span class="t-body">启动时自动同步数据</span>
            <span class="t-tiny">登录态有效时，打开软件即拉取最新作品</span>
          </div>
          <Toggle :model-value="local.autoSyncOnLaunch" @update:model-value="(v) => patch('autoSyncOnLaunch', v)" />
        </div>
        <div class="row-item">
          <div class="col gap-1 grow">
            <span class="t-body">同步间隔</span>
            <span class="t-tiny">两次自动同步之间的最小间隔</span>
          </div>
          <select
            class="field small"
            :value="local.syncIntervalHours"
            @change="patchInterval(Number(($event.target as HTMLSelectElement).value))"
          >
            <option :value="2">2 小时</option>
            <option :value="6">6 小时</option>
            <option :value="12">12 小时</option>
            <option :value="24">24 小时</option>
          </select>
        </div>
        <div class="kv">
          <span class="t-tiny">更新源</span>
          <span class="mono truncate">{{ settings?.updateFeed }}</span>
        </div>

        <div class="upd">
          <div class="col gap-1 grow">
            <span class="t-body">
              当前版本 <b class="mono">v{{ appState.meta?.version ?? '—' }}</b>
            </span>
            <span class="t-tiny" :class="updTone">{{ updHint }}</span>
          </div>
          <button v-if="upd.status === 'downloaded'" class="btn btn-primary btn-sm" @click="installNow">
            重启并安装
          </button>
          <button v-else class="btn btn-sm" :disabled="checking || upd.status === 'downloading'" @click="checkUpdate">
            <Icon name="sync" :size="13" />
            {{ checking || upd.status === 'checking' ? '检测中' : '检测更新' }}
          </button>
        </div>
      </Panel>

      <Panel title="语义深检（可选）" desc="规则库抓写法，大模型抓意思">
        <div class="row-item">
          <div class="col gap-1 grow">
            <span class="t-body">启用语义深检</span>
            <span class="t-tiny">需自备 OpenAI 兼容接口，Key 使用系统加密存储</span>
          </div>
          <Toggle :model-value="ai.enabled" @update:model-value="(v) => (ai.enabled = v)" />
        </div>
        <label class="field-label t-tiny">接口地址</label>
        <input v-model="ai.baseUrl" class="field" placeholder="https://api.openai.com/v1" />
        <label class="field-label t-tiny">模型</label>
        <input v-model="ai.model" class="field" placeholder="gpt-4o-mini" />
        <label class="field-label t-tiny">读图模型（曲线页识别后台截图用）</label>
        <input v-model="ai.visionModel" class="field" placeholder="留空则用上面的模型" />
        <p class="t-tiny note-inline">
          不少接口的文本模型不支持图片输入。曲线页要把后台截图读成曲线点，必须换一个能看图的模型名
          （如 gpt-4o、qwen-vl-max、glm-4v）。填了也没用时会直接报错，不会静默失败。
        </p>
        <label class="field-label t-tiny">API Key</label>
        <input
          v-model="ai.key"
          class="field"
          type="password"
          :placeholder="settings?.ai.hasKey ? '已保存，留空则不修改' : 'sk-...'"
        />
        <div class="row gap-2 mt">
          <button class="btn btn-primary btn-sm" :disabled="saving" @click="saveAi">保存</button>
          <span class="t-tiny">{{ settings?.ai.hasKey ? 'Key 已保存（系统加密）' : '未保存 Key' }}</span>
        </div>
      </Panel>

      <Panel title="演示与数据" desc="演示数据只在本机内存里生成，不写入数据库">
        <div class="row-item">
          <div class="col gap-1 grow">
            <span class="t-body">没有真实数据时使用演示数据</span>
            <span class="t-tiny">用于熟悉功能；接入账号后自动切换为真实数据</span>
          </div>
          <Toggle :model-value="local.demoMode" @update:model-value="(v) => patch('demoMode', v)" />
        </div>
        <div class="actions-row">
          <button class="btn btn-sm" :disabled="exporting" @click="doExport">
            <Icon name="external" :size="14" />
            {{ exporting ? '导出中…' : '导出数据表（Excel）' }}
          </button>
          <button class="btn btn-sm" @click="api.reveal('data')">
            <Icon name="external" :size="14" />
            打开数据目录
          </button>
          <button class="btn btn-sm" @click="api.reveal('log')">查看日志</button>
          <button class="btn btn-sm" :class="{ 'btn-danger': confirmClear }" @click="clearData">
            {{ confirmClear ? '再点一次确认清空' : '清空本地数据' }}
          </button>
        </div>
        <p class="t-tiny note">清空只影响本机数据库，不会影响抖音账号上的任何内容。</p>
      </Panel>

      <Panel title="关于" desc="一个只在本机运行的账号分析工作台">
        <div class="kv">
          <span class="t-tiny">版本</span>
          <span class="t-sub">v{{ appState.meta?.version ?? '—' }}</span>
        </div>
        <div class="kv">
          <span class="t-tiny">数据目录</span>
          <span class="mono truncate">{{ appState.meta?.dataDir }}</span>
        </div>
        <div class="kv">
          <span class="t-tiny">本地接口</span>
          <span class="mono">127.0.0.1:{{ appState.meta?.apiPort ?? 17890 }}</span>
        </div>
        <p class="t-tiny note">
          全部分析在本机完成。除“语义深检”外不访问网络；开启语义深检时，只上传你选择检测的文案片段。
        </p>
      </Panel>
    </div>
  </div>
</template>

<style scoped>
.settings {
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

.row-item {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 11px 0;
  border-bottom: 1px solid var(--line);
}

.row-item:last-of-type {
  border-bottom: none;
}

.field-label {
  display: block;
  margin: 12px 0 5px;
}

.field.small {
  width: 108px;
  height: 32px;
}

.kv {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px dashed var(--line);
}

.kv > .t-tiny {
  flex: none;
  white-space: nowrap;
}

.mono {
  font-family: "Cascadia Mono", "Consolas", monospace;
  font-size: 11px;
  color: var(--ink-2);
}

.mt {
  margin-top: 14px;
}

.actions-row {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 14px;
}

.btn-danger {
  color: var(--bad);
  border-color: var(--bad);
  background: var(--bad-soft);
}

.note {
  margin-top: 10px;
  line-height: 1.7;
}

.note-inline {
  margin-top: 6px;
  line-height: 1.6;
}

/* 手动检测更新：与上面几行同一条竖线里，靠一条分线隔开 */
.upd {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}

.upd .mono {
  font-size: 12px;
  color: var(--ink);
}

.tone-good {
  color: var(--good);
}

.tone-bad {
  color: var(--bad);
}

@media (max-width: 1150px) {
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
