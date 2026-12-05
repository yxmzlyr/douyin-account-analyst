import type { RiskGate, Severity, TrackId } from '../types'
import { trackOf } from './profiles'

/**
 * 语义结构层：不靠违禁词，靠句子骨架判断。
 *
 * 词表只能抓「写出了哪个词」，抓不到「把谁和什么结果绑在一起」。
 * 这一层补的就是后者，一共五类：
 *
 *   1. 共现   —— 人群 × 结果，同一句里出现
 *   2. 承诺   —— 只要…就… / N 天…你也能
 *   3. 对比   —— 以前…后来…现在…
 *   4. 引导   —— 看主页 / 扣 1 / 私信我
 *   5. 伪装   —— 天花板 / 吊打 / 闭眼入
 *
 * 全部是本地正则与窗口计算，不调模型，离线可用，每条都能解释。
 */

export interface SemanticRaw {
  id: string
  name: string
  category: string
  severity: Severity
  gate: RiskGate
  excerpt: string
  explain: string
  basis: string
  rewrite: string
  evidence: string[]
}

/** 断句：句号、问号、感叹号、分号、换行都算句末 */
const SENTENCE_SPLIT = /[。！？；\n\r]+/

function sentencesOf(text: string): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = []
  let cursor = 0
  for (const part of text.split(SENTENCE_SPLIT)) {
    const idx = text.indexOf(part, cursor)
    if (part.trim()) out.push({ text: part, start: idx < 0 ? cursor : idx })
    cursor = (idx < 0 ? cursor : idx) + part.length + 1
  }
  return out.length ? out : [{ text, start: 0 }]
}

function excerptAround(text: string, index: number, len: number): string {
  const start = Math.max(0, index - 10)
  const end = Math.min(text.length, index + len + 10)
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`
}

/** 在窗口内找 A 与 B 的最近一次共现 */
function findPair(
  text: string,
  a: string[],
  b: string[],
  windowSize = 30
): { a: string; b: string; index: number; distance: number } | null {
  let best: { a: string; b: string; index: number; distance: number } | null = null
  for (const wa of a) {
    let from = 0
    while (true) {
      const ia = text.indexOf(wa, from)
      if (ia < 0) break
      from = ia + wa.length
      for (const wb of b) {
        let fb = 0
        while (true) {
          const ib = text.indexOf(wb, fb)
          if (ib < 0) break
          fb = ib + wb.length
          const distance = Math.abs(ib - ia)
          if (distance > windowSize) continue
          if (!best || distance < best.distance) {
            best = { a: wa, b: wb, index: Math.min(ia, ib), distance }
          }
        }
      }
    }
  }
  return best
}

/**
 * 绝对化说法的降级词表。
 *
 * 只做"把话说小"，不动主语、不动工艺：改写必须长在用户自己那句话上。
 * 早先的模板是「不说一体成型，说在我们这种壁厚和摆放方式下，开模控制得比较稳」——
 * 用户讲的是光固化免开模，模板却把他写成了做注塑的人，主体整个被换掉。
 * 所以这里只允许替换用户原句里已有的词，一个原文没有的名词都不许进来。
 */
const HEDGE: Record<string, string> = {
  '分毫不差': '差别不大',
  '严丝合缝': '装得进去',
  百分百: '多数情况下',
  '100%': '多数情况下',
  绝不: '很少',
  永不: '极少',
  完全: '基本',
  彻底: '大体上',
  根本: '基本上',
  保证: '尽量',
  确保: '尽量',
  绝对: '比较',
  任何: '大多数',
  都能: '一般能',
  都可以: '一般可以',
  不用加: '基本不用加',
  不用: '基本不用',
  无需: '基本不需要',
  替代: '在部分场景下代替',
  省掉: '减少了',
  一定: '通常'
}

const HEDGE_RE = new RegExp(
  Object.keys(HEDGE)
    .sort((a, b) => b.length - a.length)
    .map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|'),
  'g'
)

/**
 * 把一句话里的绝对化说法降级。
 *
 * 两个坑都要处理：
 *   1. replace 之后的结果不能被同一条正则再匹配一次；
 *   2. 相邻的两个词可能各自被降级，接成"基本基本不用加"——
 *      "完全"换成"基本"、"不用加"换成"基本不用加"，两段正好挨着。
 * 第 2 种用收尾清理兜住：连续重复的程度副词只留一个。
 * 改写建议本身读不通，比不改还糟，所以这里宁可多一道。
 */
function soften(sentence: string): string {
  return sentence
    .replace(HEDGE_RE, (m) => HEDGE[m] ?? m)
    .replace(/(基本|大体|大概|比较|多数情况下|大多数|通常|一般)\1+/g, '$1')
    .replace(/(?:基本){2,}/g, '基本')
}

/** 1. 共现：人群/部位 × 结果 */
function detectCooccurrence(text: string, trackId: TrackId): SemanticRaw[] {
  const track = trackOf(trackId)
  const out: SemanticRaw[] = []
  const seen = new Set<string>()

  for (const s of sentencesOf(text)) {
    const pair = findPair(s.text, track.subject, track.outcome, 30)
    if (!pair) continue

    // 3D 打印这类技术赛道，必须同时有强断言才算，否则"支撑能防翘边"会被误报
    if (track.needsAssertion) {
      const hasAssertion = track.assertion.some((w) => s.text.includes(w))
      if (!hasAssertion) continue
    }

    const key = `${pair.a}|${pair.b}`
    if (seen.has(key)) continue
    seen.add(key)

    const assertionHit = track.needsAssertion
      ? track.assertion.filter((w) => s.text.includes(w)).slice(0, 2)
      : []

    const hedged = soften(s.text)
    const changed = hedged !== s.text

    out.push({
      id: `sem-cooc-${track.id}`,
      name: `${pair.a} × ${pair.b}`,
      category: '语义组合',
      severity: track.gate === 'must' ? 'high' : 'mid',
      gate: track.gate,
      // 直接引用命中的那一句，比截一段更让人看懂"为什么是这句"
      excerpt: s.text.length > 60 ? `${s.text.slice(0, 58)}…` : s.text,
      explain: track.verdict,
      basis: '参考《广告法》第二十八条：不得对商品性能、功能、效果作引人误解的宣传；平台审核按语义判定，不只看词面',
      /**
       * 改写必须长在用户原句上。
       * 模板只能做两件事：把绝对化说法换小、把结论改成带条件的描述；
       * 主语、工艺、材料一律沿用原文——用户讲光固化，建议里就不能冒出注塑。
       */
      rewrite:
        track.gate === 'must'
          ? `把结论收回到"我做了什么"：不写"${pair.a}${pair.b}"这种对别人也成立的结论，写"我在${pair.a}上试了多久、这次的结果是什么"。`
          : changed
            ? `把断言换小，主语和工艺都不动：「${hedged}」`
            : `这句里没有绝对化词，问题在"结论下得太满"。前面补一句适用范围（什么材料、什么壁厚、哪台机器），结论就能留着：在本机这个参数下，后半句照原样说。`,
      evidence: [pair.a, pair.b, ...assertionHit]
    })
  }
  return out
}

/** 2. 承诺句式 */
function detectPromise(text: string): SemanticRaw[] {
  const out: SemanticRaw[] = []
  const rules: { re: RegExp; why: string }[] = [
    { re: /(只要|只需|跟着|照着|坚持|按这个|用这个方法|按照|照做)[^。！？\n]{0,30}(就|也|一定|保证|从此)/, why: '条件 + 结果句式' },
    { re: /(\d+|[一二三四五六七八九十两]+)\s*(天|周|次|个月)[^。！？\n]{0,22}(你也能|就好了|见效|搞定|就会|便能|完全可以)/, why: '时间 + 结果句式' },
    { re: /(如果|要是)[^。！？\n]{0,24}(就)[^。！？\n]{0,24}(一定|保证|肯定|绝对|再也)/, why: '假设 + 保证句式' }
  ]
  for (const { re, why } of rules) {
    const m = re.exec(text)
    if (!m) continue
    out.push({
      id: 'sem-promise',
      name: why,
      category: '承诺结构',
      severity: 'high',
      gate: 'must',
      excerpt: excerptAround(text, m.index, m[0].length),
      explain: `这句话是「${why}」。它没有使用任何绝对化用语，但把结果做成了可复制的承诺——审核侧与"保证有效"同类。`,
      basis: '参考《广告法》第二十八条：不得对商品或服务的效果作保证性承诺',
      rewrite: '把结果从"你也能"改成"我这次是"：只讲自己的条件和结果，不替读者兜底。',
      evidence: [why, m[0].slice(0, 18)]
    })
  }
  return out
}

/** 3. 前后对比结构 */
function detectContrast(text: string, trackId: TrackId): SemanticRaw[] {
  const track = trackOf(trackId)
  const re = /(以前|之前|原来|过去|曾经)[^。！？\n]{0,50}(后来|现在|如今|换了|改成|用了|直到)/
  const m = re.exec(text)
  if (!m) return []
  const hasOutcome = track.outcome.some((w) => text.includes(w))
  if (!hasOutcome) return []
  return [
    {
      id: 'sem-contrast',
      name: '前后对比结构',
      category: '对比结构',
      severity: 'mid',
      gate: 'reach',
      excerpt: excerptAround(text, m.index, m[0].length),
      explain:
        '「以前…后来…」是效果证明的标准骨架。它不写"有效"，但结构本身已经在做效果对比，容易被判定为暗示性宣传。',
      basis: '平台对"使用前后对比"类表述按暗示性效果宣传判定',
      rewrite: '保留时间线，去掉结论：说清每个阶段做了什么调整，不把变化归因到单一产品上。',
      evidence: [m[1], m[2], hasOutcome ? '并出现了结果变化词' : ''].filter(Boolean)
    }
  ]
}

/** 4. 软引流：动作 + 目标 */
function detectDiversion(text: string): SemanticRaw[] {
  const out: SemanticRaw[] = []
  const patterns: { re: RegExp; name: string; hard: boolean }[] = [
    { re: /(看|去|进|点|戳|找)(我的|我)?(主页|简介|置顶|粉丝群|评论区)/, name: '主页与评论区引导', hard: false },
    { re: /(主页|简介|评论区|置顶|粉丝群)[^。！？\n]{0,10}(有|见|找|领取|自取|惊喜|福利)/, name: '主页暗示领取', hard: false },
    { re: /(扣|评|回复|私|发|打)\s*[0-9１-９一二三四五六七八九]/, name: '评论区扣数字', hard: false },
    { re: /(私信|私我|私聊|小窗|滴滴我|后台发我)/, name: '引导私信', hard: false },
    { re: /(加|转)(我|小号|备用号)[^。！？\n]{0,6}(微信|vx|VX|v信|薇|企鹅|Q)/, name: '站外联系方式', hard: true }
  ]
  for (const p of patterns) {
    const m = p.re.exec(text)
    if (!m) continue
    out.push({
      id: p.hard ? 'sem-diversion-hard' : 'sem-diversion',
      name: p.name,
      category: p.hard ? '站外导流' : '站内引导',
      severity: p.hard ? 'high' : 'mid',
      gate: p.hard ? 'must' : 'reach',
      excerpt: excerptAround(text, m.index, m[0].length),
      explain: p.hard
        ? '出现了把用户带到站外的引导。站外导流是平台明令禁止项，和是否写了"微信"两个字无关。'
        : '没有留任何联系方式，但完成了"把流量引到另一个位置"的动作。平台按引导意图判定，不要求出现联系方式。',
      basis: p.hard
        ? '参考《抖音社区自律公约》关于站外引流的规定'
        : '平台对"引导至主页/私信/评论区完成转化"的软引流同样纳入营销判定',
      rewrite: p.hard
        ? '删掉站外引导，改成站内互动：把"加我微信"换成"评论区说说你的情况"。'
        : '把引导改成内容本身：想给资料就直接在视频里讲完，别用"看主页"换关注。',
      evidence: [m[0]]
    })
  }
  return out
}

/** 5. 伪装极限词 */
const DISGUISED = [
  '天花板', '行业顶流', '顶流', '吊打', '秒杀同类', '闭眼入', '无脑入',
  '永不反弹', '零副作用', '断货王', '绝版', '史低', '封神', '王炸', '唯一选择'
]

function detectDisguised(text: string): SemanticRaw[] {
  const hit = DISGUISED.find((w) => text.includes(w))
  if (!hit) return []
  const commercial = /(链接|橱窗|小黄车|团购|下单|购买|同款|优惠|券|价格|元|包邮)/.test(text)
  const idx = text.indexOf(hit)
  return [
    {
      id: 'sem-disguised-absolute',
      name: `伪装极限词（${hit}）`,
      category: '广告合规',
      severity: commercial ? 'high' : 'mid',
      gate: commercial ? 'must' : 'reach',
      excerpt: excerptAround(text, idx, hit.length),
      explain: commercial
        ? `「${hit}」在这里替代了"最好""第一"，配合购买信息出现，属于绝对化用语换皮，判定口径和原词一致。`
        : `「${hit}」是绝对化表述的口语替代，单独出现风险较低，但在商品语境里会被按绝对化用语处理。`,
      basis: '参考《广告法》第九条：不得使用"国家级""最高级""最佳"等用语',
      rewrite: `换成可验证的描述：把「${hit}」改成具体数据或对比范围，比如"在我们测过的 8 款里，这款最轻"。`,
      evidence: [hit]
    }
  ]
}

/** 6. 商业推广未标广告 */
function detectMissingAdLabel(text: string): SemanticRaw[] {
  const commercial = /(链接|橱窗|小黄车|团购|下单|购买|同款|优惠|折扣|券|带货|品牌方|包邮)/.test(text)
  const labeled = /(广告|合作|赞助|推广|品牌方提供|含推广)/.test(text)
  if (!commercial || labeled) return []
  const m = /(链接|橱窗|小黄车|团购|下单|购买|同款|优惠|折扣|券|带货|包邮)/.exec(text)
  return [
    {
      id: 'sem-ad-label',
      name: '推广未标广告',
      category: '商业推广',
      severity: 'mid',
      gate: 'reach',
      excerpt: excerptAround(text, m?.index ?? 0, 8),
      explain:
        '出现了购买指向，但全文没有"广告/合作/赞助"这类标识。属于商业推广未显著标明，会影响分发，也是监管重点。',
      basis: '参考《互联网广告管理办法》：通过知识介绍、体验分享等形式推销商品并附加购买方式的，应当显著标明"广告"',
      rewrite: '在文案开头或结尾补一句"本视频含商业合作"，同时确认发布时勾选广告标识。',
      evidence: [m?.[0] ?? '购买指向']
    }
  ]
}

/**
 * 跑完五类结构检测。
 * 输入整段原文，输出可直接并入 Finding 的命中项。
 */
export function detectSemantic(text: string, trackId: TrackId = 'general'): SemanticRaw[] {
  if (!text || text.trim().length < 4) return []
  const all = [
    ...detectCooccurrence(text, trackId),
    ...detectPromise(text),
    ...detectContrast(text, trackId),
    ...detectDiversion(text),
    ...detectDisguised(text),
    ...detectMissingAdLabel(text)
  ]
  // 同一个 id 只留第一条，避免一段话里反复报同类
  const seen = new Set<string>()
  return all.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
}
