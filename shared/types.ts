/** 全局领域类型：主进程、渲染进程、分析引擎共用 */

export type SourceKind = 'demo' | 'harvest' | 'manual'
export type Level = 'good' | 'ok' | 'warn' | 'bad' | 'unknown'
export type Severity = 'high' | 'mid' | 'low'

/**
 * 风险闸门：这条到底能不能发。
 *
 * 严重度（high/mid/low）回答的是"有多严重"，闸门回答的是"会不会发不出去"。
 * 两个维度并存：用户先看闸门决定发不发，再看严重度决定改多急。
 */
export type RiskGate = 'must' | 'reach'

/** 判定层：词表命中 vs 语义结构命中。分开是为了能解释"为什么没违禁词也报了" */
export type CheckLayer = 'word' | 'semantic'

/** 赛道词表：通用版与 3D 打印专用版，共现词不同 */
export type TrackId = 'general' | 'printing3d'

export interface VideoMetrics {
  playCount: number
  likeCount: number
  commentCount: number
  shareCount: number
  collectCount: number
  /** 视频时长（秒） */
  durationSec: number
  /** 2 秒跳出率 0-1，null 表示未采集到 */
  exit2s: number | null
  /** 5 秒完播率 0-1 */
  finish5s: number | null
  /** 整体完播率 0-1 */
  finishRate: number | null
  /** 封面点击率 0-1 */
  coverCtr: number | null
  /** 平均播放时长（秒） */
  avgPlaySec: number | null
  /** 播放完成度曲线（0-1 序列，可选） */
  retention: number[] | null
}

export interface Video {
  awemeId: string
  title: string
  desc: string
  cover: string
  tags: string[]
  publishAt: number
  capturedAt: number
  source: SourceKind
  metrics: VideoMetrics
}

export interface AccountInfo {
  nickname: string
  avatar: string
  uid: string
  followerCount: number
  followingCount: number
  totalLike: number
  signature: string
  updatedAt: number
}

/** 一个账号 = 一份独立登录分区 + 一份独立数据 */
export interface Profile {
  id: string
  name: string
  avatar: string
  uid: string
  partition: string
  followerCount: number
  followingCount: number
  totalLike: number
  signature: string
  createdAt: number
  updatedAt: number
  lastSyncAt: number
  loggedIn: boolean
  videoCount: number
}

/**
 * 账号级聚合指标的一项。
 * 来源：创作者中心「数据总览」与「粉丝数据」接口，一条 metrics 记录对应一项。
 */
export interface AggMetric {
  /** 接口原始英文键，如 play_cnt / completion_rate_5s */
  key: string
  /** 平台给的中文名，如「播放量」 */
  label: string
  /** 数值；非数值指标为 null */
  value: number | null
  /** 原始值（保留平台原样，便于排查） */
  raw: string | number | null
  /** trends 逐日序列的点数 */
  trendPoints: number
  /** 逐日序列（有的接口给、有的不给），用于画曲线 */
  series?: { date: string; count: number | null }[]
}

/** 平台侧审核结论的分类 */
export type ReviewKind = 'deleted' | 'prohibited' | 'abnormal' | 'reviewing' | 'warn'

/** 一条被平台处理的记录 */
export interface ReviewItem {
  id: string
  title: string
  kind: ReviewKind
  /** 平台给的原文，可能为空 */
  reason: string
}

/** 一次平台审核扫描（翻完作品列表得到） */
export interface ReviewScan {
  total: number
  ok: number
  deleted: number
  prohibited: number
  abnormal: number
  reviewing: number
  warn: number
  /** 异常条目明细（最多留 40 条） */
  items: ReviewItem[]
  at: number
}

/** 账号维度聚合面板：数据总览 + 粉丝数据 */
export interface AccountPanels {
  overview: AggMetric[]
  fans: AggMetric[]
  /**
   * 首页总览 v2 的 11 个计数器（play/digg/comment/share/fans/new_fans/
   * cancel_fans/profile/account_search/post_search/music_create）。
   * 与 overview 的区别：这里每项带逐日序列（option_list），能画曲线。
   */
  extra?: AggMetric[]
  /** 取数窗口天数 */
  recentDays: number
  /** 取数时间 */
  at: number
}

export interface Snapshot {
  at: number
  source: SourceKind
  account: AccountInfo
  videos: Video[]
  /** 账号级聚合指标，没采到为 null（不影响作品维度分析） */
  panels: AccountPanels | null
}

export interface SyncRun {
  id: number
  startedAt: number
  finishedAt: number | null
  status: 'running' | 'ok' | 'failed' | 'partial'
  videosFound: number
  captures: number
  message: string
}

export interface MetricVerdict {
  key: string
  label: string
  value: number | null
  display: string
  level: Level
  benchmark: string
  hint: string
}

export interface Benchmark {
  bucketLabel: string
  finishBaseline: number
  finishGood: number
  exit2sExcellent: number
  exit2sHealthy: number
  exit2sDanger: number
  finish5sGood: number
  finish5sHealthy: number
  finish5sWeak: number
  ctrLow: number
  ctrHealthy: number
  ctrGood: number
}

export interface Action {
  title: string
  detail: string
  metric: string
}

export interface FunnelStage {
  key: string
  label: string
  rate: number | null
  drop: number | null
  note: string
}

export interface Diagnosis {
  stage: string
  headline: string
  cause: string
  actions: Action[]
  counterExample: string
  verify: string
}

/** 样本量置信度：播放量太少时，留存指标是噪音，不能拿来下结论 */
export interface SampleQuality {
  plays: number
  level: 'ok' | 'weak' | 'insufficient'
  label: string
  note: string
}

export interface FunnelContext {
  /** 账号同期播放中位数；用来判断"这条是不是根本没被推出去" */
  medianPlay?: number
}

export interface FunnelReport {
  overall: 'healthy' | 'attention' | 'critical'
  sample: SampleQuality
  stages: FunnelStage[]
  primary: Diagnosis
  secondary: Diagnosis | null
  missing: string[]
}

export interface WeightDimension {
  key: string
  label: string
  score: number
  max: number
  evidence: string
  advice: string
}

export interface WeightResult {
  total: number
  grade: 'S' | 'A' | 'B' | 'C' | 'D'
  dimensions: WeightDimension[]
  summary: string
  roadmap: string[]
}

export interface TermStat {
  term: string
  count: number
  share: number
}

export interface DriftItem {
  term: string
  recent: number
  before: number
  direction: 'up' | 'down' | 'new' | 'gone'
}

export interface PositioningResult {
  verticality: number
  consistency: number
  mainTrack: string
  tags: TermStat[]
  drift: DriftItem[]
  headline: string
  audience: string
  advice: string[]
}

/** 规则适用范围：搬全平台规则会让"0 命中"失去意义，所以按层启用 */
export type RuleScope = 'content' | 'commerce' | 'industry' | 'live'

export interface RuleSource {
  /** 文件名或规范名，这里是可追溯的"出处"，不是可执行条款 */
  doc: string
  /** 章节或条款说明 */
  note?: string
  /** 只在确实是官方入口时才给，避免编造链接 */
  url?: string
}

export interface ComplianceRule {
  id: string
  name: string
  category: string
  severity: Severity
  scope?: RuleScope
  source?: RuleSource
  /** 字符串形式以便从外部 JSON 规则包加载 */
  patterns: string[]
  explain: string
  basis: string
  rewrite: string
}

export interface Finding {
  ruleId: string
  ruleName: string
  category: string
  severity: Severity
  /** 能不能发出去：必须改 / 影响推流。与 severity 并存，不互相替代 */
  gate: RiskGate
  /** 这一条是词表抓到的，还是靠句子结构推断出来的 */
  layer: CheckLayer
  videoId: string
  videoTitle: string
  field: string
  excerpt: string
  explain: string
  basis: string
  rewrite: string
  evasion: boolean
  /** 语义层专用：命中了哪几个成分，用来解释判定依据 */
  evidence?: string[]
}

/** 边界表述：字面命中但语义不构成违规，单列出来解释"为什么这次没判" */
export interface BoundaryHit {
  word: string
  excerpt: string
  field: string
  videoId: string
  videoTitle: string
  reason: string
  advice: string
}

export interface ComplianceReport {
  score: number
  level: 'safe' | 'notice' | 'risk' | 'danger'
  levelText: string
  findings: Finding[]
  boundaries: BoundaryHit[]
  checkedVideos: number
  highCount: number
  midCount: number
  lowCount: number
  /** 闸门计数：必须改 */
  mustCount: number
  /** 闸门计数：影响推流 */
  reachCount: number
  /** 其中多少条是语义层（无违禁词）抓出来的 */
  semanticCount: number
  /** 本次使用的赛道词表 */
  track: TrackId
  trackLabel: string
  /** 规则库总量与本次启用的条数，用来解释"为什么不是全平台规则" */
  ruleCount: number
  activeRuleCount: number
  scopes: RuleScope[]
  /** 规则出处分布：让人看到依据来自哪份文件，而不是凭空一份词表 */
  sources: { doc: string; count: number; note?: string }[]
}

/** 流量层级：这条卡在第几道池子里 */
export type PoolLevel = 'seed' | 'normal' | 'boost' | 'breakout'

export interface PoolInfo {
  level: PoolLevel
  label: string
  /** 相对账号中位数的倍数 */
  ratio: number
  note: string
}

export interface KnowledgeCard {
  id: string
  group: string
  title: string
  insight: string
  detail: string
  action: string
  metric: string
  tags: string[]
}

export interface AdviceItem {
  id: string
  priority: number
  title: string
  why: string
  how: string
  metric: string
  source: 'funnel' | 'weight' | 'compliance' | 'positioning' | 'cadence' | 'review'
}

export interface AiSettings {
  enabled: boolean
  baseUrl: string
  model: string
  /** 读图用的模型：不少接口的文本模型不支持图片，单独留一个字段 */
  visionModel: string
  hasKey: boolean
}

export interface Settings {
  updateFeed: string
  autoCheckUpdate: boolean
  autoSyncOnLaunch: boolean
  syncIntervalHours: number
  demoMode: boolean
  apiPort: number
  apiToken: string
  ai: AiSettings
  lastSyncAt: number
  lastUpdateCheck: number
  captureDepth: number
  activeProfileId: string
  /** 合规检测用的赛道词表：通用 / 3D 打印 */
  track: TrackId
}

export interface FieldMapEntry {
  metric: string
  keys: string[]
}

export interface HarvestCapture {
  url: string
  at: number
  status: number
  body: string
}

export interface HarvestSummary {
  captures: number
  recognizedVideos: number
  recognizedAccount: boolean
  urls: string[]
}

export interface AppOverview {
  account: AccountInfo | null
  totalVideos: number
  lastSyncAt: number
  todayPlay: number
  avgFinish: number | null
  avgExit2s: number | null
  weight: WeightResult | null
  funnel: FunnelReport | null
  compliance: ComplianceReport | null
  advice: AdviceItem[]
  trend: { date: string; play: number; finish: number | null }[]
}

export interface DeepCheckRequest {
  texts: { id: string; title: string; desc: string }[]
}

export interface DeepCheckResult {
  ok: boolean
  message: string
  items: { id: string; severity: Severity; issue: string; rewrite: string }[]
}

/** 渲染层一次取回的全部分析结果 */
export interface AnalysisBundle {
  profile: Profile | null
  account: AccountInfo | null
  videos: Video[]
  /** 账号播放中位数：界面用它判断"低播放"是不是分发问题 */
  playMedian: number
  isDemo: boolean
  weight: WeightResult
  compliance: ComplianceReport
  positioning: PositioningResult
  advice: AdviceItem[]
  focalFunnel: FunnelReport | null
  overview: AppOverview
  /** 每条作品已存的采样次数，曲线页用它选默认作品 */
  sampleCounts: Record<string, number>
  /** 曲线页默认打开哪条：取播放波动最大的，避免一进来是条直线 */
  curveDefaultId: string
  /** 下次发作品的合理播放区间（P25–P75），用中位数+MAD 算，不受爆款拉偏 */
  predict: { p25: number; p50: number; p75: number; sample: number }
  /** 账号级聚合面板（数据总览 / 粉丝 / 首页总览 v2），没同步到为 null */
  panels: AccountPanels | null
  /** 平台侧审核扫描结果（违规/限流/审核中），没同步到为 null */
  review: ReviewScan | null
}

export interface GrowthPoint {
  capturedAt: number
  playCount: number
  /** 同一时刻的点赞数，用来和播放一起画双线 */
  likeCount: number
  /** 同一时刻的留存率，曲线上缺这段就画不出跳出与完播 */
  exit2s?: number | null
  finish5s?: number | null
  finishRate?: number | null
  avgPlaySec?: number | null
}

export interface GrowthCurve {
  points: GrowthPoint[]
  /** slow 慢热 / burst 爆发 / flat 停滞 */
  kind: 'slow' | 'burst' | 'flat'
  headline: string
  detail: string
}

export interface GrowthTracking {
  /** 作品发布后约 1 天的播放采样 */
  t1: GrowthPoint | null
  /** 作品发布后约 7 天的播放采样 */
  t7: GrowthPoint | null
  note: string
}

/**
 * 一次同步采集到的完整指标快照。
 * 播放量、跳出率、完播率各自成线，所以历史里必须把留存率一起存下来，
 * 只存播放与点赞会让另外两条曲线永远画不出来。
 */
export interface SamplePoint {
  capturedAt: number
  playCount: number
  likeCount: number
  exit2s: number | null
  finish5s: number | null
  finishRate: number | null
  avgPlaySec: number | null
}

/** 留存曲线上的实测节点：sec 秒时还有多少比例的人在看 */
export interface RetentionAnchor {
  sec: number
  keep: number
  label: string
}

/** 跳出分析的流失构成：每一段走掉了多少（相对播放量） */
export interface DropSegment {
  label: string
  from: number
  to: number
  loss: number
  note: string
}

export interface RetentionCurve {
  anchors: RetentionAnchor[]
  drops: DropSegment[]
  /** 曲线最右端（视频时长）；缺失时长时为 null */
  durationSec: number | null
  /** 平均播放秒，标在曲线上用来说明"多数人看到哪儿" */
  avgPlaySec: number | null
  /** 数据是否完整：缺 2 秒跳出或 5 秒完播时为 false */
  complete: boolean
  /** 5 秒之后按平均播放时长反推的衰减段（推算，不是实测） */
  tail: { sec: number; keep: number }[]
  note: string
}

export interface VideoCurves {
  videoId: string
  /** 每次同步的采样，按时间升序 */
  samples: SamplePoint[]
  retention: RetentionCurve
  isDemo: boolean
  /**
   * 后台截图识别出来的逐秒留存（没有开放接口，只能从图上读）。
   * 它是另一条独立证据：来自图片，不来自接口，界面上必须分开画、分开标。
   */
  shots: CurvesShot[]
  /** 每次采样是否带留存率，用来区分"这作品没采到"与"这作品第一天" */
  coverage: {
    samples: number
    /** 带 2 秒跳出率的采样数 */
    rateSamples: number
    /** 带播放量的采样数 */
    playSamples: number
  }
}

/**
 * 一次截图识别的结果。
 *
 * 逐秒留存曲线由平台内部统计，创作者中心没有开放接口；用户能拿到的最接近证据
 * 就是后台那张图。所以这里存的是"从图上读出来的点"，而不是算出来的形状：
 * 每个点都带来源截图的指纹，识别置信度低的点不写库，界面上也必须标注为"读图"。
 *
 * kind 区分四张图：留存是横轴秒、纵轴人数；另外三张是横轴日期、纵轴指标。
 */
export type ShotKind = 'retention' | 'play' | 'exit2s' | 'finish5s'

export interface CurvesShot {
  id: number
  videoId: string
  kind: ShotKind
  /** 识别时间 */
  capturedAt: number
  /** 图片指纹：同一张图重复识别时用来去重 */
  imageHash: string
  /** 点：x 为秒（retention）或毫秒时间戳（trend），v 为 0–1 比例 */
  points: { x: number; v: number }[]
  /** 横轴跨度：retention 为秒，trend 为天数 */
  spanSec: number | null
  /** 模型对这次读数的自评 0–1 */
  confidence: number
  /** 读数说明：模型识别到的图表标题、来源等，方便人核对 */
  note: string
  /** 做了哪些修正：单调性、越界、去重 */
  repairs: string[]
}

/** 视觉识别请求：图片不落盘，只在内存里过一次 */
export interface ShotParseRequest {
  /** data:image/...;base64,... */
  dataUrl: string
  videoId: string
  kind: ShotKind
  /** 视频时长，留存图用来把横轴比例换算成秒 */
  durationSec: number | null
  /** 播放量图用来把纵轴比例还原成绝对数 */
  playMax: number | null
}

export interface ShotParseResult {
  ok: boolean
  message: string
  shot: CurvesShot | null
}

export interface VideoDetail {
  video: Video
  funnel: FunnelReport
  findings: Finding[]
  growth: GrowthCurve
  tracking: GrowthTracking
  /** 这条在账号里的统计位置 */
  band: { band: string; label: string; z: number; percentile: number } | null
  /** 流量层级：卡在第几道池子里 */
  pool: PoolInfo | null
  /** 标题钩子点评 */
  review: { hooks: { kind: string; label: string; why: string }[]; score: number; comment: string }
}

export interface AppMeta {
  version: string
  activeProfileId: string
  profiles: Profile[]
  dataDir: string
  dbPath: string
  logPath: string
  apiPort: number
  apiToken: string
  updateFeed: string
  isPackaged: boolean
  loggedIn: boolean
  settings: Settings
  update: { status: string; message: string; percent?: number; version?: string }
}

export interface RawCaptureView {
  url: string
  at: number
  status: number
  size: number
  preview: string
}

/** 标题用词分析：高播放组专属的词，才是这个账号吃过的红利 */
export interface TitleWordStat {
  word: string
  high: number
  low: number
  avgPlay: number
}

export interface TitleWordReport {
  stats: TitleWordStat[]
  threshold: number
  highCount: number
  lowCount: number
}
