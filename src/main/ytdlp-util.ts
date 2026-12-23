/** Pure pieces of the yt-dlp integration: error cleanup, info normalisation, argument selection. */
import type { Container, DownloadOptions, FormatInfo, HwVendor, MediaInfo } from '@shared/types'
import { videoCodecArgs } from './convert-plan'

export function cleanError(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const errors = lines.filter((l) => l.startsWith('ERROR:')).map((l) => l.replace(/^ERROR:\s*/, ''))
  const msg = errors.at(-1) ?? lines.at(-1) ?? ''
  return msg.replace(/^\[[^\]]+\]\s*[^:]*:\s*/, '').slice(0, 600)
}

export function sanitizeFilename(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 150) || 'video'
  )
}

function num(v: unknown): number | undefined {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : undefined
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>

export function normalizeInfo(d: Raw, url: string): MediaInfo {
  const thumb = (x: Raw): string | undefined =>
    x.thumbnail ?? (Array.isArray(x.thumbnails) ? x.thumbnails.at(-1)?.url : undefined)

  if (d._type === 'playlist' && Array.isArray(d.entries)) {
    const pageUrl = String(d.webpage_url ?? url)
    const entries = (d.entries as Raw[])
      .filter((e) => e && (e.url || e.webpage_url || e.id))
      .map((e) => ({
        id: String(e.id ?? e.url),
        // An entry's own page is the right thing to hand back to yt-dlp (a playlist video), unless
        // it is the page the whole list came from: the generic extractor gives every <video> it
        // found on a page that same page as webpage_url, and downloading it again fetches them all.
        url: String(entryUrl(e, pageUrl)),
        title: String(e.title ?? e.id ?? 'Untitled'),
        duration: num(e.duration),
        thumbnail: thumb(e),
        uploader: e.uploader ?? e.channel ?? d.uploader ?? d.channel
      }))
    return {
      type: 'playlist',
      id: String(d.id ?? url),
      url,
      webpageUrl: String(d.webpage_url ?? url),
      title: String(d.title ?? 'Playlist'),
      thumbnail: thumb(d) ?? entries[0]?.thumbnail,
      uploader: d.uploader ?? d.channel,
      extractor: String(d.extractor_key ?? d.extractor ?? 'generic'),
      description: d.description,
      heights: [],
      formats: [],
      entries,
      hasSubtitles: false
    }
  }

  const formats: FormatInfo[] = (Array.isArray(d.formats) ? d.formats : [])
    .map((f: Raw) => ({
      id: String(f.format_id),
      ext: String(f.ext ?? ''),
      height: num(f.height),
      width: num(f.width),
      fps: num(f.fps),
      vcodec: f.vcodec && f.vcodec !== 'none' ? String(f.vcodec) : undefined,
      acodec: f.acodec && f.acodec !== 'none' ? String(f.acodec) : undefined,
      filesize: num(f.filesize) ?? num(f.filesize_approx),
      tbr: num(f.tbr),
      note: f.format_note
    }))
    .filter((f: FormatInfo) => f.id && f.id !== 'undefined')

  const heights = Array.from(new Set(formats.map((f) => f.height).filter((h): h is number => !!h))).sort(
    (a, b) => b - a
  )

  const previewUrl = pickPreview(Array.isArray(d.formats) ? d.formats : [])

  const subs = d.subtitles && typeof d.subtitles === 'object' ? Object.keys(d.subtitles).length : 0
  const auto =
    d.automatic_captions && typeof d.automatic_captions === 'object' ? Object.keys(d.automatic_captions).length : 0

  return {
    type: 'video',
    id: String(d.id ?? url),
    url,
    webpageUrl: String(d.webpage_url ?? url),
    title: String(d.title ?? d.id ?? 'Untitled'),
    thumbnail: thumb(d),
    duration: num(d.duration),
    uploader: d.uploader ?? d.channel ?? d.uploader_id,
    extractor: String(d.extractor_key ?? d.extractor ?? 'generic'),
    description: typeof d.description === 'string' ? d.description.slice(0, 500) : undefined,
    heights,
    formats,
    previewUrl,
    hasSubtitles: subs + auto > 0,
    isLive: Boolean(d.is_live),
    viewCount: num(d.view_count),
    likeCount: num(d.like_count),
    uploadDate: typeof d.upload_date === 'string' ? d.upload_date : undefined
  }
}

function entryUrl(e: Raw, pageUrl: string): string {
  const own = typeof e.webpage_url === 'string' ? e.webpage_url : undefined
  if (own && own !== pageUrl) return own
  return String(e.url ?? e.original_url ?? own ?? '')
}

/**
 * Choose a stream the renderer can play in a plain <video> element for clip previews: a direct
 * https progressive MP4 (video and audio together), the sharpest one at or under 480p.
 */
export function pickPreview(formats: Raw[]): string | undefined {
  const ok = formats.filter(
    (f) =>
      typeof f.url === 'string' &&
      /^https?:$/.test(safeProtocol(f.url)) &&
      (f.protocol === undefined || /^https?$/.test(String(f.protocol))) &&
      f.vcodec &&
      f.vcodec !== 'none' &&
      f.acodec &&
      f.acodec !== 'none' &&
      (f.ext === 'mp4' || f.ext === 'm4v') &&
      num(f.height) !== undefined &&
      (f.height as number) <= 720
  )
  if (!ok.length) return undefined
  const under = ok.filter((f) => (f.height as number) <= 480)
  const pool = under.length ? under : ok
  pool.sort((a, b) => (under.length ? (b.height as number) - (a.height as number) : (a.height as number) - (b.height as number)))
  return String(pool[0].url)
}

function safeProtocol(url: string): string {
  try {
    return new URL(url).protocol
  } catch {
    return ''
  }
}

// ---------- URL canonicalisation ----------

/**
 * Some sites publish a video under a URL form yt-dlp's extractor does not list, and the generic
 * extractor then lands on an error page. bilibili's international site puts a language segment
 * before `/video/` (`bilibili.com/en/video/BV…`), which BiliBiliIE does not match; the canonical
 * `bilibili.com/video/BV…` serves the same video. Unknown URLs pass through untouched.
 */
export function canonicalMediaUrl(raw: string): string {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return raw
  }
  const host = u.hostname.replace(/^www\./, '')
  if (host === 'bilibili.com') {
    const m = /^\/[a-z]{2}(?:-[a-z]{2})?(\/(?:video|bangumi|cheese)\/.*)$/i.exec(u.pathname)
    if (m) return `https://www.bilibili.com${m[1]}${u.search}`
  }
  return raw
}

// ---------- clips ----------

export type Clip = { start: number; end: number }

/** "1m12s-1m48s" style label used in filenames. */
export function clipLabel(c: Clip): string {
  const f = (s: number): string => {
    const t = Math.max(0, Math.round(s))
    const h = Math.floor(t / 3600)
    const m = Math.floor((t % 3600) / 60)
    const sec = t % 60
    return h ? `${h}h${String(m).padStart(2, '0')}m${String(sec).padStart(2, '0')}s` : `${m}m${String(sec).padStart(2, '0')}s`
  }
  return `${f(c.start)}-${f(c.end)}`
}

/**
 * Encoder for the clip's re-encode. An exact cut (`--force-keyframes-at-cuts`) makes yt-dlp drop
 * `-c copy`, so ffmpeg re-encodes the whole section with its defaults: libx264 at the slow
 * "medium" preset, which turned 90 s of 4K60 into a seven-minute wait. A hardware encoder that
 * proved itself on this machine (the converter's detection) cuts that to well under a minute; the
 * CPU path uses a fast preset at a quality that keeps the clip indistinguishable from the source.
 */
export function clipEncoderArgs(container: Container, hw?: HwVendor | null): string[] {
  if (container === 'mp3' || container === 'm4a') return []
  if (container === 'webm')
    return ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '5', '-row-mt', '1', '-crf', '31', '-b:v', '0', '-c:a', 'libopus', '-b:a', '160k']
  // CRF 20 is the converter's "Play anywhere" quality: a 90 s 4K60 cut lands near the source's size.
  const video = hw ? videoCodecArgs('h264', { crf: 20 }, hw) : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p']
  return [...video, '-c:a', 'aac', '-b:a', '192k']
}

/**
 * yt-dlp flags that download only the range, cut accurately at the boundaries. Sections are
 * fetched by ffmpeg, which reports nothing to yt-dlp's progress hook, so ffmpeg is asked to write
 * its own `-progress` key/value lines to stderr; the queue turns those into a percentage. All of
 * ffmpeg's extra arguments ride on the one `ffmpeg:` key: yt-dlp reads the first key it finds
 * (`ffmpeg_o`, then `ffmpeg`), so a second key would silently replace this one.
 */
export function clipArgs(c?: Clip, container: Container = 'mp4', hw?: HwVendor | null): string[] {
  if (!c) return []
  const start = Math.max(0, c.start)
  const end = Math.max(start + 0.1, c.end)
  const ffmpeg = ['-progress', 'pipe:2', '-nostats', ...clipEncoderArgs(container, hw)]
  return [
    '--download-sections',
    `*${start.toFixed(2)}-${end.toFixed(2)}`,
    '--force-keyframes-at-cuts',
    '--downloader-args',
    `ffmpeg:${ffmpeg.join(' ')}`
  ]
}

/** Seconds of a clip; the denominator for ffmpeg's out_time progress. */
export function clipSeconds(c: Clip): number {
  return Math.max(0.1, Math.max(0, c.end) - Math.max(0, c.start))
}

/** Turn request headers into yt-dlp flags. Cookies are handled separately via a cookies file. */
export function headerArgs(headers?: Record<string, string>): string[] {
  const args: string[] = []
  if (!headers) return args
  for (const [k, v] of Object.entries(headers)) {
    if (!v) continue
    const key = k.toLowerCase()
    if (key === 'referer') args.push('--referer', v)
    else if (key === 'user-agent') args.push('--user-agent', v)
    else if (key === 'cookie') continue
    else args.push('--add-headers', `${k}:${v}`)
  }
  return args
}

/** Format selection flags for a download: container, quality cap, codec preference, subtitles. */
export function formatArgs(o: DownloadOptions, subtitleLangs: string): string[] {
  const args: string[] = []
  const audioOnly = o.container === 'mp3' || o.container === 'm4a'
  if (audioOnly) {
    args.push('-f', 'ba/b', '-x', '--audio-format', o.container, '--audio-quality', '0')
    return args
  }
  const h = o.quality === 'best' ? null : Number(o.quality)
  args.push('-f', 'bv*+ba/b', '--merge-output-format', o.container)
  // Resolution must be the first sort key. "bv*" also considers combined video+audio files, and
  // YouTube's only combined file is 360p h264+aac: with codec preferences in front it outranked
  // every higher video-only stream and everything downloaded at 360p.
  const sort: string[] = [h ? `res:${h}` : 'res']
  if (o.container === 'mp4') sort.push('vcodec:h264', 'acodec:aac')
  if (o.container === 'webm') sort.push('ext:webm:webm')
  args.push('-S', sort.join(','))
  if (o.subtitles) {
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', subtitleLangs || 'en.*', '--embed-subs')
  }
  return args
}

const DEFAULT_TEMPLATE = '%(title).180B [%(id)s].%(ext)s'

/**
 * Output filename template. An explicit hint wins; a playlist entry gets a zero-padded position
 * prefix so the folder sorts in playlist order; otherwise the user's template.
 */
export function outputTemplate(
  filenameHint: string | undefined,
  userTemplate: string,
  playlist?: { index: number; count: number },
  clip?: Clip
): string {
  let base: string
  if (filenameHint) base = `${sanitizeFilename(filenameHint)}.%(ext)s`
  else if (playlist) {
    const width = Math.max(2, String(playlist.count).length)
    base = `${String(playlist.index).padStart(width, '0')} - %(title).160B [%(id)s].%(ext)s`
  } else base = userTemplate || DEFAULT_TEMPLATE
  if (!clip) return base
  // Clips carry their range in the name so several from one video never collide. The title gets a
  // tighter cap: ffmpeg, unlike Python, cannot open a path past Windows' 260 characters, and the
  // default 180-byte title plus the id, the range and ".mp4.part" sat right at that edge.
  base = base.replace('%(title).180B', '%(title).120B')
  const suffix = ` [clip ${clipLabel(clip)}]`
  const i = base.lastIndexOf('.%(ext)s')
  return i >= 0 ? `${base.slice(0, i)}${suffix}${base.slice(i)}` : `${base}${suffix}`
}

/** Folder name for a playlist's downloads. */
export function playlistFolder(title: string): string {
  return sanitizeFilename(title) || 'Playlist'
}

/**
 * A line yt-dlp printed for `--print after_move:%(filepath)j`: a JSON string literal, so every
 * character (emoji included) comes back exactly. Plain lines pass through unchanged.
 */
export function printedPath(line: string): string {
  const t = line.trim()
  if (t.startsWith('"') && t.endsWith('"')) {
    try {
      const v = JSON.parse(t) as unknown
      if (typeof v === 'string') return v
    } catch {
      /* not JSON after all */
    }
  }
  return t
}
