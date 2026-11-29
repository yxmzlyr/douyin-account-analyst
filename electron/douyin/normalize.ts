import type { AccountInfo, FieldMapEntry, HarvestCapture, Video, VideoMetrics } from '@shared/types'

/**
 * 归一化层
 * 抖音的字段名会变，但语义不会变。这里用"别名表 + 深度遍历"找数据，
 * 而不是写死某个接口的固定路径；别名可以在 用户目录/fieldmap.json 里扩充。
 */

const ID_KEYS = ['aweme_id', 'item_id', 'awemeid', 'itemid', 'group_id']
const TITLE_KEYS = ['desc', 'title', 'item_title', 'caption', 'share_title']
const DURATION_KEYS = ['duration', 'duration_ms', 'video_duration', 'item_duration']
const PUBLISH_KEYS = ['create_time', 'publish_time', 'createtime', 'gmt_create', 'release_time']
const FOLLOWER_KEYS = ['follower_count', 'followercount', 'mplatform_followers_count', 'fans_count', 'fanscount']
const NICK_KEYS = ['nickname', 'nick_name', 'name']
const NESTED = ['statistics', 'stats', 'metrics', 'counts', 'data', 'status']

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
  const candidates = [obj.cover, obj.cover_url, obj.origin_cover, obj.dynamic_cover]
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
}

export function normalizeCaptures(caps: HarvestCapture[], fieldMap: FieldMapEntry[]): NormalizeResult {
  const keys = new Map(fieldMap.map((e) => [e.metric, e.keys]))
  const k = (metric: string, fallback: string[]) => keys.get(metric) ?? fallback

  let account: AccountInfo | null = null
  const videos = new Map<string, Video>()
  let detailHits = 0

  for (const cap of caps) {
    let json: unknown
    try {
      json = JSON.parse(cap.body)
    } catch {
      continue
    }

    walk(json, (obj) => {
      const flat = flatOf(obj)
      const follower = pick(flat, k('followerCount', FOLLOWER_KEYS))
      const nick = pick(flat, NICK_KEYS)
      const followerNum = toNum(follower)
      if (!account && followerNum !== null && followerNum >= 0 && typeof nick === 'string' && nick.length > 0 && nick.length < 40) {
        account = {
          nickname: nick,
          avatar: coverOf(obj) || (typeof obj.avatar_thumb === 'object' ? coverOf({ cover: obj.avatar_thumb }) : ''),
          uid: String(pick(flat, ['uid', 'sec_uid', 'unique_id']) ?? ''),
          followerCount: followerNum,
          followingCount: toNum(pick(flat, ['following_count', 'followingcount'])) ?? 0,
          totalLike: toNum(pick(flat, ['total_favorited', 'like_count', 'total_like'])) ?? 0,
          signature: String(pick(flat, ['signature', 'bio']) ?? ''),
          updatedAt: Date.now()
        }
      }

      const id = pick(flat, ID_KEYS)
      if (id === undefined) return
      const idStr = String(id)
      if (!/^\d{6,}$/.test(idStr) && !idStr.startsWith('demo-')) return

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
        finish5s: toRate(pick(flat, k('finish5s', ['finish_rate_5s', 'play_rate_5s']))),
        finishRate: toRate(pick(flat, k('finishRate', ['finish_rate', 'complete_rate']))),
        coverCtr: toRate(pick(flat, k('coverCtr', ['cover_click_rate', 'click_rate', 'ctr']))),
        avgPlaySec: toSeconds(pick(flat, k('avgPlaySec', ['avg_play_duration']))),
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
        // 合并：列表页给累计量，详情页给留存率，两边都要
        videos.set(idStr, {
          ...existing,
          title: existing.title || next.title,
          cover: existing.cover || next.cover,
          tags: existing.tags.length ? existing.tags : next.tags,
          publishAt: existing.publishAt || next.publishAt,
          metrics: {
            ...existing.metrics,
            ...Object.fromEntries(
              Object.entries(next.metrics).filter(([, v]) => v !== null && v !== 0)
            ),
            retention: existing.metrics.retention ?? next.metrics.retention
          } as VideoMetrics
        })
      }
    })
  }

  return {
    account,
    videos: [...videos.values()],
    hits: { videos: videos.size, account: Boolean(account), details: detailHits }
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
