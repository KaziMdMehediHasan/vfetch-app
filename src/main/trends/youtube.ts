// YouTube Data API v3 client: most-popular charts, tracked channels, per-channel baselines and stat
// refreshes, with a quota ledger so a day's 10,000 units are never overspent.
import type { TrendItem, TrendMetrics, Niche } from '@shared/types'
import type { TrendsDb } from './db'
import { YT_CHART_CATEGORIES, type SeedChannel } from './niche'
import { baselineFromViews } from './rank'
import {
  classifyApiError,
  nextQuotaReset,
  parsePlaylistItems,
  parseVideo,
  quotaDay,
  shortsPlaylistId,
  toTrendItem,
  uploadsPlaylistId,
  type YtErrorKind,
  type YtVideo
} from './youtube-util'

const API = 'https://www.googleapis.com/youtube/v3/'
export const QUOTA_LIMIT = 10_000
/** Stop spending here so a manual Test or Refresh always has room */
const QUOTA_CEILING = 9_500
const TIMEOUT_MS = 20_000

export class YtApiError extends Error {
  constructor(
    public kind: YtErrorKind,
    message: string
  ) {
    super(message)
  }
}

/** Units spent today (Pacific day), persisted in the store's meta table. */
export class QuotaLedger {
  constructor(private db: TrendsDb) {}

  used(now = Date.now()): number {
    const day = quotaDay(now)
    if (this.db.meta('quota_day') !== day) return 0
    return Number(this.db.meta('quota_used') ?? 0)
  }

  /** Record `units` about to be spent; throws a quota error when the ceiling would be crossed. */
  spend(units: number, now = Date.now()): void {
    const day = quotaDay(now)
    const used = this.used(now)
    if (used + units > QUOTA_CEILING) throw new YtApiError('quota', `Today's YouTube API budget is spent (${used} of ${QUOTA_LIMIT} units); it resets at midnight Pacific`)
    this.db.setMeta('quota_day', day)
    this.db.setMeta('quota_used', String(used + units))
  }

  resetsAt(now = Date.now()): number {
    return nextQuotaReset(now)
  }
}

type Json = Record<string, unknown>

async function apiGet(key: string, resource: string, params: Record<string, string | number | undefined>): Promise<Json> {
  const url = new URL(API + resource)
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, String(v))
  url.searchParams.set('key', key)
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { Accept: 'application/json' } })
  } catch (e) {
    throw new YtApiError('network', `YouTube could not be reached (${(e as Error).name === 'TimeoutError' ? 'timed out' : (e as Error).message})`)
  }
  let body: unknown = null
  try {
    body = await res.json()
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok) {
    const c = classifyApiError(res.status, body)
    throw new YtApiError(c.kind, c.message)
  }
  return (body ?? {}) as Json
}

export interface SeedResult {
  items: TrendItem[]
  channelId?: string
  error?: string
}

export class YouTube {
  readonly quota: QuotaLedger

  constructor(
    private db: TrendsDb,
    private key: () => string
  ) {
    this.quota = new QuotaLedger(db)
  }

  /** One cheap call to prove a key works. Spends 1 unit. */
  async testKey(key: string): Promise<{ ok: boolean; message: string }> {
    try {
      this.quota.spend(1)
      const r = await apiGet(key, 'videos', { part: 'id', chart: 'mostPopular', maxResults: 1 })
      return Array.isArray(r.items) ? { ok: true, message: 'The key works' } : { ok: false, message: 'Unexpected reply from YouTube' }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }

  private async videosList(ids: string[], part = 'snippet,statistics,contentDetails'): Promise<YtVideo[]> {
    const out: YtVideo[] = []
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50)
      this.quota.spend(1)
      const r = await apiGet(this.key(), 'videos', { part, id: chunk.join(','), maxResults: 50 })
      for (const raw of Array.isArray(r.items) ? r.items : []) {
        const v = parseVideo(raw)
        if (v) out.push(v)
      }
    }
    return out
  }

  /** The most-popular chart for a region and category (empty id = all categories), up to `pages` × 50 videos. */
  async fetchChart(region: string, categoryId: string, pages = 2): Promise<YtVideo[]> {
    const out: YtVideo[] = []
    let pageToken: string | undefined
    for (let p = 0; p < pages; p++) {
      this.quota.spend(1)
      let r: Json
      try {
        r = await apiGet(this.key(), 'videos', {
          part: 'snippet,statistics,contentDetails',
          chart: 'mostPopular',
          regionCode: region,
          videoCategoryId: categoryId || undefined,
          maxResults: 50,
          pageToken
        })
      } catch (e) {
        // A category with no chart in this region answers 400/404; that is not an error worth a status line.
        if (e instanceof YtApiError && (e.kind === 'notfound' || /category|chart/i.test(e.message))) return out
        throw e
      }
      for (const raw of Array.isArray(r.items) ? r.items : []) {
        const v = parseVideo(raw)
        if (v) out.push(v)
      }
      pageToken = typeof r.nextPageToken === 'string' ? r.nextPageToken : undefined
      if (!pageToken) break
    }
    return out
  }

  /** All charts for the region, as store items tagged with the chart's niche. */
  async fetchCharts(region: string, now = Date.now()): Promise<TrendItem[]> {
    const items: TrendItem[] = []
    for (const cat of YT_CHART_CATEGORIES) {
      const videos = await this.fetchChart(region, cat.id)
      for (const v of videos) items.push(toTrendItem(v, { source: 'chart', niches: cat.niche ? [cat.niche] : [], region, now }))
    }
    return items
  }

  /** Resolve @handle (or a UC… id) to a channel id and title; cached in meta so it costs once. */
  async resolveChannel(handle: string): Promise<{ id: string; title?: string } | null> {
    if (/^UC[\w-]{22}$/.test(handle)) return { id: handle }
    const cacheKey = `yt_handle:${handle.toLowerCase()}`
    const cached = this.db.meta(cacheKey)
    if (cached) return { id: cached }
    this.quota.spend(1)
    const r = await apiGet(this.key(), 'channels', { part: 'snippet', forHandle: handle, maxResults: 1 })
    const first = Array.isArray(r.items) ? (r.items[0] as Json | undefined) : undefined
    if (!first || typeof first.id !== 'string') return null
    this.db.setMeta(cacheKey, first.id)
    const title = (first.snippet as Json | undefined)?.title
    return { id: first.id, title: typeof title === 'string' ? title : undefined }
  }

  /**
   * A tracked channel's recent Shorts (falls back to all uploads when the channel has no Shorts
   * playlist) and its baseline. 2–3 units per channel per refresh.
   */
  async fetchSeed(seed: SeedChannel, now = Date.now()): Promise<SeedResult> {
    const resolved = await this.resolveChannel(seed.handle)
    if (!resolved) {
      this.db.upsertAccount({ id: `youtube:@${seed.handle.toLowerCase()}`, platform: 'youtube', handle: seed.handle, niche: seed.niche, seed: true, lastError: 'not found' })
      return { items: [], error: `@${seed.handle} was not found` }
    }
    const accountId = `youtube:${resolved.id}`
    const { videos, playlist, fromShorts } = await this.channelVideos(resolved.id, this.db.accountPlaylist(accountId))
    const items = videos.map((v) => toTrendItem(v, { source: 'seed', niches: [seed.niche], now, fromShortsPlaylist: fromShorts }))
    const base = baselineFromViews(this.baselineViews(videos, now))
    this.db.upsertAccount({
      id: accountId,
      platform: 'youtube',
      handle: seed.handle,
      name: resolved.title ?? videos[0]?.channelTitle,
      medianViews: base.medianViews,
      sampleCount: base.sampleCount,
      computedAt: now,
      niche: seed.niche,
      seed: true,
      uploadsPlaylist: playlist,
      lastError: null
    })
    return { items, channelId: resolved.id }
  }

  /** Views of posts older than 48 h (the fresh ones are still climbing); all of them when too few. */
  private baselineViews(videos: YtVideo[], now: number): number[] {
    const settled = videos.filter((v) => v.publishedAt !== undefined && now - v.publishedAt > 48 * 3_600_000 && v.views !== undefined)
    const pool = settled.length >= 4 ? settled : videos.filter((v) => v.views !== undefined)
    return pool.map((v) => v.views as number)
  }

  private async channelVideos(channelId: string, knownPlaylist?: string): Promise<{ videos: YtVideo[]; playlist: string; fromShorts: boolean }> {
    const tryPlaylist = async (pl: string, max: number): Promise<string[] | null> => {
      this.quota.spend(1)
      try {
        const r = await apiGet(this.key(), 'playlistItems', { part: 'contentDetails', playlistId: pl, maxResults: max })
        return parsePlaylistItems(r)
      } catch (e) {
        if (e instanceof YtApiError && e.kind === 'notfound') return null
        throw e
      }
    }
    const shorts = shortsPlaylistId(channelId)
    const uploads = uploadsPlaylistId(channelId)
    let playlist = knownPlaylist ?? shorts
    let ids = await tryPlaylist(playlist, playlist === shorts ? 15 : 25)
    if (ids === null && playlist === shorts) {
      playlist = uploads
      ids = await tryPlaylist(uploads, 25)
    }
    if (ids === null || !ids.length) return { videos: [], playlist, fromShorts: playlist === shorts }
    const videos = await this.videosList(ids)
    return { videos, playlist, fromShorts: playlist === shorts }
  }

  /**
   * Give chart channels a baseline too, so a chart video can carry an outlier multiplier: the
   * channel's last 15 uploads at 2 units per channel. Channels with a recent baseline are skipped.
   */
  async ensureBaselines(channelIds: string[], cap: number, now = Date.now()): Promise<number> {
    let done = 0
    for (const channelId of channelIds) {
      if (done >= cap) break
      const id = `youtube:${channelId}`
      const acc = this.db.getAccount(id)
      if (acc?.computedAt && now - acc.computedAt < 7 * 86_400_000) continue
      try {
        const { videos, playlist } = await this.channelVideos(channelId, this.db.accountPlaylist(id) ?? uploadsPlaylistId(channelId))
        const base = baselineFromViews(this.baselineViews(videos, now))
        this.db.upsertAccount({
          id,
          platform: 'youtube',
          handle: acc?.handle ?? channelId,
          name: videos[0]?.channelTitle,
          medianViews: base.medianViews,
          sampleCount: base.sampleCount,
          computedAt: now,
          seed: acc?.seed ?? false,
          uploadsPlaylist: playlist,
          lastError: null
        })
        done++
      } catch (e) {
        if (e instanceof YtApiError && e.kind !== 'notfound') throw e
      }
    }
    return done
  }

  /** Fresh counts for known videos, 50 per unit. */
  async refreshStats(videoIds: string[]): Promise<{ id: string; metrics: TrendMetrics }[]> {
    const videos = await this.videosList(videoIds, 'statistics')
    return videos.map((v) => ({ id: `youtube:${v.id}`, metrics: { views: v.views, likes: v.likes, comments: v.comments } }))
  }
}

export type { Niche }
