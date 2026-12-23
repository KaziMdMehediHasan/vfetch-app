// YouTube web: the home, Shorts, search and channel pages fetch `youtubei/v1/*` documents whose
// video tiles (`videoRenderer`, `reelItemRenderer`, `shortsLockupViewModel`…) carry a view count as
// text ("1.2M views"). Counts are approximate; the Data API refresh (youtube.ts) replaces them with
// exact numbers for anything it also knows about.
import type { TrendItem } from '@shared/types'
import { compactNum, get, isObj, parseJsonChunks, pickStr, str, walk, type Obj } from '../walk'
import { makeItem, safeParse, type Draft, type PlatformParser } from './common'

const WANTS = /\/youtubei\/v1\/(browse|next|search|reel\/reel_item_watch|reel\/reel_watch_sequence|player)/i

const runsText = (v: unknown): string | undefined => {
  const simple = str(get(v, 'simpleText'), 400) ?? str(get(v, 'content'), 400) ?? str(get(v, 'text'), 400)
  if (simple) return simple
  const runs = get(v, 'runs')
  if (!Array.isArray(runs)) return undefined
  const t = runs.map((r) => (isObj(r) ? (str(r.text, 400) ?? '') : '')).join('')
  return t.trim() || undefined
}

/** "1.2M views" → 1_200_000; "No views" → 0; other strings → undefined */
function viewsFrom(s: string | undefined): number | undefined {
  if (!s) return undefined
  if (/^no views/i.test(s)) return 0
  if (!/view|watching/i.test(s)) return undefined
  return compactNum(s.replace(/\s*(views?|watching now)\s*$/i, ''))
}

/** "3 days ago" → an approximate epoch; undefined for anything else */
function publishedFrom(s: string | undefined, now: number): number | undefined {
  if (!s) return undefined
  const m = /(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(s)
  if (!m) return undefined
  const unit: Record<string, number> = { second: 1e3, minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6, year: 31536e6 }
  return now - Number(m[1]) * unit[m[2].toLowerCase()]
}

/** "12:34" → 754 s */
function lengthFrom(s: string | undefined): number | undefined {
  if (!s || !/^\d{1,2}(:\d{2}){1,2}$/.test(s.trim())) return undefined
  return s
    .trim()
    .split(':')
    .reduce((acc, p) => acc * 60 + Number(p), 0)
}

const largestThumb = (v: unknown): string | undefined => {
  const list = get(v, 'thumbnails') ?? get(v, 'sources')
  if (!Array.isArray(list)) return undefined
  let best: { url: string; w: number } | undefined
  for (const t of list) {
    if (!isObj(t)) continue
    const url = str(t.url, 2000)
    if (!url) continue
    const w = typeof t.width === 'number' ? t.width : 0
    if (!best || w > best.w) best = { url, w }
  }
  return best?.url.replace(/^\/\//, 'https://')
}

const VIDEO_ID = /^[\w-]{11}$/

function fromVideoRenderer(r: Obj, now: number): Draft | undefined {
  const id = str(r.videoId, 20)
  if (!id || !VIDEO_ID.test(id)) return undefined
  const owner = get(r, 'ownerText.runs.0') ?? get(r, 'shortBylineText.runs.0') ?? get(r, 'longBylineText.runs.0')
  const canonical = pickStr(owner, 'navigationEndpoint.browseEndpoint.canonicalBaseUrl')
  const handle = canonical?.startsWith('/@') ? canonical.slice(2) : undefined
  const channelId = pickStr(owner, 'navigationEndpoint.browseEndpoint.browseId')
  const duration = lengthFrom(runsText(r.lengthText)) ?? (typeof r.lengthSeconds === 'number' ? r.lengthSeconds : undefined)
  const short = /\/shorts\//.test(pickStr(r, 'navigationEndpoint.commandMetadata.webCommandMetadata.url') ?? '') || undefined
  return {
    platform: 'youtube',
    platformId: id,
    url: short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
    authorId: channelId ?? handle,
    authorName: str(get(owner, 'text'), 120),
    title: runsText(r.title) ?? runsText(r.headline),
    thumb: largestThumb(r.thumbnail),
    duration,
    publishedAt: publishedFrom(runsText(r.publishedTimeText), now),
    short,
    metrics: { views: viewsFrom(runsText(r.viewCountText) ?? runsText(r.shortViewCountText)) }
  }
}

function fromReelItem(r: Obj): Draft | undefined {
  const id = str(r.videoId, 20)
  if (!id || !VIDEO_ID.test(id)) return undefined
  return {
    platform: 'youtube',
    platformId: id,
    url: `https://www.youtube.com/shorts/${id}`,
    title: runsText(r.headline),
    thumb: largestThumb(r.thumbnail),
    short: true,
    metrics: { views: viewsFrom(runsText(r.viewCountText)) }
  }
}

function fromShortsLockup(r: Obj): Draft | undefined {
  const raw = pickStr(r, 'onTap.innertubeCommand.reelWatchEndpoint.videoId', 'inlinePlayerData.onVisible.innertubeCommand.reelWatchEndpoint.videoId', 'entityId')
  const id = raw?.replace(/^shorts-shelf-item-/, '')
  if (!id || !VIDEO_ID.test(id)) return undefined
  return {
    platform: 'youtube',
    platformId: id,
    url: `https://www.youtube.com/shorts/${id}`,
    title: pickStr(r, 'overlayMetadata.primaryText.content', 'accessibilityText'),
    thumb: largestThumb(get(r, 'thumbnail')) ?? largestThumb(get(r, 'thumbnailViewModel.image')),
    short: true,
    metrics: { views: viewsFrom(pickStr(r, 'overlayMetadata.secondaryText.content')) }
  }
}

export const youtube: PlatformParser = {
  platform: 'youtube',
  name: 'youtube',
  hosts: ['youtube.com'],
  wants: (url) => WANTS.test(url),
  parse: (text, _pageUrl, now) =>
    safeParse(() => {
      const out: TrendItem[] = []
      for (const doc of parseJsonChunks(text)) {
        walk(doc, (node) => {
          let draft: Draft | undefined
          if (isObj(node.videoRenderer)) draft = fromVideoRenderer(node.videoRenderer, now)
          else if (isObj(node.compactVideoRenderer)) draft = fromVideoRenderer(node.compactVideoRenderer, now)
          else if (isObj(node.gridVideoRenderer)) draft = fromVideoRenderer(node.gridVideoRenderer, now)
          else if (isObj(node.reelItemRenderer)) draft = fromReelItem(node.reelItemRenderer)
          else if (isObj(node.shortsLockupViewModel)) draft = fromShortsLockup(node.shortsLockupViewModel)
          else return
          // A tile without a view count is a playlist, a channel or an ad: nothing to rank.
          if (draft && draft.metrics.views !== undefined) out.push(makeItem(draft, now))
          return false
        })
      }
      return out
    })
}
