/**
 * Pure helpers behind the in-app browser: URL normalisation, popup heuristics, embedded-player
 * detection and media-response classification. No Electron imports, so all of it is unit-testable.
 */
import type { StreamKind } from '@shared/types'

// ---------- navigation ----------

export function normalizeUrl(u: string): string {
  const t = u.trim()
  if (!t) return 'about:blank'
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || t.startsWith('about:')) return t
  if (/^[\w.-]+\.[a-z]{2,}(\/|$|\?|#)/i.test(t) || /^localhost(:\d+)?(\/|$)/i.test(t)) return `https://${t}`
  return `https://www.google.com/search?q=${encodeURIComponent(t)}`
}

export function prettyHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// ---------- popups ----------

const AUTH_URL =
  /accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|facebook\.com\/(dialog|login|v\d+\.\d+\/dialog)|github\.com\/login|twitter\.com\/i\/oauth|x\.com\/i\/oauth|\/(oauth2?|openid|saml|sso|signin|sign-in|login|authorize|auth)(\/|\?|$)/i

export function isAuthUrl(url: string): boolean {
  return AUTH_URL.test(url)
}

/** Should a window.open() become a real popup window (true) or a new tab (false)? */
export function wantsPopup(url: string, disposition: string, features: string): boolean {
  return disposition === 'new-window' || isAuthUrl(url) || /\b(width|height)=/.test(features)
}

export function parseFeatures(features: string): { width: number; height: number } {
  const get = (k: string): number => {
    const m = new RegExp(`\\b${k}=(\\d+)`).exec(features)
    return m ? Number(m[1]) : 0
  }
  return {
    width: Math.min(1400, Math.max(420, get('width') || 520)),
    height: Math.min(1000, Math.max(420, get('height') || 680))
  }
}

// ---------- embedded players ----------

export type Embed = { url: string; provider: string }

/** Map a player iframe URL to a page URL yt-dlp understands, or null if it is not a known player. */
export function embedTarget(raw: string): Embed | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
  const host = u.hostname.replace(/^www\./, '')
  const p = u.pathname
  let m: RegExpExecArray | null

  if (host === 'player.vimeo.com' && (m = /^\/video\/(\d+)/.exec(p))) {
    const h = u.searchParams.get('h')
    return { url: `https://player.vimeo.com/video/${m[1]}${h ? `?h=${h}` : ''}`, provider: 'Vimeo' }
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    // "videoseries" is itself 11 characters, so the playlist form must be checked first.
    if (p.startsWith('/embed/videoseries')) {
      const list = u.searchParams.get('list')
      return list ? { url: `https://www.youtube.com/playlist?list=${list}`, provider: 'YouTube' } : null
    }
    if ((m = /^\/embed\/([\w-]{11})(?:[/?#]|$)/.exec(p + (u.search ? '?' : ''))))
      return { url: `https://www.youtube.com/watch?v=${m[1]}`, provider: 'YouTube' }
  }
  if (host === 'dailymotion.com' && (m = /^\/embed\/video\/(\w+)/.exec(p)))
    return { url: `https://www.dailymotion.com/video/${m[1]}`, provider: 'Dailymotion' }
  if (host === 'player.twitch.tv') {
    const v = u.searchParams.get('video')
    return v ? { url: `https://www.twitch.tv/videos/${v.replace(/^v/, '')}`, provider: 'Twitch' } : null
  }
  if (host === 'facebook.com' && p.startsWith('/plugins/video')) {
    const href = u.searchParams.get('href')
    return href ? { url: href, provider: 'Facebook' } : null
  }
  if (host === 'streamable.com' && (m = /^\/(?:e|o|s)\/(\w+)/.exec(p)))
    return { url: `https://streamable.com/${m[1]}`, provider: 'Streamable' }
  if (host === 'fast.wistia.net' || host === 'fast.wistia.com' || host.endsWith('.wistia.com'))
    return /\/embed\/(iframe|medias)\//.test(p) || /\/medias\//.test(p) ? { url: raw, provider: 'Wistia' } : null
  if (host === 'play.vidyard.com') return { url: raw, provider: 'Vidyard' }
  if (host === 'rumble.com' && p.startsWith('/embed/')) return { url: raw, provider: 'Rumble' }
  if (host === 'tiktok.com' && /^\/embed\//.test(p)) return { url: raw, provider: 'TikTok' }
  if (host === 'instagram.com' && (m = /^\/(p|reel|tv)\/([\w-]+)\/embed/.exec(p)))
    return { url: `https://www.instagram.com/${m[1]}/${m[2]}/`, provider: 'Instagram' }
  if (host === 'platform.twitter.com' && p.startsWith('/embed/Tweet')) {
    const id = u.searchParams.get('id')
    return id ? { url: `https://x.com/i/status/${id}`, provider: 'X' } : null
  }
  if (host === 'player.bilibili.com') return { url: raw, provider: 'Bilibili' }
  if (host === 'ok.ru' && (m = /^\/videoembed\/(\d+)/.exec(p))) return { url: `https://ok.ru/video/${m[1]}`, provider: 'OK.ru' }
  if (host === 'vk.com' && p === '/video_ext.php') {
    const oid = u.searchParams.get('oid')
    const id = u.searchParams.get('id')
    return oid && id ? { url: `https://vk.com/video${oid}_${id}`, provider: 'VK' } : null
  }
  if (host === 'cdn.jwplayer.com' && /^\/players\//.test(p)) return { url: raw, provider: 'JW Player' }
  return null
}

// ---------- media responses ----------

const MEDIA_EXT = /\.(m3u8|mpd|mp4|webm|m4v|mov|mkv|flv|mp3|m4a|aac|ogg|opus|wav|3gp)(\?|$)/i
// Numbered pieces of an adaptive stream ("chunk_12.mp4", "frag-3.m4a", "init.mp4"). A bare name
// like "video.mp4" is a real file, so a separator plus a digit (or the init segment) is required.
const SEGMENT_PATH =
  /(^|\/)(init(?:[-_.][\w.-]*)?\.(mp4|m4s|ts|aac|m4a)|(seg|segment|chunk|frag|fragment|media|audio|video)[-_]\d[\w.-]*\.(mp4|m4s|ts|aac|m4a))$/i
// Byte-range "parcels" of adaptive streams (Vimeo's vod-adaptive CDN and similar): each URL is one
// slice of a CMAF file, so fetching it as a whole gives ffmpeg an unreadable fragment.
const RANGE_QUERY = /[?&](range|bytes|byterange)=/i
const RANGE_PATH = /\/(range|parcel|chop|segments?)\//i
/** Progressive files smaller than this are previews or fragments, not videos. */
export const MIN_FILE_BYTES = 300_000
// Video-ad CDNs: a pre-roll served before the talk the user wanted is not the video they wanted,
// and it would sit in the list under the page's own title.
const AD_HOSTS =
  /(^|\.)(gvt1\.com|doubleclick\.net|googlesyndication\.com|2mdn\.net|adnxs\.com|imasdk\.googleapis\.com|innovid\.com|springserve\.com|tremorhub\.com|spotxchange\.com|spotx\.tv|fwmrm\.net|adsrvr\.org|serving-sys\.com|yimg\.com\/.*ad|advertising\.com|criteo\.com|teads\.tv|unrulymedia\.com)$/i

export function looksLikeMedia(url: string): boolean {
  return MEDIA_EXT.test(url)
}

export type Classified = { kind: StreamKind; contentType: string; size?: number; dedupeKey: string }

/**
 * Decide whether an HTTP response is a downloadable media stream.
 * Returns null for anything that is not (pages, images, segments, fragments, errors).
 */
export function classifyResponse(
  rawUrl: string,
  status: number,
  responseHeaders: Record<string, string[] | string>
): Classified | null {
  // Redirects carry no media (the response they lead to is inspected on its own); 206 Partial
  // Content is how a scrubbed <video> answers and must pass.
  if ((status >= 300 && status < 400) || status >= 400 || status === 204) return null
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (RANGE_QUERY.test(url.search) || RANGE_PATH.test(url.pathname)) return null
  if (AD_HOSTS.test(url.hostname)) return null

  const headers: Record<string, string> = {}
  for (const [k, v] of Object.entries(responseHeaders)) headers[k.toLowerCase()] = Array.isArray(v) ? v[0] ?? '' : v
  const ct = (headers['content-type'] ?? '').toLowerCase()
  const p = url.pathname.toLowerCase()

  // A Content-Range total means the server is serving slices of one whole file (a <video> being
  // scrubbed), which segments of an adaptive stream never do.
  let rangeTotal: number | undefined
  const range = headers['content-range']
  if (range) {
    const m = /\/(\d+)/.exec(range)
    if (m) rangeTotal = Number(m[1])
  }

  // Manifests do not always end the path: "/playlist.m3u8/", "/hls/index.m3u8?token=…", a player
  // proxy with "?file=…master.m3u8". The extension is looked for in the path and the query.
  const pq = p + url.search.toLowerCase()
  let kind: StreamKind | null = null
  if (/\.m3u8(?:$|[/?#&])/.test(pq) || ct.includes('mpegurl')) kind = 'hls'
  else if (/\.mpd(?:$|[/?#&])/.test(pq) || ct.includes('dash+xml')) kind = 'dash'
  else if (/\.(ts|m4s|vtt|srt|jpg|jpeg|png|gif|webp|svg|js|css|json|woff2?)$/.test(p)) return null
  else if (SEGMENT_PATH.test(p) && !rangeTotal) return null
  else if (
    /\.(mp4|webm|m4v|mov|mkv|flv|mp3|m4a|aac|ogg|opus|wav|3gp)$/.test(p) ||
    ct.startsWith('video/') ||
    ct.startsWith('audio/')
  )
    kind = 'file'
  if (!kind) return null
  if (ct.startsWith('image/') || ct.startsWith('text/html')) return null

  let size = rangeTotal
  if (!size) size = Number(headers['content-length']) || undefined
  if (kind === 'file' && size !== undefined && size < MIN_FILE_BYTES) return null

  // Mirrors (archive.org's dn###.us/ca hosts) serve one file under one path from several hosts:
  // a known size plus the path is the same file wherever it came from.
  const fileKey = size ? `${url.pathname}|${size}` : url.origin + url.pathname
  return { kind, contentType: ct, size, dedupeKey: kind === 'file' ? fileKey : rawUrl }
}

export type ManifestInfo = { variants: string[]; drm: boolean }

export function parseHlsManifest(text: string): ManifestInfo {
  const variants = [...text.matchAll(/#EXT-X-STREAM-INF:([^\n]*)/g)].map((m) => {
    const r = /RESOLUTION=(\d+)x(\d+)/.exec(m[1])
    const b = /BANDWIDTH=(\d+)/.exec(m[1])
    return r ? `${r[2]}p` : b ? `${Math.round(Number(b[1]) / 1000)} kbps` : 'variant'
  })
  const drm = /METHOD=SAMPLE-AES|#EXT-X-SESSION-KEY|urn:uuid:edef8ba9|com\.widevine|com\.apple\.streamingkeydelivery|playready/i.test(
    text
  )
  return { variants: uniq(variants), drm }
}

export function parseDashManifest(text: string): ManifestInfo {
  const variants = uniq([...text.matchAll(/height="(\d+)"/g)].map((m) => `${m[1]}p`))
  const drm = /ContentProtection|cenc:default_KID|widevine|playready/i.test(text)
  return { variants, drm }
}

function uniq(list: string[]): string[] {
  return Array.from(new Set(list))
}
