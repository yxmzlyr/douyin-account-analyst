import { Segment } from 'segmentit'
import { useDefault } from 'segmentit'
import type { TitleWordReport, TitleWordStat, Video } from '@shared/types'

/**
 * 标题用词分析：从你自己跑得动的作品里，找出高播放标题的常用词。
 *
 * 知识卡片里的建议是"别人总结的规律"，这里是"你自己的规律"——
 * 高播放组和低播放组都出现的词说明不了什么，
 * 只在高播放组出现的词，才是这个账号真正吃过的红利。
 *
 * segmentit 的词典有十几 MB，放在主进程算，界面只收结果。
 */

let seg: Segment | null = null

function segmenter(): Segment {
  if (seg) return seg
  const s = new Segment()
  useDefault(s)
  // 领域词：不加的话「3D 打印」会被数字切开
  const custom = [
    '3D打印', '尼龙', '汽车悬架', '轻量化', '光固化', '受力路径', '打印件',
    '结构件', '后处理', '表面粗糙', '快速成型', '工业级', '打印质量', '喷嘴',
    '层纹', '透明件', '金属', '树脂', '精度', '强度', '成本', '效率'
  ]
    .map((w) => `${w}|0x1000|9999999`)
    .join('\n')
  s.loadDict(custom)
  seg = s
  return seg
}

const STOP = new Set([
  '的', '了', '在', '是', '我', '有', '和', '就', '不', '人', '都', '一', '一个',
  '上', '也', '很', '到', '说', '要', '去', '你', '会', '着', '没有', '看', '好',
  '自己', '这', '那', '什么', '吗', '如何', '怎么', '为什么', '可以', '能', '还',
  '做', '为', '与', '及', '或', '而', '被', '把', '让', '给', '用', '于', '对',
  '个', '之', '中', '从', '等', '更', '最', '比较', '哪些', '多少', '是不是'
])

/** 「3D打印」被数字切开：分词后把 数字+字母+后续 拼回 */
function mergeLatin(words: string[]): string[] {
  const out: string[] = []
  for (const w of words) {
    const prev = out[out.length - 1]
    if (prev && /^[0-9]$/.test(prev) && /^[A-Za-z]/.test(w)) {
      out[out.length - 1] = prev + w
      continue
    }
    if (prev && /^[0-9]+[A-Za-z]$/.test(prev) && /^[\u4e00-\u9fa5]/.test(w)) {
      out[out.length - 1] = prev + w
      continue
    }
    out.push(w)
  }
  return out
}

/**
 * 高播放组里出现的条数记 high，低播放组记 low，
 * avgPlay 是高播放组的平均播放——用来证明"这个词真的值钱"。
 */

export function analyzeTitleWords(videos: Video[]): TitleWordReport {
  const withTitle = videos.filter((v) => v.title.trim().length > 0)
  if (withTitle.length < 4) {
    return { stats: [], threshold: 0, highCount: 0, lowCount: 0 }
  }

  const plays = withTitle.map((v) => v.metrics.playCount).sort((a, b) => a - b)
  const threshold = plays[Math.floor(plays.length / 2)] // 中位数分界
  const highGroup = withTitle.filter((v) => v.metrics.playCount >= threshold)
  const lowGroup = withTitle.filter((v) => v.metrics.playCount < threshold)

  const seg = segmenter()
  const countWords = (list: Video[]): Map<string, number[]> => {
    const m = new Map<string, number[]>()
    for (const v of list) {
      const raw = seg.doSegment(v.title.replace(/#[^\s#]+/g, ' '), { simple: true })
      const words = new Set(mergeLatin(raw).map((w) => w.trim()).filter((w) => w.length >= 2 && !STOP.has(w) && !/^[0-9]+$/.test(w)))
      for (const w of words) {
        const arr = m.get(w) ?? []
        arr.push(v.metrics.playCount)
        m.set(w, arr)
      }
    }
    return m
  }

  const high = countWords(highGroup)
  const low = countWords(lowGroup)

  const stats: TitleWordStat[] = []
  for (const [word, playsOfWord] of high) {
    const highCount = playsOfWord.length
    const lowCount = low.get(word)?.length ?? 0
    // 只在高播放组反复出现（≥2 条）且低播放组几乎不用的词，才算信号
    if (highCount < 2) continue
    if (lowCount > highCount) continue
    stats.push({
      word,
      high: highCount,
      low: lowCount,
      avgPlay: Math.round(playsOfWord.reduce((a, b) => a + b, 0) / highCount)
    })
  }
  stats.sort((a, b) => b.high - a.high || b.avgPlay - a.avgPlay)

  return { stats: stats.slice(0, 12), threshold, highCount: highGroup.length, lowCount: lowGroup.length }
}
