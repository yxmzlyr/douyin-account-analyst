import type { DriftItem, PositioningResult, TermStat, Video } from '../types'

/**
 * 账号定位分析
 * 没有分词库也能做：先把话题标签当"作者自述的定位"，再用标题/文案里的高频
 * 中文词组做校验。两者一致 → 标签被系统正确识别；不一致 → 账号在漂移。
 */

const STOP = new Set([
  '这个', '那个', '什么', '怎么', '为什么', '可以', '我们', '你们', '他们', '自己', '就是', '然后',
  '但是', '因为', '所以', '如果', '还有', '没有', '不是', '这样', '那样', '一个', '一下', '一直',
  '真的', '其实', '很多', '非常', '特别', '已经', '现在', '今天', '明天', '昨天', '时候', '东西',
  '大家', '朋友', '感觉', '觉得', '知道', '看到', '分享', '视频', '内容', '评论', '点赞', '关注',
  '第一', '第二', '第三', '一定', '必须', '千万', '记得', '建议', '需要', '应该', '可能', '不会',
  '上来', '下来', '起来', '出来', '过来', '过来', '一起', '这些', '那些', '这里', '那里', '怎么'
])

const NOISE = /[\s\dA-Za-z#@，。！？、；：""''（）()【】\[\]…~·\-—+*/\\|<>《》]|\p{Extended_Pictographic}/gu

function normalizeText(text: string): string {
  return text.replace(NOISE, ' ').replace(/\s+/g, ' ').trim()
}

function cjkRuns(text: string): string[] {
  return text.split(/\s+/).filter((s) => s.length >= 2)
}

function collectTerms(texts: string[], boost = new Map<string, number>()): Map<string, number> {
  const counts = new Map<string, number>()
  const bump = (term: string, by: number) => {
    if (!term) return
    counts.set(term, (counts.get(term) ?? 0) + by)
  }

  for (const [tag, n] of boost) bump(tag, n * 3)

  for (const raw of texts) {
    for (const run of cjkRuns(normalizeText(raw))) {
      const chars = [...run]
      const maxLen = Math.min(6, chars.length)
      for (let len = 2; len <= maxLen; len += 1) {
        for (let i = 0; i + len <= chars.length; i += 1) {
          const gram = chars.slice(i, i + len).join('')
          if (STOP.has(gram)) continue
          bump(gram, 1)
        }
      }
    }
  }
  return counts
}

function topTerms(counts: Map<string, number>, limit: number): TermStat[] {
  const scored = [...counts.entries()]
    .filter(([term, c]) => c >= 2 && !STOP.has(term))
    // 长词优先：同样出现 3 次，"镜头语言"比"镜头"更有信息量
    .map(([term, c]) => ({ term, c, score: c * (1 + [...term].length * 0.18) }))
    .sort((a, b) => b.score - a.score)

  const picked: { term: string; c: number }[] = []
  for (const item of scored) {
    const covered = picked.some((p) => p.term.includes(item.term) && p.c >= item.c * 0.95)
    if (covered) continue
    picked.push({ term: item.term, c: item.c })
    if (picked.length >= limit) break
  }
  const total = picked.reduce((s, p) => s + p.c, 0) || 1
  return picked.map((p) => ({ term: p.term, count: p.c, share: p.c / total }))
}

function tagBoost(videos: Video[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const v of videos) {
    for (const t of v.tags) {
      const clean = t.replace(/^#/, '').trim()
      if (clean.length >= 2) map.set(clean, (map.get(clean) ?? 0) + 1)
    }
  }
  return map
}

function cosineOfArrays(a: number[], b: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (!na || !nb) return 0
  return Math.min(1, dot / (Math.sqrt(na) * Math.sqrt(nb)))
}

/** 核心词在两段作品里的出现比例，组成同一维度的向量再算夹角 */
function termPresence(term: string, videos: Video[]): number {
  if (!videos.length) return 0
  let hit = 0
  for (const v of videos) {
    const hay = `${v.title} ${v.desc} ${v.tags.join(' ')}`
    if (hay.includes(term)) hit += 1
  }
  return hit / videos.length
}

function coverage(videos: Video[], terms: string[]): number {
  if (!videos.length || !terms.length) return 0
  let hit = 0
  for (const v of videos) {
    const hay = `${v.title} ${v.desc} ${v.tags.join(' ')}`
    if (terms.some((t) => hay.includes(t))) hit += 1
  }
  return hit / videos.length
}

export function analyzePositioning(allVideos: Video[]): PositioningResult {
  const videos = [...allVideos].sort((a, b) => b.publishAt - a.publishAt)
  const recent = videos.slice(0, 20)
  const texts = recent.map((v) => `${v.title} ${v.desc}`)
  const counts = collectTerms(texts, tagBoost(recent))
  const tags = topTerms(counts, 18)

  const top3 = tags.slice(0, 3).map((t) => t.term)
  const verticality = coverage(recent, top3) * 0.7 + Math.min(1, tags.length / 12) * 0.3

  const newer = videos.slice(0, 10)
  const older = videos.slice(10, 40)
  const newerCounts = collectTerms(newer.map((v) => `${v.title} ${v.desc}`), tagBoost(newer))
  const olderCounts = collectTerms(older.map((v) => `${v.title} ${v.desc}`), tagBoost(older))
  const newerTerms = topTerms(newerCounts, 12)
  const olderTerms = topTerms(olderCounts, 12)

  // 用"核心词出现比例"构成同一组维度的向量再算夹角。
  // 不直接用 n-gram 词频：短文本的 n-gram 太稀疏，会把同赛道判成漂移。
  const vocab = tags.slice(0, 12).map((t) => t.term)
  const consistency = older.length && vocab.length
    ? cosineOfArrays(
        vocab.map((t) => termPresence(t, newer)),
        vocab.map((t) => termPresence(t, older))
      )
    : 0.5

  const drift: DriftItem[] = []
  for (const t of newerTerms.slice(0, 8)) {
    const before = olderCounts.get(t.term) ?? 0
    if (t.count >= 3 && t.count > before * 1.6) {
      drift.push({ term: t.term, recent: t.count, before, direction: before === 0 ? 'new' : 'up' })
    }
  }
  for (const t of olderTerms.slice(0, 8)) {
    const now = newerCounts.get(t.term) ?? 0
    if (t.count >= 3 && now * 2 < t.count) {
      drift.push({ term: t.term, recent: now, before: t.count, direction: now === 0 ? 'gone' : 'down' })
    }
  }

  const main = tags[0]?.term ?? '尚未形成'
  const second = tags[1]?.term ?? ''
  const mainTrack = second ? `以「${main}」为核心，围绕「${second}」展开` : `以「${main}」为核心`

  const headline =
    verticality >= 0.7
      ? `定位清晰：${coverage(recent, top3) >= 0.7 ? '大部分作品都落在同一赛道里' : '赛道集中，但标签还不够收敛'}`
      : verticality >= 0.45
        ? '定位模糊：系统很难判断该把你推给谁'
        : '定位分散：内容像是三个账号合在一起'

  const audience = `从选题词看，你的内容更容易触达对「${tags
    .slice(0, 3)
    .map((t) => t.term)
    .join('」「')}」感兴趣的人；如果这和你想要的人群不一致，需要改的是选题，不是文案。`

  const advice: string[] = []
  if (coverage(recent, top3) < 0.7) {
    advice.push('把最近 10 条里与主赛道无关的选题停掉，先让标签收敛，再谈破圈。')
  }
  if (consistency < 0.5) {
    advice.push('近 10 条与前 30 条的选题相似度低于 50%，账号在漂移。写一句"我只做什么"，挂在选题库最上面。')
  }
  if (tags.length < 6) {
    advice.push('话题标签用得过于随意。每条固定 3 个标签：1 个赛道大词 + 1 个细分词 + 1 个受众词。')
  }
  if (!advice.length) {
    advice.push('定位已经稳定，接下来做"同赛道内的差异化"：把主词的细分场景做深，而不是换赛道。')
  }

  return {
    verticality: Math.min(1, verticality),
    consistency,
    mainTrack,
    tags,
    drift: drift.slice(0, 8),
    headline,
    audience,
    advice
  }
}
