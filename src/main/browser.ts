import { app, BrowserWindow, nativeTheme, WebContentsView, type Session } from 'electron'
import { randomUUID } from 'node:crypto'
import { browserSession } from './cookies'
import { getSettings } from './settings'
import { attachCapture, detachCapture } from './trends/capture'
import {
  classifyResponse,
  embedTarget,
  looksLikeMedia,
  normalizeUrl,
  parseDashManifest,
  parseFeatures,
  parseHlsManifest,
  prettyHost,
  wantsPopup
} from './sniff'
import type { BrowserState, BrowserTabState, CapturedStream } from '@shared/types'

/**
 * The in-app browser: WebContentsViews embedded in the main window, laid out over the area the
 * renderer's Browser tab reports, with network sniffing for media streams.
 *
 * Memory: a tab that has not been looked at for a while is put to sleep — its renderer process
 * is released and only the URL, title and favicon are kept. Activating it loads the page again.
 */

export type Rect = { x: number; y: number; width: number; height: number }

type TabRec = {
  id: string
  /** null while the tab is asleep */
  view: WebContentsView | null
  url: string
  title: string
  favicon?: string
  fullscreen: boolean
  scanTimer?: NodeJS.Timeout
  popups: Set<BrowserWindow>
  /** Last picture of the page, used by the renderer to animate the tab back in. */
  snapshot?: string
  lastActiveAt: number
}

let host: BrowserWindow | null = null
const tabs: TabRec[] = []
let activeId: string | null = null
// The renderer reports where the view box sits; we keep it as insets from the window edges so a
// window resize can be laid out here immediately, without waiting for the renderer to re-measure.
let insets = { left: 0, top: 0, right: 0, bottom: 0 }
let shown = false
let attached = false
let sleeper: NodeJS.Timeout | null = null

const captures: CapturedStream[] = []
const seen = new Set<string>()
const reqHeaders = new Map<number, Record<string, string>>()

type Callbacks = { onCapture: (s: CapturedStream) => void; onState: (s: BrowserState) => void }
let cbs: Callbacks = { onCapture: () => {}, onState: () => {} }

const SLEEP_CHECK_MS = 30_000

export function attachBrowser(win: BrowserWindow, callbacks: Callbacks): void {
  host = win
  cbs = callbacks
  attach(browserSession())
  win.on('closed', () => {
    host = null
    if (sleeper) clearInterval(sleeper)
    sleeper = null
    tabs.length = 0
    activeId = null
  })
  // Full-window layout changes also move the embedded view.
  const relayout = (): void => layout()
  win.on('resize', relayout)
  win.on('maximize', relayout)
  win.on('unmaximize', relayout)
  win.on('enter-full-screen', relayout)
  win.on('leave-full-screen', relayout)
  sleeper = setInterval(sleepIdleTabs, SLEEP_CHECK_MS)
}

export function getCaptures(): CapturedStream[] {
  return captures
}

export function clearCaptures(): void {
  captures.length = 0
  seen.clear()
  pushState()
}

// ---------- tabs ----------

export function getBrowserState(): BrowserState {
  return { tabs: tabs.map(toState), activeId, captureCount: captures.length }
}

function toState(t: TabRec): BrowserTabState {
  const wc = t.view?.webContents
  return {
    id: t.id,
    url: t.url,
    title: t.title || prettyHost(t.url) || 'New tab',
    loading: wc ? wc.isLoading() : false,
    canGoBack: wc ? wc.navigationHistory.canGoBack() : false,
    canGoForward: wc ? wc.navigationHistory.canGoForward() : false,
    favicon: t.favicon,
    sleeping: !t.view
  }
}

function pushState(): void {
  if (!host || host.isDestroyed()) return
  cbs.onState(getBrowserState())
}

function activeTab(): TabRec | undefined {
  return tabs.find((t) => t.id === activeId)
}

function layout(): void {
  if (!host || host.isDestroyed()) return
  const [cw, ch] = host.getContentSize()
  const box: Rect = {
    x: insets.left,
    y: insets.top,
    width: Math.max(0, cw - insets.left - insets.right),
    height: Math.max(0, ch - insets.top - insets.bottom)
  }
  for (const t of tabs) {
    if (!t.view) continue
    const isActive = t.id === activeId
    t.view.setVisible(shown && isActive)
    if (!isActive) continue
    t.view.setBounds(t.fullscreen ? { x: 0, y: 0, width: cw, height: ch } : box)
  }
}

/** Create the native view for a tab record and load its URL. */
function createView(rec: TabRec): WebContentsView {
  if (!host) throw new Error('Browser is not attached to a window')
  const view = new WebContentsView({
    webPreferences: {
      session: browserSession(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      // Spellcheck dictionaries cost memory per renderer and add nothing to finding videos.
      spellcheck: false,
      backgroundThrottling: true
    }
  })
  // Opaque: a transparent native view has to be alpha-blended over the window on every frame.
  view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1d1d1f' : '#ffffff')
  const v = view as WebContentsView & { setBorderRadius?: (r: number) => void }
  if (typeof v.setBorderRadius === 'function') v.setBorderRadius(18)

  rec.view = view
  host.contentView.addChildView(view)

  const wc = view.webContents
  const bump = (): void => {
    if (wc.isDestroyed()) return
    const url = wc.getURL()
    if (url) rec.url = url
    rec.title = wc.getTitle()
    pushState()
  }
  wc.on('did-navigate', bump)
  wc.on('did-navigate-in-page', bump)
  wc.on('page-title-updated', bump)
  wc.on('did-start-loading', bump)
  wc.on('did-stop-loading', bump)
  wc.on('did-fail-load', bump)
  wc.on('page-favicon-updated', (_e, icons) => {
    rec.favicon = icons[0]
    pushState()
  })
  // Popups (window.open with a size, OAuth "Continue with Google" style windows) must stay real
  // windows: the opener and the popup talk to each other, so turning them into tabs breaks sign-in.
  // Plain new-tab navigations (target=_blank links, middle clicks) open as tabs.
  wc.setWindowOpenHandler(({ url: target, disposition, features }) => {
    if (!wantsPopup(target, disposition, features)) {
      newTab(target)
      return { action: 'deny' }
    }
    const size = parseFeatures(features)
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: size.width,
        height: size.height,
        autoHideMenuBar: true,
        backgroundColor: '#1d1d1f',
        parent: host ?? undefined,
        webPreferences: {
          session: browserSession(),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          spellcheck: false
        }
      }
    }
  })
  wc.on('did-create-window', (popup) => {
    rec.popups.add(popup)
    popup.on('closed', () => rec.popups.delete(popup))
    popup.webContents.on('page-title-updated', (_e, title) => popup.setTitle(title))
    // Links inside the popup that would open yet another window go to a tab instead.
    popup.webContents.setWindowOpenHandler(({ url: target }) => {
      newTab(target)
      return { action: 'deny' }
    })
  })
  wc.on('enter-html-full-screen', () => {
    rec.fullscreen = true
    layout()
  })
  wc.on('leave-html-full-screen', () => {
    rec.fullscreen = false
    layout()
  })
  // Look for embedded video players once frames settle (debounced: pages load many frames).
  const scheduleScan = (): void => {
    if (rec.scanTimer) clearTimeout(rec.scanTimer)
    rec.scanTimer = setTimeout(() => scanEmbeds(rec), 700)
  }
  wc.on('did-frame-finish-load', scheduleScan)
  wc.on('did-navigate', scheduleScan)
  wc.on('did-navigate-in-page', scheduleScan)
  // Trends: read the page's own JSON while it is on a platform with "capture while browsing" on.
  attachCapture(wc, rec.id)

  void wc.loadURL(rec.url)
  return view
}

/** Release a tab's renderer while remembering where it was. */
function sleepTab(rec: TabRec): void {
  if (!rec.view) return
  if (rec.scanTimer) clearTimeout(rec.scanTimer)
  const view = rec.view
  rec.view = null
  rec.fullscreen = false
  rec.snapshot = undefined
  host?.contentView.removeChildView(view)
  if (!view.webContents.isDestroyed()) {
    detachCapture(view.webContents)
    view.webContents.close()
  }
  pushState()
}

function sleepIdleTabs(): void {
  const minutes = getSettings().tabSleepMinutes
  if (!minutes || minutes <= 0) return
  const cutoff = Date.now() - minutes * 60_000
  for (const t of tabs) {
    if (!t.view || t.id === activeId || t.lastActiveAt > cutoff) continue
    const wc = t.view.webContents
    // Something playing audio in the background is being used; leave it alone.
    if (!wc.isDestroyed() && wc.isCurrentlyAudible()) continue
    sleepTab(t)
  }
}

export function newTab(url?: string): string {
  if (!host) throw new Error('Browser is not attached to a window')
  const rec: TabRec = {
    id: randomUUID(),
    view: null,
    url: normalizeUrl(url ?? ''),
    title: '',
    fullscreen: false,
    popups: new Set(),
    lastActiveAt: Date.now()
  }
  tabs.push(rec)
  createView(rec)
  activate(rec.id)
  return rec.id
}

export function closeTab(id: string): void {
  const i = tabs.findIndex((t) => t.id === id)
  if (i < 0) return
  const [rec] = tabs.splice(i, 1)
  if (rec.scanTimer) clearTimeout(rec.scanTimer)
  for (const p of rec.popups) if (!p.isDestroyed()) p.close()
  if (rec.view) {
    host?.contentView.removeChildView(rec.view)
    if (!rec.view.webContents.isDestroyed()) {
      detachCapture(rec.view.webContents)
      rec.view.webContents.close()
    }
  }
  if (activeId === id) {
    const next = tabs[Math.min(i, tabs.length - 1)]
    activeId = null
    if (next) activate(next.id)
  }
  layout()
  pushState()
}

export function activate(id: string): void {
  const rec = tabs.find((t) => t.id === id)
  if (!rec) return
  const previous = activeTab()
  if (previous && previous !== rec) previous.lastActiveAt = Date.now()
  activeId = id
  rec.lastActiveAt = Date.now()
  if (!rec.view) createView(rec) // wake a sleeping tab
  layout()
  if (shown) rec.view?.webContents.focus()
  pushState()
}

export function setBrowserBounds(rect: Rect, visible: boolean): void {
  if (host && !host.isDestroyed() && visible) {
    const [cw, ch] = host.getContentSize()
    insets = {
      left: rect.x,
      top: rect.y,
      right: Math.max(0, cw - rect.x - rect.width),
      bottom: Math.max(0, ch - rect.y - rect.height)
    }
  }
  shown = visible
  const cur = activeTab()
  if (cur) cur.lastActiveAt = Date.now()
  layout()
}

export function navigate(id: string | null, url: string): void {
  const rec = (id ? tabs.find((t) => t.id === id) : undefined) ?? activeTab()
  if (!rec) {
    newTab(url)
    return
  }
  rec.url = normalizeUrl(url)
  if (!rec.view) {
    activate(rec.id)
    return
  }
  void rec.view.webContents.loadURL(rec.url)
}

export function command(id: string | null, cmd: 'back' | 'forward' | 'reload' | 'stop'): void {
  const rec = (id ? tabs.find((t) => t.id === id) : undefined) ?? activeTab()
  if (!rec) return
  if (!rec.view) {
    if (cmd === 'reload') activate(rec.id)
    return
  }
  const wc = rec.view.webContents
  if (cmd === 'back') wc.navigationHistory.goBack()
  else if (cmd === 'forward') wc.navigationHistory.goForward()
  else if (cmd === 'reload') wc.reload()
  else wc.stop()
}

/**
 * Photograph the active page while it is still visible. The renderer calls this right before
 * it switches away from the Browser tab, so the picture can play the entrance animation later
 * and the live view can take over in the same place.
 */
export async function snapshot(): Promise<string | null> {
  const rec = activeTab()
  const wc = rec?.view?.webContents
  if (!rec || !wc || !shown || wc.isDestroyed()) return rec?.snapshot ?? null
  try {
    const img = await wc.capturePage()
    if (img.isEmpty()) return rec.snapshot ?? null
    rec.snapshot = `data:image/jpeg;base64,${img.toJPEG(72).toString('base64')}`
  } catch {
    /* keep the previous picture */
  }
  return rec.snapshot ?? null
}

// ---------- embedded players ----------

function scanEmbeds(rec: TabRec): void {
  const wc = rec.view?.webContents
  if (!wc || wc.isDestroyed()) return
  const main = wc.mainFrame
  const pageUrl = wc.getURL()
  const pageTitle = wc.getTitle()
  for (const frame of main.framesInSubtree) {
    if (frame === main) continue
    let target: ReturnType<typeof embedTarget>
    try {
      target = embedTarget(frame.url)
    } catch {
      continue
    }
    if (!target) continue
    const key = `embed:${target.url}`
    if (seen.has(key)) continue
    seen.add(key)
    const item: CapturedStream = {
      id: randomUUID(),
      url: target.url,
      kind: 'embed',
      contentType: 'text/html',
      pageUrl,
      pageTitle,
      provider: target.provider,
      // Embeds restricted to their host page need the page as Referer.
      headers: { Referer: pageUrl, 'User-Agent': browserSession().getUserAgent() },
      capturedAt: Date.now()
    }
    captures.unshift(item)
    if (captures.length > 200) captures.pop()
    cbs.onCapture(item)
  }
  pushState()
}

// ---------- network sniffing ----------

function attach(ses: Session): void {
  if (attached) return
  attached = true

  // Present as a normal Chrome build; some sites refuse the Electron token.
  const ua = app.userAgentFallback.replace(/ ?Electron\/\S+/i, '').replace(/ ?vfetch[\w-]*\/\S+/i, '')
  ses.setUserAgent(ua)

  ses.setPermissionRequestHandler((_wc, permission, cb) => {
    cb(permission === 'fullscreen' || permission === 'media' || permission === 'clipboard-read')
  })
  // VFetch is the downloader; pages must not trigger raw file downloads.
  ses.on('will-download', (e) => e.preventDefault())

  // Only request types that can carry media go through the main process; intercepting every image,
  // script and font on a busy page adds a round trip to each of them.
  // Note: 'other' is a reported resource type but not an accepted filter type in this Electron.
  const filter = {
    urls: ['<all_urls>'],
    types: ['media', 'xhr', 'object', 'mainFrame', 'subFrame'] as Electron.WebRequestFilter['types']
  }
  ses.webRequest.onBeforeSendHeaders(filter, (d, cb) => {
    if (d.resourceType === 'media' || d.resourceType === 'xhr' || looksLikeMedia(d.url)) {
      reqHeaders.set(d.id, d.requestHeaders)
      if (reqHeaders.size > 2000) reqHeaders.delete(reqHeaders.keys().next().value as number)
    }
    cb({ requestHeaders: d.requestHeaders })
  })

  ses.webRequest.onHeadersReceived(filter, (d, cb) => {
    try {
      inspect(ses, d.id, d.url, d.statusCode, d.responseHeaders ?? {}, d.referrer)
    } catch {
      /* ignore */
    }
    cb({})
  })

  ses.webRequest.onCompleted(filter, (d) => reqHeaders.delete(d.id))
  ses.webRequest.onErrorOccurred(filter, (d) => reqHeaders.delete(d.id))
}

function inspect(
  ses: Session,
  id: number,
  rawUrl: string,
  status: number,
  responseHeaders: Record<string, string[] | string>,
  referrer: string | undefined
): void {
  const c = classifyResponse(rawUrl, status, responseHeaders)
  if (!c) return
  if (seen.has(c.dedupeKey)) return
  seen.add(c.dedupeKey)

  const rh = reqHeaders.get(id) ?? {}
  const pick = (name: string): string | undefined =>
    Object.entries(rh).find(([k]) => k.toLowerCase() === name)?.[1]
  const page = activeTab()?.view?.webContents
  const pageUrl = page?.getURL() || referrer || ''
  const out: Record<string, string> = {}
  const ref = pick('referer') ?? pageUrl
  if (ref) out['Referer'] = ref
  out['User-Agent'] = pick('user-agent') ?? ses.getUserAgent()
  const origin = pick('origin')
  if (origin) out['Origin'] = origin

  const item: CapturedStream = {
    id: randomUUID(),
    url: rawUrl,
    kind: c.kind,
    contentType: c.contentType,
    size: c.size,
    pageUrl,
    pageTitle: page?.getTitle() ?? '',
    headers: out,
    capturedAt: Date.now()
  }
  captures.unshift(item)
  if (captures.length > 200) captures.pop()
  cbs.onCapture(item)
  pushState()
  if (c.kind !== 'file') void enrichManifest(ses, item)
}

async function enrichManifest(ses: Session, item: CapturedStream): Promise<void> {
  try {
    const res = await ses.fetch(item.url, { headers: item.headers })
    const text = (await res.text()).slice(0, 300_000)
    const info = item.kind === 'hls' ? parseHlsManifest(text) : parseDashManifest(text)
    item.variants = info.variants
    item.drm = info.drm
    // A playlist with no variants is one rendition of a stream; its master (when the page loaded
    // one) is the entry worth downloading, so the list folds renditions under it.
    item.rendition = item.kind === 'hls' && info.variants.length === 0 && /#EXTINF/.test(text)
    cbs.onCapture(item)
  } catch {
    /* manifest not readable; keep the bare capture */
  }
}
