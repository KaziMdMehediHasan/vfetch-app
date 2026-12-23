import { describe, expect, it } from 'vitest'
import {
  classifyResponse,
  embedTarget,
  isAuthUrl,
  looksLikeMedia,
  MIN_FILE_BYTES,
  normalizeUrl,
  parseDashManifest,
  parseFeatures,
  parseHlsManifest,
  prettyHost,
  wantsPopup
} from '../src/main/sniff'

describe('normalizeUrl', () => {
  it('leaves full URLs alone', () => {
    expect(normalizeUrl('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(normalizeUrl('about:blank')).toBe('about:blank')
    expect(normalizeUrl('ftp://x.y/z')).toBe('ftp://x.y/z')
  })
  it('adds https to bare domains and localhost', () => {
    expect(normalizeUrl('pinterest.com')).toBe('https://pinterest.com')
    expect(normalizeUrl('www.youtube.com/watch?v=abc')).toBe('https://www.youtube.com/watch?v=abc')
    expect(normalizeUrl('localhost:5173/')).toBe('https://localhost:5173/')
  })
  it('turns plain words into a search', () => {
    expect(normalizeUrl('cat videos')).toBe('https://www.google.com/search?q=cat%20videos')
  })
  it('maps empty input to a blank page', () => {
    expect(normalizeUrl('   ')).toBe('about:blank')
  })
})

describe('prettyHost', () => {
  it('strips www and handles junk', () => {
    expect(prettyHost('https://www.vimeo.com/123')).toBe('vimeo.com')
    expect(prettyHost('not a url')).toBe('')
  })
})

describe('popup heuristics', () => {
  it('recognises sign-in URLs', () => {
    expect(isAuthUrl('https://accounts.google.com/o/oauth2/v2/auth?x=1')).toBe(true)
    expect(isAuthUrl('https://www.facebook.com/v12.0/dialog/oauth')).toBe(true)
    expect(isAuthUrl('https://example.com/login')).toBe(true)
    expect(isAuthUrl('https://example.com/blog/post')).toBe(false)
  })
  it('keeps sized or auth popups as windows and everything else as tabs', () => {
    expect(wantsPopup('https://example.com/x', 'new-window', '')).toBe(true)
    expect(wantsPopup('https://example.com/x', 'foreground-tab', 'width=500,height=600')).toBe(true)
    expect(wantsPopup('https://accounts.google.com/signin', 'foreground-tab', '')).toBe(true)
    expect(wantsPopup('https://example.com/x', 'foreground-tab', '')).toBe(false)
    expect(wantsPopup('https://example.com/x', 'background-tab', 'noopener')).toBe(false)
  })
  it('clamps popup sizes to sane bounds', () => {
    expect(parseFeatures('width=500,height=600')).toEqual({ width: 500, height: 600 })
    expect(parseFeatures('')).toEqual({ width: 520, height: 680 })
    expect(parseFeatures('width=50,height=5000')).toEqual({ width: 420, height: 1000 })
  })
})

describe('embedTarget', () => {
  it('maps known players to yt-dlp page URLs', () => {
    expect(embedTarget('https://player.vimeo.com/video/76979871?h=8272103f6e&title=0')).toEqual({
      url: 'https://player.vimeo.com/video/76979871?h=8272103f6e',
      provider: 'Vimeo'
    })
    expect(embedTarget('https://www.youtube.com/embed/jNQXAC9IVRw?autoplay=1')).toEqual({
      url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw',
      provider: 'YouTube'
    })
    expect(embedTarget('https://www.youtube-nocookie.com/embed/videoseries?list=PL123')).toEqual({
      url: 'https://www.youtube.com/playlist?list=PL123',
      provider: 'YouTube'
    })
    expect(embedTarget('https://www.youtube.com/embed/videoseries')).toBeNull()
    expect(embedTarget('https://www.youtube.com/embed/')).toBeNull()
    expect(embedTarget('https://www.dailymotion.com/embed/video/x8abcd')).toEqual({
      url: 'https://www.dailymotion.com/video/x8abcd',
      provider: 'Dailymotion'
    })
    expect(embedTarget('https://player.twitch.tv/?video=v123456&parent=example.com')).toEqual({
      url: 'https://www.twitch.tv/videos/123456',
      provider: 'Twitch'
    })
    expect(embedTarget('https://www.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fx%2Fvideos%2F1%2F')).toEqual({
      url: 'https://www.facebook.com/x/videos/1/',
      provider: 'Facebook'
    })
    expect(embedTarget('https://streamable.com/e/abc12')).toEqual({ url: 'https://streamable.com/abc12', provider: 'Streamable' })
    expect(embedTarget('https://www.instagram.com/reel/Cxyz/embed/')).toEqual({
      url: 'https://www.instagram.com/reel/Cxyz/',
      provider: 'Instagram'
    })
    expect(embedTarget('https://platform.twitter.com/embed/Tweet.html?id=1234')).toEqual({ url: 'https://x.com/i/status/1234', provider: 'X' })
    expect(embedTarget('https://vk.com/video_ext.php?oid=-1&id=2')).toEqual({ url: 'https://vk.com/video-1_2', provider: 'VK' })
    expect(embedTarget('https://ok.ru/videoembed/42')).toEqual({ url: 'https://ok.ru/video/42', provider: 'OK.ru' })
  })
  it('ignores non-player frames', () => {
    expect(embedTarget('https://www.recaptcha.net/recaptcha/enterprise/anchor')).toBeNull()
    expect(embedTarget('https://accounts.google.com/gsi/button')).toBeNull()
    expect(embedTarget('https://player.twitch.tv/?channel=somebody')).toBeNull()
    expect(embedTarget('data:text/html,hi')).toBeNull()
    expect(embedTarget('not a url')).toBeNull()
  })
})

describe('classifyResponse', () => {
  const H = (h: Record<string, string>): Record<string, string[]> =>
    Object.fromEntries(Object.entries(h).map(([k, v]) => [k, [v]]))

  it('detects HLS and DASH by extension or content type', () => {
    expect(classifyResponse('https://cdn.x/master.m3u8', 200, {})?.kind).toBe('hls')
    expect(classifyResponse('https://cdn.x/playlist?x=1', 200, H({ 'Content-Type': 'application/vnd.apple.mpegurl' }))?.kind).toBe('hls')
    expect(classifyResponse('https://cdn.x/manifest.mpd', 200, {})?.kind).toBe('dash')
    // redirects are skipped (their target is inspected on its own); mirrors of one file share a key
    expect(classifyResponse('https://archive.org/download/x/a.mp4', 302, H({ 'Content-Type': 'video/mp4', Location: 'https://dn1.us.archive.org/0/items/x/a.mp4' }))).toBeNull()
    const a = classifyResponse('https://dn1.us.archive.org/0/items/x/a.mp4?cnt=0', 200, H({ 'Content-Type': 'video/mp4', 'Content-Length': '61878609' }))
    const b = classifyResponse('https://dn2.ca.archive.org/0/items/x/a.mp4', 200, H({ 'Content-Type': 'video/mp4', 'Content-Length': '61878609' }))
    expect(a?.dedupeKey).toBe(b?.dedupeKey)
    expect(classifyResponse('https://cdn.x/v/a.mp4', 200, H({ 'Content-Type': 'video/mp4', 'Content-Length': '500000' }))?.dedupeKey).not.toBe(a?.dedupeKey)
    // video ads served from ad CDNs are not the page's video
    expect(classifyResponse('https://rr2---sn-x.gvt1.com/videoplayback/id/abc/file.mp4', 200, H({ 'Content-Type': 'video/mp4', 'Content-Length': '7738925' }))).toBeNull()
    expect(classifyResponse('https://s0.2mdn.net/ads/video.mp4', 200, H({ 'Content-Type': 'video/mp4', 'Content-Length': '900000' }))).toBeNull()
    // manifests named mid-path or inside a query value
    expect(classifyResponse('https://cdn.x/hls/index.m3u8/?token=abc', 200, {})?.kind).toBe('hls')
    expect(classifyResponse('https://player.x/proxy?file=https://cdn.x/v/master.m3u8&x=1', 200, H({ 'Content-Type': 'text/plain' }))?.kind).toBe('hls')
    expect(classifyResponse('https://cdn.x/dash/stream.mpd?sig=1', 200, H({ 'Content-Type': 'application/octet-stream' }))?.kind).toBe('dash')
    expect(classifyResponse('https://cdn.x/m?x=1', 200, H({ 'content-type': 'application/dash+xml' }))?.kind).toBe('dash')
  })
  it('detects progressive files and reads the size from Content-Range', () => {
    const c = classifyResponse('https://cdn.x/video.mp4', 206, H({ 'content-type': 'video/mp4', 'content-range': 'bytes 0-1023/5000000' }))
    expect(c).toMatchObject({ kind: 'file', size: 5_000_000, dedupeKey: '/video.mp4|5000000' })
  })
  it('dedupes files by path and size (mirrors), by origin and path when the size is unknown, manifests by full URL', () => {
    expect(classifyResponse('https://cdn.x/v.mp4?t=1', 200, H({ 'content-length': '900000' }))?.dedupeKey).toBe('/v.mp4|900000')
    expect(classifyResponse('https://cdn.x/v.mp4?t=1', 200, {})?.dedupeKey).toBe('https://cdn.x/v.mp4')
    expect(classifyResponse('https://cdn.x/a.m3u8?t=1', 200, {})?.dedupeKey).toBe('https://cdn.x/a.m3u8?t=1')
  })
  it('keeps real files whose names look segment-ish', () => {
    const big = H({ 'content-type': 'video/mp4', 'content-length': '9000000' })
    expect(classifyResponse('https://cdn.x/video.mp4', 200, big)?.kind).toBe('file')
    expect(classifyResponse('https://cdn.x/media.mp4', 200, big)?.kind).toBe('file')
    // a numbered name served as byte ranges of one whole file is still a file
    expect(
      classifyResponse('https://cdn.x/video_720.mp4', 206, H({ 'content-type': 'video/mp4', 'content-range': 'bytes 0-99/9000000' }))?.kind
    ).toBe('file')
  })
  it('rejects tiny files, segments, byte-range parcels, images, pages and errors', () => {
    expect(classifyResponse('https://cdn.x/preview.mp4', 200, H({ 'content-length': String(MIN_FILE_BYTES - 1) }))).toBeNull()
    expect(classifyResponse('https://cdn.x/seg-00012.m4s', 200, H({ 'content-type': 'video/mp4' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/chunk/segment-3.mp4', 200, H({ 'content-type': 'video/mp4' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/init.mp4', 200, H({ 'content-type': 'video/mp4', 'content-length': '900000' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/chunk_12.mp4', 200, H({ 'content-type': 'video/mp4', 'content-length': '900000' }))).toBeNull()
    expect(classifyResponse('https://vod-adaptive-ak.vimeocdn.com/x/parcel/video/abc.mp4?range=0-1000', 206, H({ 'content-type': 'video/mp4' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/video.mp4?bytes=0-99', 200, H({ 'content-type': 'video/mp4' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/pic.jpg', 200, H({ 'content-type': 'image/jpeg' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/page', 200, H({ 'content-type': 'text/html' }))).toBeNull()
    expect(classifyResponse('https://cdn.x/video.mp4', 404, H({ 'content-type': 'video/mp4' }))).toBeNull()
    expect(classifyResponse('blob:https://x/y', 200, {})).toBeNull()
  })
  it('looksLikeMedia is a cheap URL pre-filter', () => {
    expect(looksLikeMedia('https://a/b.m3u8?x')).toBe(true)
    expect(looksLikeMedia('https://a/b.js')).toBe(false)
  })
})

describe('manifest parsing', () => {
  it('lists HLS variants by height and flags DRM', () => {
    const text = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360',
      '360.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
      '720.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
      '720b.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=96000',
      'audio.m3u8'
    ].join('\n')
    expect(parseHlsManifest(text)).toEqual({ variants: ['360p', '720p', '96 kbps'], drm: false })
    expect(parseHlsManifest('#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"').drm).toBe(true)
  })
  it('lists DASH heights and flags ContentProtection', () => {
    const mpd = '<MPD><Representation height="1080"/><Representation height="720"/><Representation height="720"/></MPD>'
    expect(parseDashManifest(mpd)).toEqual({ variants: ['1080p', '720p'], drm: false })
    expect(parseDashManifest('<MPD><ContentProtection schemeIdUri="urn:uuid:edef8ba9"/></MPD>').drm).toBe(true)
  })
})
