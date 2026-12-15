<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Readout } from '@shared/core/readout'

/**
 * 后台截图读数的面板。
 *
 * 逐秒留存没有开放接口，播放/跳出/完播的历史走势也没有——
 * 用户手里的一手证据就是后台那几张图。这里负责把图变成曲线点：
 * 选图或直接粘贴 → 读图 → 落库 → 回到曲线上。
 *
 * 面板只说两件事：读到了什么、怎么核对。不吹"AI 智能识别"，
 * 因为读数可能错，用户必须能一眼看出这条线的来源与可信度。
 */
const props = defineProps<{
  /** 当前要读的是哪张图 */
  kind: 'retention' | 'play' | 'exit2s' | 'finish5s'
  label: string
  hint: string
  /** 已就绪：没配置读图模型时置灰并说明 */
  ready: boolean
  busy: boolean
  disabled: boolean
  /** 正在从深度采集窗口抓画面 */
  grabbing?: boolean
}>()

const emit = defineEmits<{
  (e: 'read', dataUrl: string): void
  (e: 'grab'): void
  (e: 'paste-error', message: string): void
}>()

const dragging = ref(false)
const input = ref<HTMLInputElement | null>(null)

const MAX_BYTES = 8 * 1024 * 1024

function readFile(file: File): void {
  if (!file.type.startsWith('image/')) {
    emit('paste-error', '只支持图片文件（PNG / JPG / WebP）。')
    return
  }
  if (file.size > MAX_BYTES) {
    emit('paste-error', '图片超过 8MB，请先裁到图表区域再试。')
    return
  }
  const reader = new FileReader()
  reader.onload = () => {
    const url = typeof reader.result === 'string' ? reader.result : ''
    if (url) emit('read', url)
  }
  reader.onerror = () => emit('paste-error', '读取图片失败，换一张试试。')
  reader.readAsDataURL(file)
}

function onPick(event: Event): void {
  const files = (event.target as HTMLInputElement).files
  if (files && files[0]) readFile(files[0])
  ;(event.target as HTMLInputElement).value = ''
}

function onDrop(event: DragEvent): void {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) readFile(file)
}

/** 粘贴：用户在后台截图后直接 Ctrl+V，比存文件再选快得多 */
function onPaste(event: ClipboardEvent): void {
  const items = event.clipboardData?.items
  if (!items) return
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile()
      if (file) {
        event.preventDefault()
        readFile(file)
      }
      return
    }
  }
}

defineExpose({ onPaste })
</script>

<template>
  <div
    class="shot"
    :class="{ dragging, off: !ready, busy }"
    tabindex="0"
    @dragover.prevent="dragging = true"
    @dragleave.prevent="dragging = false"
    @drop.prevent="onDrop"
    @paste="onPaste"
  >
    <div class="shot-head">
      <span class="shot-name">{{ label }}</span>
      <span class="shot-actions">
        <button
          class="btn btn-xs"
          :disabled="disabled || busy || grabbing"
          title="把深度采集窗口提到前台并截取当前画面，直接读图"
          @click="emit('grab')"
        >
          {{ grabbing ? '抓取中…' : '抓取采集窗口' }}
        </button>
        <button class="btn btn-xs" :disabled="disabled || busy || grabbing" @click="input?.click()">
          {{ busy ? '读取中…' : '选图 / 粘贴' }}
        </button>
      </span>
      <input ref="input" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="onPick" />
    </div>
    <p class="shot-hint">{{ ready ? hint : '未配置读图模型：到「设置」填好接口地址、Key 和读图模型名后可用。' }}</p>
  </div>
</template>

<style scoped>
.shot {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px;
  border: 1px dashed var(--line-strong);
  border-radius: var(--radius);
  background: var(--surface-2);
  transition: border-color 0.16s, background 0.16s;
}

.shot:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.shot.dragging {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.shot.off {
  opacity: 0.6;
}

.shot.busy {
  border-style: solid;
  border-color: var(--accent);
}

.shot-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.shot-actions {
  display: inline-flex;
  gap: 6px;
  flex: none;
}

.shot-name {
  font-size: 12px;
  color: var(--ink-2);
}

.btn-xs {
  padding: 3px 9px;
  font-size: 11.5px;
}

.shot-hint {
  font-size: 11px;
  line-height: 1.6;
  color: var(--muted);
}
</style>
