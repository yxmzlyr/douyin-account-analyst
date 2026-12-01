import type { Finding } from '../types'

/**
 * 语境判定层（借鉴 yuwen-publish-precheck 的两层检测思路）
 *
 * 词面命中只是「值得看一眼的线索」，不等于违规。同一句话换个语境，
 * 性质完全不同：
 *
 *   「月入过万」写在我自己的经历里 → 记录
 *   「月入过万」后面挂着卖课链接   → 收益承诺，违规
 *
 * 这一层做的就是在命中项周围找语境信号，把「线索」分级为：
 *   confirmed  语境也支持 → 确实是问题
 *   weak       语境中立     → 建议改，但别慌
 *   false-alarm 语境反而在否定它 → 大概率误判
 *
 * 只看命中位置前后各一段，不调用大模型——本地秒级，离线可用。
 */

export type Verdict = 'confirmed' | 'weak' | 'false-alarm'

export interface ContextVerdict {
  verdict: Verdict
  label: string
  reason: string
}

/**
 * 语境信号表。
 *
 * 每条信号是「正则 + 方向 + 解释」：
 *   against 表示这个信号让命中更像真问题
 *   for     表示这个信号在替它开脱（多在个人经历、否定、引用里）
 */
interface Signal {
  re: RegExp
  kind: 'against' | 'for'
  reason: string
}

/** 让命中更像真问题的语境：卖货、导流、催单、承诺 */
const AGAINST: Signal[] = [
  { re: /(下单|购买|链接|橱窗|小黄车|拍下|咨询|私信|加[Vv微]|扫码)/, kind: 'against', reason: '附近有购买或导流引导，说明这句是在推销' },
  { re: /(优惠|折扣|立减|原价|现价|限时|仅剩|最后\s*\d+\s*(名|个|天))/, kind: 'against', reason: '附近有促销催单话术，属于营销场景' },
  { re: /(保证|承诺|包|一定|绝对|百分百|无效退款)/, kind: 'against', reason: '附近有保证性措辞，强化了承诺性质' },
  { re: /(课程|训练营|学员|报名|学费|收费|报价)/, kind: 'against', reason: '附近提到收费项目，承诺会直接被认定为收益保证' },
  { re: /(功效|疗程|坚持吃|坚持用|每天用|一周后|一个月后)/, kind: 'against', reason: '附近有用法用量或时间承诺，接近功效宣称' }
]

/** 替它开脱的语境：个人经历、否定、引用、对比、科普 */
const FOR: Signal[] = [
  { re: /(我|自己|个人)(当时|之前|第一次|试过|测过|做完|经历)/, kind: 'for', reason: '这是第一人称经历叙述，讲事实不等于作承诺' },
  { re: /(不建议|别|不要|切勿|避免|千万别|最好不要)/, kind: 'for', reason: '这句话本身在劝阻，属于提醒而非宣传' },
  { re: /(据说|听说|有人说|网上说|据传|号称|自称)/, kind: 'for', reason: '这是转述他人说法，不是自己作承诺' },
  { re: /(翻车|失败|踩坑|亏了|没用|踩雷|后悔)/, kind: 'for', reason: '在讲失败或反面经验，属于复盘而非宣传' },
  { re: /(区别|对比|相比|不同于|而不是|并不)/, kind: 'for', reason: '这是对比或辨析语境，用词是在说明差异' }
]

/** 取命中位置前 40 字、后 40 字作为语境窗口 */
function windowOf(text: string, excerpt: string): string {
  const i = text.indexOf(excerpt.replace(/…/g, '').slice(0, 12))
  if (i < 0) return text.slice(0, 160)
  return text.slice(Math.max(0, i - 40), Math.min(text.length, i + excerpt.length + 40))
}

/**
 * 对一组命中项做语境复核。
 *
 * 输入是整段原文（不是截断的 excerpt），因为语境要靠前后文。
 */
export function judgeByContext(fullText: string, findings: Finding[]): { finding: Finding; context: ContextVerdict }[] {
  return findings.map((f) => {
    const win = windowOf(fullText, f.excerpt)
    const against = AGAINST.filter((s) => s.re.test(win))
    const support = FOR.filter((s) => s.re.test(win))

    // 推销场景优先：只要附近有购买/导流/催单，就不该被"个人经历"洗白
    const isSelling = against.some((s) => /购买|导流|促销|保证|收费/.test(s.reason))

    if (isSelling) {
      return {
        finding: f,
        context: {
          verdict: 'confirmed' as Verdict,
          label: '实质问题',
          reason: `${against[0].reason}。这种情况下用词会被当作宣传承诺，建议直接改。`
        }
      }
    }

    if (support.length && !against.length) {
      return {
        finding: f,
        context: {
          verdict: 'false-alarm' as Verdict,
          label: '大概率误判',
          reason: `${support[0].reason}。平台机检可能仍会扫到，但人工复核一般不判违规。`
        }
      }
    }

    if (support.length && against.length) {
      return {
        finding: f,
        context: {
          verdict: 'weak' as Verdict,
          label: '需要看语境',
          reason: `一方面${support[0].reason}，另一方面${against[0].reason}。建议改掉，把风险降到零。`
        }
      }
    }

    return {
      finding: f,
      context: {
        verdict: 'weak' as Verdict,
        label: '建议修改',
        reason: '附近没有明确的推销或经历语境，按保守处理——改掉最省心。'
      }
    }
  })
}

/**
 * 按语境把命中分成三档，给界面分组用。
 * 分数只扣「实质问题」和「建议修改」，「大概率误判」不扣分。
 */
export function groupByVerdict(
  items: { finding: Finding; context: ContextVerdict }[]
): { confirmed: Finding[]; weak: Finding[]; falseAlarm: Finding[] } {
  return {
    confirmed: items.filter((x) => x.context.verdict === 'confirmed').map((x) => x.finding),
    weak: items.filter((x) => x.context.verdict === 'weak').map((x) => x.finding),
    falseAlarm: items.filter((x) => x.context.verdict === 'false-alarm').map((x) => x.finding)
  }
}
