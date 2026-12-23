import type { JSX } from 'react'
import { memo, useState } from 'react'
import { Bookmark, BookmarkCheck, Play } from 'lucide-react'
import { Chip, Glass } from '../ui'
import { Sparkline } from './Sparkline'
import { PLATFORM_LABEL, PLATFORM_MARK, outlierTone, thumbSources, verticalThumb } from './shared'
import { fmtAgo, fmtCompact, fmtDuration, fmtMultiplier, fmtPct } from '../../lib/format'
import type { RankedItem } from '@shared/types'

function TrendCardInner({
  item,
  selected,
  leaving,
  onSelect,
  onToggleSave
}: {
  item: RankedItem
  selected: boolean
  leaving?: boolean
  onSelect: (id: string) => void
  onToggleSave: (item: RankedItem) => void
}): JSX.Element {
  // Shorts get their 9:16 frame when the platform has one; otherwise the 16:9 thumbnail in a wide card.
  const vertical = verticalThumb(item.platform, item.platformId, item.format)
  const sources = thumbSources(item)
  const [failed, setFailed] = useState(0)
  const src: string | undefined = sources[failed]
  // Landscape frames still sit in the 9:16 box (centre-cropped, like a Shorts shelf) so rows stay level.
  const wide = !vertical || src !== vertical
  const title = item.title?.trim() || item.caption?.trim().split('\n')[0] || PLATFORM_LABEL[item.platform]
  const views = item.metrics.views

  return (
    <Glass
      lg
      data-key={item.id}
      className={`tcard${wide ? ' tcard--wide' : ''}${selected ? ' is-selected' : ''}${leaving ? ' is-leaving' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => onSelect(item.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onSelect(item.id)
        }
      }}
    >
      <div className="tcard__thumb">
        {src ? (
          <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed((n) => n + 1)} />
        ) : (
          <Play size={22} />
        )}
        <span className="tcard__pf chip">{PLATFORM_MARK[item.platform]}</span>
        {item.outlier !== undefined && item.outlier >= 2 && (
          <Chip tone={outlierTone(item.outlier)} className="tcard__out" title={`${fmtMultiplier(item.outlier)} the channel's usual views`}>
            {fmtMultiplier(item.outlier)}
          </Chip>
        )}
        {item.duration ? <span className="tcard__dur chip chip--solid">{fmtDuration(item.duration)}</span> : null}
      </div>
      <div className="tcard__body">
        <p className="tcard__title" title={title}>
          {title}
        </p>
        <p className="tcard__author">
          {item.authorName ?? PLATFORM_LABEL[item.platform]}
          {item.publishedAt ? <span className="muted"> · {fmtAgo(item.publishedAt)}</span> : null}
        </p>
        <div className="tcard__meta mono">
          <span title="Views">{fmtCompact(views)}</span>
          {item.engagement !== undefined && <span title="Engagement: likes, comments, shares and saves over views">{fmtPct(item.engagement)}</span>}
          {item.velocity !== undefined && views !== undefined && views > 0 && <span title="Views per hour">{fmtCompact(Math.round(item.velocity))}/h</span>}
        </div>
        {item.spark && item.spark.length >= 2 && <Sparkline points={item.spark} height={22} className="tcard__spark" />}
        <button
          type="button"
          className={`tcard__save${item.saved ? ' is-on' : ''}`}
          title={item.saved ? 'In your swipe file' : 'Save to swipe file'}
          onClick={(e) => {
            e.stopPropagation()
            onToggleSave(item)
          }}
        >
          {item.saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
        </button>
      </div>
    </Glass>
  )
}

const same = (a: RankedItem, b: RankedItem): boolean =>
  a.id === b.id &&
  a.metrics.views === b.metrics.views &&
  a.metrics.likes === b.metrics.likes &&
  a.outlier === b.outlier &&
  a.velocity === b.velocity &&
  a.saved?.status === b.saved?.status &&
  a.saved?.updatedAt === b.saved?.updatedAt &&
  a.thumb === b.thumb &&
  a.title === b.title &&
  (a.spark?.length ?? 0) === (b.spark?.length ?? 0) &&
  (a.spark?.at(-1) ?? 0) === (b.spark?.at(-1) ?? 0)

export const TrendCard = memo(
  TrendCardInner,
  (p, n) => same(p.item, n.item) && p.selected === n.selected && p.leaving === n.leaving && p.onSelect === n.onSelect && p.onToggleSave === n.onToggleSave
)
