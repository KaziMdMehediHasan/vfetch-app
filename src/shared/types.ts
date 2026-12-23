export type Quality = 'best' | '2160' | '1440' | '1080' | '720' | '480' | '360'
export type Container = 'mp4' | 'mkv' | 'webm' | 'mp3' | 'm4a'
export type CookieSource =
  | 'none'
  | 'builtin'
  | 'firefox'
  | 'chrome'
  | 'edge'
  | 'brave'
  | 'opera'
  | 'vivaldi'
  | 'chromium'
  | 'safari'

export type Theme = 'system' | 'dark' | 'light'
/** The left navigation rail: 'auto' opens it on wide windows (≥ 1200 px) and collapses it on narrow ones */
export type NavMode = 'auto' | 'open' | 'closed'
export type WindowEffect = 'none' | 'acrylic' | 'mica'
/** Rendering budget: 'auto' picks lite on small machines or when the OS asks for reduced motion. */
export type Effects = 'auto' | 'full' | 'lite'

export interface Settings {
  outputDir: string
  maxConcurrent: number
  cookieSource: CookieSource
  defaultQuality: Quality
  defaultContainer: Container
  embedThumbnail: boolean
  embedMetadata: boolean
  subtitles: boolean
  subtitleLangs: string
  theme: Theme
  navMode: NavMode
  windowEffect: WindowEffect
  effects: Effects
  /** Put background browser tabs to sleep after this many minutes; 0 disables. */
  tabSleepMinutes: number
  /** Use the GPU's hardware encoder for conversions when one works on this machine */
  gpuEncoding: boolean
  /** whisper.cpp model used by Transcribe */
  transcribeModel: WhisperModel
  /** When the engines (yt-dlp, ffmpeg, Deno, whisper.cpp) were last checked for updates; once a day */
  enginesCheckedAt: number
  proxy: string
  speedLimit: string
  filenameTemplate: string
  // ----- Trends -----
  /** YouTube Data API v3 key (free, 10,000 units a day); empty disables the YouTube source */
  trendsYoutubeKey: string
  /** Two-letter region for the YouTube most-popular charts */
  trendsRegion: string
  /** Platforms whose pages are read while you browse them in the built-in browser */
  trendsCapture: TrendPlatform[]
  /** Platforms swept once a day while the app is open */
  trendsSweep: TrendPlatform[]
  /** Local hour the daily sweep may start (it runs within the next two hours, jittered) */
  trendsSweepHour: number
  /** Show sweeps as a visible Browser tab instead of running them out of sight */
  trendsWatchSweep: boolean
  /** Tracked YouTube channels, one per line as `niche: @handle`; empty uses the built-in list */
  trendsSeedChannels: string
}

export interface FormatInfo {
  id: string
  ext: string
  height?: number
  width?: number
  fps?: number
  vcodec?: string
  acodec?: string
  filesize?: number
  tbr?: number
  note?: string
}

export interface MediaEntry {
  id: string
  url: string
  title: string
  duration?: number
  thumbnail?: string
  uploader?: string
}

export interface MediaInfo {
  type: 'video' | 'playlist'
  id: string
  url: string
  webpageUrl: string
  title: string
  thumbnail?: string
  duration?: number
  uploader?: string
  extractor: string
  description?: string
  heights: number[]
  formats: FormatInfo[]
  /** A low-res progressive stream the app can play directly, used by the clip editor's preview */
  previewUrl?: string
  entries?: MediaEntry[]
  hasSubtitles: boolean
  isLive?: boolean
  viewCount?: number
  likeCount?: number
  /** YYYYMMDD as yt-dlp reports it */
  uploadDate?: string
}

export interface DownloadOptions {
  quality: Quality
  container: Container
  subtitles: boolean
  embedThumbnail: boolean
  embedMetadata: boolean
  outputDir?: string
  /** Extra HTTP headers (Referer, User-Agent, Origin...) for captured streams */
  headers?: Record<string, string>
  /** Force cookies from the built-in capture browser session */
  useBuiltinCookies?: boolean
  /** Human-friendly filename when the source has no metadata (captured streams) */
  filenameHint?: string
  /** Analyze only the video, not the playlist a watch URL may belong to */
  noPlaylist?: boolean
  /** Set when the job is one entry of a playlist: saved into a folder named after it, numbered */
  playlist?: { title: string; index: number; count: number }
  /** Save only this time range (seconds) instead of the whole video */
  clip?: { start: number; end: number }
  /** Queue a transcription of the file as soon as the download completes (Trends → Transcribe) */
  transcribeAfter?: boolean
}

export interface DownloadRequest {
  url: string
  title?: string
  thumbnail?: string
  duration?: number
  uploader?: string
  options: DownloadOptions
}

export type JobStatus =
  | 'queued'
  | 'starting'
  | 'downloading'
  | 'processing'
  | 'paused'
  | 'completed'
  | 'error'
  | 'cancelled'

// ---------- local file conversion ----------

/** size: hit a target file size (two-pass H.264); platform: the bitrate a social platform recommends
 *  for uploads; compat: H.264 MP4 that plays anywhere; compress: smallest file (HEVC); audio: strip
 *  the video and keep the sound. */
export type ConvertPreset = 'size' | 'platform' | 'compat' | 'compress' | 'audio'

/** Upload targets for the 'platform' preset; the numbers live in shared/platforms.ts */
export type Platform = 'youtube' | 'facebook' | 'instagram' | 'tiktok' | 'x' | 'linkedin' | 'snapchat'

export interface ConvertOptions {
  preset: ConvertPreset
  /** For 'size': the target in megabytes */
  targetMB?: number
  /** For 'platform': which platform's upload recommendation to encode for */
  platform?: Platform
  /** Cap the height (never upscales); undefined keeps the source resolution. For 'platform' it caps
   *  the short side, below the platform's own limit. */
  maxHeight?: 1080 | 720 | 480
  /** For 'audio' */
  audioFormat?: 'mp3' | 'm4a'
  /** Where to write; undefined means next to the source file */
  outputDir?: string
}

export interface ConvertRequest {
  input: string
  options: ConvertOptions
}

/** whisper.cpp model size: tiny is fastest, small is the most accurate we offer */
export type WhisperModel = 'tiny' | 'base' | 'small'

export interface TranscribeOptions {
  model: WhisperModel
  /** Where the media came from (a URL for downloads); written into the transcript header */
  source?: string
}

/** What the Transcribe feature has on disk already (it works offline once both are there) */
export interface TranscribeStatus {
  engine: boolean
  models: WhisperModel[]
}

export interface TranscribeRequest {
  /** Local media file */
  input: string
  title?: string
  thumbnail?: string
  duration?: number
  source?: string
  /** Defaults to the model chosen in Settings */
  options?: Partial<TranscribeOptions>
}

/** A hardware encoder family that this machine can actually run */
export type HwVendor = 'nvenc' | 'qsv' | 'amf' | 'mf'

export interface HwInfo {
  /** Best working encoder for each codec, or null for CPU */
  h264: HwVendor | null
  hevc: HwVendor | null
  /** Per-encoder result of the test encode ("ok", an error line, or why it was skipped) */
  tested: Record<string, string>
  checkedAt: number
}

/** What ffprobe tells us about a local file */
export interface ProbeInfo {
  path: string
  name: string
  size: number
  duration: number
  width?: number
  height?: number
  /** Frames per second of the video stream, when known */
  fps?: number
  hasVideo: boolean
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  error?: string
}

export interface Job {
  id: string
  /** 'download' runs yt-dlp on `url`; 'convert' runs ffmpeg and 'transcribe' runs whisper.cpp on the local file in `url` */
  kind?: 'download' | 'convert' | 'transcribe'
  convert?: ConvertOptions
  transcribe?: TranscribeOptions
  /** Hardware encoder used for a conversion, e.g. "Intel Quick Sync"; absent for CPU */
  hw?: string
  url: string
  title: string
  thumbnail?: string
  uploader?: string
  duration?: number
  status: JobStatus
  phase: string
  progress: number
  downloaded: number
  total: number
  speed: number
  eta: number
  part: number
  filepath?: string
  error?: string
  log: string[]
  createdAt: number
  finishedAt?: number
  options: DownloadOptions
}

export interface BinaryInfo {
  path: string
  version: string
  source: 'bundled' | 'system'
}

export interface BinaryStatus {
  ytdlp: BinaryInfo | null
  ffmpeg: BinaryInfo | null
  jsRuntime: (BinaryInfo & { name: string }) | null
  /** whisper.cpp, present once a transcription (or Settings → Download now) has fetched it */
  whisper: BinaryInfo | null
  ready: boolean
}

/** Outcome of an engine update check or install, per component (see main/updates-util.ts) */
export type EngineName = 'ytdlp' | 'ffmpeg' | 'deno' | 'whisper'
export type EngineState = 'available' | 'updated' | 'current' | 'system' | 'missing' | 'postponed' | 'error'
export interface EngineResult {
  state: EngineState
  /** Installed version (after an update: the new one) */
  version?: string
  /** For 'available': the version that can be installed */
  latest?: string
  message?: string
}
export type UpdateSummary = Record<EngineName, EngineResult>

export interface SetupProgress {
  stage: string
  detail?: string
  percent: number
  done?: boolean
  error?: string
  /** Set with `error` when setup failed for lack of an internet connection */
  offline?: boolean
}

/** 'embed' is a video player iframe found on the page (Vimeo, YouTube, ...); yt-dlp handles it natively. */
export type StreamKind = 'hls' | 'dash' | 'file' | 'embed'

export interface CapturedStream {
  id: string
  url: string
  kind: StreamKind
  contentType: string
  size?: number
  pageUrl: string
  pageTitle: string
  headers: Record<string, string>
  variants?: string[]
  drm?: boolean
  /** An HLS media playlist (one quality of a stream whose master was captured too); listed under the master */
  rendition?: boolean
  /** For embeds: the player's service name, e.g. "Vimeo". */
  provider?: string
  capturedAt: number
}

export interface BrowserTabState {
  id: string
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  favicon?: string
  /** True when the tab's renderer has been released to save memory; it reloads on activation. */
  sleeping: boolean
}

export interface BrowserState {
  tabs: BrowserTabState[]
  activeId: string | null
  captureCount: number
}

export interface BrowserRect {
  x: number
  y: number
  width: number
  height: number
}

export interface AppInfo {
  version: string
  platform: string
  userData: string
  /** Milliseconds after the main process started: Electron ready, window shown, renderer loaded */
  startup: { ready: number; shown: number; loaded: number }
}

/** One Electron process as reported by app.getAppMetrics(), for the performance read-out */
export interface ProcessMetric {
  type: string
  name?: string
  /** Percent of one core since the previous call */
  cpu: number
  /** Working set in MB */
  memMB: number
}

// ---------- trends (viral video discovery) ----------

export type TrendPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'x'
/** Niche category tabs on the Trends page */
export type Niche = 'saas' | 'marketing' | 'education' | 'scitech' | 'entertainment' | 'releases'
export type TrendWindow = '24h' | '7d' | '30d' | '90d' | 'all'
export type TrendSort = 'top' | 'outlier' | 'views' | 'velocity' | 'engagement' | 'newest'
export type TrendFormat = 'short' | 'long' | 'unknown'
/** How the item reached the store: an official chart, a tracked seed account, a search, or the embedded browser */
export type TrendSource = 'chart' | 'seed' | 'search' | 'passive' | 'sweep'
export type SavedStatus = 'new' | 'used' | 'won' | 'flopped'

export interface TrendMetrics {
  views?: number
  likes?: number
  comments?: number
  shares?: number
  saves?: number
}

export interface TrendItem {
  /** `${platform}:${platformId}` */
  id: string
  platform: TrendPlatform
  platformId: string
  url: string
  /** `${platform}:${handle or channel id}` */
  authorId?: string
  authorName?: string
  title?: string
  caption?: string
  thumb?: string
  /** Seconds */
  duration?: number
  /** ms epoch */
  publishedAt?: number
  format: TrendFormat
  niches: Niche[]
  region?: string
  source: TrendSource
  firstSeenAt: number
  lastSeenAt: number
  /** Latest counts */
  metrics: TrendMetrics
}

/** One reading of an item's counts; several per item give velocity and the sparkline */
export interface Snapshot extends TrendMetrics {
  itemId: string
  takenAt: number
}

export interface AccountBaseline {
  id: string
  platform: TrendPlatform
  handle: string
  name?: string
  /** Median views of the account's recent posts; the denominator of the outlier multiplier */
  medianViews?: number
  sampleCount: number
  computedAt?: number
  niche?: Niche
  /** Tracked on purpose (seed channel) rather than met in passing */
  seed: boolean
}

export interface RankedItem extends TrendItem {
  /** views ÷ the account's median views */
  outlier?: number
  /** views per hour over the window */
  velocity?: number
  /** (likes + comments + shares + saves) ÷ views */
  engagement?: number
  shareRate?: number
  /** Blended, time-decayed rank used by the "Top" sort */
  score: number
  /** ≤ 24 view samples for the sparkline, oldest first */
  spark?: number[]
  /** Set when the item is in the swipe file */
  saved?: SavedItem
  /** How many posts the baseline rests on (shown next to the multiplier) */
  baselineCount?: number
  baselineViews?: number
}

export interface SavedItem {
  itemId: string
  collectionId: string
  status: SavedStatus
  /** What the video does for the brand: awareness, demo, feature, launch, social proof… */
  job?: string
  /** talking head, screen record, text on screen, skit… */
  format?: string
  /** question, bold claim, pain point, before/after, curiosity gap… */
  hook?: string
  why?: string
  note?: string
  savedAt: number
  updatedAt: number
}

export interface Collection {
  id: string
  name: string
  createdAt: number
  count: number
}

export interface SourceStatus {
  platform: TrendPlatform
  enabled: boolean
  lastFetchAt?: number
  lastOkAt?: number
  pausedUntil?: number
  lastError?: string
  itemsToday: number
  sweep?: { running: boolean; page: number; pages: number; label: string }
}

export interface TrendsStatus {
  sources: SourceStatus[]
  /** YouTube Data API units spent today against the daily quota */
  quota: { used: number; limit: number; resetsAt: number }
  itemCount: number
  savedCount: number
  /** True while a YouTube refresh is running */
  refreshing: boolean
}

export interface TrendsQuery {
  view: 'trending' | 'saved'
  niche: Niche | 'all'
  platforms: TrendPlatform[]
  window: TrendWindow
  sort: TrendSort
  shortsOnly: boolean
  limit?: number
  collectionId?: string
  status?: SavedStatus
}

/** What the embedded-browser capture is doing (Settings read-out, verification) */
export interface CaptureState {
  tabs: { tabId: string; host: string; platform?: TrendPlatform; attached: boolean; unavailable?: string; pending: number }[]
  platforms: Record<string, { responses: number; items: number; emptyStreak: number }>
  recentParses: number
  dumpDir: string | null
  thumbs: { files: number; bytes: number; max: number; dir: string | null }
}

export interface SavePatch {
  collectionId?: string
  status?: SavedStatus
  job?: string
  format?: string
  hook?: string
  why?: string
  note?: string
}
