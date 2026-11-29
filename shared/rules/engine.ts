import type { ComplianceReport, ComplianceRule, Finding, Severity, Video } from '../types'
import { BUILTIN_RULES, EVASION_MAP } from './library'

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

export function checkCompliance(videos: Video[], extraRules: ComplianceRule[] = []): ComplianceReport {
  const rules = [...BUILTIN_RULES, ...extraRules]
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
  }

  findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || Number(b.evasion) - Number(a.evasion))

  const highCount = findings.filter((f) => f.severity === 'high').length
  const midCount = findings.filter((f) => f.severity === 'mid').length
  const lowCount = findings.filter((f) => f.severity === 'low').length
  const evasionCount = findings.filter((f) => f.evasion).length

  let score = 100
  for (const f of findings) score -= DEDUCT[f.severity]
  score -= evasionCount * 3
  score = Math.max(0, Math.min(100, Math.round(score)))

  const level: ComplianceReport['level'] = score >= 90 ? 'safe' : score >= 75 ? 'notice' : score >= 55 ? 'risk' : 'danger'
  const levelText = { safe: '低风险', notice: '需留意', risk: '中风险', danger: '高风险' }[level]

  return { score, level, levelText, findings, checkedVideos: target.length, highCount, midCount, lowCount }
}

/** 单条文本即时检测（发布前自检用） */
export function checkText(text: string, extraRules: ComplianceRule[] = []): Finding[] {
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
  scanField(fake, '文案', text, [...BUILTIN_RULES, ...extraRules], (f) => out.push(f))
  return out
}
