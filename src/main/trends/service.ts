// The Trends facade used by index.ts: owns the store and the YouTube client, runs the refresh
// cadence, answers queries and keeps the renderer's status line current.
import { app, dialog, net, type BrowserWindow } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { Collection, RankedItem, SavePatch, SavedItem, Snapshot, TrendItem, TrendPlatform, TrendsQuery, TrendsStatus } from '@shared/types'
import { getSettings } from '../settings'
import { TrendsDb } from './db'
import { DEFAULT_SEED_TEXT, parseSeedChannels } from './niche'
import { baselineFromViews, rank } from './rank'
import { QUOTA_LIMIT, YouTube, YtApiError } from './youtube'
import { fmtExportMarkdown } from './export'
import { prefetchThumbs } from './thumbs'

const PLATFORMS: TrendPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'x']
const CHART_REFRESH_MS = 12 * 3_600_000
const STATS_REFRESH_MS = 6 * 3_600_000
const COMPACT_MS = 24 * 3_600_000
/** Chart channels given a baseline per refresh (2 units each) */
const BASELINES_PER_REFRESH = 120

let db: TrendsDb | null = null
let yt: YouTube | null = null
let sendFn: ((channel: string, ...args: unknown[]) => void) | null = null
let windowFn: (() => BrowserWindow | null) | null = null
let refreshing = false
let timer: NodeJS.Timeout | null = null
let statusTimer: NodeJS.Timeout | null = null
let statusAt = 0
/** Captures land in bursts; the status line is told at most this often */
const STATUS_PUSH_MS = 2_000

const localDay = (now = Date.now()): string => {
  const d = new Date(now)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function initTrends(opts: { send: (channel: string, ...args: unknown[]) => void; window: () => BrowserWindow | null }): void {
  sendFn = opts.send
  windowFn = opts.window
  try {
    db = new TrendsDb(path.join(app.getPath('userData'), 'trends.db'))
  } catch (e) {
    console.error('Trends store could not be opened:', (e as Error).message)
    return
  }
  yt = new YouTube(db, () => getSettings().trendsYoutubeKey.trim())
  // Upkeep waits until the window has been up a while (same reason as the engine check).
  setTimeout(() => void tick(), 15_000)
  timer = setInterval(() => void tick(), 30 * 60_000)
}

export function shutdownTrends(): void {
  if (timer) clearInterval(timer)
  timer = null
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = null
  db?.close()
  db = null
}

const pushStatus = (): void => {
  statusAt = Date.now()
  sendFn?.('trends:status', status())
}

/** A status push that coalesces bursts (every capture batch would otherwise re-render the line). */
function pushStatusSoon(): void {
  if (statusTimer) return
  const wait = Math.max(0, STATUS_PUSH_MS - (Date.now() - statusAt))
  statusTimer = setTimeout(() => {
    statusTimer = null
    pushStatus()
  }, wait)
}

/** The periodic check: charts twice a day, stats four times a day, compaction nightly. */
async function tick(): Promise<void> {
  if (!db || !yt) return
  const now = Date.now()
  const compactedAt = Number(db.meta('compacted_at') ?? 0)
  if (now - compactedAt > COMPACT_MS) {
    try {
      db.compact(now)
    } catch (e) {
      console.warn('Trends compaction failed:', (e as Error).message)
    }
  }
  if (!getSettings().trendsYoutubeKey.trim() || !net.isOnline()) return
  const src = db.source('youtube')
  if (src.pausedUntil && src.pausedUntil > now) return
  if (!src.lastOkAt || now - src.lastOkAt > CHART_REFRESH_MS) {
    await refreshYoutube()
    return
  }
  const statsAt = Number(db.meta('yt_stats_at') ?? 0)
  if (now - statsAt > STATS_REFRESH_MS) await refreshStats()
}

/** Charts for the region, the tracked channels, baselines for chart channels. */
export async function refreshYoutube(force = false): Promise<TrendsStatus> {
  if (!db || !yt) return status()
  const s = getSettings()
  const key = s.trendsYoutubeKey.trim()
  const now = Date.now()
  if (!key) {
    db.updateSource('youtube', { lastError: 'Add a YouTube API key in Settings → Trends' })
    pushStatus()
    return status()
  }
  const src = db.source('youtube')
  if (!force && src.pausedUntil && src.pausedUntil > now) return status()
  if (refreshing) return status()
  refreshing = true
  db.updateSource('youtube', { lastFetchAt: now, lastError: null, pausedUntil: null })
  pushStatus()
  const problems: string[] = []
  let added = 0
  try {
    const region = (s.trendsRegion || 'US').toUpperCase().slice(0, 2)
    const chart = await yt.fetchCharts(region, now)
    const r1 = db.upsertItems(chart, now)
    added += r1.added + r1.updated

    const seeds = parseSeedChannels(s.trendsSeedChannels.trim() || DEFAULT_SEED_TEXT)
    const missing: string[] = []
    for (const seed of seeds) {
      try {
        const r = await yt.fetchSeed(seed, now)
        if (r.error) missing.push(`@${seed.handle}`)
        if (r.items.length) {
          const r2 = db.upsertItems(r.items, now)
          added += r2.added + r2.updated
        }
      } catch (e) {
        if (e instanceof YtApiError && (e.kind === 'quota' || e.kind === 'key' || e.kind === 'network')) throw e
        missing.push(`@${seed.handle}`)
      }
    }
    if (missing.length) problems.push(`${missing.length} tracked channel${missing.length > 1 ? 's' : ''} not found: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? '…' : ''}`)

    // Baselines for the chart channels, newest items first.
    const chartChannels = [...new Set(chart.map((i) => i.authorId?.split(':')[1]).filter((c): c is string => !!c))]
    await yt.ensureBaselines(chartChannels, BASELINES_PER_REFRESH, now)
    recomputeBaselines(chart.map((i) => i.authorId).filter((a): a is string => !!a))

    db.bumpItemsToday('youtube', added, localDay(now))
    db.updateSource('youtube', { lastOkAt: Date.now(), lastError: problems.length ? problems.join(' · ') : null })
    db.setMeta('yt_stats_at', String(Date.now()))
  } catch (e) {
    const err = e as YtApiError
    if (err instanceof YtApiError && err.kind === 'quota') db.updateSource('youtube', { lastError: err.message, pausedUntil: yt.quota.resetsAt() })
    else db.updateSource('youtube', { lastError: err.message })
  } finally {
    refreshing = false
    pushStatus()
  }
  return status()
}

/** Fresh counts for items seen in the last week or saved: this is what velocity is made of. */
async function refreshStats(): Promise<void> {
  if (!db || !yt) return
  const now = Date.now()
  const ids = db.idsForRefresh('youtube', 7, 2_500, now).map((id) => id.slice('youtube:'.length))
  if (!ids.length) return
  try {
    const updates = await yt.refreshStats(ids)
    db.updateMetrics(updates, now)
    db.setMeta('yt_stats_at', String(now))
    pushStatus()
  } catch (e) {
    const err = e as YtApiError
    if (err instanceof YtApiError && err.kind === 'quota') db.updateSource('youtube', { lastError: err.message, pausedUntil: yt.quota.resetsAt() })
  }
}

/** Baselines from what the store already holds, for accounts met in passing (captures, charts). */
export function recomputeBaselines(authorIds: string[], now = Date.now()): void {
  if (!db) return
  for (const id of new Set(authorIds)) {
    const acc = db.getAccount(id)
    // Seeds and API-fetched baselines are better than what the store can infer; leave them.
    if (acc?.computedAt && now - acc.computedAt < 7 * 86_400_000) continue
    const views = db.recentViews(id, 15, 48 * 3_600_000, now)
    if (views.length < 4) continue
    const base = baselineFromViews(views)
    if (!acc) {
      const [platform, handle] = id.split(':') as [TrendPlatform, string]
      db.upsertAccount({ id, platform, handle, medianViews: base.medianViews, sampleCount: base.sampleCount, computedAt: now, seed: false })
    } else db.setBaseline(id, base.medianViews, base.sampleCount, now)
  }
}

export function status(): TrendsStatus {
  const now = Date.now()
  const s = getSettings()
  const key = s.trendsYoutubeKey.trim()
  const sources = PLATFORMS.map((platform) => {
    const src = db?.source(platform)
    // YouTube is live with an API key; the other four are live while their "capture while browsing" switch is on.
    const enabled = platform === 'youtube' ? !!key : s.trendsCapture.includes(platform)
    return {
      platform,
      enabled,
      lastFetchAt: src?.lastFetchAt,
      lastOkAt: src?.lastOkAt,
      pausedUntil: src?.pausedUntil && src.pausedUntil > now ? src.pausedUntil : undefined,
      lastError: src?.lastError,
      itemsToday: src?.itemsDay === localDay(now) ? (src?.itemsToday ?? 0) : 0
    }
  })
  const counts = db?.counts() ?? { items: 0, saved: 0 }
  return {
    sources,
    quota: { used: yt?.quota.used(now) ?? 0, limit: QUOTA_LIMIT, resetsAt: yt?.quota.resetsAt(now) ?? now },
    itemCount: counts.items,
    savedCount: counts.saved,
    refreshing
  }
}

export function query(q: TrendsQuery): RankedItem[] {
  if (!db) return []
  const now = Date.now()
  const inputs = db.queryCandidates(q, now)
  return rank(inputs, { now, window: q.view === 'saved' ? 'all' : q.window, sort: q.sort, limit: q.limit ?? 200 })
}

export function item(id: string): { item: RankedItem; snapshots: Snapshot[] } | null {
  if (!db) return null
  const input = db.getItem(id)
  if (!input) return null
  const [ranked] = rank([input], { now: Date.now(), window: 'all', sort: 'top' })
  return { item: ranked, snapshots: input.snapshots }
}

export function save(itemId: string, patch: SavePatch): SavedItem | null {
  if (!db) return null
  const saved = db.save(itemId, patch)
  pushStatus()
  return saved
}

export function unsave(itemId: string): void {
  db?.unsave(itemId)
  pushStatus()
}

export function collections(): Collection[] {
  return db?.collections() ?? []
}

export function upsertCollection(id: string | null, name: string): Collection | null {
  if (!db) return null
  const clean = name.trim().slice(0, 80)
  if (!clean) return null
  return db.upsertCollection(id ?? randomUUID().slice(0, 8), clean)
}

export function deleteCollection(id: string): void {
  db?.deleteCollection(id)
  pushStatus()
}

export async function testKey(key: string): Promise<{ ok: boolean; message: string }> {
  if (!yt) return { ok: false, message: 'The Trends store is not open' }
  const r = await yt.testKey(key.trim())
  pushStatus()
  return r
}

/** Forget every unsaved item and reading; the swipe file stays. */
export function clearUnsaved(): void {
  db?.clearUnsaved()
  pushStatus()
}

/** One batch from the embedded-browser capture (capture.ts): store, count, baselines, thumbnails, status. */
export function ingest(items: TrendItem[], platform: TrendPlatform): number {
  if (!db || !items.length) return 0
  const now = Date.now()
  const r = db.upsertItems(items, now)
  const n = r.added + r.updated
  db.bumpItemsToday(platform, n, localDay(now))
  db.updateSource(platform, { lastFetchAt: now, lastOkAt: now })
  recomputeBaselines(items.map((i) => i.authorId).filter((a): a is string => !!a), now)
  // Signed thumbnails expire within hours: fetch the new ones into the cache while they still work.
  if (platform !== 'youtube') prefetchThumbs(items.filter((i) => i.thumb).map((i) => i.id).slice(0, 80))
  pushStatusSoon()
  return n
}

/** The capture noticed something about a platform (or that it is fine again); shown on the status line. */
export function captureNote(platform: TrendPlatform, error: string | null): void {
  db?.updateSource(platform, { lastError: error })
  pushStatusSoon()
}

/** The thumb cache asks for an item's current image URL. */
export function thumbSource(id: string): string | undefined {
  return db?.thumbOf(id)
}

/** Write a collection (or the whole swipe file) as Markdown where the user chooses. */
export async function exportCollection(collectionId?: string): Promise<string | null> {
  if (!db) return null
  const rows = db.savedItems(collectionId)
  const name = collectionId ? (db.collections().find((c) => c.id === collectionId)?.name ?? 'Collection') : 'Swipe file'
  const win = windowFn?.() ?? undefined
  const r = await dialog.showSaveDialog(win as BrowserWindow, {
    title: 'Export swipe file',
    defaultPath: path.join(app.getPath('documents'), `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.md`),
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  })
  if (r.canceled || !r.filePath) return null
  fs.writeFileSync(r.filePath, fmtExportMarkdown(name, rows, Date.now()), 'utf8')
  return r.filePath
}

export function dataFolder(): string {
  return app.getPath('userData')
}
