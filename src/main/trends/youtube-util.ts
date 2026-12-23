// Pure helpers for the YouTube Data API: response parsing, Shorts detection, playlist ids and the
// Pacific-time quota day. No Electron imports; covered by tests/youtube-util.test.ts.
import type { Niche, TrendItem, TrendSource } from '@shared/types'
import { classifyNiche, ytCategoryNiche } from './niche'

/** One video as the API describes it, flattened to what the store keeps */
export interface YtVideo {
  id: string
  title: string
  description: string
  channelId: string
  channelTitle: string
  /** ms epoch */
  publishedAt?: number
  durationSec?: number
  thumb?: string
  views?: number
  likes?: number
  comments?: number
  tags: string[]
  categoryId?: string
}

type Raw = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const num = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

/** PT1H2M3S → 3723; malformed → undefined */
export function parseIsoDuration(s: string | undefined): number | undefined {
  if (!s) return undefined
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(s)
  if (!m) return undefined
  const [, d, h, mi, se] = m
  if (!d && !h && !mi && !se) return undefined
  return Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(mi ?? 0) * 60 + Number(se ?? 0)
}

/** The API has no Shorts flag: length ≤ 3 min, the Shorts playlist, or a #shorts tag decide. */
export function isShort(v: { durationSec?: number; title?: string; description?: string; tags?: string[] }, fromShortsPlaylist = false): boolean {
  if (fromShortsPlaylist) return true
  if (/#shorts?\b/i.test(`${v.title ?? ''} ${v.description ?? ''} ${(v.tags ?? []).join(' ')}`)) return true
  return v.durationSec !== undefined && v.durationSec > 0 && v.durationSec <= 180
}

/** A channel's uploads playlist is its id with UC → UU; the Shorts-only one uses UUSH. */
export const uploadsPlaylistId = (channelId: string): string => `UU${channelId.slice(2)}`
export const shortsPlaylistId = (channelId: string): string => `UUSH${channelId.slice(2)}`

export const ytVideoUrl = (id: string): string => `https://www.youtube.com/watch?v=${id}`
export const ytChannelUrl = (id: string): string => `https://www.youtube.com/channel/${id}`

/** Pick the largest thumbnail the API lists (maxres → standard → high → medium → default). */
export function pickThumb(thumbs: Raw | undefined): string | undefined {
  if (!thumbs || typeof thumbs !== 'object') return undefined
  for (const k of ['maxres', 'standard', 'high', 'medium', 'default']) {
    const u = thumbs[k]?.url
    if (typeof u === 'string' && u) return u
  }
  return undefined
}

/** Defensive parse of one `videos.list` item; null when the id is missing. */
export function parseVideo(raw: unknown): YtVideo | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Raw
  const id = typeof r.id === 'string' ? r.id : typeof r.id?.videoId === 'string' ? r.id.videoId : undefined
  if (!id) return null
  const sn = r.snippet ?? {}
  const st = r.statistics ?? {}
  const cd = r.contentDetails ?? {}
  const published = typeof sn.publishedAt === 'string' ? Date.parse(sn.publishedAt) : NaN
  return {
    id,
    title: typeof sn.title === 'string' ? sn.title : '',
    description: typeof sn.description === 'string' ? sn.description : '',
    channelId: typeof sn.channelId === 'string' ? sn.channelId : '',
    channelTitle: typeof sn.channelTitle === 'string' ? sn.channelTitle : '',
    publishedAt: Number.isFinite(published) ? published : undefined,
    durationSec: parseIsoDuration(typeof cd.duration === 'string' ? cd.duration : undefined),
    thumb: pickThumb(sn.thumbnails),
    views: num(st.viewCount),
    likes: num(st.likeCount),
    comments: num(st.commentCount),
    tags: Array.isArray(sn.tags) ? sn.tags.filter((t: unknown): t is string => typeof t === 'string').slice(0, 30) : [],
    categoryId: typeof sn.categoryId === 'string' ? sn.categoryId : undefined
  }
}

/** Parse a `playlistItems.list` page into video ids, in playlist order. */
export function parsePlaylistItems(raw: unknown): string[] {
  const items = (raw as Raw)?.items
  if (!Array.isArray(items)) return []
  return items
    .map((it: Raw) => it?.contentDetails?.videoId ?? it?.snippet?.resourceId?.videoId)
    .filter((v: unknown): v is string => typeof v === 'string' && v.length > 0)
}

export interface ToItemOptions {
  source: TrendSource
  /** Niches assigned from the context (chart category, seed niche); the classifier adds to them */
  niches?: Niche[]
  region?: string
  now: number
  fromShortsPlaylist?: boolean
}

/** Build the store's item from an API video, assigning niches from category + keywords. */
export function toTrendItem(v: YtVideo, o: ToItemOptions): TrendItem {
  const niches = new Set<Niche>(o.niches ?? [])
  const cat = ytCategoryNiche(v.categoryId)
  if (cat) niches.add(cat)
  for (const n of classifyNiche(`${v.title} ${v.description.slice(0, 400)} ${v.tags.join(' ')}`)) niches.add(n)
  const short = isShort(v, o.fromShortsPlaylist)
  return {
    id: `youtube:${v.id}`,
    platform: 'youtube',
    platformId: v.id,
    url: short ? `https://www.youtube.com/shorts/${v.id}` : ytVideoUrl(v.id),
    authorId: v.channelId ? `youtube:${v.channelId}` : undefined,
    authorName: v.channelTitle || undefined,
    title: v.title || undefined,
    caption: v.description ? v.description.slice(0, 600) : undefined,
    thumb: v.thumb,
    duration: v.durationSec,
    publishedAt: v.publishedAt,
    format: v.durationSec === undefined && !short ? 'unknown' : short ? 'short' : 'long',
    niches: [...niches],
    region: o.region,
    source: o.source,
    firstSeenAt: o.now,
    lastSeenAt: o.now,
    metrics: { views: v.views, likes: v.likes, comments: v.comments }
  }
}

const PT = 'America/Los_Angeles'

/** The YouTube quota resets at midnight Pacific; this is that day's key, "YYYY-MM-DD". */
export function quotaDay(now: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: PT, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now))
}

/** ms epoch of the next midnight in Pacific time */
export function nextQuotaReset(now: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: PT, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(
    new Date(now)
  )
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value ?? 0)
  // Some engines print midnight as "24" with hour12 off.
  const secondsIntoDay = (get('hour') % 24) * 3600 + get('minute') * 60 + get('second')
  return now + (86400 - secondsIntoDay) * 1000
}

/** Where the API error came from, for the status line. */
export type YtErrorKind = 'quota' | 'key' | 'network' | 'notfound' | 'other'

export function classifyApiError(status: number, body: unknown): { kind: YtErrorKind; message: string } {
  const err = (body as Raw)?.error
  const reason: string | undefined = err?.errors?.[0]?.reason ?? err?.status
  const message: string = typeof err?.message === 'string' ? err.message : `HTTP ${status}`
  if (status === 403 && /quota/i.test(`${reason} ${message}`)) return { kind: 'quota', message: 'Daily YouTube API quota used up; resumes at midnight Pacific' }
  if (status === 400 && /keyInvalid|API key/i.test(`${reason} ${message}`)) return { kind: 'key', message: 'The YouTube API key was rejected; check it in Settings' }
  if (status === 403 && /keyInvalid|API_KEY|disabled|blocked/i.test(`${reason} ${message}`)) return { kind: 'key', message: `YouTube rejected the key: ${message}` }
  if (status === 404) return { kind: 'notfound', message }
  return { kind: 'other', message }
}
