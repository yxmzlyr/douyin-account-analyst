import type { AccountInfo, AccountPanels, AggMetric, ReviewScan, Video, VideoMetrics } from './types'

/**
 * 演示数据
 * 用途：不登录、不联网也能完整走一遍全部功能，同时用于验收界面。
 * 数据不是随机噪声，而是刻意做成"有强项、有短板、有两处违规"的真实分布，
 * 这样建议引擎才会给出有意义的结论。
 */

interface Seed {
  id: string
  title: string
  desc: string
  tags: string[]
  daysAgo: number
  duration: number
  play: number
  likeRate: number
  commentRate: number
  collectRate: number
  shareRate: number
  exit2s: number
  finish5s: number
  finishRatio: number
  ctr: number
}

const SEEDS: Seed[] = [
  {
    id: 'demo-18',
    title: '开头放了 15 秒空镜，数据直接掉到 700',
    desc: '这是我上周的翻车记录。同一段内容，开头换了两次，播放差了 20 倍。今天把两次的开头拆开给你看，问题到底出在第几秒。',
    tags: ['短视频运营', '开头设计', '完播率'],
    daysAgo: 1,
    duration: 32,
    play: 18400,
    likeRate: 0.042,
    commentRate: 0.0061,
    collectRate: 0.0121,
    shareRate: 0.0038,
    exit2s: 0.68,
    finish5s: 0.22,
    finishRatio: 0.42,
    ctr: 0.112
  },
  {
    id: 'demo-17',
    title: '首帧给结果的 3 个写法，第 2 个最反直觉',
    desc: '封面只留一个主体，第一句话就是结论，前两秒必须有一次变化。这三件事做到，2 秒跳出率基本能压在 40% 以内。',
    tags: ['开头设计', '短视频运营', '首帧'],
    daysAgo: 3,
    duration: 26,
    play: 41200,
    likeRate: 0.058,
    commentRate: 0.0082,
    collectRate: 0.021,
    shareRate: 0.0061,
    exit2s: 0.29,
    finish5s: 0.64,
    finishRatio: 1.24,
    ctr: 0.138
  },
  {
    id: 'demo-16',
    title: '完播率别再横向比了，先看你的时长',
    desc: '15 秒 60% 完播，可能不如 60 秒 25%。平台的完播基准随时长下降，用错基准会把好内容判成差内容。',
    tags: ['完播率', '数据复盘', '短视频运营'],
    daysAgo: 5,
    duration: 45,
    play: 26700,
    likeRate: 0.047,
    commentRate: 0.0055,
    collectRate: 0.0183,
    shareRate: 0.0042,
    exit2s: 0.33,
    finish5s: 0.57,
    finishRatio: 1.05,
    ctr: 0.104
  },
  {
    id: 'demo-15',
    title: '这是最好用的剪辑顺序，100% 提升完播',
    desc: '零基础三天变现，稳赚不赔的路子今天全部分享，加V领取我的模板包。',
    tags: ['剪辑教程', '完播率', '变现'],
    daysAgo: 7,
    duration: 38,
    play: 9600,
    likeRate: 0.031,
    commentRate: 0.0038,
    collectRate: 0.009,
    shareRate: 0.0021,
    exit2s: 0.46,
    finish5s: 0.41,
    finishRatio: 0.72,
    ctr: 0.081
  },
  {
    id: 'demo-14',
    title: '我把 40 秒的视频砍到 24 秒，完播翻倍',
    desc: '删掉的全是铺垫。结论、证据、反例、回收，四段式每段只放一个新信息，观众才有理由看到最后。',
    tags: ['完播率', '剪辑教程', '脚本结构'],
    daysAgo: 9,
    duration: 24,
    play: 33800,
    likeRate: 0.052,
    commentRate: 0.0071,
    collectRate: 0.0244,
    shareRate: 0.0052,
    exit2s: 0.31,
    finish5s: 0.61,
    finishRatio: 1.18,
    ctr: 0.121
  },
  {
    id: 'demo-13',
    title: '封面点击率 3%，我改了这 4 处',
    desc: '不是内容差，是门头差。封面主体超过一个、文字小到看不清、标题在自说自话，这三个问题占了大多数。',
    tags: ['封面', '点击率', '短视频运营'],
    daysAgo: 12,
    duration: 29,
    play: 12400,
    likeRate: 0.036,
    commentRate: 0.0044,
    collectRate: 0.0102,
    shareRate: 0.0026,
    exit2s: 0.38,
    finish5s: 0.49,
    finishRatio: 0.88,
    ctr: 0.032
  },
  {
    id: 'demo-12',
    title: '评论区才是第二条内容，置顶要写什么',
    desc: '发布后十分钟，自己置顶一条：补一个视频里没讲的细节，或者提一个真问题。评论区氛围会跟着你走。',
    tags: ['评论区', '互动率', '短视频运营'],
    daysAgo: 14,
    duration: 21,
    play: 21900,
    likeRate: 0.049,
    commentRate: 0.0132,
    collectRate: 0.0091,
    shareRate: 0.0044,
    exit2s: 0.35,
    finish5s: 0.55,
    finishRatio: 1.02,
    ctr: 0.097
  },
  {
    id: 'demo-11',
    title: '播放卡在 300，先别怀疑限流',
    desc: '排查顺序：2 秒跳出率是否超过 50%，完播是否低于同时长基准，最后才看账号健康分。三项都正常，才可能是账号问题。',
    tags: ['限流', '数据复盘', '流量池'],
    daysAgo: 16,
    duration: 36,
    play: 8600,
    likeRate: 0.033,
    commentRate: 0.0041,
    collectRate: 0.0121,
    shareRate: 0.0029,
    exit2s: 0.55,
    finish5s: 0.34,
    finishRatio: 0.66,
    ctr: 0.058
  },
  {
    id: 'demo-10',
    title: '每 8 秒换一次画面，留存曲线就不掉了',
    desc: '把视频拖到时间轴，每隔十秒截一帧。三帧长得一样的地方，就是漏点。切镜、换机位、换字幕版式都算变化。',
    tags: ['剪辑教程', '完播率', '节奏'],
    daysAgo: 19,
    duration: 33,
    play: 29500,
    likeRate: 0.054,
    commentRate: 0.0068,
    collectRate: 0.0198,
    shareRate: 0.0057,
    exit2s: 0.32,
    finish5s: 0.58,
    finishRatio: 1.09,
    ctr: 0.114
  },
  {
    id: 'demo-9',
    title: '我的账号定位写了 3 版，只有这版有用',
    desc: '帮谁、解决什么、用什么方式。三个空都填得出来才叫定位，有一个填不出来，就是还在漂。',
    tags: ['账号定位', '短视频运营', '标签'],
    daysAgo: 22,
    duration: 41,
    play: 15800,
    likeRate: 0.045,
    commentRate: 0.0052,
    collectRate: 0.0166,
    shareRate: 0.0035,
    exit2s: 0.37,
    finish5s: 0.47,
    finishRatio: 0.94,
    ctr: 0.089
  },
  {
    id: 'demo-8',
    title: '字幕 3–4 字一组，节奏立刻不一样',
    desc: '一行超过 8 个字，眼睛就跟不上。短句加停顿，是最省力的节奏工具，比提高语速有效得多。',
    tags: ['字幕', '剪辑教程', '节奏'],
    daysAgo: 25,
    duration: 27,
    play: 24600,
    likeRate: 0.051,
    commentRate: 0.0063,
    collectRate: 0.0172,
    shareRate: 0.0048,
    exit2s: 0.34,
    finish5s: 0.56,
    finishRatio: 1.06,
    ctr: 0.101
  },
  {
    id: 'demo-7',
    title: '同一条内容，我发了 3 次，第 3 次才起量',
    desc: '不是玄学，是开头不一样。同一结构最多用两条，第三条必须换开头或换场景，否则会被判重复分发。',
    tags: ['短视频运营', '开头设计', '复盘'],
    daysAgo: 28,
    duration: 48,
    play: 7200,
    likeRate: 0.028,
    commentRate: 0.0031,
    collectRate: 0.0074,
    shareRate: 0.0018,
    exit2s: 0.52,
    finish5s: 0.31,
    finishRatio: 0.61,
    ctr: 0.051
  },
  {
    id: 'demo-6',
    title: '什么样的内容会被收藏：清单、步骤、对照表',
    desc: '以后用得上，比现在很爽更值钱。这类内容播放不一定爆，但收藏率高，长尾流量稳定。',
    tags: ['收藏率', '内容类型', '短视频运营'],
    daysAgo: 31,
    duration: 35,
    play: 38100,
    likeRate: 0.046,
    commentRate: 0.0058,
    collectRate: 0.0382,
    shareRate: 0.0071,
    exit2s: 0.3,
    finish5s: 0.6,
    finishRatio: 1.14,
    ctr: 0.127
  },
  {
    id: 'demo-5',
    title: '发布后一小时，我只做三件事',
    desc: '回复、置顶、追问。前几条评论决定氛围，你回得越具体，后面的人越愿意说真话。',
    tags: ['运营', '评论区', '发布节奏'],
    daysAgo: 34,
    duration: 23,
    play: 19600,
    likeRate: 0.043,
    commentRate: 0.0118,
    collectRate: 0.0086,
    shareRate: 0.0041,
    exit2s: 0.39,
    finish5s: 0.5,
    finishRatio: 0.96,
    ctr: 0.093
  },
  {
    id: 'demo-4',
    title: '断崖掉播放的三个原因，别一上来就换号',
    desc: '同质化、负反馈累积、违规扣分。三种表现都是突然没量，但解法完全不同。',
    tags: ['流量池', '复盘', '账号定位'],
    daysAgo: 37,
    duration: 52,
    play: 6100,
    likeRate: 0.026,
    commentRate: 0.0028,
    collectRate: 0.0069,
    shareRate: 0.0016,
    exit2s: 0.57,
    finish5s: 0.28,
    finishRatio: 0.54,
    ctr: 0.047
  },
  {
    id: 'demo-3',
    title: '投流只投已经被验证的内容',
    desc: '自然流量跑不动的视频，投流只会放大亏损。先跑出高于账号中位数的完播与互动，再用小额投流放大。',
    tags: ['投流', '流量池', '短视频运营'],
    daysAgo: 40,
    duration: 39,
    play: 14300,
    likeRate: 0.039,
    commentRate: 0.0047,
    collectRate: 0.0113,
    shareRate: 0.0031,
    exit2s: 0.41,
    finish5s: 0.45,
    finishRatio: 0.82,
    ctr: 0.075
  },
  {
    id: 'demo-2',
    title: '老视频二次起量，靠的是标题里的那个词',
    desc: '搜索流量和推荐流量是两套逻辑。标题、话题、口播里的关键词，决定这条视频能不能被搜到。',
    tags: ['搜索', '流量池', '标题'],
    daysAgo: 43,
    duration: 30,
    play: 17300,
    likeRate: 0.041,
    commentRate: 0.005,
    collectRate: 0.0138,
    shareRate: 0.0033,
    exit2s: 0.36,
    finish5s: 0.52,
    finishRatio: 0.99,
    ctr: 0.087
  },
  {
    id: 'demo-1',
    title: '新号前 5 条，决定系统怎么认识你',
    desc: '新号没有历史包袱，也没有信任。前 5 条全部集中在同一细分，不测试、不摇摆，标签才打得准。',
    tags: ['新号', '账号定位', '标签'],
    daysAgo: 46,
    duration: 44,
    play: 22000,
    likeRate: 0.044,
    commentRate: 0.0056,
    collectRate: 0.0142,
    shareRate: 0.0036,
    exit2s: 0.34,
    finish5s: 0.49,
    finishRatio: 0.91,
    ctr: 0.091
  }
]

function baselineOf(duration: number): number {
  if (duration <= 15) return 0.68
  if (duration <= 30) return 0.52
  if (duration <= 60) return 0.38
  return 0.22
}

export function buildDemoVideos(now = Date.now()): Video[] {
  return SEEDS.map((s) => {
    const metrics: VideoMetrics = {
      playCount: s.play,
      likeCount: Math.round(s.play * s.likeRate),
      commentCount: Math.round(s.play * s.commentRate),
      shareCount: Math.round(s.play * s.shareRate),
      collectCount: Math.round(s.play * s.collectRate),
      durationSec: s.duration,
      exit2s: s.exit2s,
      finish5s: s.finish5s,
      finishRate: Math.min(0.95, Math.round(baselineOf(s.duration) * s.finishRatio * 1000) / 1000),
      coverCtr: s.ctr,
      avgPlaySec: Math.round(s.duration * (s.finish5s * 0.55 + 0.18) * 10) / 10,
      retention: null
    }
    return {
      awemeId: s.id,
      title: s.title,
      desc: s.desc,
      cover: '',
      tags: s.tags,
      publishAt: now - s.daysAgo * 86400000,
      capturedAt: now,
      source: 'demo' as const,
      metrics
    }
  })
}

/**
 * 演示用的平台侧审核记录。
 * 刻意做成"有 1 条限流、1 条还在审核"，这样合规页那行文字和扣分逻辑都能被看到。
 */
export function buildDemoReview(now = Date.now()): ReviewScan {
  return {
    total: 18,
    ok: 16,
    deleted: 0,
    prohibited: 0,
    abnormal: 1,
    reviewing: 1,
    warn: 0,
    items: [
      { id: 'demo-13', title: '这段口播里带了联系方式', kind: 'abnormal', reason: '仅推荐给粉丝' },
      { id: 'demo-12', title: '新发的一条还在审核', kind: 'reviewing', reason: '' }
    ],
    at: now
  }
}

export function buildDemoAccount(now = Date.now()): AccountInfo {
  return {
    nickname: '深夜剪辑室',
    avatar: '',
    uid: 'demo-uid-10086',
    followerCount: 12480,
    followingCount: 186,
    totalLike: 248600,
    signature: '帮实体店主用手机拍出能引流的视频｜每周二、五更新',
    updatedAt: now
  }
}

/**
 * 演示用的账号级聚合面板。
 * 形状与真实接口一致（overview / fans / extra），extra 带 14 天逐日序列，
 * 这样概览页的「搜索入口」在演示模式下也能画出竖条。
 */
export function buildDemoPanels(now = Date.now()): AccountPanels {
  const day = 86400000
  const series = (base: number, amp: number, seed: number): { date: string; count: number }[] =>
    Array.from({ length: 14 }, (_, i) => {
      const d = new Date(now - (13 - i) * day)
      const wob = Math.sin((i + seed) * 1.1) * amp + Math.cos((i + seed) * 0.6) * amp * 0.5
      return {
        date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        count: Math.max(0, Math.round(base + wob))
      }
    })

  const m = (key: string, label: string, value: number, s?: { date: string; count: number }[]): AggMetric => ({
    key,
    label,
    value,
    raw: String(value),
    trendPoints: s?.length ?? 0,
    series: s
  })

  const searchSeries = series(7, 4, 2)
  const postSeries = series(3, 2, 7)

  return {
    at: now,
    recentDays: 7,
    overview: [
      m('play_cnt', '播放量', 86400),
      m('digg_cnt', '作品点赞', 5200),
      m('share_count', '作品分享', 640),
      m('comment_cnt', '作品评论', 310),
      m('cover_click_ratio', '封面点击率', 0.183),
      m('homepage_view_cnt', '主页访问', 940),
      m('publish_cnt', '投稿量', 6),
      m('completion_rate_5s', '5秒完播率', 0.412),
      m('bounce_rate_2s', '2秒跳出率', 0.386),
      m('avg_view_second', '平均播放时长', 11.4),
      m('total_fans_cnt', '粉丝', 12480),
      m('net_fans_cnt', '净增粉丝', 286),
      m('cancel_fans_cnt', '取关粉丝', 42)
    ],
    fans: [
      m('new_fans_cnt', '新增粉丝量', 328),
      m('net_fans_cnt', '净增粉丝', 286),
      m('cancel_fans_cnt', '取关粉丝', 42),
      m('home_view_fans_cnt', '回访粉丝量', 610),
      m('total_fans_cnt', '粉丝', 12480),
      m('homepage_view_cnt', '主页访问', 940)
    ],
    extra: [
      m('play', '播放量', 86400),
      m('digg', '点赞', 5200),
      m('comment', '评论', 310),
      m('share', '分享', 640),
      m('fans', '粉丝数', 12480),
      m('new_fans', '新增粉丝', 328),
      m('cancel_fans', '取关粉丝', 42),
      m('profile', '主页访问', 940),
      m('account_search', '账号搜索', searchSeries.reduce((s, x) => s + x.count, 0), searchSeries),
      m('post_search', '作品搜索', postSeries.reduce((s, x) => s + x.count, 0), postSeries),
      m('music_create', '使用音乐', 3)
    ]
  }
}
