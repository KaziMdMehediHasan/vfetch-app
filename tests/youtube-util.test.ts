import { describe, expect, it } from 'vitest'
import {
  classifyApiError,
  isShort,
  nextQuotaReset,
  parseIsoDuration,
  parsePlaylistItems,
  parseVideo,
  pickThumb,
  quotaDay,
  shortsPlaylistId,
  toTrendItem,
  uploadsPlaylistId
} from '../src/main/trends/youtube-util'

const API_ITEM = {
  id: 'abc123',
  snippet: {
    publishedAt: '2026-11-30T10:00:00Z',
    channelId: 'UCxyz',
    title: 'We rebuilt our onboarding in Notion #shorts',
    description: 'A product demo for founders',
    thumbnails: { default: { url: 'd.jpg' }, high: { url: 'h.jpg' } },
    channelTitle: 'Acme SaaS',
    tags: ['saas', 'startup'],
    categoryId: '28'
  },
  contentDetails: { duration: 'PT58S' },
  statistics: { viewCount: '12345', likeCount: '678', commentCount: '9' }
}

describe('parseIsoDuration / isShort', () => {
  it('parses ISO 8601 durations', () => {
    expect(parseIsoDuration('PT58S')).toBe(58)
    expect(parseIsoDuration('PT1H2M3S')).toBe(3723)
    expect(parseIsoDuration('PT12M')).toBe(720)
    expect(parseIsoDuration('P1DT1S')).toBe(86401)
    expect(parseIsoDuration('PT')).toBeUndefined()
    expect(parseIsoDuration('nonsense')).toBeUndefined()
    expect(parseIsoDuration(undefined)).toBeUndefined()
  })
  it('calls ≤ 3 min, #shorts-tagged or Shorts-playlist videos short', () => {
    expect(isShort({ durationSec: 58 })).toBe(true)
    expect(isShort({ durationSec: 180 })).toBe(true)
    expect(isShort({ durationSec: 181 })).toBe(false)
    expect(isShort({ durationSec: 600, title: 'Long one #Shorts' })).toBe(true)
    expect(isShort({ durationSec: 600 }, true)).toBe(true)
    expect(isShort({})).toBe(false)
  })
})

describe('parseVideo / toTrendItem', () => {
  it('flattens an API item and builds a store item with niches from category and keywords', () => {
    const v = parseVideo(API_ITEM)
    expect(v).toMatchObject({ id: 'abc123', channelId: 'UCxyz', durationSec: 58, views: 12345, likes: 678, comments: 9, thumb: 'h.jpg', categoryId: '28' })
    expect(v?.publishedAt).toBe(Date.parse('2026-11-30T10:00:00Z'))
    const now = Date.parse('2026-12-02T00:00:00Z')
    const it = toTrendItem(v!, { source: 'chart', region: 'US', now })
    expect(it.id).toBe('youtube:abc123')
    expect(it.url).toBe('https://www.youtube.com/shorts/abc123')
    expect(it.format).toBe('short')
    expect(it.authorId).toBe('youtube:UCxyz')
    expect(it.niches).toContain('scitech')
    expect(it.niches).toContain('saas')
    expect(it.metrics).toEqual({ views: 12345, likes: 678, comments: 9 })
    expect(it.firstSeenAt).toBe(now)
  })
  it('survives missing fields and rejects items without an id', () => {
    expect(parseVideo(null)).toBeNull()
    expect(parseVideo({ snippet: {} })).toBeNull()
    expect(parseVideo({ id: { videoId: 'x' } })).toMatchObject({ id: 'x', title: '', tags: [] })
    const bare = toTrendItem(parseVideo({ id: 'y', snippet: { title: 'Hello' } })!, { source: 'seed', niches: ['saas'], now: 1 })
    expect(bare.format).toBe('unknown')
    expect(bare.url).toBe('https://www.youtube.com/watch?v=y')
    expect(bare.niches).toEqual(['saas'])
  })
  it('reads playlist pages and picks the largest thumbnail', () => {
    expect(parsePlaylistItems({ items: [{ contentDetails: { videoId: 'a' } }, { snippet: { resourceId: { videoId: 'b' } } }, {}] })).toEqual(['a', 'b'])
    expect(parsePlaylistItems(undefined)).toEqual([])
    expect(pickThumb({ default: { url: 'd' }, maxres: { url: 'm' } })).toBe('m')
    expect(pickThumb(undefined)).toBeUndefined()
  })
})

describe('playlist ids and quota clock', () => {
  it('derives uploads and Shorts playlists from the channel id', () => {
    expect(uploadsPlaylistId('UCxyz')).toBe('UUxyz')
    expect(shortsPlaylistId('UCxyz')).toBe('UUSHxyz')
  })
  it('keys the quota by the Pacific day and resets at the next Pacific midnight', () => {
    // 2026-12-02 06:30 UTC is still 2026-12-01 22:30 in Los Angeles (PST, UTC-8)
    const t = Date.UTC(2026, 11, 2, 6, 30, 0)
    expect(quotaDay(t)).toBe('2026-12-01')
    const reset = nextQuotaReset(t)
    expect(reset).toBe(Date.UTC(2026, 11, 2, 8, 0, 0))
    expect(quotaDay(reset)).toBe('2026-12-02')
  })
})

describe('classifyApiError', () => {
  it('names quota and key problems', () => {
    expect(classifyApiError(403, { error: { errors: [{ reason: 'quotaExceeded' }], message: 'quota' } }).kind).toBe('quota')
    expect(classifyApiError(400, { error: { errors: [{ reason: 'keyInvalid' }], message: 'API key not valid' } }).kind).toBe('key')
    expect(classifyApiError(404, { error: { message: 'playlist not found' } }).kind).toBe('notfound')
    expect(classifyApiError(500, null)).toEqual({ kind: 'other', message: 'HTTP 500' })
  })
})
