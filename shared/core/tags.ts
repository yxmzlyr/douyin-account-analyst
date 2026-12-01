import type { Video } from '../types'

/**
 * 标签诊断：数量是否合适、有没有意思重复的标签、标签和播放有没有关系。
 *
 * 做法参考了几个开源排重方案，但没有直接搬代码——它们要么依赖 Python 词向量，
 * 要么要下载几百 MB 的模型，桌面端离线用不了：
 *
 *   - zweifisch/dedupe：trigram 指纹 + Jaccard + 阈值分组（这里换成中文 bigram，短标签更稳）
 *   - dedupeio/dedupe：两两算相似度再聚类，而不是拿关键词硬匹配
 *   - 17zuoye/detdup：短文本直接比字符，比 simhash 更可靠
 *   - 同义词词林 / HowNet：词义归并的思路（这里只内置 3D 打印领域的几十个同义词，
 *     不引入整部词林——那是 7 万词、几十 MB，为一个标签诊断不值得）
 *
 * 三件事：
 *   1. 归一：全角转半角、大小写、去掉分隔符，把「增材制造」并到「3d打印」
 *   2. 判重：同义 > 包含 > 同核心词 > bigram 相似度，超过阈值就归进同一组
 *   3. 影响：按标签数量分档、按有无重复分组，看播放中位数差多少（相关，不是因果）
 */

/* ============================== 词表 ============================== */

/**
 * 同义归并只做两种替换，避免把别的东西吃掉：
 *   1) 整词相等（归一后就是这个词）→ 换成标准写法
 *   2) 核心词替换（增材制造 → 3d打印），其余一概不动
 *
 * 之前写了个「SLA3D打印 → SLA」的规则，结果把「3D打印」本身吃没了，
 * 标签变成「sla打印」，反而判不出重复——同义替换必须是保守的。
 */
const SYNONYM_WHOLE: Record<string, string> = {
  增材制造: '3d打印',
  快速成型: '3d打印',
  快速原型: '3d打印',
  手板模型: '手板',
  光固化: 'sla',
  激光烧结: 'sls',
  选择性激光烧结: 'sls',
  熔融沉积: 'fdm',
  熔融挤出: 'fdm',
  金属打印: 'slm',
  激光熔覆: 'slm'
}

/** 只替换核心词，不影响前后修饰 */
const CORE_ALIAS: Record<string, string> = {
  增材制造: '3d打印',
  快速成型: '3d打印',
  快速原型: '3d打印'
}

/** 领域词：用来切出核心词与修饰词，不是分类学，只是够判重 */
const CORE_TERMS = ['3d打印', '增材制造', '快速成型', '手板']

const PROCESS_TERMS = ['sla', 'sls', 'fdm', 'slm', 'dlp', '光固化', '激光烧结', '熔融沉积']

const MATERIAL_TERMS = [
  '尼龙', '树脂', '光敏树脂', '金属', '钛合金', '不锈钢', '铝合金', 'pla', 'abs', 'tpu', 'pa12', 'pa6', 'pc'
]

const REGIONS = ['东莞', '深圳', '广州', '佛山', '上海', '北京', '苏州', '宁波', '中山', '惠州']

const SUBJECT_TERMS = [
  '汽车', '仪器', '医疗', '模具', '夹具', '结构件', '齿轮', '叶轮', '外壳', '零件', '样品', '小批量',
  '工业', '定制', '加工', '厂家', '工厂', '源头'
]

/** 全角 → 半角，统一小写，去掉 # 与分隔符 */
export function normalizeTag(raw: string): string {
  return raw
    .replace(/^#+/, '')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .replace(/[·・,，。.、|/\\_\-—+]/g, '')
    .toLowerCase()
}

export interface TagInfo {
  /** 原样，用于显示 */
  raw: string
  /** 归一后的串 */
  norm: string
  /** 命中的核心词（3d打印 / 手板 …），没有则空 */
  core: string
  /** 命中的修饰词：工艺 / 材料 / 对象 */
  processes: string[]
  materials: string[]
  subjects: string[]
}

/** 从文本里认出一个标签在说什么 */
export function analyzeTag(raw: string): TagInfo {
  let norm = normalizeTag(raw)

  // 整词同义：只在完全相等时替换，不做子串替换
  if (SYNONYM_WHOLE[norm]) norm = SYNONYM_WHOLE[norm]

  // 核心词同义：把「增材制造」换成「3d打印」，但不动前后的修饰词
  for (const [from, to] of Object.entries(CORE_ALIAS)) {
    if (norm.includes(from)) norm = norm.split(from).join(to)
  }

  const hit = (list: string[]) => list.filter((t) => norm.includes(t))
  const core = CORE_TERMS.find((t) => norm.includes(t)) ?? ''
  return {
    raw,
    norm,
    core,
    processes: hit(PROCESS_TERMS),
    materials: hit(MATERIAL_TERMS),
    subjects: hit(SUBJECT_TERMS)
  }
}

/* ============================ 相似度 ============================ */

function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  if (s.length <= 2) {
    if (s) out.add(s)
    return out
  }
  for (let i = 0; i < s.length - 1; i += 1) out.add(s.slice(i, i + 2))
  return out
}

/** bigram Jaccard：短标签比编辑距离更稳，也不会因为多两个字就判成不像 */
export function tagSimilarity(a: TagInfo, b: TagInfo): number {
  if (a.norm === b.norm) return 1
  if (a.norm && b.norm && (a.norm.includes(b.norm) || b.norm.includes(a.norm))) return 0.92

  const A = bigrams(a.norm)
  const B = bigrams(b.norm)
  if (!A.size || !B.size) return 0
  let inter = 0
  for (const g of A) if (B.has(g)) inter += 1
  const jac = inter / (A.size + B.size - inter)

  // 同一个核心词：SLS3D打印 vs 尼龙3D打印 —— 说的都是「3D打印」，只是修饰不同
  if (a.core && a.core === b.core) return Math.max(jac, 0.64)
  return jac
}

/* ============================ 分组 ============================ */

export interface TagGroup {
  /** 组里的标签（原样显示） */
  tags: string[]
  /** 为什么算重复 */
  why: string
  /** 建议留下哪个 */
  keep: string
  /** 一句话建议 */
  advice: string
}

/** 判重阈值：0.6 是标定过的——再低会把「3D打印」和「3D扫描」也并到一起 */
const DUP_THRESHOLD = 0.6

export function groupDuplicateTags(tags: string[]): { groups: TagGroup[]; singles: TagInfo[] } {
  const infos = tags.map(analyzeTag)
  const used = new Set<number>()
  const groups: TagGroup[] = []

  for (let i = 0; i < infos.length; i += 1) {
    if (used.has(i)) continue
    const members = [i]
    let best = 0
    let bestWhy = ''
    for (let j = i + 1; j < infos.length; j += 1) {
      if (used.has(j)) continue
      const s = tagSimilarity(infos[i], infos[j])
      if (s >= DUP_THRESHOLD) {
        members.push(j)
        used.add(j)
        if (s > best) {
          best = s
          bestWhy = whyDuplicate(infos[i], infos[j])
        }
      }
    }
    if (members.length > 1) {
      used.add(i)
      const list = members.map((k) => infos[k])
      // 留最"像个搜索词"的那个：优先带数字的（3D打印），其次最短的
      const rank = (t: TagInfo) => (/[0-9]/.test(t.raw) ? 0 : 100) + t.norm.length
      const keep = [...list].sort((x, y) => rank(x) - rank(y))[0]
      const region = list.find((t) => REGIONS.some((r) => t.norm.includes(r)))
      const advice = region
        ? `留「${keep.raw}」，其余 ${list.length - 1} 个删掉。做本地生意的可以反过来留「${region.raw}」——但两个一起写不会多出搜索入口。`
        : `留「${keep.raw}」，其余 ${list.length - 1} 个删掉——同一件事写多个写法，平台只当成一个话题。`
      groups.push({ tags: list.map((t) => t.raw), why: bestWhy, keep: keep.raw, advice })
    }
  }

  const grouped = new Set(groups.flatMap((g) => g.tags))
  return { groups, singles: infos.filter((t) => !grouped.has(t.raw)) }
}

function whyDuplicate(a: TagInfo, b: TagInfo): string {
  if (a.norm === b.norm) return '归一之后是同一个词（大小写或符号不同）'
  // 先看核心词：SLS3D打印 vs 尼龙3D打印 这类最有代表性的重复，别被"包含"的判定抢走
  if (a.core && a.core === b.core) {
    const ka = a.processes[0] ? '工艺' : a.materials[0] ? '材料' : a.subjects[0] ? '对象' : ''
    return `都指向「${a.core}」，只是一个用${ka || '修饰词'}区分，用户不会分开搜`
  }
  if (a.norm.includes(b.norm) || b.norm.includes(a.norm)) return '一个包含另一个，搜索意图完全一样'
  return '字面高度重合，说的其实是同一件事'
}

/* ========================== 取标签 ========================== */

/** 优先用接口给的 tags；老数据没有 tags 时，从标题的 # 里抠 */
export function tagsOf(video: Video): string[] {
  if (video.tags?.length) return video.tags.map((t) => t.replace(/^#+/, '').trim()).filter(Boolean)
  const text = `${video.title} ${video.desc ?? ''}`
  const out: string[] = []
  for (const m of text.matchAll(/#([^\s#]+)/g)) {
    const t = m[1].trim()
    if (t) out.push(t)
  }
  return out
}

/* ========================= 与播放的关系 ========================= */

const median = (xs: number[]): number => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2)
}

export interface TagBucket {
  label: string
  count: number
  medianPlay: number
}

export interface TagImpact {
  /** 按标签数量分档的播放中位数 */
  buckets: TagBucket[]
  /** 有重复标签的作品 vs 没有 */
  dup: { count: number; medianPlay: number }
  clean: { count: number; medianPlay: number }
  /** 样本够不够下结论 */
  sample: number
  /** 一句话结论（含"相关不是因果"的提醒） */
  verdict: string
}

export function tagImpact(videos: Video[]): TagImpact {
  const rows = videos.map((v) => ({ play: v.metrics.playCount, tags: tagsOf(v) }))
  const defs: { label: string; test: (n: number) => boolean }[] = [
    { label: '没有标签', test: (n) => n === 0 },
    { label: '1–2 个', test: (n) => n >= 1 && n <= 2 },
    { label: '3–5 个', test: (n) => n >= 3 && n <= 5 },
    { label: '6 个以上', test: (n) => n >= 6 }
  ]
  const buckets = defs.map((d) => {
    const list = rows.filter((r) => d.test(r.tags.length))
    return { label: d.label, count: list.length, medianPlay: median(list.map((r) => r.play)) }
  })

  const dupRows = rows.filter((r) => groupDuplicateTags(r.tags).groups.length > 0)
  const cleanRows = rows.filter((r) => r.tags.length > 0 && groupDuplicateTags(r.tags).groups.length === 0)

  const dup = { count: dupRows.length, medianPlay: median(dupRows.map((r) => r.play)) }
  const clean = { count: cleanRows.length, medianPlay: median(cleanRows.map((r) => r.play)) }

  const sample = rows.length
  let verdict: string
  if (sample < 8) {
    verdict = `只有 ${sample} 条作品，分档之后每档就剩两三条，这里的差异随时会翻过来。先当方向看，攒到 15 条以上再说。`
  } else if (dup.count >= 3 && clean.count >= 3 && dup.medianPlay && clean.medianPlay) {
    const gap = Math.round(((clean.medianPlay - dup.medianPlay) / Math.max(1, dup.medianPlay)) * 100)
    if (gap >= 20) {
      verdict = `没有重复标签的作品，播放中位数高 ${gap}%。这是相关不是因果，但重复标签确实换不来新的搜索入口，删掉不亏。`
    } else if (gap <= -20) {
      verdict = `有重复标签的反而高 ${Math.abs(gap)}%——别急着学。多半是老作品标签堆得多、播放本来就高；这个变量控制不住，这条对比不能当结论。`
    } else {
      verdict = `两类作品的播放中位数只差 ${Math.abs(gap)}%，标签重复不是你现在的主要问题——先把开头和入口修好，别在这上面花时间。`
    }
  } else {
    verdict = '带重复标签的作品太少，还比不出高低。先把重复的删掉，攒够样本再回来看。'
  }

  return { buckets, dup, clean, sample, verdict }
}

/* ========================= 单条诊断 ========================= */

export interface TagDiagnosis {
  tags: string[]
  groups: TagGroup[]
  /** 标签数量评价 */
  countNote: string
  /** 有没有"太泛"的标签 */
  vagueNote: string
}

export function diagnoseTags(video: Video): TagDiagnosis {
  const tags = tagsOf(video)
  const { groups } = groupDuplicateTags(tags)
  const n = tags.length

  const countNote =
    n === 0
      ? '这条没有标签。没有标签等于放弃搜索入口——至少留 2 个：一个说是什么，一个说给谁用。'
      : n <= 2
        ? `${n} 个标签偏少。补一个「对象」词（汽车件 / 仪器件）和一个「工艺」词，能多进两个搜索口。`
        : n <= 5
          ? `${n} 个标签，数量是合适的。关键在别重复——重复的标签等于占位不干活。`
          : `${n} 个标签偏多。抖音只认前几个，后面基本不参与分发，不如把位置让给更具体的词。`

  const infos = tags.map(analyzeTag)
  const onlyCore = infos.filter((t) => t.core && !t.processes.length && !t.materials.length && !t.subjects.length)
  const vagueNote = onlyCore.length
    ? `「${onlyCore.map((t) => t.raw).join('」「')}」只说了大类，没有限定词。大类词竞争最激烈，补一个具体限定（材料 / 对象）更容易被搜到。`
    : '标签都带了限定词（工艺、材料或使用对象），不是纯大类词，这点是对的。'

  return { tags, groups, countNote, vagueNote }
}
