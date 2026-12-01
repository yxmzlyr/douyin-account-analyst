/**
 * 内容专业度：这条文案是"说给人听"还是"说给同行听"。
 *
 * 起因：账号的播放偏低，不总是内容差。3D 打印这类垂类号最常见的死法是
 * 通篇工艺参数和缩写——同行看得懂，但决定推不推的是圈外人。
 * 这不是违规检测（合规只看风险），是"能不能被看懂"的检测，所以单独成模块。
 *
 * 只做提示，不做判决：分数高不等于要改，只是提醒"这段话圈外人可能读不下去"。
 */

/** 领域行话：命中越多，圈外门槛越高 */
const JARGON = [
  'sls', 'sla', 'fdm', 'dlp', 'slm', 'mjf',
  '光固化', '激光烧结', '熔融沉积', '增材制造', '选择性激光', '注塑', '开模', '模流',
  '公差', '壁厚', '层厚', '支撑', '后处理', '固化', '收缩率', '各向异性', '翘曲',
  'pa12', 'pa6', 'pa66', 'abs', 'pla', 'tpu', '光敏树脂', '尼龙', '树脂', '钛合金', '不锈钢', '铝合金',
  '弹性模量', '屈服强度', '拉伸强度', '表面粗糙度', '粗糙度', '点阵', '拓扑优化', '晶格', '镂空',
  '过盈', '干涉', '配合', '螺纹', '嵌件', '丝锥', '阳极氧化', '喷砂', '电镀', '去毛刺',
  '手板', '小批量', '快速成型'
]

/** 结果词：有这些词说明在讲"对客户意味着什么"，能抵消专业度 */
const RESULT_WORDS = [
  '省', '成本', '周期', '替代', '做成', '效果', '耐用', '更轻', '更快', '便宜', '少走', '不用',
  '客户', '交期', '一次成型', '免开模', '试错', '打样'
]

export interface ExpertiseHit {
  term: string
  count: number
}

export interface ExpertiseReport {
  /** 0–100，越高越"圈内" */
  score: number
  level: 'plain' | 'mixed' | 'expert'
  label: string
  terms: ExpertiseHit[]
  params: string[]
  acronyms: string[]
  /** 结果词命中数 */
  resultHits: number
  advice: string
  /** 一句改写示例的提示，不是替用户写 */
  rewrite: string
}

const uniq = (xs: string[]): string[] => [...new Set(xs)]

export function judgeExpertise(text: string): ExpertiseReport {
  const src = text.trim()
  const norm = src.toLowerCase()
  const chars = src.replace(/\s+/g, '').length || 1

  // 术语命中：先长后短，避免「光敏树脂」被「树脂」重复计一次
  const terms: ExpertiseHit[] = []
  const taken: [number, number][] = []
  for (const t of [...JARGON].sort((a, b) => b.length - a.length)) {
    let from = 0
    let count = 0
    for (;;) {
      const at = norm.indexOf(t, from)
      if (at < 0) break
      const span: [number, number] = [at, at + t.length]
      const overlap = taken.some(([s, e]) => span[0] >= s && span[1] <= e)
      if (!overlap) {
        taken.push(span)
        count += 1
      }
      from = at + t.length
    }
    if (count) terms.push({ term: t, count })
  }

  // 参数：带单位的数字，是"讲工艺"最硬的信号
  const params = uniq((src.match(/\d+(?:\.\d+)?\s*(?:mm|μm|um|丝|层|度|℃|mpa|%|g|克)/gi) ?? []).map((s) => s.trim()))

  // 英文缩写：全大写 2–5 位，排除常见无意义词
  const acronyms = uniq(
    (src.match(/\b[A-Z]{2,5}\b/g) ?? []).filter((w) => !['OK', 'APP', 'PDF', 'PPT'].includes(w))
  )

  const resultHits = RESULT_WORDS.filter((w) => norm.includes(w)).length
  const density = (terms.reduce((n, t) => n + t.count, 0) / chars) * 100

  const raw = density * 26 + params.length * 7 + acronyms.length * 5
  const score = Math.max(0, Math.min(100, Math.round(raw - resultHits * 9)))

  const level: ExpertiseReport['level'] = score >= 60 ? 'expert' : score >= 32 ? 'mixed' : 'plain'
  const label = level === 'expert' ? '偏同行向' : level === 'mixed' ? '专业与结果混着说' : '大白话'

  const tops = terms
    .sort((a, b) => b.count - a.count)
    .slice(0, 4)
    .map((t) => t.term)

  let advice: string
  if (level === 'expert') {
    advice = `通篇是行话${tops.length ? `（${tops.join('、')}）` : ''}${params.length ? `和 ${params.length} 处参数` : ''}。同行一看就懂，圈外人到第三行就划走——播放低可能不是内容差，是没人读得下去。`
  } else if (level === 'mixed') {
    advice = `专业和结果混着说，勉强能读。${resultHits ? '结果词已经有了，' : ''}把每个术语后面补一句"所以对你意味着什么"，圈外人才留得住。`
  } else {
    advice = '写得像人话，圈外人能读下去。这条不是专业度的问题，播放低要往选题入口和封面找原因。'
  }

  const rewrite =
    level === 'expert'
      ? '规则：先说"做成了什么"，再说"怎么做的"。例：「这个件原来要开模，现在一次成型」（结果）→ 中间过程可以只留一句。'
      : level === 'mixed'
        ? '规则：每出现一个参数，紧跟一句人话。例：「壁厚 2mm」→「壁厚 2mm，摔不坏」。'
        : '规则：保持现在的写法，别为了显得专业硬加参数。'

  return { score, level, label, terms, params, acronyms, resultHits, advice, rewrite }
}
