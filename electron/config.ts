import path from 'node:path'
import { app } from 'electron'
import type { FieldMapEntry, Settings } from '@shared/types'

/**
 * 固定常量：更新源一旦确定不再更换，保证老版本能找到新版本。
 * 若将来迁移到自有对象存储，只需替换这一处并把旧地址做成 301 跳转。
 */
export const UPDATE_FEED_DEFAULT = 'https://github.com/yxmzlyr/douyin-account-analyst/releases/latest/download/'

export const DOUYIN = {
  origin: 'https://creator.douyin.com',
  home: 'https://creator.douyin.com/creator-micro/home',
  content: 'https://creator.douyin.com/creator-micro/content/manage',
  dataCenter: 'https://creator.douyin.com/creator-micro/data-center/content',
  login: 'https://creator.douyin.com/'
}

export const DEFAULT_PROFILE_ID = 'main'

/** 每个账号一份独立登录分区，互不串号；main 沿用旧分区，升级后登录态不丢 */
export function partitionFor(profileId: string): string {
  return profileId === DEFAULT_PROFILE_ID ? 'persist:douyin' : `persist:douyin-${profileId}`
}

export const DEFAULT_SETTINGS: Settings = {
  updateFeed: UPDATE_FEED_DEFAULT,
  autoCheckUpdate: true,
  autoSyncOnLaunch: true,
  syncIntervalHours: 6,
  demoMode: true,
  apiPort: 17890,
  apiToken: '',
  ai: {
    enabled: false,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    visionModel: 'gpt-4o-mini',
    hasKey: false
  },
  lastSyncAt: 0,
  lastUpdateCheck: 0,
  captureDepth: 30,
  activeProfileId: DEFAULT_PROFILE_ID,
  track: 'printing3d'
}

/** 指标字段别名表：抖音改版时只需在 用户目录/fieldmap.json 追加别名，无需改代码 */
export const DEFAULT_FIELD_MAP: FieldMapEntry[] = [
  { metric: 'playCount', keys: ['play_count', 'playCount', 'play_cnt', 'view_count', 'vv_count', 'read_count'] },
  { metric: 'likeCount', keys: ['digg_count', 'like_count', 'likeCount', 'admire_count'] },
  { metric: 'commentCount', keys: ['comment_count', 'commentCount'] },
  { metric: 'shareCount', keys: ['share_count', 'shareCount', 'forward_count'] },
  { metric: 'collectCount', keys: ['collect_count', 'collectCount', 'favorite_count', 'fav_count'] },
  { metric: 'durationSec', keys: ['duration', 'video_duration', 'duration_ms', 'item_duration'] },
  { metric: 'exit2s', keys: ['exit_rate_2s', 'two_second_exit_rate', 'bounce_rate_2s', 'exit2s', 'rate_2s_exit', 'two_sec_bounce_rate', 'play_exit_rate_2s'] },
  // work_list 的 items[].metrics 用的就是这组名字：completion_rate / completion_rate_5s /
  // bounce_rate_2s / avg_view_second。以前漏了 completion_rate，完播率一直是空的。
  { metric: 'finish5s', keys: ['finish_rate_5s', 'completion_rate_5s', 'five_second_finish_rate', 'play_rate_5s', 'finish5s', 'rate_5s_finish'] },
  { metric: 'finishRate', keys: ['completion_rate', 'finish_rate', 'play_finish_rate', 'complete_rate', 'finish_rate_total', 'play_over_rate'] },
  { metric: 'coverCtr', keys: ['cover_click_rate', 'cover_ctr', 'click_rate', 'show_click_rate', 'ctr'] },
  { metric: 'avgPlaySec', keys: ['avg_play_duration', 'average_play_duration', 'avg_view_second', 'average_play_time', 'avg_play_time', 'play_duration_avg'] }
]

export function userDataFile(...parts: string[]): string {
  return path.join(app.getPath('userData'), ...parts)
}

export function dbPath(): string {
  return userDataFile('analyst.db')
}

export function settingsPath(): string {
  return userDataFile('settings.json')
}

export function fieldMapPath(): string {
  return userDataFile('fieldmap.json')
}

export function rulesPath(): string {
  return userDataFile('rules.json')
}

export function logPath(): string {
  return userDataFile('app.log')
}
