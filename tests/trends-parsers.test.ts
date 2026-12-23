import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PARSERS, PLATFORM_HOSTS, parserForHost, parserForUrl, JSON_MIME } from '../src/main/trends/parsers'
import { extractScriptJson } from '../src/main/trends/walk'
import { creativeCenter } from '../src/main/trends/parsers/creative-center'
import { facebook } from '../src/main/trends/parsers/facebook'
import { instagram } from '../src/main/trends/parsers/instagram'
import { tiktok } from '../src/main/trends/parsers/tiktok'
import { x } from '../src/main/trends/parsers/x'
import { youtube } from '../src/main/trends/parsers/youtube'
import { dedupeItems, formatFor, makeItem } from '../src/main/trends/parsers/common'

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0)
const fixture = (name: string): string => fs.readFileSync(path.join(__dirname, 'fixtures', 'trends', name), 'utf8')

describe('parser registry', () => {
  it('maps hosts to parsers, most specific first, ignoring www. and case', () => {
    expect(parserForHost('www.tiktok.com')?.name).toBe('tiktok')
    expect(parserForHost('ads.tiktok.com')?.name).toBe('creative-center')
    expect(parserForHost('WWW.Instagram.com')?.name).toBe('instagram')
    expect(parserForHost('m.facebook.com')?.name).toBe('facebook')
    expect(parserForHost('fb.watch')?.name).toBe('facebook')
    expect(parserForHost('x.com')?.name).toBe('x')
    expect(parserForHost('twitter.com')?.name).toBe('x')
    expect(parserForHost('www.youtube.com')?.name).toBe('youtube')
    expect(parserForHost('google.com')).toBeUndefined()
    expect(parserForHost('nottiktok.com')).toBeUndefined()
    expect(parserForHost('')).toBeUndefined()
    expect(parserForUrl('https://www.tiktok.com/foryou')?.platform).toBe('tiktok')
    expect(parserForUrl('not a url')).toBeUndefined()
  })
  it('lists every host per platform', () => {
    expect(PLATFORM_HOSTS.tiktok).toEqual(['ads.tiktok.com', 'tiktok.com'])
    expect(PLATFORM_HOSTS.x).toContain('twitter.com')
    expect(PARSERS.map((p) => p.platform)).toEqual(['tiktok', 'tiktok', 'instagram', 'facebook', 'x', 'youtube'])
  })
  it('wants only the data endpoints, not every request on the host', () => {
    expect(tiktok.wants('https://www.tiktok.com/api/recommend/item_list/?aid=1988', 'application/json')).toBe(true)
    expect(tiktok.wants('https://www.tiktok.com/api/search/general/full/?keyword=saas', 'application/json')).toBe(true)
    expect(tiktok.wants('https://mon.tiktok.com/monitor_browser/collect/batch/', 'application/json')).toBe(false)
    expect(creativeCenter.wants('https://ads.tiktok.com/creative_radar_api/v1/popular_trend/list?period=7', 'application/json')).toBe(true)
    expect(instagram.wants('https://www.instagram.com/api/v1/clips/home/', 'application/json')).toBe(true)
    expect(instagram.wants('https://www.instagram.com/graphql/query', 'text/javascript')).toBe(true)
    expect(instagram.wants('https://www.instagram.com/ajax/bz', 'application/json')).toBe(false)
    expect(facebook.wants('https://www.facebook.com/api/graphql/', 'application/json')).toBe(true)
    expect(x.wants('https://x.com/i/api/graphql/abc123/SearchTimeline?variables=%7B%7D', 'application/json')).toBe(true)
    expect(x.wants('https://x.com/i/api/graphql/abc123/DataSaverMode', 'application/json')).toBe(false)
    expect(youtube.wants('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', 'application/json')).toBe(true)
    expect(youtube.wants('https://www.youtube.com/youtubei/v1/log_event', 'application/json')).toBe(false)
    expect(JSON_MIME.test('application/json; charset=utf-8')).toBe(true)
    expect(JSON_MIME.test('image/jpeg')).toBe(false)
  })
})

describe('tiktok', () => {
  const items = tiktok.parse(fixture('tiktok-recommend.json'), 'https://www.tiktok.com/foryou', NOW)
  it('reads feed items with numbers from stats or strings from statsV2', () => {
    expect(items.map((i) => i.platformId)).toEqual(['7440000000000000001', '7440000000000000002'])
    const [a, b] = items
    expect(a.id).toBe('tiktok:7440000000000000001')
    expect(a.url).toBe('https://www.tiktok.com/@founder_one/video/7440000000000000001')
    expect(a.authorId).toBe('tiktok:founder_one')
    expect(a.authorName).toBe('Founder One')
    expect(a.metrics).toEqual({ views: 182000, likes: 4210, comments: 96, shares: 310, saves: 870 })
    expect(a.duration).toBe(34)
    expect(a.format).toBe('short')
    expect(a.publishedAt).toBe(1764400000000)
    expect(a.thumb).toMatch(/^https:\/\/p16-sign/)
    expect(a.niches).toContain('saas')
    expect(a.region).toBe('US')
    expect(a.source).toBe('passive')
    expect(b.metrics.views).toBe(1_800_000)
    expect(b.metrics.likes).toBe(98100)
    expect(b.niches).toContain('marketing')
  })
  it('reads a body captured live from the For You feed (redacted)', () => {
    const live = tiktok.parse(fixture('tiktok-recommend-live.json'), 'https://www.tiktok.com/foryou', NOW)
    expect(live.map((i) => i.platformId)).toEqual(['7692308313200000000', '7704187147300000000'])
    expect(live[0].metrics).toEqual({ views: 3_700_000, likes: 253500, comments: 3767, shares: 4050, saves: 24400 })
    expect(live[0].duration).toBe(187)
    expect(live[0].format).toBe('long')
    expect(live[0].publishedAt).toBe(1791005105000)
    expect(live[0].authorId).toBe('tiktok:founder_one')
    expect(live[0].thumb).toMatch(/^https:\/\/p16-common-sign\.tiktokcdn\.com\//)
    // a photo-mode post has no duration: format stays unknown
    expect(live[1].duration).toBeUndefined()
    expect(live[1].format).toBe('unknown')
    expect(live[1].metrics.views).toBe(577300)
  })
  it('survives a truncated body', () => {
    expect(tiktok.parse(fixture('tiktok-broken.json'), '', NOW)).toEqual([])
    expect(tiktok.parse('', '', NOW)).toEqual([])
    expect(tiktok.parse('{"itemList":[null,1,"x",{"id":"1234567","author":null}]}', '', NOW)).toEqual([])
  })
})

describe('creative center', () => {
  it('reads the trending-video rows and skips rows without counts', () => {
    const items = creativeCenter.parse(fixture('creative-center-popular.json'), 'https://ads.tiktok.com/business/creativecenter/inspiration/popular/video/pc/en', NOW)
    expect(items.map((i) => i.platformId)).toEqual(['7430000000000000011', '7430000000000000012'])
    const [a, b] = items
    expect(a.platform).toBe('tiktok')
    expect(a.url).toBe('https://www.tiktok.com/@science_teacher/video/7430000000000000011')
    expect(a.title).toMatch(/rocket engine/)
    expect(a.metrics).toEqual({ likes: 25300, comments: 410, shares: 1900 })
    expect(a.region).toBe('US')
    expect(a.niches).toContain('scitech')
    expect(b.title).toBeUndefined()
    expect(b.format).toBe('short')
  })
  it('yields nothing for the sign-in page', () => {
    expect(creativeCenter.parse(fixture('creative-center-broken.json'), '', NOW)).toEqual([])
  })
})

describe('instagram', () => {
  it('reads /api/v1 clips, skipping photos', () => {
    const items = instagram.parse(fixture('instagram-clips.json'), 'https://www.instagram.com/reels/', NOW)
    expect(items.map((i) => i.platformId)).toEqual(['DAbcdEf0001', 'DAbcdEf0003'])
    const [a, b] = items
    expect(a.url).toBe('https://www.instagram.com/reel/DAbcdEf0001/')
    expect(a.authorId).toBe('instagram:creator_alpha')
    expect(a.authorName).toBe('Creator Alpha')
    expect(a.metrics).toEqual({ views: 540000, likes: 31200, comments: 420, shares: 1800 })
    expect(a.duration).toBe(27.4)
    expect(a.format).toBe('short')
    expect(a.thumb).toContain('thumb_a_1080')
    expect(a.publishedAt).toBe(1764350000000)
    expect(a.niches).toContain('saas')
    expect(b.caption).toBeUndefined()
    expect(b.metrics.views).toBe(2_100_000)
  })
  it('reads the GraphQL wrapper', () => {
    const items = instagram.parse(fixture('instagram-graphql.json'), 'https://www.instagram.com/reels/', NOW)
    expect(items).toHaveLength(1)
    expect(items[0].platformId).toBe('DAbcdEf0004')
    expect(items[0].authorId).toBe('instagram:growth_gal')
    expect(items[0].metrics.views).toBe(88000)
    expect(items[0].niches).toContain('marketing')
  })
  it('reads the reels embedded in a logged-out page document (captured live, redacted)', () => {
    const blocks = extractScriptJson(fixture('instagram-reels-page.html'))
    expect(blocks.length).toBeGreaterThan(0)
    const items = blocks.flatMap((b) => instagram.parse(b, 'https://www.instagram.com/reels/', NOW))
    expect(items.map((i) => i.platformId)).toEqual(['DgAAAAAAAA1', 'DgAAAAAAAA2'])
    const [a] = items
    expect(a.authorId).toBe('instagram:creator_one')
    expect(a.metrics).toEqual({ likes: 46797, comments: 46 })
    expect(a.metrics.views).toBeUndefined()
    expect(a.format).toBe('short')
    expect(a.thumb).toMatch(/^https:\/\/scontent\.cdninstagram\.com\//)
    expect(a.publishedAt).toBe(1795997396000)
  })
  it('survives wrong types and error frames', () => {
    expect(instagram.parse(fixture('instagram-broken.json'), '', NOW)).toEqual([])
  })
})

describe('facebook', () => {
  it('reads reels from newline-separated Relay frames', () => {
    const items = facebook.parse(fixture('facebook-reels.json'), 'https://www.facebook.com/reel/', NOW)
    expect(items.map((i) => i.platformId)).toEqual(['1100000000000001', '1100000000000002'])
    const [a, b] = items
    expect(a.url).toBe('https://www.facebook.com/reel/1100000000000001')
    expect(a.authorId).toBe('facebook:studio.page')
    expect(a.authorName).toBe('Studio Page')
    expect(a.caption).toMatch(/new app update/)
    expect(a.metrics).toEqual({ views: 410000, likes: 8400, comments: 210, shares: 930 })
    expect(a.duration).toBe(23.5)
    expect(a.format).toBe('short')
    expect(a.publishedAt).toBe(1764330000000)
    expect(a.thumb).toContain('thumb_fb1')
    expect(a.niches).toContain('releases')
    // profile.php?id= owners get the numeric id as the account key
    expect(b.authorId).toBe('facebook:200000000002')
    expect(b.metrics).toEqual({ views: 5600, likes: 120, comments: 4, shares: 2 })
  })
  it('survives an error frame and wrong types', () => {
    expect(facebook.parse(fixture('facebook-broken.json'), '', NOW)).toEqual([])
  })
})

describe('x', () => {
  it('reads video posts from a search timeline and skips text posts', () => {
    const items = x.parse(fixture('x-search-timeline.json'), 'https://x.com/search?q=saas', NOW)
    expect(items.map((i) => i.platformId)).toEqual(['1860000000000000001', '1860000000000000003'])
    const [a, b] = items
    expect(a.url).toBe('https://x.com/builder_dev/status/1860000000000000001')
    expect(a.authorId).toBe('x:builder_dev')
    expect(a.authorName).toBe('Builder Dev')
    expect(a.metrics).toEqual({ views: 1_240_000, likes: 9800, comments: 310, shares: 1620, saves: 2700 })
    expect(a.duration).toBe(41.5)
    expect(a.thumb).toMatch(/^https:\/\/pbs\.twimg\.com/)
    expect(a.publishedAt).toBe(Date.UTC(2026, 10, 29, 14, 2, 11))
    expect(a.niches).toContain('releases')
    expect(b.authorId).toBe('x:old_shape')
    expect(b.metrics.shares).toBe(90)
  })
  it('survives rate-limit frames and wrong types', () => {
    expect(x.parse(fixture('x-broken.json'), '', NOW)).toEqual([])
  })
})

describe('youtube', () => {
  it('reads video tiles and Shorts lockups with text view counts', () => {
    const items = youtube.parse(fixture('youtube-browse.json'), 'https://www.youtube.com/', NOW)
    expect(items.map((i) => i.platformId)).toEqual(['dQw4w9WgXcQ', 'aBcDeFgHiJk', 'ReElItEm001'])
    const [v, s, r] = items
    expect(v.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(v.title).toMatch(/SaaS startup/)
    expect(v.authorId).toBe('youtube:UCxxxxxxxxxxxxxxxxxxxxxx')
    expect(v.authorName).toBe('Maker Channel')
    expect(v.metrics).toEqual({ views: 1_234_567 })
    expect(v.duration).toBe(754)
    expect(v.format).toBe('long')
    expect(v.publishedAt).toBe(NOW - 3 * 864e5)
    expect(v.thumb).toContain('REDACTED2')
    expect(s.url).toBe('https://www.youtube.com/shorts/aBcDeFgHiJk')
    expect(s.metrics.views).toBe(4_500_000)
    expect(s.format).toBe('short')
    expect(s.title).toBe('Quantum computing in 60 seconds')
    expect(r.metrics.views).toBe(2_000_000)
  })
  it('survives wrong types and ignores a relative date mistaken for a count', () => {
    expect(youtube.parse(fixture('youtube-broken.json'), '', NOW)).toEqual([])
  })
})

describe('common', () => {
  it('formatFor follows the 3-minute rule unless told otherwise', () => {
    expect(formatFor(30)).toBe('short')
    expect(formatFor(181)).toBe('long')
    expect(formatFor(undefined)).toBe('unknown')
    expect(formatFor(undefined, true)).toBe('short')
    expect(formatFor(undefined, false)).toBe('long')
    expect(formatFor(0)).toBe('unknown')
  })
  it('makeItem cleans metrics, drops non-http thumbs and classifies niches', () => {
    const it = makeItem(
      { platform: 'x', platformId: '1', url: 'https://x.com/i/status/1', caption: '  seo   tips  ', thumb: 'data:image/png;base64,xx', metrics: { views: 10.6, likes: -1, comments: NaN } },
      NOW
    )
    expect(it.metrics).toEqual({ views: 11 })
    expect(it.thumb).toBeUndefined()
    expect(it.caption).toBe('seo tips')
    expect(it.niches).toContain('marketing')
    expect(it.authorId).toBeUndefined()
  })
  it('dedupeItems merges repeats, keeping the first and filling gaps', () => {
    const a = makeItem({ platform: 'x', platformId: '1', url: 'u', metrics: { views: 5 } }, NOW)
    const b = makeItem({ platform: 'x', platformId: '1', url: 'u', authorHandle: 'h', duration: 20, metrics: { views: 9, likes: 2 } }, NOW)
    const [m] = dedupeItems([a, b])
    expect(dedupeItems([a, b])).toHaveLength(1)
    expect(m.metrics).toEqual({ views: 5, likes: 2 })
    expect(m.authorId).toBe('x:h')
    expect(m.format).toBe('short')
  })
  it('every parser returns [] for garbage without throwing', () => {
    for (const p of PARSERS) {
      for (const body of ['', 'null', '[]', '{}', '<html></html>', '{"a":[{"b":{"c":1}}]}', '\u0000\u0001', 'for (;;);{', JSON.stringify({ id: '1234567' })]) {
        expect(p.parse(body, 'https://example.com', NOW)).toEqual([])
      }
    }
  })
})
