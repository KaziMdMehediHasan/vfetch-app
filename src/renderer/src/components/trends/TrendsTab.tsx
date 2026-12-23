import type { JSX } from 'react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Bookmark, FileDown, KeyRound, Plus, RefreshCw, Trash2, TrendingUp } from 'lucide-react'
import { Button, Empty, Glass, Segmented, Select, Spinner, Toggle } from '../ui'
import { TrendCard } from './TrendCard'
import { TrendDetail } from './TrendDetail'
import { DEFAULT_QUERY, NICHE_OPTIONS, PLATFORMS, PLATFORM_LABEL, PLATFORM_MARK, SORT_OPTIONS, STATUS_LABEL, WINDOW_OPTIONS, loadQuery, storeQuery } from './shared'
import { useFlip } from '../../lib/useFlip'
import { fmtAgo } from '../../lib/format'
import { useApp } from '../../store'
import type { Collection, Niche, RankedItem, SavePatch, SavedStatus, Snapshot, TrendPlatform, TrendsQuery, TrendsStatus } from '@shared/types'

const LEAVE_MS = 180

const CAPTURE_PLATFORMS: TrendPlatform[] = ['tiktok', 'instagram', 'facebook', 'x']

/** Platform dots and one line per source: when it last fetched, what it added today, what went wrong. */
function SourceLine({ status, onSettings, onRefresh }: { status: TrendsStatus | null; onSettings: () => void; onRefresh: () => void }): JSX.Element {
  if (!status) return <Glass flat className="trends__status" />
  const yt = status.sources.find((s) => s.platform === 'youtube')
  const now = Date.now()
  const captureLine = (p: TrendPlatform): JSX.Element | null => {
    const src = status.sources.find((s) => s.platform === p)
    if (!src) return null
    const tone = !src.enabled ? ' src--off' : src.lastError ? ' src--err' : src.itemsToday > 0 ? ' src--ok' : ''
    const title = src.enabled
      ? `Videos seen while browsing ${PLATFORM_LABEL[p]} in the Browser tab are captured here`
      : `Capture while browsing ${PLATFORM_LABEL[p]} is off (Settings → Trends)`
    return (
      <span key={p} className={`src${tone}`} title={title}>
        <span className="src__dot" />
        <span className="src__name">{PLATFORM_LABEL[p]}</span>
        {!src.enabled ? (
          <button type="button" className="src__link" onClick={onSettings}>
            off
          </button>
        ) : src.lastError ? (
          <span title={src.lastError}>{src.lastError}</span>
        ) : (
          <span>+{src.itemsToday} today</span>
        )}
      </span>
    )
  }
  return (
    <Glass flat className="trends__status">
      {yt && (
        <span className={`src${yt.lastError ? ' src--err' : yt.enabled && yt.lastOkAt ? ' src--ok' : ''}`}>
          <span className="src__dot" />
          <span className="src__name">YouTube</span>
          {status.refreshing ? (
            <>
              <Spinner /> <span>refreshing the charts and tracked channels…</span>
            </>
          ) : !yt.enabled ? (
            <>
              <span>needs an API key</span>
              <button type="button" className="src__link" onClick={onSettings}>
                Open Settings
              </button>
            </>
          ) : yt.pausedUntil ? (
            <span>paused until {new Date(yt.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          ) : yt.lastError ? (
            <span title={yt.lastError}>{yt.lastError}</span>
          ) : yt.lastOkAt ? (
            <span>
              updated {fmtAgo(yt.lastOkAt, now)} · +{yt.itemsToday} today · {status.quota.used.toLocaleString()} / {status.quota.limit.toLocaleString()} units
            </span>
          ) : (
            <>
              <span>not fetched yet</span>
              <button type="button" className="src__link" onClick={onRefresh}>
                Refresh now
              </button>
            </>
          )}
        </span>
      )}
      {CAPTURE_PLATFORMS.map(captureLine)}
      <span className="src__count muted">
        {status.itemCount.toLocaleString()} videos · {status.savedCount} saved
      </span>
    </Glass>
  )
}

export function TrendsTab({ active }: { active: boolean }): JSX.Element {
  const { settings, toast, goTo, openInBrowser } = useApp()
  const [query, setQuery] = useState<TrendsQuery>(loadQuery)
  const [items, setItems] = useState<RankedItem[]>([])
  const [leaving, setLeaving] = useState<RankedItem[]>([])
  const [loading, setLoading] = useState(false)
  const [status, setStatus] = useState<TrendsStatus | null>(null)
  const [collections, setCollections] = useState<Collection[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<{ item: RankedItem; snapshots: Snapshot[] } | null>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const shownRef = useRef<RankedItem[]>([])
  const queryRef = useRef(query)
  queryRef.current = query
  const hasKey = !!settings.trendsYoutubeKey.trim()

  const patchQuery = useCallback((p: Partial<TrendsQuery>) => setQuery((q) => ({ ...q, ...p })), [])
  useEffect(() => storeQuery(query), [query])

  const refreshCollections = useCallback(async () => setCollections(await window.api.trendsCollections()), [])

  // Run the query (debounced): items that drop out fade for a beat, then the rest slide into place.
  const run = useCallback(async (q: TrendsQuery) => {
    setLoading(true)
    const next = await window.api.trendsQuery(q)
    if (queryRef.current !== q) return
    const ids = new Set(next.map((i) => i.id))
    const gone = shownRef.current.filter((i) => !ids.has(i.id))
    if (gone.length && shownRef.current.length) {
      setLeaving(gone)
      await new Promise((r) => setTimeout(r, LEAVE_MS))
      if (queryRef.current !== q) return
      setLeaving([])
    }
    shownRef.current = next
    setItems(next)
    setLoading(false)
  }, [])

  useEffect(() => {
    const t = setTimeout(() => void run(query), 120)
    return () => clearTimeout(t)
  }, [query, run])

  useEffect(() => {
    void window.api.trendsStatus().then(setStatus)
    void refreshCollections()
    let last = 0
    const off = window.api.onTrendsStatus((s) => {
      setStatus((prev) => {
        // New data landed: re-run the query, but not more than every few seconds.
        const changed = !prev || prev.itemCount !== s.itemCount || (prev.refreshing && !s.refreshing)
        if (changed && Date.now() - last > 5000) {
          last = Date.now()
          void run(queryRef.current)
        }
        return s
      })
    })
    return off
  }, [refreshCollections, run])

  // Coming back to the tab: fresh status and a fresh list (a refresh or capture may have landed).
  useEffect(() => {
    if (!active) return
    void window.api.trendsStatus().then(setStatus)
    void run(queryRef.current)
  }, [active, run])

  // The detail panel follows the selection and keeps up with refreshed metrics.
  useEffect(() => {
    if (!selectedId) {
      setDetail(null)
      return
    }
    let live = true
    void window.api.trendsItem(selectedId).then((d) => {
      if (!live) return
      if (d) setDetail(d)
      else setSelectedId(null)
    })
    return () => {
      live = false
    }
  }, [selectedId, items])

  const flipKeys = useMemo(() => items.map((i) => i.id).join('|'), [items])
  useFlip(gridRef, [flipKeys, leaving.length > 0, !!selectedId])

  const applySaved = (id: string, saved: RankedItem['saved']): void => {
    setItems((list) => list.map((i) => (i.id === id ? { ...i, saved } : i)))
    setDetail((d) => (d && d.item.id === id ? { ...d, item: { ...d.item, saved } } : d))
  }

  const save = useCallback(
    async (id: string, patch: SavePatch) => {
      const saved = await window.api.trendsSave(id, patch)
      if (!saved) return
      applySaved(id, saved)
      void refreshCollections()
      if (!Object.keys(patch).length) toast('Saved to your swipe file', 'ok')
    },
    [refreshCollections, toast]
  )

  const unsave = useCallback(
    async (id: string) => {
      await window.api.trendsUnsave(id)
      applySaved(id, undefined)
      void refreshCollections()
      if (queryRef.current.view === 'saved') void run(queryRef.current)
    },
    [refreshCollections, run]
  )

  const toggleSave = useCallback((item: RankedItem) => void (item.saved ? unsave(item.id) : save(item.id, {})), [save, unsave])
  const select = useCallback((id: string) => setSelectedId((cur) => (cur === id ? null : id)), [])

  const newCollection = useCallback(
    async (name: string) => {
      const c = await window.api.trendsCollectionUpsert(null, name)
      await refreshCollections()
      return c
    },
    [refreshCollections]
  )

  const download = (item: RankedItem, transcribeAfter = false): void => {
    void window.api.addJob({
      url: item.url,
      title: item.title ?? item.caption?.split('\n')[0],
      thumbnail: item.thumb,
      uploader: item.authorName,
      duration: item.duration,
      options: {
        quality: settings.defaultQuality,
        container: transcribeAfter ? 'mp4' : settings.defaultContainer,
        subtitles: settings.subtitles,
        embedThumbnail: settings.embedThumbnail,
        embedMetadata: settings.embedMetadata,
        useBuiltinCookies: item.platform !== 'youtube',
        transcribeAfter
      }
    })
    toast(transcribeAfter ? 'Queued: download, then transcribe' : 'Added to the queue', 'ok')
    goTo('queue')
  }

  const refresh = async (): Promise<void> => {
    if (!hasKey) {
      goTo('settings')
      return
    }
    setStatus(await window.api.trendsRefresh())
  }

  const exportSaved = async (): Promise<void> => {
    const p = await window.api.trendsExport(query.collectionId)
    if (p) toast('Swipe file exported', 'ok')
  }

  const clearUnsaved = async (): Promise<void> => {
    await window.api.trendsClear()
    toast('Unsaved videos cleared', 'ok')
    void run(queryRef.current)
  }

  const togglePlatform = (p: TrendPlatform): void => {
    const on = query.platforms.includes(p)
    const next = on ? query.platforms.filter((x) => x !== p) : [...query.platforms, p]
    patchQuery({ platforms: next.length ? next : [...PLATFORMS] })
  }

  const selected = detail && detail.item.id === selectedId ? detail : null
  const list = [...items, ...leaving]

  const empty = (): JSX.Element => {
    if (!hasKey)
      return (
        <Empty
          icon={<KeyRound size={28} />}
          title="Add a YouTube API key, or browse"
          sub="Trends reads YouTube's most-popular charts and your tracked channels through the free YouTube Data API (create a key in Google Cloud, no card needed, and paste it into Settings → Trends). Videos you scroll past on TikTok, Instagram, Facebook or X in the Browser tab are captured here as you browse."
          action={
            <Button variant="primary" onClick={() => goTo('settings')}>
              Open Settings
            </Button>
          }
        />
      )
    if (query.view === 'saved')
      return <Empty icon={<Bookmark size={28} />} title="Nothing saved here yet" sub="Open a video and press Save to swipe file. Tag the job, format and hook, and write down why it works." />
    if (status && !status.sources.find((s) => s.platform === 'youtube')?.lastOkAt)
      return (
        <Empty
          icon={<TrendingUp size={28} />}
          title={status.refreshing ? 'Fetching the charts…' : 'Nothing fetched yet'}
          sub="The first refresh pulls the most-popular charts for your region and the recent Shorts of every tracked channel."
          action={
            !status.refreshing ? (
              <Button variant="primary" onClick={() => void refresh()}>
                <RefreshCw size={15} /> Refresh now
              </Button>
            ) : undefined
          }
        />
      )
    return <Empty icon={<TrendingUp size={28} />} title="Nothing in this window" sub="Widen the time window, pick another niche or turn Shorts only off." />
  }

  return (
    <>
      <Glass lg className="toolbar trends__bar">
        <div className="trends__row">
          <Segmented<'trending' | 'saved'>
            value={query.view}
            onChange={(view) => {
              setSelectedId(null)
              patchQuery({ view })
            }}
            options={[
              { value: 'trending', label: 'Trending' },
              { value: 'saved', label: <>Saved{status?.savedCount ? <span className="seg__count">{status.savedCount}</span> : null}</> }
            ]}
          />
          <div className="grow" />
          {query.view === 'trending' ? (
            <>
              <Select<TrendsQuery['window']> value={query.window} minWidth={150} onChange={(window) => patchQuery({ window })} options={WINDOW_OPTIONS} />
              <Select<TrendsQuery['sort']> value={query.sort} minWidth={160} onChange={(sort) => patchQuery({ sort })} options={SORT_OPTIONS} />
              <Button size="sm" title={hasKey ? 'Fetch the charts and tracked channels now' : 'Add a YouTube API key first'} disabled={status?.refreshing} onClick={() => void refresh()}>
                {status?.refreshing ? <Spinner /> : <RefreshCw size={14} />} Refresh
              </Button>
            </>
          ) : (
            <>
              <Select<string>
                value={query.collectionId ?? 'all'}
                minWidth={170}
                onChange={(v) => patchQuery({ collectionId: v === 'all' ? undefined : v })}
                options={[{ value: 'all', label: 'All collections' }, ...collections.map((c) => ({ value: c.id, label: `${c.name} (${c.count})` }))]}
              />
              <Select<TrendsQuery['sort']> value={query.sort} minWidth={160} onChange={(sort) => patchQuery({ sort })} options={SORT_OPTIONS} />
              <Button size="sm" title="Write this collection as Markdown" onClick={() => void exportSaved()}>
                <FileDown size={14} /> Export
              </Button>
            </>
          )}
        </div>
        <div className="trends__row">
          <Segmented<Niche | 'all'> chips small value={query.niche} onChange={(niche) => patchQuery({ niche })} options={NICHE_OPTIONS} />
        </div>
        <div className="trends__row">
          <div className="seg seg--chips seg--sm trends__platforms" role="group" aria-label="Platforms">
            {PLATFORMS.map((p) => (
              <button
                key={p}
                type="button"
                className={`seg__opt${query.platforms.includes(p) ? ' is-active' : ''}`}
                title={PLATFORM_LABEL[p]}
                onClick={() => togglePlatform(p)}
              >
                {PLATFORM_MARK[p]}
              </button>
            ))}
          </div>
          <Toggle label="Shorts only" on={query.shortsOnly} onChange={(shortsOnly) => patchQuery({ shortsOnly })} />
          {query.view === 'saved' && (
            <Segmented<SavedStatus | 'all'>
              small
              value={query.status ?? 'all'}
              onChange={(v) => patchQuery({ status: v === 'all' ? undefined : v })}
              options={[{ value: 'all', label: 'Any status' }, ...(Object.keys(STATUS_LABEL) as SavedStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))]}
            />
          )}
          <div className="grow" />
          {query.view === 'trending' && items.length > 0 && (
            <Button size="sm" variant="ghost" title="Forget every unsaved video and reading" onClick={() => void clearUnsaved()}>
              <Trash2 size={14} /> Clear
            </Button>
          )}
          {query.view === 'saved' && (
            <Button
              size="sm"
              variant="ghost"
              title="Start a collection"
              onClick={() => {
                const name = window.prompt('Collection name')
                if (name?.trim()) void newCollection(name)
              }}
            >
              <Plus size={14} /> Collection
            </Button>
          )}
        </div>
      </Glass>

      <SourceLine status={status} onSettings={() => goTo('settings')} onRefresh={() => void refresh()} />

      <div className="trends__body" data-split={selected ? 'true' : 'false'}>
        {list.length === 0 ? (
          <Glass className={loading ? 'is-busy' : ''}>{empty()}</Glass>
        ) : (
          <div ref={gridRef} className="trends__grid">
            {list.map((it) => (
              <TrendCard key={it.id} item={it} selected={it.id === selectedId} leaving={leaving.includes(it)} onSelect={select} onToggleSave={toggleSave} />
            ))}
          </div>
        )}
        {selected && (
          <TrendDetail
            item={selected.item}
            snapshots={selected.snapshots}
            collections={collections}
            onClose={() => setSelectedId(null)}
            onSave={(id, patch) => void save(id, patch)}
            onUnsave={(id) => void unsave(id)}
            onNewCollection={newCollection}
            onOpen={(it) => openInBrowser(it.url)}
            onDownload={(it) => download(it)}
            onTranscribe={(it) => download(it, true)}
          />
        )}
      </div>
    </>
  )
}

export { DEFAULT_QUERY }
