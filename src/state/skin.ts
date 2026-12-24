import { ref } from 'vue'
import { api } from '../api'

/**
 * 界面皮肤状态（模块级，App 外壳与各页面共用）。
 *
 * 0.13.0 起只保留「便当花园」一套设计语言，六种配色就是六套皮肤：
 *   柠檬苏打 / 薄荷海盐 / 莓果优格 / 焦糖拿铁 / 冰川极光 / 午夜霓虹。
 * HTML 上写 data-skin="bento" + data-palette="<口味>"；配色变量在 styles/bento.css。
 */
export type BentoTone = 'lemon' | 'mint' | 'berry' | 'caramel' | 'glacier' | 'midnight'
export type Skin = `bento-${BentoTone}`

export interface SkinOption {
  id: Skin
  label: string
  /** 无边框窗口的底色，和皮肤背景保持一致 */
  bg: string
  dark?: boolean
  /** 配色按钮上的三色圆点 */
  swatch: [string, string, string]
}

export interface BentoPalette {
  id: BentoTone
  skinId: Skin
  label: string
  swatch: [string, string, string]
  bg: string
  dark?: boolean
}

export const BENTO_PALETTES: BentoPalette[] = [
  { id: 'lemon', skinId: 'bento-lemon', label: '柠檬苏打', swatch: ['#D8F25E', '#FF9778', '#C9B8FF'], bg: '#F2EEE5' },
  { id: 'mint', skinId: 'bento-mint', label: '薄荷海盐', swatch: ['#9CEBC5', '#FFC08A', '#BCCBFF'], bg: '#E8F3EE' },
  { id: 'berry', skinId: 'bento-berry', label: '莓果优格', swatch: ['#FFB5D0', '#FFA184', '#D8C7FF'], bg: '#F8EDF3' },
  { id: 'caramel', skinId: 'bento-caramel', label: '焦糖拿铁', swatch: ['#F4C66A', '#E8895C', '#BFD5A6'], bg: '#F0E5D4' },
  { id: 'glacier', skinId: 'bento-glacier', label: '冰川极光', swatch: ['#A9D6FF', '#C9BCFF', '#A3E8D8'], bg: '#E9F0F8' },
  { id: 'midnight', skinId: 'bento-midnight', label: '午夜霓虹', swatch: ['#B8E66A', '#FF9377', '#C2B1FF'], bg: '#0E131A', dark: true }
]

export const SKINS: SkinOption[] = BENTO_PALETTES.map((p) => ({
  id: p.skinId,
  label: p.label,
  bg: p.bg,
  dark: p.dark,
  swatch: p.swatch
}))

/** 顶栏皮肤下拉：只此一组，六种配色 */
export const SKIN_GROUPS: { label: string; items: SkinOption[] }[] = [{ label: '便当花园 · 配色', items: SKINS }]

/**
 * 储存键升到 v2：0.13.0 起默认便当花园·柠檬苏打。
 * 旧版的经典皮肤（studio / modern / pro）已下线，旧键值不再被 isSkin 接受，读到时自然回落到默认色。
 */
const SKIN_KEY = 'aa.skin.v2'
export const DEFAULT_SKIN: Skin = 'bento-lemon'

export function isSkin(value: string): value is Skin {
  return SKINS.some((s) => s.id === value)
}

function readSkin(): Skin {
  try {
    const stored = localStorage.getItem(SKIN_KEY)
    return stored && isSkin(stored) ? stored : DEFAULT_SKIN
  } catch {
    return DEFAULT_SKIN
  }
}

/** 唯一的设计语言：便当花园 */
export function skinBase(_value: Skin): 'bento' {
  return 'bento'
}

export function bentoTone(value: Skin): BentoTone {
  return value.slice('bento-'.length) as BentoTone
}

export function skinBg(value: Skin): string {
  return SKINS.find((s) => s.id === value)?.bg ?? '#F2EEE5'
}

export const skin = ref<Skin>(readSkin())

/** 把皮肤写到 <html>：data-skin / data-palette / data-theme，并同步窗口底色。首帧前调用一次。 */
export function applySkinDom(value: Skin): void {
  const root = document.documentElement
  root.dataset.skin = 'bento'
  root.dataset.palette = bentoTone(value)
  root.dataset.theme = value === 'bento-midnight' ? 'dark' : 'light'
  void api.setWindowBg(skinBg(value)).catch(() => undefined)
}

let themeTimer = 0
export function setSkin(next: Skin): void {
  if (next === skin.value) return
  const root = document.documentElement
  root.classList.add('theme-switching')
  window.clearTimeout(themeTimer)
  themeTimer = window.setTimeout(() => root.classList.remove('theme-switching'), 260)
  skin.value = next
  try {
    localStorage.setItem(SKIN_KEY, next)
  } catch {
    /* 隐私模式等写不进去时只影响下次启动的记忆 */
  }
  applySkinDom(next)
}
