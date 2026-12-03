import type {
  BoundaryHit,
  ComplianceReport,
  ComplianceRule,
  Finding,
  RiskGate,
  RuleScope,
  Severity,
  TrackId,
  Video
} from '../types'
import { BUILTIN_RULES, EVASION_MAP } from './library'
import { trackOf } from './profiles'
import { detectSemantic } from './semantic'

/**
 * 边界词：字面会被机检扫到，但语义上常常不构成违规。
 * 单独输出成"边界表述"，是为了解释"为什么这次没判"，而不是把它当风险。
 */
const BOUNDARY_WORDS = ['最', '第一', '唯一', '顶级', '极致', '永久', '绝对', '全网', '国家级', '世界级', '万能', '冠军']

export interface CheckOptions {
  /** 默认只跑内容层；电商层与直播层未内置，避免用不上的规则制造噪音 */
  scopes?: RuleScope[]
  /** 赛道词表：通用 / 3D 打印，只影响语义共现那一层 */
  track?: TrackId
}

/**
 * 词表规则 → 风险闸门。
 *
 * 严重度高不代表一定发不出去（比如"诱导点赞"很常见但通常只是降权），
 * 所以闸门单独判：法规与平台明令禁止的归"必须改"，营销与体验类归"影响推流"。
 */
const MUST_CATEGORY = new Set(['广告合规', '医疗健康', '金融合规', '违禁品类', '教育培训', '违规工具', '信息安全', '数据作弊'])

function gateOf(rule: ComplianceRule): RiskGate {
  if (rule.severity === 'low') return 'reach'
  return MUST_CATEGORY.has(rule.category) ? 'must' : 'reach'
}

const DEDUCT: Record<Severity, number> = { high: 16, mid: 8, low: 3 }
const ORDER: Record<Severity, number> = { high: 0, mid: 1, low: 2 }

/** 归一化：处理全角、零宽字符、符号间隔、谐音替换，用来识别"规避写法" */
export function normalizeForScan(text: string): string {
  let out = text
    .replace(/[\u200b-\u200f\ufeff]/g, '')
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, '')
    .toLowerCase()
  for (const [re, to] of EVASION_MAP) out = out.replace(re, to)
  return out
}

function excerptOf(text: string, index: number, len: number): string {
  const start = Math.max(0, index - 8)
  const end = Math.min(text.length, index + len + 8)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

function scanField(
  video: Video,
  field: string,
  text: string,
  rules: ComplianceRule[],
  push: (f: Finding) => void
): void {
  if (!text) return
  const normalized = normalizeForScan(text)
  for (const rule of rules) {
    for (const pattern of rule.patterns) {
      let re: RegExp
      try {
        re = new RegExp(pattern, 'g')
      } catch {
        continue
      }
      let hit: RegExpExecArray | null
      let hits = 0
      while ((hit = re.exec(text)) !== null && hits < 3) {
        hits += 1
        push({
          ruleId: rule.id,
          ruleName: rule.name,
          category: rule.category,
          severity: rule.severity,
          gate: gateOf(rule),
          layer: 'word',
          videoId: video.awemeId,
          videoTitle: video.title || video.desc.slice(0, 18),
          field,
          excerpt: excerptOf(text, hit.index, hit[0].length),
          explain: rule.explain,
          basis: rule.basis,
          rewrite: rule.rewrite,
          evasion: false
        })
        if (hit[0].length === 0) re.lastIndex += 1
      }
      if (hits > 0) continue

      // 原文没命中，归一化后命中 → 说明用了谐音/间隔/符号规避
      let re2: RegExp
      try {
        re2 = new RegExp(pattern, 'g')
      } catch {
        continue
      }
      const ev = re2.exec(normalized)
      if (ev) {
        push({
          ruleId: rule.id,
          ruleName: rule.name,
          category: rule.category,
          severity: rule.severity === 'low' ? 'mid' : rule.severity,
          gate: gateOf(rule),
          layer: 'word',
          videoId: video.awemeId,
          videoTitle: video.title || video.desc.slice(0, 18),
          field,
          excerpt: excerptOf(normalized, ev.index, ev[0].length),
          explain: `${rule.explain} 另外，这个词用了谐音或符号间隔的写法，属于显式规避，系统侧的识别比正常表述更严格。`,
          basis: rule.basis,
          rewrite: rule.rewrite,
          evasion: true
        })
      }
    }
  }
}

/**
 * 语义层扫描：不看有没有违禁词，看句子结构。
 *
 * 这一层是"文案里一个敏感词都没有，也能查出问题"的关键。
 */
function scanSemantic(
  video: Video,
  field: string,
  text: string,
  track: TrackId,
  push: (f: Finding) => void
): void {
  if (!text) return
  for (const s of detectSemantic(text, track)) {
    push({
      ruleId: s.id,
      ruleName: s.name,
      category: s.category,
      severity: s.severity,
      gate: s.gate,
      layer: 'semantic',
      videoId: video.awemeId,
      videoTitle: video.title || video.desc.slice(0, 18),
      field,
      excerpt: s.excerpt,
      explain: s.explain,
      basis: s.basis,
      rewrite: s.rewrite,
      evasion: false,
      evidence: s.evidence
    })
  }
}

/** 边界表述：字面命中但不构成违规，给出"为什么不判"的解释 */
function scanBoundaries(
  video: Video,
  field: string,
  text: string,
  findings: Finding[],
  push: (b: BoundaryHit) => void
): void {
  if (!text) return
  let taken = 0
  for (const word of BOUNDARY_WORDS) {
    let from = 0
    while (taken < 3) {
      const idx = text.indexOf(word, from)
      if (idx < 0) break
      from = idx + word.length
      const excerpt = excerptOf(text, idx, word.length)
      // 已经被绝对化规则判过的，不再重复列为边界
      const covered = findings.some((f) => f.videoId === video.awemeId && f.field === field && f.excerpt.includes(word))
      if (covered) continue
      const after = text.slice(idx + word.length, idx + word.length + 4).trim()
      push({
        word,
        excerpt,
        field,
        videoId: video.awemeId,
        videoTitle: video.title || video.desc.slice(0, 18),
        reason: `“${word}”后面接的是“${after || '（句末）'}”，属于对内容本身的主观评价，没有对商品性能、销量或效果作出绝对化承诺。绝对化判定要求“最/第一 + 形容词或名词”构成承诺（如“最好”“全网第一”），这里是另一种用法。`,
        advice: `平台机检可能只按字匹配，若担心误伤，换成可验证的相对表述：把“${word}”改成“首先 / 其中一个 / 在我试过的几款里”。`
      })
      taken += 1
    }
  }
}

export function checkCompliance(
  videos: Video[],
  extraRules: ComplianceRule[] = [],
  options: CheckOptions = {}
): ComplianceReport {
  const scopes: RuleScope[] = options.scopes?.length ? options.scopes : ['content']
  const track: TrackId = options.track ?? 'general'
  const trackProfile = trackOf(track)
  const all = [...BUILTIN_RULES, ...extraRules]
  const rules = all.filter((r) => scopes.includes(r.scope ?? 'content'))
  const findings: Finding[] = []
  const seen = new Set<string>()
  const push = (f: Finding) => {
    const key = `${f.videoId}|${f.ruleId}|${f.field}|${f.excerpt}`
    if (seen.has(key)) return
    seen.add(key)
    if (findings.length < 400) findings.push(f)
  }

  const target = videos.slice(0, 200)
  for (const v of target) {
    scanField(v, '标题', v.title, rules, push)
    scanField(v, '文案', v.desc, rules, push)
    scanField(v, '话题', v.tags.join(' '), rules, push)
    // 语义层只看标题与正文：话题标签是词组，断句无意义
    scanSemantic(v, '标题', v.title, track, push)
    scanSemantic(v, '文案', v.desc, track, push)
  }
  // 边界表述不参与扣分，只做解释
  const boundaries: BoundaryHit[] = []
  for (const v of target) {
    scanBoundaries(v, '标题', v.title, findings, (b) => boundaries.push(b))
    scanBoundaries(v, '文案', v.desc, findings, (b) => boundaries.push(b))
  }

  findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || Number(b.evasion) - Number(a.evasion))

  const highCount = findings.filter((f) => f.severity === 'high').length
  const midCount = findings.filter((f) => f.severity === 'mid').length
  const lowCount = findings.filter((f) => f.severity === 'low').length
  const evasionCount = findings.filter((f) => f.evasion).length
  const mustCount = findings.filter((f) => f.gate === 'must').length
  const reachCount = findings.filter((f) => f.gate === 'reach').length
  const semanticCount = findings.filter((f) => f.layer === 'semantic').length

  let score = 100
  for (const f of findings) score -= DEDUCT[f.severity]
  score -= evasionCount * 3
  score = Math.max(0, Math.min(100, Math.round(score)))

  const level: ComplianceReport['level'] = score >= 90 ? 'safe' : score >= 75 ? 'notice' : score >= 55 ? 'risk' : 'danger'
  const levelText = { safe: '低风险', notice: '需留意', risk: '中风险', danger: '高风险' }[level]

  const sourceMap = new Map<string, { doc: string; count: number; note?: string }>()
  for (const r of rules) {
    const doc = r.source?.doc ?? '平台内容规范'
    const cur = sourceMap.get(doc) ?? { doc, count: 0, note: r.source?.note }
    cur.count += 1
    sourceMap.set(doc, cur)
  }

  return {
    score,
    level,
    levelText,
    findings,
    boundaries: boundaries.slice(0, 60),
    checkedVideos: target.length,
    highCount,
    midCount,
    lowCount,
    mustCount,
    reachCount,
    semanticCount,
    track,
    trackLabel: trackProfile.label,
    ruleCount: all.length,
    activeRuleCount: rules.length,
    scopes,
    sources: [...sourceMap.values()].sort((a, b) => b.count - a.count)
  }
}

/** 单条文本即时检测（发布前自检用） */
export function checkText(
  text: string,
  extraRules: ComplianceRule[] = [],
  track: TrackId = 'general'
): { findings: Finding[]; boundaries: BoundaryHit[] } {
  const fake: Video = {
    awemeId: 'adhoc',
    title: text.slice(0, 30),
    desc: text,
    cover: '',
    tags: [],
    publishAt: Date.now(),
    capturedAt: Date.now(),
    source: 'manual',
    metrics: {
      playCount: 0,
      likeCount: 0,
      commentCount: 0,
      shareCount: 0,
      collectCount: 0,
      durationSec: 30,
      exit2s: null,
      finish5s: null,
      finishRate: null,
      coverCtr: null,
      avgPlaySec: null,
      retention: null
    }
  }
  const out: Finding[] = []
  const active = [...BUILTIN_RULES, ...extraRules].filter((r) => (r.scope ?? 'content') === 'content')
  scanField(fake, '文案', text, active, (f) => out.push(f))
  // 发布前自测同样要跑语义层，否则"没违禁词就通过"的假安全感还在
  scanSemantic(fake, '文案', text, track, (f) => out.push(f))

  // 必须改的排前面，再按严重度
  out.sort((a, b) => Number(b.gate === 'must') - Number(a.gate === 'must') || ORDER[a.severity] - ORDER[b.severity])

  const boundaries: BoundaryHit[] = []
  scanBoundaries(fake, '文案', text, out, (b) => boundaries.push(b))
  return { findings: out, boundaries }
}
