import type { AccountInfo, FieldMapEntry, HarvestCapture, Video, VideoMetrics } from '@shared/types'

/**
 * 归一化层
 * 抖音的字段名会变，但语义不会变。这里用"别名表 + 深度遍历"找数据，
 * 而不是写死某个接口的固定路径；别名可以在 用户目录/fieldmap.json 里扩充。
 */

const ID_KEYS = ['aweme_id', 'item_id', 'awemeid', 'itemid', 'group_id']
/**
 * work_list 里除了 aweme_list，还有一份创作者口径的 items[]：
 *   { id, description, create_time, metrics: { completion_rate, completion_rate_5s,
 *     bounce_rate_2s, avg_view_second, view_count, like_count, ... } }
 * 完播率（completion_rate）只在这里有，aweme_list 的 statistics 里没有。
 * 这份的 id 就叫 id，标题叫 description，所以要单独认一次。
 */
const TITLE_KEYS = ['desc', 'description', 'title', 'item_title', 'caption', 'share_title']
const DURATION_KEYS = ['duration', 'duration_ms', 'video_duration', 'item_duration']
const PUBLISH_KEYS = ['create_time', 'publish_time', 'createtime', 'gmt_create', 'release_time']
const FOLLOWER_KEYS = ['follower_count', 'followercount', 'mplatform_followers_count', 'fans_count', 'fanscount']
const NICK_KEYS = ['nickname', 'nick_name', 'name']
const NESTED = ['statistics', 'stats', 'metrics', 'counts', 'data', 'status']
/** 比率字段：0 是有效值（完播率 0%），合并时不能当成"没采到"丢掉 */
const RATE_KEYS = ['exit2s', 'finish5s', 'finishRate', 'coverCtr', 'avgPlaySec']

/**
 * 只有这些接口里的 aweme 才算"我的作品"。
 *
 * 之前的做法是把所有 douyin.com 的 JSON 全深度遍历一遍，凡是长得像视频的就收。
 * 结果「创作者学院」的课程列表（/web/api/creator/school/course/）里
 * 十几条官方教学视频被当成作品写进了账号——一个只有 2 条作品的号显示 13 条。
 * 推荐流、热榜同理。所以这里必须先按接口收窄。
 */
const VIDEO_ENDPOINTS = [
  /\/creator\/pc\/work_list/,
  /item_analysis\/item_performance/,
  /item_analysis\/item_detail/,
  /\/creator\/pc\/item_list/,
  /\/creator\/pc\/content\/list/
]

function isVideoSource(url: string): boolean {
  return VIDEO_ENDPOINTS.some((re) => re.test(url))
}


type Obj = Record<string, unknown>

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function walk(node: unknown, visit: (o: Obj) => void, depth = 0): void {
  if (depth > 10 || node === null || node === undefined) return
  if (Array.isArray(node)) {
    for (let i = 0; i < Math.min(node.length, 300); i += 1) walk(node[i], visit, depth + 1)
    return
  }
  if (!isObj(node)) return
  visit(node)
  for (const value of Object.values(node)) {
    if (isObj(value) || Array.isArray(value)) walk(value, visit, depth + 1)
  }
}

/** 把对象自身与一层常见容器摊平成小写键表，便于别名匹配 */
function flatOf(obj: Obj): Map<string, unknown> {
  const map = new Map<string, unknown>()
  for (const [k, v] of Object.entries(obj)) {
    map.set(k.toLowerCase(), v)
  }
  for (const key of NESTED) {
    const nested = obj[key]
    if (isObj(nested)) {
      for (const [k, v] of Object.entries(nested)) {
        if (!map.has(k.toLowerCase())) map.set(k.toLowerCase(), v)
      }
    }
  }
  return map
}

function pick(flat: Map<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const v = flat.get(key.toLowerCase())
    if (v !== undefined && v !== null && v !== '') return v
  }
  return undefined
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/[,%]/g, ''))
    if (Number.isFinite(n)) return n
  }
  return null
}

/** 比例统一到 0-1：35 / "35%" / 0.35 都能处理 */
function toRate(v: unknown): number | null {
  const n = toNum(v)
  if (n === null || n < 0) return null
  if (n > 1.5) return Math.min(1, n / 100)
  return Math.min(1, n)
}

function toSeconds(v: unknown, key = ''): number | null {
  const n = toNum(v)
  if (n === null || n <= 0) return null
  if (key.includes('_ms') || n > 1200) return Math.round((n / 1000) * 10) / 10
  return Math.round(n * 10) / 10
}

function toTs(v: unknown): number | null {
  const n = toNum(v)
  if (n === null || n <= 0) return null
  return n > 1e12 ? Math.round(n) : Math.round(n * 1000)
}

function tagsOf(obj: Obj): string[] {
  const out = new Set<string>()
  const collect = (arr: unknown) => {
    if (!Array.isArray(arr)) return
    for (const item of arr) {
      if (typeof item === 'string') out.add(item.replace(/^#/, '').trim())
      else if (isObj(item)) {
        const name = item.hashtag_name ?? item.cha_name ?? item.tag_name ?? item.name
        if (typeof name === 'string') out.add(name.replace(/^#/, '').trim())
      }
    }
  }
  collect(obj.text_extra)
  collect(obj.cha_list)
  collect(obj.tag_list)
  collect(obj.tags)
  return [...out].filter((t) => t.length > 0 && t.length <= 24).slice(0, 10)
}

function coverOf(obj: Obj): string {
  // work_list 里的封面不在条目顶层，而是嵌在 video 子对象里：
  //   item.video.cover.url_list[0]
  // 顶层那批字段（cover / origin_cover / horizontal_cover）是其他接口的形状，
  // 两处都试一次，哪个有值用哪个。
  const nested = isObj(obj.video) ? (obj.video as Obj) : null
  const candidates = [
    obj.cover,
    obj.cover_url,
    obj.origin_cover,
    obj.dynamic_cover,
    obj.horizontal_cover,
    nested?.cover,
    nested?.origin_cover,
    nested?.dynamic_cover,
    nested?.cover_medium
  ]
  for (const c of candidates) {
    if (typeof c === 'string' && c.startsWith('http')) return c
    if (isObj(c)) {
      const list = c.url_list
      if (Array.isArray(list)) {
        const first = list.find((u) => typeof u === 'string' && u.startsWith('http'))
        if (typeof first === 'string') return first
      }
      if (typeof c.url === 'string') return c.url
    }
  }
  return ''
}

export interface NormalizeResult {
  account: AccountInfo | null
  videos: Video[]
  hits: { videos: number; account: boolean; details: number }
  /** work_list 声明的作品总数；用来判断这次是否抓全，决定能不能安全清理旧数据 */
  totalHint: number | null
  /** 被归属校验挡掉的条数：诊断时能看出「到底拦了多少别人的视频」 */
  rejected: number
}

export function normalizeCaptures(caps: HarvestCapture[], fieldMap: FieldMapEntry[]): NormalizeResult {
  const keys = new Map(fieldMap.map((e) => [e.metric, e.keys]))
  const k = (metric: string, fallback: string[]) => keys.get(metric) ?? fallback

  // 两遍扫描，先解析一次 JSON，避免重复 parse
  const parsed: { url: string; json: unknown }[] = []
  for (const cap of caps) {
    try {
      parsed.push({ url: cap.url, json: JSON.parse(cap.body) })
    } catch {
      /* 非 JSON 响应，跳过 */
    }
  }

  // ---------- 第一遍：找账号信息（不受接口限制，首页/总览都可能带）----------
  let account: AccountInfo | null = null
  for (const { json } of parsed) {
    if (account) break
    walk(json, (obj) => {
      if (account) return
      const flat = flatOf(obj)
      const followerNum = toNum(pick(flat, k('followerCount', FOLLOWER_KEYS)))
      const nick = pick(flat, NICK_KEYS)
      if (followerNum === null || followerNum < 0) return
      if (typeof nick !== 'string' || nick.length === 0 || nick.length >= 40) return
      account = {
        nickname: nick,
        avatar: coverOf(obj) || (isObj(obj.avatar_thumb) ? coverOf({ cover: obj.avatar_thumb }) : ''),
        uid: String(pick(flat, ['uid', 'sec_uid', 'unique_id']) ?? ''),
        followerCount: followerNum,
        followingCount: toNum(pick(flat, ['following_count', 'followingcount'])) ?? 0,
        totalLike: toNum(pick(flat, ['total_favorited', 'like_count', 'total_like'])) ?? 0,
        signature: String(pick(flat, ['signature', 'bio']) ?? ''),
        updatedAt: Date.now()
      }
    })
  }

  // ---------- 第二遍：收作品（限白名单接口 + 校验作者归属）----------
  const videos = new Map<string, Video>()
  let detailHits = 0
  let totalHint: number | null = null
  let rejected = 0
  // account 是在 walk 回调里赋值的，TS 的控制流分析不追踪闭包内赋值，
  // 会把这里收窄成 null；显式声明一次，拿到的才是真实的账号对象
  const ownerUid = (account as AccountInfo | null)?.uid ?? ''

  for (const { url, json } of parsed) {
    if (!isVideoSource(url)) continue

    // work_list 的 total 是账号作品总数，最权威
    if (isObj(json) && typeof (json as Obj).total === 'number') {
      const t = (json as Obj).total as number
      if (Number.isFinite(t) && t >= 0) totalHint = t
    }

    walk(json, (obj) => {
      const flat0 = flatOf(obj)
      let id = pick(flat0, ID_KEYS)
      // 创作者口径的 items[] 用 id + metrics，只有在带 metrics 容器时才认这个 id，
      // 免得把 music.id / user.id 这类数字 id 误当成作品
      if (id === undefined && isObj(obj.metrics) && typeof obj.id === 'string' && /^\d{6,}$/.test(obj.id)) {
        id = obj.id
      }
      if (id === undefined) return
      const idStr = String(id)
      if (!/^\d{6,}$/.test(idStr) && !idStr.startsWith('demo-')) return

      // 归属校验：有 author.uid 且和当前账号不一致，就是别人的视频
      const authorObj = obj.author
      const authorUid = isObj(authorObj) && authorObj.uid != null ? String(authorObj.uid) : ''
      if (ownerUid && authorUid && authorUid !== ownerUid) {
        rejected += 1
        return
      }

      const flat = flatOf(obj)
      const play = toNum(pick(flat, k('playCount', ['play_count', 'playcount', 'play_cnt', 'view_count'])))
      const hasTitle = typeof pick(flat, TITLE_KEYS) === 'string'
      const duration = toSeconds(pick(flat, DURATION_KEYS), 'duration')

      const rateKeys = [
        ...k('exit2s', []),
        ...k('finish5s', []),
        ...k('finishRate', []),
        ...k('coverCtr', []),
        ...k('avgPlaySec', [])
      ]
      const hasRate = rateKeys.some((key) => flat.has(key.toLowerCase()))

      if (play === null && !hasRate) return
      if (!hasTitle && !hasRate) return

      const metrics: VideoMetrics = {
        playCount: play ?? 0,
        likeCount: toNum(pick(flat, k('likeCount', ['digg_count', 'like_count']))) ?? 0,
        commentCount: toNum(pick(flat, k('commentCount', ['comment_count']))) ?? 0,
        shareCount: toNum(pick(flat, k('shareCount', ['share_count', 'forward_count']))) ?? 0,
        collectCount: toNum(pick(flat, k('collectCount', ['collect_count', 'favorite_count']))) ?? 0,
        durationSec: duration ?? 0,
        exit2s: toRate(pick(flat, k('exit2s', ['exit_rate_2s', 'bounce_rate_2s']))),
        finish5s: toRate(pick(flat, k('finish5s', ['finish_rate_5s', 'play_rate_5s', 'completion_rate_5s']))),
        // work_list 的 items[].metrics.completion_rate 就是整体完播率（0–1 的小数字符串）
        finishRate: toRate(pick(flat, k('finishRate', ['completion_rate', 'finish_rate', 'complete_rate']))),
        coverCtr: toRate(pick(flat, k('coverCtr', ['cover_click_rate', 'click_rate', 'ctr']))),
        avgPlaySec: toSeconds(pick(flat, k('avgPlaySec', ['avg_play_duration', 'avg_view_second']))),
        retention: null
      }

      if (hasRate) detailHits += 1

      const title = String(pick(flat, TITLE_KEYS) ?? '')
      const existing = videos.get(idStr)
      const next: Video = {
        awemeId: idStr,
        title: title.slice(0, 120),
        desc: title,
        cover: coverOf(obj),
        tags: tagsOf(obj),
        publishAt: toTs(pick(flat, PUBLISH_KEYS)) ?? Date.now(),
        capturedAt: Date.now(),
        source: 'harvest',
        metrics
      }

      if (!existing) {
        videos.set(idStr, next)
      } else {
        // 合并：列表页给累计量，详情页给留存率，两边都要。
        // 计数类的 0 代表"这个来源没给"，不覆盖；比率类的 0 是真值（完播率 0% 就是 0%），要覆盖。
        const merged: VideoMetrics = { ...existing.metrics }
        for (const [key, value] of Object.entries(next.metrics)) {
          if (value === null || value === undefined) continue
          if (value === 0 && !RATE_KEYS.includes(key)) continue
          ;(merged as unknown as Record<string, unknown>)[key] = value
        }
        merged.retention = existing.metrics.retention ?? next.metrics.retention
        videos.set(idStr, {
          ...existing,
          title: existing.title || next.title,
          cover: existing.cover || next.cover,
          tags: existing.tags.length ? existing.tags : next.tags,
          publishAt: existing.publishAt || next.publishAt,
          metrics: merged
        })
      }
    })

    // work_list 的 aweme_list 与 items 一一对应，但 items[].id 是 number：
    // int64 超过 2^53 会被 JSON.parse 截断（尾数变成 0），跟 aweme_id 对不上。
    // 之前只认 typeof id === 'string' 的 items[]，翻页拿到的 number id 全被丢掉，
    // 于是除首页外，完播率（completion_rate）一直是空的。
    // 这里按同一页内的顺序配对（同一页里 create_time、description 都对得上）。
    if (isObj(json) && Array.isArray((json as Obj).aweme_list) && Array.isArray((json as Obj).items)) {
      const awemeList = (json as Obj).aweme_list as unknown[]
      const items = (json as Obj).items as unknown[]
      const n = Math.min(awemeList.length, items.length)
      for (let i = 0; i < n; i += 1) {
        const a = awemeList[i]
        const it = items[i]
        if (!isObj(a) || !isObj(it)) continue
        const aid = String(pick(flatOf(a), ID_KEYS) ?? '')
        const v = videos.get(aid)
        if (!aid || !v) continue
        const flatIt = flatOf(it)
        // 只补比率类（items[].metrics）；计数仍以 aweme_list 的 statistics 为准
        const patch: Partial<VideoMetrics> = {
          exit2s: toRate(pick(flatIt, k('exit2s', ['exit_rate_2s', 'bounce_rate_2s']))),
          finish5s: toRate(pick(flatIt, k('finish5s', ['finish_rate_5s', 'play_rate_5s', 'completion_rate_5s']))),
          finishRate: toRate(pick(flatIt, k('finishRate', ['completion_rate', 'finish_rate', 'complete_rate']))),
          avgPlaySec: toSeconds(pick(flatIt, k('avgPlaySec', ['avg_play_duration', 'avg_view_second'])))
        }
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === undefined) continue
          ;(v.metrics as unknown as Record<string, unknown>)[key] = value
        }
      }
    }
  }

  return {
    account,
    videos: [...videos.values()],
    hits: { videos: videos.size, account: Boolean(account), details: detailHits },
    totalHint,
    rejected
  }
}

/** 诊断：给用户看"这次抓到了什么"，便于改版后定位问题 */
export function summarizeCaptures(caps: HarvestCapture[]): { url: string; size: number; status: number }[] {
  const map = new Map<string, { url: string; size: number; status: number }>()
  for (const c of caps) {
    const key = c.url.split('?')[0]
    const prev = map.get(key)
    map.set(key, { url: key, size: Math.max(prev?.size ?? 0, c.body.length), status: c.status })
  }
  return [...map.values()].sort((a, b) => b.size - a.size).slice(0, 40)
}
