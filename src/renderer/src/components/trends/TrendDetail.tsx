import type { JSX } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Bookmark, Compass, Download, Plus, ScrollText, Trash2, X } from 'lucide-react'
import { Button, Chip, Glass, Segmented, Select } from '../ui'
import { Sparkline } from './Sparkline'
import { NICHE_OPTIONS, PLATFORM_LABEL, STATUS_LABEL, TAGS, outlierTone, thumbSources, verticalThumb } from './shared'
import { fmtAgo, fmtCompact, fmtDuration, fmtMultiplier, fmtPct } from '../../lib/format'
import type { Collection, RankedItem, SavePatch, SavedStatus, Snapshot } from '@shared/types'

const NEW_COLLECTION = '__new__'

/** One free-text tag with suggestion chips; commits on blur or Enter. */
function TagField({ label, value, suggestions, onCommit }: { label: string; value?: string; suggestions: string[]; onCommit: (v: string) => void }): JSX.Element {
  const [text, setText] = useState(value ?? '')
  useEffect(() => setText(value ?? ''), [value])
  const commit = (v: string): void => {
    setText(v)
    if (v !== (value ?? '')) onCommit(v)
  }
  return (
    <div className="tagrow">
      <label className="tagrow__label">{label}</label>
      <input
        className="input input--sm"
        value={text}
        placeholder="free text"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => commit(text.trim())}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
      />
      <div className="tagrow__chips">
        {suggestions.map((s) => (
          <button key={s} type="button" className={`chip tagrow__chip${text === s ? ' is-on' : ''}`} onClick={() => commit(s)}>
            {s}
          </button>
        ))}
      </div>
    </div>
  )
}

function Textarea({ label, value, placeholder, onCommit }: { label: string; value?: string; placeholder: string; onCommit: (v: string) => void }): JSX.Element {
  const [text, setText] = useState(value ?? '')
  useEffect(() => setText(value ?? ''), [value])
  return (
    <div className="tagrow">
      <label className="tagrow__label">{label}</label>
      <textarea
        className="input input--sm trends__ta sel"
        rows={3}
        value={text}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== (value ?? '') && onCommit(text.trim())}
      />
    </div>
  )
}

export function TrendDetail({
  item,
  snapshots,
  collections,
  onClose,
  onSave,
  onUnsave,
  onNewCollection,
  onOpen,
  onDownload,
  onTranscribe
}: {
  item: RankedItem
  snapshots: Snapshot[]
  collections: Collection[]
  onClose: () => void
  onSave: (id: string, patch: SavePatch) => void
  onUnsave: (id: string) => void
  onNewCollection: (name: string) => Promise<Collection | null>
  onOpen: (item: RankedItem) => void
  onDownload: (item: RankedItem) => void
  onTranscribe: (item: RankedItem) => void
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const vertical = verticalThumb(item.platform, item.platformId, item.format)
  const sources = thumbSources(item)
  const [failed, setFailed] = useState(0)
  useEffect(() => setFailed(0), [item.id, vertical, item.thumb])
  const src: string | undefined = sources[failed]
  const [naming, setNaming] = useState(false)
  const [newName, setNewName] = useState('')

  // The panel eases in when it opens or switches to another video.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    el.style.transformOrigin = '50% 0%'
    el.animate(
      [
        { opacity: 0, transform: 'translateY(16px) scaleY(0.96)', offset: 0, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        { opacity: 1, transform: 'translateY(-2px) scaleY(1.01)', offset: 0.7, easing: 'ease-out' },
        { opacity: 1, transform: 'none', offset: 1 }
      ],
      { duration: 460, fill: 'backwards' }
    )
  }, [item.id])

  const m = item.metrics
  const views = snapshots.filter((s) => typeof s.views === 'number').map((s) => s.views as number)
  const title = item.title?.trim() || item.caption?.trim().split('\n')[0] || PLATFORM_LABEL[item.platform]
  const saved = item.saved
  const niches = item.niches.map((n) => NICHE_OPTIONS.find((o) => o.value === n)?.label ?? n)

  const createCollection = async (): Promise<void> => {
    const c = await onNewCollection(newName)
    setNaming(false)
    setNewName('')
    if (c) onSave(item.id, { collectionId: c.id })
  }

  return (
    <Glass ref={ref} className="tdetail">
      <button type="button" className="tdetail__close" title="Close" onClick={onClose}>
        <X size={16} />
      </button>
      <div className={`tdetail__thumb${vertical && src === vertical ? ' tdetail__thumb--tall' : ''}`}>
        {src && <img src={src} alt="" draggable={false} onError={() => setFailed((n) => n + 1)} />}
      </div>
      <h3 className="tdetail__title sel">{title}</h3>
      <p className="tdetail__sub">
        {item.authorName ?? PLATFORM_LABEL[item.platform]}
        {item.publishedAt ? ` · ${fmtAgo(item.publishedAt)}` : ''}
        {item.duration ? ` · ${fmtDuration(item.duration)}` : ''}
      </p>
      <div className="tdetail__chips">
        <Chip tone="accent">{PLATFORM_LABEL[item.platform]}</Chip>
        {item.format === 'short' && <Chip>Short</Chip>}
        {niches.map((n) => (
          <Chip key={n}>{n}</Chip>
        ))}
        {item.outlier !== undefined && (
          <Chip tone={outlierTone(item.outlier)} title={`Views over the channel's median of ${fmtCompact(item.baselineViews)} across ${item.baselineCount} recent posts`}>
            {fmtMultiplier(item.outlier)} usual
          </Chip>
        )}
      </div>

      <div className="tdetail__metrics mono">
        <span className="tdetail__k">Views</span>
        <span className="tdetail__v">{fmtCompact(m.views)}</span>
        <span className="tdetail__k">Likes</span>
        <span className="tdetail__v">{fmtCompact(m.likes)}</span>
        <span className="tdetail__k">Comments</span>
        <span className="tdetail__v">{fmtCompact(m.comments)}</span>
        {m.shares !== undefined && (
          <>
            <span className="tdetail__k">Shares</span>
            <span className="tdetail__v">{fmtCompact(m.shares)}</span>
          </>
        )}
        <span className="tdetail__k">Engagement</span>
        <span className="tdetail__v">{fmtPct(item.engagement)}</span>
        {item.shareRate !== undefined && (
          <>
            <span className="tdetail__k">Share rate</span>
            <span className="tdetail__v">{fmtPct(item.shareRate)}</span>
          </>
        )}
        <span className="tdetail__k">Views / hour</span>
        <span className="tdetail__v">{item.velocity === undefined ? '—' : fmtCompact(Math.round(item.velocity))}</span>
        <span className="tdetail__k">Baseline</span>
        <span className="tdetail__v" title="Median views of the account's recent posts">
          {item.baselineViews ? `${fmtCompact(item.baselineViews)} · ${item.baselineCount} posts` : '—'}
        </span>
      </div>
      {views.length >= 2 ? (
        <div className="tdetail__spark">
          <Sparkline points={views} height={44} />
          <span className="muted t-caption">
            {fmtCompact(views[0])} → {fmtCompact(views[views.length - 1])} over {snapshots.length} readings
          </span>
        </div>
      ) : (
        <p className="muted t-caption">Growth appears here after the next refresh.</p>
      )}

      {item.caption && item.caption !== item.title && <p className="tdetail__caption sel">{item.caption}</p>}

      <div className="tdetail__actions">
        <Button size="sm" onClick={() => onOpen(item)} title="Open in the Browser tab">
          <Compass size={14} /> Open
        </Button>
        <Button size="sm" onClick={() => onDownload(item)} title="Download with the default quality">
          <Download size={14} /> Download
        </Button>
        <Button size="sm" onClick={() => onTranscribe(item)} title="Download, then transcribe offline with whisper.cpp">
          <ScrollText size={14} /> Transcribe
        </Button>
      </div>

      <div className="saveform">
        {!saved ? (
          <Button variant="primary" onClick={() => onSave(item.id, {})}>
            <Bookmark size={15} /> Save to swipe file
          </Button>
        ) : (
          <>
            <div className="saveform__head">
              <span className="t-label">In your swipe file</span>
              <Button size="sm" variant="ghost" danger title="Remove from the swipe file" onClick={() => onUnsave(item.id)}>
                <Trash2 size={14} />
              </Button>
            </div>
            <div className="tagrow">
              <label className="tagrow__label">Collection</label>
              <div className="row">
                {naming ? (
                  <>
                    <input
                      className="input input--sm"
                      autoFocus
                      placeholder="Collection name"
                      value={newName}
                      onChange={(e) => setNewName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newName.trim()) void createCollection()
                        if (e.key === 'Escape') setNaming(false)
                      }}
                    />
                    <Button size="sm" variant="primary" disabled={!newName.trim()} onClick={() => void createCollection()}>
                      Add
                    </Button>
                  </>
                ) : (
                  <Select<string>
                    value={saved.collectionId}
                    minWidth={180}
                    onChange={(v) => (v === NEW_COLLECTION ? setNaming(true) : onSave(item.id, { collectionId: v }))}
                    options={[...collections.map((c) => ({ value: c.id, label: c.name })), { value: NEW_COLLECTION, label: '+ New collection…' }]}
                  />
                )}
              </div>
            </div>
            <div className="tagrow">
              <label className="tagrow__label">Status</label>
              <Segmented<SavedStatus>
                small
                value={saved.status}
                onChange={(status) => onSave(item.id, { status })}
                options={(Object.keys(STATUS_LABEL) as SavedStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))}
              />
            </div>
            <TagField label="Job" value={saved.job} suggestions={TAGS.job} onCommit={(job) => onSave(item.id, { job })} />
            <TagField label="Format" value={saved.format} suggestions={TAGS.format} onCommit={(format) => onSave(item.id, { format })} />
            <TagField label="Hook" value={saved.hook} suggestions={TAGS.hook} onCommit={(hook) => onSave(item.id, { hook })} />
            <Textarea label="Why it works" value={saved.why} placeholder="The one thing to steal from this video" onCommit={(why) => onSave(item.id, { why })} />
            <Textarea label="Notes" value={saved.note} placeholder="Shot list, script beats, what to change for your product…" onCommit={(note) => onSave(item.id, { note })} />
          </>
        )}
      </div>
      {!saved && (
        <p className="muted t-caption saveform__hint">
          <Plus size={11} /> Saved videos get tags for job, format and hook, a "why it works" note and a status you update after you ship.
        </p>
      )}
    </Glass>
  )
}
