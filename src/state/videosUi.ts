import { reactive } from 'vue'

export type SortKey = 'new' | 'play' | 'finish' | 'exit'
export type FilterKey = 'all' | 'good' | 'warn' | 'limit'

/**
 * 概览 ↔ 诊断之间的界面状态。
 *
 * 放在模块级而不是组件里：从概览点进某条作品、再返回概览时，
 * 搜索词、排序、筛选和列表滚动位置都要保持原样，否则用户要重新找一遍。
 */
export const videosUi = reactive({
  query: '',
  sort: 'new' as SortKey,
  filter: 'all' as FilterKey,
  focusId: null as string | null,
  scrollTop: 0
})
