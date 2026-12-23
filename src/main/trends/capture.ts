// Passive capture: while a Browser tab sits on TikTok, Instagram, Facebook, X or YouTube and that
// platform is switched on in Settings, a DevTools-protocol session on the tab watches the page's
// own JSON responses, reads the bodies the platform parsers want and feeds what they find into the
// Trends store. Nothing is requested that the page did not request itself; the debugger is attached
// only on those hosts and detached the moment the tab leaves them, sleeps or closes.
import { app } from 'electron'
import type { WebContents } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { CaptureState, TrendItem, TrendPlatform } from '@shared/types'
import { getSettings } from '../settings'
import { JSON_MIME, hostOf, parserForHost, type PlatformParser } from './parsers'
import { extractScriptJson } from './walk'
import * as service from './service'

/** CDP buffers: a feed page keeps a few hundred KB of JSON around; 4 MB per resource is generous */
const MAX_RESOURCE_BUFFER = 4 * 1024 * 1024
const MAX_TOTAL_BUFFER = 24 * 1024 * 1024
/** Bodies larger than this are not fetched over the protocol (they would stall the main thread) */
const MAX_BODY = 3 * 1024 * 1024
/** Responses waiting for `loadingFinished` per tab; the oldest are dropped past this */
const MAX_PENDING = 300
/** `getResponseBody` calls in flight per tab */
const MAX_INFLIGHT = 4
/** Parses allowed per window, across all tabs; feeds re-send items on scroll, so dropping is cheap */
const PARSE_WINDOW_MS = 10_000
const MAX_PARSES_PER_WINDOW = 20
/** Ingest batches are flushed this often */
const FLUSH_MS = 500
/** Responses in a row that parsed to nothing before the status line says the site may have changed */
const EMPTY_STREAK_LIMIT = 12
/** Smaller bodies (telemetry, experiments, consent pings) say nothing about whether the feed parses */
const MEANINGFUL_BODY = 16 * 1024
/** A tab on one of these paths is asking the owner to sign in; captures cannot happen until they do */
const LOGIN_PATH = /\/(login|accounts\/login|checkpoint|challenge|i\/flow\/(login|signup)|login\.php|recover|two_step_verification)/i

type Pending = { url: string; mime: string; document?: boolean }

type TabCapture = {
  wc: WebContents
  tabId: string
  parser?: PlatformParser
  attached: boolean
  /** Attach failed (DevTools open, protocol refused); tried again on the next navigation */
  unavailable?: string
  pending: Map<string, Pending>
  inflight: number
  onMessage: (event: Electron.Event, method: string, params: unknown) => void
  onDetach: (event: Electron.Event, reason: string) => void
}

type PlatformStats = { responses: number; items: number; emptyStreak: number }

const tabs = new Map<number, TabCapture>()
const parseTimes: number[] = []
const stats = new Map<TrendPlatform, PlatformStats>()
/** Platforms whose status line currently says "sign in" */
const loginNoted = new Set<TrendPlatform>()
let batch = new Map<string, TrendItem>()
let flushTimer: NodeJS.Timeout | null = null
let dumpDir: string | null | undefined
let dumpSeq = 0

const platformStats = (p: TrendPlatform): PlatformStats => {
  let s = stats.get(p)
  if (!s) {
    s = { responses: 0, items: 0, emptyStreak: 0 }
    stats.set(p, s)
  }
  return s
}

const enabledFor = (parser: PlatformParser | undefined): boolean => !!parser && getSettings().trendsCapture.includes(parser.platform)

/** Dev-only: VFETCH_TRENDS_DUMP=1 writes every captured body to <userData>/trends-dump (or to the folder named). */
function dumpFolder(): string | null {
  if (dumpDir !== undefined) return dumpDir
  const v = process.env.VFETCH_TRENDS_DUMP
  if (!v || app.isPackaged) {
    dumpDir = null
    return null
  }
  dumpDir = v === '1' || v.toLowerCase() === 'true' ? path.join(app.getPath('userData'), 'trends-dump') : v
  try {
    fs.mkdirSync(dumpDir, { recursive: true })
  } catch {
    dumpDir = null
  }
  return dumpDir
}

function dumpBody(parser: PlatformParser, url: string, body: string, count: number): void {
  const dir = dumpFolder()
  if (!dir) return
  const name = `${parser.name}-${Date.now()}-${String(++dumpSeq).padStart(3, '0')}-${count}items.json`
  try {
    fs.writeFileSync(path.join(dir, name), `// ${url}\n${body}`)
  } catch {
    /* a dump that fails is not worth a log line */
  }
}

// ---------- attach / detach ----------

/** Hook a tab's WebContents: evaluate on every navigation, detach when DevTools opens or the tab goes. */
export function attachCapture(wc: WebContents, tabId: string): void {
  if (tabs.has(wc.id)) return
  const tc: TabCapture = {
    wc,
    tabId,
    attached: false,
    pending: new Map(),
    inflight: 0,
    onMessage: (_e, method, params) => onMessage(tc, method, params as Record<string, unknown>),
    onDetach: () => {
      // The other side ended the session (DevTools took over, the renderer died): forget it, try again on navigation.
      tc.attached = false
      tc.pending.clear()
    }
  }
  tabs.set(wc.id, tc)
  const evaluate = (): void => void sync(tc)
  // Attach as the navigation *starts*: the page document itself (with its embedded first screen) is
  // the first response, and a session opened after it committed would miss it.
  wc.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) void sync(tc, details.url)
  })
  wc.on('did-navigate', evaluate)
  wc.on('did-navigate-in-page', evaluate)
  wc.on('devtools-opened', () => {
    tc.unavailable = 'DevTools is open on this tab'
    detach(tc)
  })
  wc.on('devtools-closed', evaluate)
  wc.once('destroyed', () => detachCapture(wc))
  void sync(tc)
}

/** Drop the session and forget the tab (sleep, close, destroy). */
export function detachCapture(wc: WebContents): void {
  const tc = tabs.get(wc.id)
  if (!tc) return
  detach(tc)
  tabs.delete(wc.id)
}

/** Settings changed: attach or detach every tab to match the switches. */
export function refreshCapture(): void {
  for (const tc of tabs.values()) void sync(tc)
}

/** Attach when the page is on a switched-on platform, detach otherwise. */
async function sync(tc: TabCapture, url?: string): Promise<void> {
  const wc = tc.wc
  if (wc.isDestroyed()) return
  const parser = parserForHost(hostOf(url ?? wc.getURL()))
  const want = enabledFor(parser)
  if (!want) {
    if (tc.attached) detach(tc)
    tc.parser = undefined
    return
  }
  tc.parser = parser
  noteLoginPage(parser as PlatformParser, url ?? wc.getURL())
  if (tc.attached) return
  const dbg = wc.debugger
  // Something else (DevTools, another debugger) owns the session: leave the tab alone.
  if (dbg.isAttached()) {
    tc.unavailable = 'another debugger is attached'
    return
  }
  try {
    dbg.attach('1.3')
    dbg.on('message', tc.onMessage)
    dbg.on('detach', tc.onDetach)
    tc.attached = true
    tc.unavailable = undefined
    await dbg.sendCommand('Network.enable', { maxResourceBufferSize: MAX_RESOURCE_BUFFER, maxTotalBufferSize: MAX_TOTAL_BUFFER })
  } catch (e) {
    tc.unavailable = (e as Error).message
    detach(tc)
  }
}

/** A login page means nothing will be captured on that platform until the owner signs in; say so once. */
function noteLoginPage(parser: PlatformParser, url: string): void {
  let pathname = ''
  try {
    pathname = new URL(url).pathname
  } catch {
    return
  }
  const p = parser.platform
  if (LOGIN_PATH.test(pathname)) {
    if (loginNoted.has(p)) return
    loginNoted.add(p)
    service.captureNote(p, `Sign in to ${PLATFORM_NAME[p]} in the Browser tab to capture its videos`)
  } else if (loginNoted.has(p)) {
    loginNoted.delete(p)
    service.captureNote(p, null)
  }
}

const PLATFORM_NAME: Record<TrendPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', x: 'X' }

function detach(tc: TabCapture): void {
  tc.pending.clear()
  tc.inflight = 0
  if (!tc.attached) return
  tc.attached = false
  const wc = tc.wc
  if (wc.isDestroyed()) return
  const dbg = wc.debugger
  dbg.removeListener('message', tc.onMessage)
  dbg.removeListener('detach', tc.onDetach)
  try {
    if (dbg.isAttached()) dbg.detach()
  } catch {
    /* already gone */
  }
}

// ---------- protocol events ----------

function onMessage(tc: TabCapture, method: string, p: Record<string, unknown>): void {
  if (!tc.attached || !tc.parser) return
  if (method === 'Network.responseReceived') {
    const type = p.type as string
    const res = p.response as { url?: string; status?: number; mimeType?: string } | undefined
    const url = res?.url ?? ''
    const mime = res?.mimeType ?? ''
    if (res?.status !== 200) return
    let document = false
    if (type === 'Document') {
      // The page itself, on the platform host: its embedded JSON holds the first screen of the feed.
      if (!/text\/html/i.test(mime) || parserForHost(hostOf(url)) !== tc.parser) return
      document = true
    } else if (type !== 'XHR' && type !== 'Fetch' || !JSON_MIME.test(mime) || !tc.parser.wants(url, mime)) return
    const id = p.requestId as string
    if (tc.pending.size >= MAX_PENDING) {
      const oldest = tc.pending.keys().next().value as string | undefined
      if (oldest) tc.pending.delete(oldest)
    }
    tc.pending.set(id, { url, mime, document })
  } else if (method === 'Network.loadingFinished') {
    const id = p.requestId as string
    const pend = tc.pending.get(id)
    if (!pend) return
    tc.pending.delete(id)
    const size = typeof p.encodedDataLength === 'number' ? p.encodedDataLength : 0
    if (size > MAX_BODY) return
    void readBody(tc, id, pend)
  } else if (method === 'Network.loadingFailed') {
    tc.pending.delete(p.requestId as string)
  }
}

/** Parses are rate-limited across every tab: true when one more is allowed now. */
function allowParse(now: number): boolean {
  while (parseTimes.length && now - parseTimes[0] > PARSE_WINDOW_MS) parseTimes.shift()
  if (parseTimes.length >= MAX_PARSES_PER_WINDOW) return false
  parseTimes.push(now)
  return true
}

async function readBody(tc: TabCapture, requestId: string, pend: Pending): Promise<void> {
  if (tc.inflight >= MAX_INFLIGHT || !allowParse(Date.now())) return
  const parser = tc.parser
  if (!parser) return
  tc.inflight++
  try {
    const r = (await tc.wc.debugger.sendCommand('Network.getResponseBody', { requestId })) as { body?: string; base64Encoded?: boolean }
    if (!tc.attached || tc.parser !== parser) return
    const body = r.base64Encoded && r.body ? Buffer.from(r.body, 'base64').toString('utf8') : (r.body ?? '')
    if (!body || body.length > MAX_BODY) return
    const now = Date.now()
    const pageUrl = tc.wc.isDestroyed() ? '' : tc.wc.getURL()
    const items = pend.document ? parseDocument(parser, body, pageUrl, now) : parser.parse(body, pageUrl, now)
    dumpBody(parser, pend.url, body, items.length)
    if (body.length >= MEANINGFUL_BODY) note(parser.platform, items.length)
    for (const it of items) {
      const have = batch.get(it.id)
      if (have) {
        // The same id from a later response wins on counts; earlier text fills gaps.
        batch.set(it.id, { ...have, ...it, metrics: { ...have.metrics, ...it.metrics }, niches: [...new Set([...have.niches, ...it.niches])] })
      } else batch.set(it.id, it)
    }
    if (items.length && !flushTimer) flushTimer = setTimeout(flush, FLUSH_MS)
  } catch (e) {
    // Evicted from the buffer, the tab navigated away, the session ended: all routine.
    const msg = (e as Error).message ?? ''
    if (!/No resource with given identifier|No data found|not attached|evicted|detached|destroyed|Target closed/i.test(msg) && process.env.VFETCH_TRENDS_DUMP) console.warn('capture body:', msg)
  } finally {
    tc.inflight = Math.max(0, tc.inflight - 1)
  }
}

/** Run the parser over every JSON block embedded in an HTML document (the first screen of a feed). */
function parseDocument(parser: PlatformParser, html: string, pageUrl: string, now: number): TrendItem[] {
  const out: TrendItem[] = []
  for (const json of extractScriptJson(html, { maxLength: MAX_BODY })) out.push(...parser.parse(json, pageUrl, now))
  return out
}

/** Keep per-platform counts and tell the status line when a site stopped making sense. */
function note(platform: TrendPlatform, count: number): void {
  const s = platformStats(platform)
  s.responses++
  s.items += count
  if (count > 0) {
    if (s.emptyStreak >= EMPTY_STREAK_LIMIT) service.captureNote(platform, null)
    s.emptyStreak = 0
    return
  }
  s.emptyStreak++
  if (s.emptyStreak === EMPTY_STREAK_LIMIT && s.items === 0) {
    service.captureNote(platform, `Nothing recognised in ${EMPTY_STREAK_LIMIT} responses; the site may have changed its data format`)
  }
}

function flush(): void {
  flushTimer = null
  if (!batch.size) return
  const items = [...batch.values()]
  batch = new Map()
  const byPlatform = new Map<TrendPlatform, TrendItem[]>()
  for (const it of items) byPlatform.set(it.platform, [...(byPlatform.get(it.platform) ?? []), it])
  for (const [platform, list] of byPlatform) {
    try {
      service.ingest(list, platform)
    } catch (e) {
      console.warn('capture ingest failed:', (e as Error).message)
    }
  }
}

// ---------- read-out ----------

/** What the capture is doing right now (Settings hint, verification over CDP). */
export function captureState(): Omit<CaptureState, 'thumbs'> {
  const now = Date.now()
  return {
    tabs: [...tabs.values()].map((tc) => ({
      tabId: tc.tabId,
      host: tc.wc.isDestroyed() ? '' : hostOf(tc.wc.getURL()),
      platform: tc.parser?.platform,
      attached: tc.attached && !tc.wc.isDestroyed() && tc.wc.debugger.isAttached(),
      unavailable: tc.unavailable,
      pending: tc.pending.size
    })),
    platforms: Object.fromEntries([...stats].map(([k, v]) => [k, { ...v }])),
    recentParses: parseTimes.filter((t) => now - t <= PARSE_WINDOW_MS).length,
    dumpDir: dumpFolder()
  }
}
