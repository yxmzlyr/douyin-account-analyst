import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from './db'
import { getAiKey, loadSettings, saveSettings, setAiKey, appendLog } from './store'
import { parseCurveShot, listShots } from './vision'

/**
 * 读图链路的自测：不开界面、不花钱，用本机 mock 模型服务把
 * 「HTTP 调用 → JSON 解析 → 校验层 → 落库 → 回读」整条路跑一遍。
 *
 * 为什么需要这个：读图是这一版新增的主链路，但不配真实 Key 就跑不动。
 * 只靠单元断言只能证明校验层对，证明不了 fetch、dataURL 拆分、错误文案、
 * 同图去重、库表字段这些"粘合处"没错。这里把假模型架在真实 HTTP 上，
 * 让被测代码走它本来要走的那条路。
 *
 * 三个用例对应三种必须分开处理的结果：
 *   1. 读对了      → 必须 ok:true 且点数、跨度、修复记录都对；
 *   2. 同图再读一次 → 必须被指纹挡住，不重复落库；
 *   3. 图不对/读糊了 → 必须 ok:false 且给出人能照着做的提示，不许糊一条假曲线。
 */

interface Case {
  name: string
  kind: 'retention' | 'play' | 'exit2s' | 'finish5s'
  durationSec: number | null
  reply: string
  expect: {
    ok: boolean
    points?: number
    spanSec?: number
    minConfidence?: number
    repairsAtLeast?: number
    messageHas?: string[]
  }
}

/** 一条正常的留存曲线：40 秒、12 个点、单调下降 */
const GOOD_RETENTION = JSON.stringify({
  durationSec: 40,
  title: '观众留存曲线',
  confidence: 0.86,
  note: '读的是蓝紫色那条留存线',
  points: Array.from({ length: 12 }, (_, i) => {
    const t = i / 11
    // 前 5 秒掉得最快，符合真实留存形状
    const v = Math.max(0.18, Math.exp(-2.3 * t) * 0.98 + 0.08)
    return { t: Math.round(t * 1000) / 1000, v: Math.round(v * 1000) / 1000, conf: 0.9 }
  })
})

/** 播放走势：横轴带年份，纵轴最高刻度 1000 */
const GOOD_PLAY = JSON.stringify({
  xStart: '2025-11-30',
  xEnd: '2025-12-04',
  yMax: 1000,
  confidence: 0.8,
  note: '读的是累计播放折线',
  points: [
    { t: 0, v: 0.12, conf: 0.9 },
    { t: 0.25, v: 0.34, conf: 0.9 },
    { t: 0.5, v: 0.52, conf: 0.9 },
    { t: 0.75, v: 0.61, conf: 0.9 },
    { t: 1, v: 0.66, conf: 0.9 }
  ]
})

const CASES: Case[] = [
  {
    name: '留存图读对了',
    kind: 'retention',
    durationSec: 41,
    reply: GOOD_RETENTION,
    expect: { ok: true, points: 12, spanSec: 40, minConfidence: 0.8 }
  },
  {
    name: '播放走势读对了（横轴带年份）',
    kind: 'play',
    durationSec: null,
    reply: GOOD_PLAY,
    expect: { ok: true, points: 5, minConfidence: 0.7 }
  },
  {
    name: '横轴没有年份（必须拒绝）',
    kind: 'play',
    durationSec: null,
    reply: JSON.stringify({
      xStart: '11/30',
      xEnd: '12/04',
      yMax: 1000,
      points: GOOD_PLAY ? JSON.parse(GOOD_PLAY).points : []
    }),
    expect: { ok: false, messageHas: ['横轴'] }
  },
  {
    name: '纵轴没有刻度（必须拒绝）',
    kind: 'exit2s',
    durationSec: null,
    reply: JSON.stringify({
      xStart: '2025-11-30',
      xEnd: '2025-12-04',
      points: [
        { t: 0, v: 0.3 },
        { t: 0.5, v: 0.28 },
        { t: 1, v: 0.26 }
      ]
    }),
    expect: { ok: false, messageHas: ['纵轴'] }
  },
  {
    name: '曲线上读到回弹（必须修正并留下记录）',
    kind: 'retention',
    durationSec: 30,
    reply: JSON.stringify({
      durationSec: 30,
      confidence: 0.6,
      note: '可能是读到了网格线',
      points: [
        { t: 0, v: 1, conf: 0.9 },
        { t: 0.2, v: 0.7, conf: 0.9 },
        { t: 0.4, v: 0.8, conf: 0.9 },
        { t: 0.6, v: 0.55, conf: 0.9 },
        { t: 0.8, v: 0.44, conf: 0.9 },
        { t: 1, v: 0.36, conf: 0.9 }
      ]
    }),
    expect: { ok: true, repairsAtLeast: 1 }
  },
  {
    name: '根本不是图表（必须拒绝，且说清看到的是什么）',
    kind: 'retention',
    durationSec: 41,
    reply: JSON.stringify({
      confidence: 0,
      note: '这是一张作品封面和数字卡片，没有折线',
      points: []
    }),
    expect: { ok: false, messageHas: ['留存'] }
  },
  {
    name: '模型返回的不是 JSON（必须拒绝）',
    kind: 'retention',
    durationSec: 41,
    reply: '抱歉，我无法读取这张图片中的曲线数据。',
    expect: { ok: false, messageHas: ['解析'] }
  }
]

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

/**
 * 每个用例要一张"不同的图"。
 *
 * 去重是按图片指纹（sha1 of base64）判的，所有用例复用同一串 base64 时，
 * 除了第一条，其余全会被当成"同图已读过"挡掉——这是被测逻辑正确、
 * 测试用例写错了。给每张图尾接一段不同的合法 base64，指纹不同、图片内容
 * 对 mock 无所谓，去重链路才能被单独验证到。
 */
function uniqueImage(seed: number): string {
  const tail = Buffer.from(`seed-${seed}`).toString('base64')
  return `data:image/png;base64,${PNG_1PX}${tail}`
}

function startMockServer(replies: string[]): Promise<{ port: number; close: () => Promise<void> }> {
  let i = 0
  const server = http.createServer((req, res) => {
    if (!req.url?.includes('/chat/completions')) {
      res.writeHead(404).end('not found')
      return
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      const reply = replies[Math.min(i, replies.length - 1)]
      i += 1
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ choices: [{ message: { content: reply } }] }))
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      resolve({
        port,
        close: () => new Promise<void>((done) => server.close(() => done()))
      })
    })
  })
}

export async function runShotTest(): Promise<void> {
  const lines: string[] = []
  const ok = (t: string): void => {
    lines.push(`  PASS  ${t}`)
  }
  const bad = (t: string, detail: string): void => {
    lines.push(`  FAIL  ${t} —— ${detail}`)
  }

  // mock 按调用顺序逐条回放：前 N 条是 CASES 各自的回答，
  // 后面两条留给"同图再读"和"换一张图再读"——它们都要一次正常读数，
  // 才能只测去重与落库，不被模型回答干扰
  const mock = await startMockServer([...CASES.map((c) => c.reply), GOOD_RETENTION, GOOD_RETENTION])
  const before = loadSettings()
  // 先留住原来的 Key 明文，跑完按原样写回；否则自测一次就把用户的 Key 抹掉了
  const beforeKey = getAiKey()

  try {
    // 假配置：指向本机 mock，Key 用占位串（mock 不校验）
    saveSettings({
      ai: { ...before.ai, enabled: true, baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'mock', visionModel: 'mock-vision' }
    })
    setAiKey('test-key-for-local-mock')

    const dataUrl = uniqueImage(1)
    const videoId = '__shot_test__'
    const db = getDb()
    db.prepare('DELETE FROM curve_shots WHERE video_id = ?').run(videoId)

    let passed = 0
    let failed = 0

    for (const [idx, c] of CASES.entries()) {
      const res = await parseCurveShot({
        dataUrl: uniqueImage(idx + 10),
        videoId,
        kind: c.kind,
        durationSec: c.durationSec
      })
      const tag = `[${c.kind}] ${c.name}`

      if (res.ok !== c.expect.ok) {
        bad(tag, `期望 ok=${c.expect.ok}，实际 ok=${res.ok}｜${res.message}`)
        failed += 1
        continue
      }
      if (!c.expect.ok) {
        const need = c.expect.messageHas ?? []
        const miss = need.filter((w) => !res.message.includes(w))
        if (miss.length) {
          bad(tag, `提示里缺关键词 ${miss.join('/')}，实际：${res.message}`)
          failed += 1
          continue
        }
        if (!res.message.trim()) {
          bad(tag, '拒绝时没有给出任何提示文字')
          failed += 1
          continue
        }
        ok(`${tag} → 拒绝并说明：${res.message.slice(0, 60)}`)
        passed += 1
        continue
      }

      const shot = res.shot
      if (!shot) {
        bad(tag, 'ok:true 但没有返回读数记录')
        failed += 1
        continue
      }
      if (c.expect.points && shot.points.length !== c.expect.points) {
        bad(tag, `点数期望 ${c.expect.points}，实际 ${shot.points.length}`)
        failed += 1
        continue
      }
      if (c.expect.spanSec && Math.abs((shot.spanSec ?? 0) - c.expect.spanSec) > 0.5) {
        bad(tag, `跨度期望 ${c.expect.spanSec}，实际 ${shot.spanSec}`)
        failed += 1
        continue
      }
      if (c.expect.minConfidence && shot.confidence < c.expect.minConfidence) {
        bad(tag, `置信度期望 ≥${c.expect.minConfidence}，实际 ${shot.confidence}`)
        failed += 1
        continue
      }
      if (c.expect.repairsAtLeast && shot.repairs.length < c.expect.repairsAtLeast) {
        bad(tag, `期望至少 ${c.expect.repairsAtLeast} 条修正记录，实际 ${shot.repairs.length}`)
        failed += 1
        continue
      }
      // 落库要真的落下来：从库里回读，而不是信返回值
      const row = db
        .prepare('SELECT points, confidence FROM curve_shots WHERE id = ?')
        .get(shot.id) as { points: string; confidence: number } | undefined
      if (!row) {
        bad(tag, '返回值有 id，但库里查不到这一行')
        failed += 1
        continue
      }
      const stored = JSON.parse(row.points) as { x: number; v: number }[]
      if (stored.length !== shot.points.length) {
        bad(tag, `库里 ${stored.length} 个点，返回 ${shot.points.length} 个，不一致`)
        failed += 1
        continue
      }
      ok(`${tag} → ${stored.length} 点 / 跨度 ${shot.spanSec ?? '-'} / 置信 ${shot.confidence}`)
      passed += 1
    }

    // 同图去重：拿第一条用例那张图（已经落过库）再读一次，必须被指纹挡住
    const firstImage = uniqueImage(10)
    const again = await parseCurveShot({ dataUrl: firstImage, videoId, kind: 'retention', durationSec: 41 })
    if (again.ok) {
      bad('同图再读一次', '被重复落库了')
      failed += 1
    } else if (!again.message.includes('读过') && !again.message.includes('重复')) {
      bad('同图再读一次', `被拒绝了但原因说得不明不白：${again.message}`)
      failed += 1
    } else {
      ok(`同图再读一次 → ${again.message}`)
      passed += 1
    }

    // 不同图（换一张）必须能落库，证明去重是按图不是按作品
    const other = await parseCurveShot({ dataUrl: uniqueImage(99), videoId, kind: 'retention', durationSec: 41 })
    if (!other.ok) {
      bad('换一张图再读', `应当落库，实际被拒：${other.message}`)
      failed += 1
    } else {
      ok('换一张图再读 → 正常落库（去重按图片指纹，不按作品）')
      passed += 1
    }

    // 读图列表：记录条数与排序
    const shots = listShots(videoId)
    if (shots.length < 4) {
      bad('读图记录回读', `期望至少 4 条，实际 ${shots.length}`)
      failed += 1
    } else {
      const sorted = shots.every((s, i) => i === 0 || shots[i - 1].capturedAt >= s.capturedAt)
      if (!sorted) {
        bad('读图记录回读', '没有按时间倒序')
        failed += 1
      } else {
        ok(`读图记录回读 → ${shots.length} 条，按时间倒序`)
        passed += 1
      }
    }

    // 非图片必须挡在门外，不进网络
    const notImage = await parseCurveShot({ dataUrl: 'data:application/pdf;base64,AAAA', videoId, kind: 'retention', durationSec: 41 })
    if (notImage.ok || !notImage.message.includes('PNG')) {
      bad('非图片被挡住', `实际：ok=${notImage.ok} ${notImage.message}`)
      failed += 1
    } else {
      ok(`非图片被挡住 → ${notImage.message}`)
      passed += 1
    }

    lines.push('')
    lines.push(`读图链路自测：${passed} 通过 / ${failed} 失败`)
    db.prepare('DELETE FROM curve_shots WHERE video_id = ?').run(videoId)

    for (const line of lines) appendLog(`[shot-test] ${line}`)
    console.log(lines.join('\n'))
    process.exitCode = failed === 0 ? 0 : 1
  } finally {
    // 还原配置：自测不能把用户的 ai 设置和 Key 改掉
    saveSettings({ ai: before.ai })
    setAiKey(beforeKey)
    await mock.close()
  }
}
