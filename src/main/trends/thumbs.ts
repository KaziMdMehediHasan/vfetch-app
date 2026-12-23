// Thumbnails for captured videos: TikTok, Instagram, Facebook and X sign their image URLs and let
// them expire within hours, so a card opened tomorrow would show nothing. The renderer asks for
// `vfetch://thumb/<item id>` instead; the first request fetches the image through the browser
// session (its cookies apply) into a local cache capped by size, later ones are served from disk.
import { app, protocol } from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { browserSession } from '../cookies'

export const THUMB_SCHEME = 'vfetch'
export const THUMB_CACHE_MAX = 150 * 1024 * 1024
/** A thumbnail bigger than this is not an image we want to keep */
const MAX_IMAGE = 3 * 1024 * 1024
const FETCH_TIMEOUT_MS = 15_000
const PREFETCH_CONCURRENCY = 2
const PREFETCH_QUEUE_MAX = 300

type Entry = { size: number; usedAt: number }

let dir: string | null = null
const index = new Map<string, Entry>()
let total = 0
const inflight = new Map<string, Promise<Buffer | null>>()
const prefetchQueue: string[] = []
let prefetching = 0
let resolveSource: (id: string) => string | undefined = () => undefined

/** Must run before `app.whenReady()`: lets `<img src="vfetch://…">` load like any other scheme. */
export function registerThumbScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: THUMB_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
}

const keyFor = (id: string): string => createHash('sha1').update(id).digest('hex').slice(0, 24)
const fileFor = (key: string): string => path.join(dir as string, `${key}.img`)

function loadIndex(): void {
  if (!dir) return
  try {
    fs.mkdirSync(dir, { recursive: true })
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.img')) continue
      try {
        const st = fs.statSync(path.join(dir, name))
        index.set(name.slice(0, -4), { size: st.size, usedAt: st.mtimeMs })
        total += st.size
      } catch {
        /* vanished while listing */
      }
    }
  } catch {
    /* no cache folder: every request fetches */
  }
}

/** Drop the least recently used files until the cache fits. */
function evict(): void {
  if (total <= THUMB_CACHE_MAX) return
  const byAge = [...index.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)
  for (const [key, e] of byAge) {
    if (total <= THUMB_CACHE_MAX * 0.9) break
    try {
      fs.unlinkSync(fileFor(key))
    } catch {
      /* already gone */
    }
    index.delete(key)
    total -= e.size
  }
}

/** Sniff the image type; the sites serve JPEG, WebP, PNG and the odd GIF. */
function mimeOf(buf: Buffer): string | undefined {
  if (buf.length < 12) return undefined
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png'
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp'
  if (buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif'
  if (buf.toString('ascii', 4, 8) === 'ftyp') return 'image/avif'
  return undefined
}

/** The page that may hot-link the image: CDNs of these platforms check the Referer. */
function refererFor(id: string): string | undefined {
  const platform = id.split(':')[0]
  switch (platform) {
    case 'tiktok':
      return 'https://www.tiktok.com/'
    case 'instagram':
      return 'https://www.instagram.com/'
    case 'facebook':
      return 'https://www.facebook.com/'
    case 'x':
      return 'https://x.com/'
    default:
      return undefined
  }
}

async function download(id: string, src: string): Promise<Buffer | null> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = { Accept: 'image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8,*/*;q=0.5' }
    const ref = refererFor(id)
    if (ref) headers.Referer = ref
    const res = await browserSession().fetch(src, { headers, signal: ctl.signal })
    if (!res.ok) return null
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > MAX_IMAGE) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (!buf.length || buf.length > MAX_IMAGE || !mimeOf(buf)) return null
    return buf
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** The cached bytes for an item, fetching them once when missing; null when there is nothing to show. */
export function ensureThumb(id: string): Promise<Buffer | null> {
  if (!dir) return Promise.resolve(null)
  const key = keyFor(id)
  const have = index.get(key)
  if (have) {
    have.usedAt = Date.now()
    try {
      return Promise.resolve(fs.readFileSync(fileFor(key)))
    } catch {
      index.delete(key)
      total -= have.size
    }
  }
  const running = inflight.get(key)
  if (running) return running
  const src = resolveSource(id)
  if (!src) return Promise.resolve(null)
  const p = download(id, src)
    .then((buf) => {
      if (!buf || !dir) return buf
      try {
        fs.writeFileSync(fileFor(key), buf)
        const old = index.get(key)
        if (old) total -= old.size
        index.set(key, { size: buf.length, usedAt: Date.now() })
        total += buf.length
        evict()
      } catch {
        /* disk trouble: serve it once, uncached */
      }
      return buf
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

/** Queue thumbnails to fetch in the background (new captures), a couple at a time. */
export function prefetchThumbs(ids: string[]): void {
  if (!dir) return
  for (const id of ids) {
    if (index.has(keyFor(id)) || prefetchQueue.includes(id)) continue
    prefetchQueue.push(id)
  }
  while (prefetchQueue.length > PREFETCH_QUEUE_MAX) prefetchQueue.shift()
  pump()
}

function pump(): void {
  while (prefetching < PREFETCH_CONCURRENCY && prefetchQueue.length) {
    const id = prefetchQueue.shift() as string
    prefetching++
    void ensureThumb(id).finally(() => {
      prefetching--
      pump()
    })
  }
}

/**
 * After `app.whenReady()`: serve `vfetch://thumb/<encoded item id>` from the cache. `source` maps an
 * item id to its current (possibly expired) image URL; the store knows that.
 */
export function registerThumbProtocol(source: (id: string) => string | undefined): void {
  resolveSource = source
  dir = path.join(app.getPath('userData'), 'thumbs')
  loadIndex()
  protocol.handle(THUMB_SCHEME, async (request) => {
    let id = ''
    try {
      const u = new URL(request.url)
      if (u.host !== 'thumb') return new Response('', { status: 404 })
      id = decodeURIComponent(u.pathname.replace(/^\/+/, ''))
    } catch {
      return new Response('', { status: 400 })
    }
    if (!id) return new Response('', { status: 404 })
    const buf = await ensureThumb(id)
    if (!buf) return new Response('', { status: 404 })
    return new Response(new Uint8Array(buf), { status: 200, headers: { 'Content-Type': mimeOf(buf) ?? 'image/jpeg', 'Cache-Control': 'max-age=86400' } })
  })
}

/** For the Settings read-out and tests over CDP */
export function thumbCacheStats(): { files: number; bytes: number; max: number; dir: string | null } {
  return { files: index.size, bytes: total, max: THUMB_CACHE_MAX, dir }
}
