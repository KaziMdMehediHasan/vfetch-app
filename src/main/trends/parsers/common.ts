// Shared by the platform parsers: the parser contract, the item builder, metric helpers.
// Pure; no Electron imports.
import type { Niche, TrendFormat, TrendItem, TrendMetrics, TrendPlatform } from '@shared/types'
import { classifyNiche } from '../niche'

export interface PlatformParser {
  platform: TrendPlatform
  /** Short name for logs and the dump files */
  name: string
  /** Hostnames this parser handles; a tab's host matches when equal or a subdomain (www. is stripped first) */
  hosts: string[]
  /** Whether a response is worth fetching the body for; the mime is already JSON-ish */
  wants(url: string, mime: string): boolean
  /** Items found in one body. Never throws; unrecognised bodies yield []. */
  parse(text: string, pageUrl: string, now: number): TrendItem[]
}

/** Mime types whose bodies may be JSON (some sites label JSON as text/plain or javascript) */
export const JSON_MIME = /json|javascript|text\/plain|text\/html/i

/** TikTok, Instagram and Facebook call anything under three minutes a short; X and Facebook long videos exist too. */
export const SHORT_MAX_S = 180

export function formatFor(duration?: number, short?: boolean): TrendFormat {
  if (short === true) return 'short'
  if (duration === undefined || !(duration > 0)) return short === false ? 'long' : 'unknown'
  return duration <= SHORT_MAX_S ? 'short' : 'long'
}

export interface Draft {
  platform: TrendPlatform
  platformId: string
  url: string
  authorHandle?: string
  authorId?: string
  authorName?: string
  title?: string
  caption?: string
  thumb?: string
  duration?: number
  publishedAt?: number
  short?: boolean
  region?: string
  metrics: TrendMetrics
}

const cleanMetrics = (m: TrendMetrics): TrendMetrics => {
  const out: TrendMetrics = {}
  for (const k of ['views', 'likes', 'comments', 'shares', 'saves'] as const) {
    const v = m[k]
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[k] = Math.round(v)
  }
  return out
}

/** Build a store item from what a parser found; niches come from the caption text. */
export function makeItem(d: Draft, now: number): TrendItem {
  const author = d.authorHandle ?? d.authorId
  const niches = new Set<Niche>(classifyNiche(`${d.title ?? ''} ${d.caption ?? ''}`))
  const caption = d.caption?.replace(/\s+/g, ' ').trim()
  return {
    id: `${d.platform}:${d.platformId}`,
    platform: d.platform,
    platformId: d.platformId,
    url: d.url,
    authorId: author ? `${d.platform}:${author}` : undefined,
    authorName: d.authorName ?? d.authorHandle,
    title: d.title?.replace(/\s+/g, ' ').trim().slice(0, 200) || undefined,
    caption: caption ? caption.slice(0, 600) : undefined,
    thumb: d.thumb && /^https?:\/\//i.test(d.thumb) ? d.thumb.slice(0, 2000) : undefined,
    duration: d.duration !== undefined && d.duration > 0 ? Math.round(d.duration * 10) / 10 : undefined,
    publishedAt: d.publishedAt,
    format: formatFor(d.duration, d.short),
    niches: [...niches],
    region: d.region,
    source: 'passive',
    firstSeenAt: now,
    lastSeenAt: now,
    metrics: cleanMetrics(d.metrics)
  }
}

/** Same id twice in one body (feed + sidebar): keep the first, fill its gaps from the rest. */
export function dedupeItems(items: TrendItem[]): TrendItem[] {
  const byId = new Map<string, TrendItem>()
  for (const it of items) {
    const have = byId.get(it.id)
    if (!have) {
      byId.set(it.id, it)
      continue
    }
    const h = have as unknown as Record<string, unknown>
    for (const k of ['authorId', 'authorName', 'title', 'caption', 'thumb', 'duration', 'publishedAt'] as const) {
      if (have[k] === undefined && it[k] !== undefined) h[k] = it[k]
    }
    if (have.format === 'unknown') have.format = it.format
    for (const k of ['views', 'likes', 'comments', 'shares', 'saves'] as const) {
      if (have.metrics[k] === undefined && it.metrics[k] !== undefined) have.metrics[k] = it.metrics[k]
    }
    for (const n of it.niches) if (!have.niches.includes(n)) have.niches.push(n)
  }
  return [...byId.values()]
}

/** Run a parser body safely: whatever goes wrong inside yields no items rather than an exception. */
export function safeParse(fn: () => TrendItem[]): TrendItem[] {
  try {
    return dedupeItems(fn().filter((i) => i.platformId && i.url))
  } catch {
    return []
  }
}

/** Hostname of a URL without a leading www./m./mobile., lower-case; '' when unparsable */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www|m|mobile)\./, '')
  } catch {
    return ''
  }
}

export const hostMatches = (host: string, pattern: string): boolean => host === pattern || host.endsWith(`.${pattern}`)
