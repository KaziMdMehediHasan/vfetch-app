// The Trends store: the only file that talks SQL. Node's built-in SQLite (Electron 45 ships Node 24),
// one file, WAL mode. Everything the renderer sees goes through service.ts.
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AccountBaseline,
  Collection,
  Niche,
  SavePatch,
  SavedItem,
  Snapshot,
  SourceStatus,
  TrendFormat,
  TrendItem,
  TrendMetrics,
  TrendPlatform,
  TrendSource,
  TrendsQuery
} from '@shared/types'
import { MIGRATIONS } from './schema'
import { WINDOW_MS, type RankInput } from './rank'

type Row = Record<string, unknown>
type Bind = string | number | null

const nz = (v: unknown): Bind => (v === undefined || v === null ? null : typeof v === 'boolean' ? (v ? 1 : 0) : (v as Bind))
const numOrU = (v: unknown): number | undefined => (typeof v === 'number' ? v : typeof v === 'bigint' ? Number(v) : undefined)
const strOrU = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

const SNAPSHOT_MIN_GAP = 50 * 60_000
/** A candidate pool larger than this is cut to the most recently seen items before ranking */
const POOL_CAP = 1500
/** Readings kept per item when ranking (compaction keeps one a day after 48 h, so this spans months) */
const SNAPS_PER_ITEM = 60

export const DEFAULT_COLLECTION = 'default'

export class TrendsDb {
  private db: DatabaseSync
  private stmts = new Map<string, StatementSync>()

  constructor(public readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=OFF;')
    this.migrate()
  }

  private migrate(): void {
    this.db.exec('CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT)')
    const have = Number(this.meta('schema_version') ?? 0)
    for (let i = have; i < MIGRATIONS.length; i++) {
      this.db.exec('BEGIN')
      try {
        this.db.exec(MIGRATIONS[i])
        this.setMeta('schema_version', String(i + 1))
        this.db.exec('COMMIT')
      } catch (e) {
        this.db.exec('ROLLBACK')
        throw e
      }
    }
  }

  private stmt(sql: string): StatementSync {
    let s = this.stmts.get(sql)
    if (!s) {
      s = this.db.prepare(sql)
      this.stmts.set(sql, s)
    }
    return s
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const r = fn()
      this.db.exec('COMMIT')
      return r
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  // ---------- meta ----------

  meta(key: string): string | undefined {
    const r = this.stmt('SELECT value FROM meta WHERE key = ?').get(key) as Row | undefined
    return strOrU(r?.value)
  }

  setMeta(key: string, value: string): void {
    this.stmt('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  }

  // ---------- items ----------

  /**
   * Insert or refresh items. Text and thumbnails take the new value when present, else keep the
   * old; metrics likewise. A snapshot is written when the item is new, the last reading is older
   * than 50 minutes, or any count moved by at least 1 %.
   */
  upsertItems(items: TrendItem[], now = Date.now()): { added: number; updated: number; snapshots: number } {
    const sel = this.stmt('SELECT views, likes, comments, shares, saves FROM items WHERE id = ?')
    const lastSnap = this.stmt('SELECT taken_at, views, likes, comments, shares, saves FROM snapshots WHERE item_id = ? ORDER BY taken_at DESC LIMIT 1')
    const ins = this.stmt(`
      INSERT INTO items(id, platform, platform_id, url, author_id, author_name, title, caption, thumb, duration, published_at,
        format, region, source, first_seen_at, last_seen_at, views, likes, comments, shares, saves)
      VALUES(@id, @platform, @platformId, @url, @authorId, @authorName, @title, @caption, @thumb, @duration, @publishedAt,
        @format, @region, @source, @now, @now, @views, @likes, @comments, @shares, @saves)
      ON CONFLICT(id) DO UPDATE SET
        url = excluded.url,
        author_id = COALESCE(excluded.author_id, items.author_id),
        author_name = COALESCE(excluded.author_name, items.author_name),
        title = COALESCE(excluded.title, items.title),
        caption = COALESCE(excluded.caption, items.caption),
        thumb = COALESCE(excluded.thumb, items.thumb),
        duration = COALESCE(excluded.duration, items.duration),
        published_at = COALESCE(excluded.published_at, items.published_at),
        format = CASE WHEN excluded.format = 'unknown' THEN items.format ELSE excluded.format END,
        region = COALESCE(excluded.region, items.region),
        last_seen_at = excluded.last_seen_at,
        views = COALESCE(excluded.views, items.views),
        likes = COALESCE(excluded.likes, items.likes),
        comments = COALESCE(excluded.comments, items.comments),
        shares = COALESCE(excluded.shares, items.shares),
        saves = COALESCE(excluded.saves, items.saves)
    `)
    const insNiche = this.stmt('INSERT OR IGNORE INTO item_niches(item_id, niche) VALUES(?, ?)')
    const insSnap = this.stmt('INSERT OR REPLACE INTO snapshots(item_id, taken_at, views, likes, comments, shares, saves) VALUES(?, ?, ?, ?, ?, ?, ?)')

    return this.tx(() => {
      let added = 0
      let updated = 0
      let snapshots = 0
      for (const it of items) {
        const existed = sel.get(it.id) as Row | undefined
        ins.run({
          id: it.id,
          platform: it.platform,
          platformId: it.platformId,
          url: it.url,
          authorId: nz(it.authorId),
          authorName: nz(it.authorName),
          title: nz(it.title),
          caption: nz(it.caption),
          thumb: nz(it.thumb),
          duration: nz(it.duration),
          publishedAt: nz(it.publishedAt),
          format: it.format,
          region: nz(it.region),
          source: it.source,
          now,
          views: nz(it.metrics.views),
          likes: nz(it.metrics.likes),
          comments: nz(it.metrics.comments),
          shares: nz(it.metrics.shares),
          saves: nz(it.metrics.saves)
        })
        for (const n of it.niches) insNiche.run(it.id, n)
        if (existed) updated++
        else added++
        if (this.wantsSnapshot(it.metrics, existed ? (lastSnap.get(it.id) as Row | undefined) : undefined, now)) {
          insSnap.run(it.id, now, nz(it.metrics.views), nz(it.metrics.likes), nz(it.metrics.comments), nz(it.metrics.shares), nz(it.metrics.saves))
          snapshots++
        }
      }
      return { added, updated, snapshots }
    })
  }

  private wantsSnapshot(m: TrendMetrics, last: Row | undefined, now: number): boolean {
    if (m.views === undefined && m.likes === undefined && m.comments === undefined && m.shares === undefined && m.saves === undefined) return false
    if (!last) return true
    if (now - Number(last.taken_at) >= SNAPSHOT_MIN_GAP) return true
    const moved = (key: keyof TrendMetrics, col: string): boolean => {
      const a = m[key]
      const b = numOrU(last[col])
      if (a === undefined || b === undefined) return a !== b && a !== undefined
      return Math.abs(a - b) >= Math.max(1, b * 0.01)
    }
    return moved('views', 'views') || moved('likes', 'likes') || moved('comments', 'comments') || moved('shares', 'shares') || moved('saves', 'saves')
  }

  /** Refresh counts only (YouTube stats refresh); unknown ids are skipped. */
  updateMetrics(updates: { id: string; metrics: TrendMetrics }[], now = Date.now()): number {
    const upd = this.stmt(`
      UPDATE items SET last_seen_at = ?, views = COALESCE(?, views), likes = COALESCE(?, likes), comments = COALESCE(?, comments),
        shares = COALESCE(?, shares), saves = COALESCE(?, saves) WHERE id = ?`)
    const lastSnap = this.stmt('SELECT taken_at, views, likes, comments, shares, saves FROM snapshots WHERE item_id = ? ORDER BY taken_at DESC LIMIT 1')
    const insSnap = this.stmt('INSERT OR REPLACE INTO snapshots(item_id, taken_at, views, likes, comments, shares, saves) VALUES(?, ?, ?, ?, ?, ?, ?)')
    return this.tx(() => {
      let n = 0
      for (const u of updates) {
        const m = u.metrics
        const r = upd.run(now, nz(m.views), nz(m.likes), nz(m.comments), nz(m.shares), nz(m.saves), u.id)
        if (!r.changes) continue
        n++
        if (this.wantsSnapshot(m, lastSnap.get(u.id) as Row | undefined, now))
          insSnap.run(u.id, now, nz(m.views), nz(m.likes), nz(m.comments), nz(m.shares), nz(m.saves))
      }
      return n
    })
  }

  private rowToItem(r: Row): TrendItem {
    return {
      id: String(r.id),
      platform: String(r.platform) as TrendPlatform,
      platformId: String(r.platform_id),
      url: String(r.url),
      authorId: strOrU(r.author_id),
      authorName: strOrU(r.author_name),
      title: strOrU(r.title),
      caption: strOrU(r.caption),
      thumb: strOrU(r.thumb),
      duration: numOrU(r.duration),
      publishedAt: numOrU(r.published_at),
      format: (strOrU(r.format) ?? 'unknown') as TrendFormat,
      niches: typeof r.niches === 'string' && r.niches ? (r.niches.split(',') as Niche[]) : [],
      region: strOrU(r.region),
      source: String(r.source) as TrendSource,
      firstSeenAt: Number(r.first_seen_at),
      lastSeenAt: Number(r.last_seen_at),
      metrics: { views: numOrU(r.views), likes: numOrU(r.likes), comments: numOrU(r.comments), shares: numOrU(r.shares), saves: numOrU(r.saves) }
    }
  }

  /** Reads a plain `saved` row, or a joined items+saved row where the saved columns are aliased. */
  private rowToSaved(r: Row): SavedItem {
    return {
      itemId: String(r.s_item_id ?? r.item_id),
      collectionId: String(r.collection_id),
      status: String(r.status) as SavedItem['status'],
      job: strOrU(r.job),
      format: strOrU('sformat' in r ? r.sformat : r.format),
      hook: strOrU(r.hook),
      why: strOrU(r.why),
      note: strOrU(r.note),
      savedAt: Number(r.saved_at),
      updatedAt: Number(r.updated_at)
    }
  }

  private rowToAccount(r: Row): AccountBaseline {
    return {
      id: String(r.id),
      platform: String(r.platform) as TrendPlatform,
      handle: String(r.handle),
      name: strOrU(r.name),
      medianViews: numOrU(r.median_views),
      sampleCount: Number(r.sample_count ?? 0),
      computedAt: numOrU(r.computed_at),
      niche: strOrU(r.niche) as Niche | undefined,
      seed: Number(r.seed) === 1
    }
  }

  /** The candidate pool for a query, with the readings and baselines the ranker needs. */
  queryCandidates(q: TrendsQuery, now = Date.now()): RankInput[] {
    const where: string[] = []
    const params: Bind[] = []
    if (q.platforms.length) {
      where.push(`i.platform IN (${q.platforms.map(() => '?').join(',')})`)
      params.push(...q.platforms)
    }
    if (q.niche !== 'all') {
      where.push('EXISTS (SELECT 1 FROM item_niches n WHERE n.item_id = i.id AND n.niche = ?)')
      params.push(q.niche)
    }
    if (q.shortsOnly) where.push("i.format = 'short'")
    const span = WINDOW_MS[q.window]
    if (span !== undefined && q.view === 'trending') {
      where.push('COALESCE(i.published_at, i.first_seen_at) >= ?')
      params.push(now - span)
    }
    if (q.view === 'saved') {
      if (q.collectionId) {
        where.push('s.collection_id = ?')
        params.push(q.collectionId)
      }
      if (q.status) {
        where.push('s.status = ?')
        params.push(q.status)
      }
    }
    const join = q.view === 'saved' ? 'JOIN saved s ON s.item_id = i.id' : 'LEFT JOIN saved s ON s.item_id = i.id'
    const sql = `
      SELECT i.*, (SELECT group_concat(niche) FROM item_niches n WHERE n.item_id = i.id) AS niches,
        s.item_id AS s_item_id, s.collection_id, s.status, s.job, s.format AS sformat, s.hook, s.why, s.note, s.saved_at, s.updated_at
      FROM items i ${join}
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY ${q.view === 'saved' ? 's.saved_at DESC' : 'i.last_seen_at DESC'}
      LIMIT ${POOL_CAP}`
    const rows = this.db.prepare(sql).all(...params) as Row[]
    if (!rows.length) return []

    const ids = rows.map((r) => String(r.id))
    const snaps = new Map<string, Snapshot[]>()
    const since = span === undefined ? 0 : now - span - 86_400_000
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      const srows = this.db
        .prepare(
          `SELECT item_id, taken_at, views, likes, comments, shares, saves FROM (
             SELECT *, ROW_NUMBER() OVER (PARTITION BY item_id ORDER BY taken_at DESC) AS rn
             FROM snapshots WHERE item_id IN (${chunk.map(() => '?').join(',')}) AND taken_at >= ?
           ) WHERE rn <= ${SNAPS_PER_ITEM}`
        )
        .all(...chunk, since) as Row[]
      for (const s of srows) {
        const id = String(s.item_id)
        const list = snaps.get(id) ?? []
        list.push({
          itemId: id,
          takenAt: Number(s.taken_at),
          views: numOrU(s.views),
          likes: numOrU(s.likes),
          comments: numOrU(s.comments),
          shares: numOrU(s.shares),
          saves: numOrU(s.saves)
        })
        snaps.set(id, list)
      }
    }

    const authorIds = [...new Set(rows.map((r) => strOrU(r.author_id)).filter((a): a is string => !!a))]
    const accounts = new Map<string, AccountBaseline>()
    for (let i = 0; i < authorIds.length; i += 500) {
      const chunk = authorIds.slice(i, i + 500)
      const arows = this.db.prepare(`SELECT * FROM accounts WHERE id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as Row[]
      for (const a of arows) accounts.set(String(a.id), this.rowToAccount(a))
    }

    return rows.map((r) => ({
      item: this.rowToItem(r),
      snapshots: snaps.get(String(r.id)) ?? [],
      baseline: r.author_id ? accounts.get(String(r.author_id)) : undefined,
      saved: r.s_item_id ? this.rowToSaved(r) : undefined
    }))
  }

  getItem(id: string): RankInput | null {
    const r = this.db
      .prepare(
        `SELECT i.*, (SELECT group_concat(niche) FROM item_niches n WHERE n.item_id = i.id) AS niches,
           s.item_id AS s_item_id, s.collection_id, s.status, s.job, s.format AS sformat, s.hook, s.why, s.note, s.saved_at, s.updated_at
         FROM items i LEFT JOIN saved s ON s.item_id = i.id WHERE i.id = ?`
      )
      .get(id) as Row | undefined
    if (!r) return null
    const srows = this.stmt('SELECT * FROM snapshots WHERE item_id = ? ORDER BY taken_at ASC').all(id) as Row[]
    const account = r.author_id ? (this.stmt('SELECT * FROM accounts WHERE id = ?').get(String(r.author_id)) as Row | undefined) : undefined
    return {
      item: this.rowToItem(r),
      snapshots: srows.map((s) => ({
        itemId: id,
        takenAt: Number(s.taken_at),
        views: numOrU(s.views),
        likes: numOrU(s.likes),
        comments: numOrU(s.comments),
        shares: numOrU(s.shares),
        saves: numOrU(s.saves)
      })),
      baseline: account ? this.rowToAccount(account) : undefined,
      saved: r.s_item_id ? this.rowToSaved(r) : undefined
    }
  }

  /** The stored thumbnail URL of one item (the thumb cache resolves vfetch://thumb/<id> with it). */
  thumbOf(id: string): string | undefined {
    const r = this.stmt('SELECT thumb FROM items WHERE id = ?').get(id) as Row | undefined
    return strOrU(r?.thumb)
  }

  /** Ids of items worth a stats refresh: seen in the last `days` days or saved; newest first. */
  idsForRefresh(platform: TrendPlatform, days: number, cap: number, now = Date.now()): string[] {
    const rows = this.db
      .prepare(
        `SELECT i.id FROM items i LEFT JOIN saved s ON s.item_id = i.id
         WHERE i.platform = ? AND (i.last_seen_at >= ? OR s.item_id IS NOT NULL)
         ORDER BY i.last_seen_at DESC LIMIT ?`
      )
      .all(platform, now - days * 86_400_000, cap) as Row[]
    return rows.map((r) => String(r.id))
  }

  counts(): { items: number; saved: number } {
    const items = Number((this.stmt('SELECT COUNT(*) AS n FROM items').get() as Row).n)
    const saved = Number((this.stmt('SELECT COUNT(*) AS n FROM saved').get() as Row).n)
    return { items, saved }
  }

  // ---------- accounts / baselines ----------

  getAccount(id: string): AccountBaseline | undefined {
    const r = this.stmt('SELECT * FROM accounts WHERE id = ?').get(id) as Row | undefined
    return r ? this.rowToAccount(r) : undefined
  }

  upsertAccount(a: Partial<AccountBaseline> & { id: string; platform: TrendPlatform; handle: string; uploadsPlaylist?: string; lastError?: string | null }): void {
    this.stmt(
      `INSERT INTO accounts(id, platform, handle, name, median_views, sample_count, computed_at, niche, seed, uploads_playlist, last_error)
       VALUES(@id, @platform, @handle, @name, @medianViews, @sampleCount, @computedAt, @niche, @seed, @uploadsPlaylist, @lastError)
       ON CONFLICT(id) DO UPDATE SET
         handle = excluded.handle,
         name = COALESCE(excluded.name, accounts.name),
         median_views = COALESCE(excluded.median_views, accounts.median_views),
         sample_count = COALESCE(excluded.sample_count, accounts.sample_count),
         computed_at = COALESCE(excluded.computed_at, accounts.computed_at),
         niche = COALESCE(excluded.niche, accounts.niche),
         seed = MAX(excluded.seed, accounts.seed),
         uploads_playlist = COALESCE(excluded.uploads_playlist, accounts.uploads_playlist),
         last_error = excluded.last_error`
    ).run({
      id: a.id,
      platform: a.platform,
      handle: a.handle,
      name: nz(a.name),
      medianViews: nz(a.medianViews),
      sampleCount: a.sampleCount === undefined ? null : a.sampleCount,
      computedAt: nz(a.computedAt),
      niche: nz(a.niche),
      seed: a.seed ? 1 : 0,
      uploadsPlaylist: nz(a.uploadsPlaylist),
      lastError: a.lastError === undefined ? null : a.lastError
    })
  }

  accountPlaylist(id: string): string | undefined {
    const r = this.stmt('SELECT uploads_playlist FROM accounts WHERE id = ?').get(id) as Row | undefined
    return strOrU(r?.uploads_playlist)
  }

  /** Recent view counts of an account's posts, older than `minAgeMs`, newest first (for the baseline median). */
  recentViews(authorId: string, limit = 15, minAgeMs = 48 * 3_600_000, now = Date.now()): number[] {
    const rows = this.db
      .prepare(
        `SELECT views FROM items WHERE author_id = ? AND views IS NOT NULL AND COALESCE(published_at, first_seen_at) <= ?
         ORDER BY COALESCE(published_at, first_seen_at) DESC LIMIT ?`
      )
      .all(authorId, now - minAgeMs, limit) as Row[]
    return rows.map((r) => Number(r.views))
  }

  setBaseline(id: string, medianViews: number | undefined, sampleCount: number, now = Date.now()): void {
    this.stmt('UPDATE accounts SET median_views = ?, sample_count = ?, computed_at = ? WHERE id = ?').run(nz(medianViews), sampleCount, now, id)
  }

  // ---------- saved / collections ----------

  save(itemId: string, patch: SavePatch, now = Date.now()): SavedItem {
    const existing = this.stmt('SELECT * FROM saved WHERE item_id = ?').get(itemId) as Row | undefined
    if (existing) {
      this.stmt(
        `UPDATE saved SET collection_id = COALESCE(?, collection_id), status = COALESCE(?, status), job = COALESCE(?, job),
           format = COALESCE(?, format), hook = COALESCE(?, hook), why = COALESCE(?, why), note = COALESCE(?, note), updated_at = ?
         WHERE item_id = ?`
      ).run(nz(patch.collectionId), nz(patch.status), nz(patch.job), nz(patch.format), nz(patch.hook), nz(patch.why), nz(patch.note), now, itemId)
    } else {
      this.stmt(
        `INSERT INTO saved(item_id, collection_id, status, job, format, hook, why, note, saved_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        itemId,
        patch.collectionId ?? DEFAULT_COLLECTION,
        patch.status ?? 'new',
        nz(patch.job),
        nz(patch.format),
        nz(patch.hook),
        nz(patch.why),
        nz(patch.note),
        now,
        now
      )
    }
    return this.rowToSaved(this.stmt('SELECT * FROM saved WHERE item_id = ?').get(itemId) as Row)
  }

  unsave(itemId: string): void {
    this.stmt('DELETE FROM saved WHERE item_id = ?').run(itemId)
  }

  collections(): Collection[] {
    const rows = this.stmt(
      `SELECT c.id, c.name, c.created_at, (SELECT COUNT(*) FROM saved s WHERE s.collection_id = c.id) AS n
       FROM collections c ORDER BY c.created_at ASC`
    ).all() as Row[]
    return rows.map((r) => ({ id: String(r.id), name: String(r.name), createdAt: Number(r.created_at), count: Number(r.n) }))
  }

  upsertCollection(id: string, name: string, now = Date.now()): Collection {
    this.stmt('INSERT INTO collections(id, name, created_at) VALUES(?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name').run(id, name, now)
    return this.collections().find((c) => c.id === id) as Collection
  }

  /** Deleting a collection moves its items into the default one; the default cannot be deleted. */
  deleteCollection(id: string): void {
    if (id === DEFAULT_COLLECTION) return
    this.tx(() => {
      this.stmt('UPDATE saved SET collection_id = ? WHERE collection_id = ?').run(DEFAULT_COLLECTION, id)
      this.stmt('DELETE FROM collections WHERE id = ?').run(id)
    })
  }

  /** Everything needed to export a collection: saved rows with their items, newest first. */
  savedItems(collectionId?: string): { item: TrendItem; saved: SavedItem }[] {
    const rows = this.db
      .prepare(
        `SELECT i.*, (SELECT group_concat(niche) FROM item_niches n WHERE n.item_id = i.id) AS niches,
           s.item_id AS s_item_id, s.collection_id, s.status, s.job, s.format AS sformat, s.hook, s.why, s.note, s.saved_at, s.updated_at
         FROM saved s JOIN items i ON i.id = s.item_id ${collectionId ? 'WHERE s.collection_id = ?' : ''} ORDER BY s.saved_at DESC`
      )
      .all(...(collectionId ? [collectionId] : [])) as Row[]
    return rows.map((r) => ({ item: this.rowToItem(r), saved: this.rowToSaved(r) }))
  }

  // ---------- sources ----------

  source(platform: TrendPlatform): Omit<SourceStatus, 'enabled' | 'sweep'> & { itemsDay?: string; sweepLastAt?: number } {
    const r = (this.stmt('SELECT * FROM sources WHERE platform = ?').get(platform) as Row | undefined) ?? {}
    return {
      platform,
      lastFetchAt: numOrU(r.last_fetch_at),
      lastOkAt: numOrU(r.last_ok_at),
      pausedUntil: numOrU(r.paused_until),
      lastError: strOrU(r.last_error),
      itemsToday: Number(r.items_today ?? 0),
      itemsDay: strOrU(r.items_day),
      sweepLastAt: numOrU(r.sweep_last_at)
    }
  }

  updateSource(
    platform: TrendPlatform,
    patch: { lastFetchAt?: number; lastOkAt?: number; pausedUntil?: number | null; lastError?: string | null; sweepLastAt?: number }
  ): void {
    this.stmt(
      `INSERT INTO sources(platform) VALUES(?) ON CONFLICT(platform) DO NOTHING`
    ).run(platform)
    if (patch.lastFetchAt !== undefined) this.stmt('UPDATE sources SET last_fetch_at = ? WHERE platform = ?').run(patch.lastFetchAt, platform)
    if (patch.lastOkAt !== undefined) this.stmt('UPDATE sources SET last_ok_at = ? WHERE platform = ?').run(patch.lastOkAt, platform)
    if (patch.pausedUntil !== undefined) this.stmt('UPDATE sources SET paused_until = ? WHERE platform = ?').run(patch.pausedUntil, platform)
    if (patch.lastError !== undefined) this.stmt('UPDATE sources SET last_error = ? WHERE platform = ?').run(patch.lastError, platform)
    if (patch.sweepLastAt !== undefined) this.stmt('UPDATE sources SET sweep_last_at = ? WHERE platform = ?').run(patch.sweepLastAt, platform)
  }

  /** Count items added or refreshed today (local date) for the status line. */
  bumpItemsToday(platform: TrendPlatform, n: number, day: string): void {
    const cur = this.source(platform)
    const base = cur.itemsDay === day ? cur.itemsToday : 0
    this.stmt('UPDATE sources SET items_today = ?, items_day = ? WHERE platform = ?').run(base + n, day, platform)
  }

  // ---------- upkeep ----------

  /**
   * Thin old readings: after 48 h keep one a day, after 180 d one a week; items nobody saved and
   * nothing has seen for 120 days go, with their readings.
   */
  compact(now = Date.now()): { snapshots: number; items: number } {
    return this.tx(() => {
      const day = 86_400_000
      const a = this.db
        .prepare(
          `DELETE FROM snapshots WHERE (item_id, taken_at) IN (
             SELECT item_id, taken_at FROM (
               SELECT item_id, taken_at, ROW_NUMBER() OVER (PARTITION BY item_id, (taken_at / ${day}) ORDER BY taken_at DESC) AS rn
               FROM snapshots WHERE taken_at < ? AND taken_at >= ?
             ) WHERE rn > 1)`
        )
        .run(now - 2 * day, now - 180 * day)
      const b = this.db
        .prepare(
          `DELETE FROM snapshots WHERE (item_id, taken_at) IN (
             SELECT item_id, taken_at FROM (
               SELECT item_id, taken_at, ROW_NUMBER() OVER (PARTITION BY item_id, (taken_at / ${7 * day}) ORDER BY taken_at DESC) AS rn
               FROM snapshots WHERE taken_at < ?
             ) WHERE rn > 1)`
        )
        .run(now - 180 * day)
      const stale = this.db
        .prepare(`SELECT i.id FROM items i LEFT JOIN saved s ON s.item_id = i.id WHERE s.item_id IS NULL AND i.last_seen_at < ?`)
        .all(now - 120 * day) as Row[]
      const del = this.stmt('DELETE FROM items WHERE id = ?')
      const delN = this.stmt('DELETE FROM item_niches WHERE item_id = ?')
      const delS = this.stmt('DELETE FROM snapshots WHERE item_id = ?')
      for (const r of stale) {
        del.run(String(r.id))
        delN.run(String(r.id))
        delS.run(String(r.id))
      }
      this.setMeta('compacted_at', String(now))
      return { snapshots: Number(a.changes) + Number(b.changes), items: stale.length }
    })
  }

  /** Forget everything except collections (the swipe file keeps its items). */
  clearUnsaved(): void {
    this.tx(() => {
      this.db.exec(`DELETE FROM snapshots WHERE item_id NOT IN (SELECT item_id FROM saved)`)
      this.db.exec(`DELETE FROM item_niches WHERE item_id NOT IN (SELECT item_id FROM saved)`)
      this.db.exec(`DELETE FROM items WHERE id NOT IN (SELECT item_id FROM saved)`)
      this.db.exec(`UPDATE sources SET items_today = 0, last_error = NULL`)
    })
  }

  close(): void {
    try {
      this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    } catch {
      /* read-only or busy; the WAL is replayed next open */
    }
    this.db.close()
  }
}
