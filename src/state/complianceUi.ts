import { ref } from 'vue'
import type { BoundaryHit, DeepCheckResult, Finding } from '@shared/types'

/**
 * 合规页的交互状态放在模块级，不是组件里。
 *
 * 切换路由会把 Compliance.vue 整个卸载重建，ref 写在 setup 里就跟着丢了——
 * 用户点完「语义深检」切去看别的页，回来结果没了、看起来像功能坏了。
 */
export const text = ref('')
export const textFindings = ref<Finding[]>([])
export const textBoundaries = ref<BoundaryHit[]>([])
export const checked = ref(false)
export const checking = ref(false)
export const deep = ref<DeepCheckResult | null>(null)
export const deepLoading = ref(false)
