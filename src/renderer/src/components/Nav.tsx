import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Compass, Download, ListVideo, Radio, ScrollText, Settings, TrendingUp, Wand2 } from 'lucide-react'
import { Glass } from './ui'
import { useDrop } from '../lib/useDrop'
import { useApp, type Tab } from '../store'

const items: { id: Tab; label: string; icon: JSX.Element }[] = [
  { id: 'download', label: 'Download', icon: <Download size={18} /> },
  { id: 'browser', label: 'Browser', icon: <Compass size={18} /> },
  { id: 'trends', label: 'Trends', icon: <TrendingUp size={18} /> },
  { id: 'convert', label: 'Convert', icon: <Wand2 size={18} /> },
  { id: 'transcribe', label: 'Transcribe', icon: <ScrollText size={18} /> },
  { id: 'queue', label: 'Queue', icon: <ListVideo size={18} /> },
  { id: 'capture', label: 'Captures', icon: <Radio size={18} /> },
  { id: 'settings', label: 'Settings', icon: <Settings size={18} /> }
]

/** Windows at least this wide open the rail on their own (navMode 'auto') */
export const RAIL_AUTO_MIN_WIDTH = 1200

/**
 * The left rail: a glass column of tabs whose red drop travels vertically. Collapsed it shows
 * icons only (labels as tooltips); open it shows icon and label. 'auto' follows the window
 * width; the chevron at the bottom pins it open or closed in Settings.
 */
export function Nav({ tab, onChange, badges }: { tab: Tab; onChange: (t: Tab) => void; badges: Partial<Record<Tab, number>> }): JSX.Element {
  const { settings, updateSettings } = useApp()
  const dropRef = useDrop(tab, 'y')
  const [wide, setWide] = useState(() => window.matchMedia(`(min-width: ${RAIL_AUTO_MIN_WIDTH}px)`).matches)
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${RAIL_AUTO_MIN_WIDTH}px)`)
    const apply = (): void => setWide(mq.matches)
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [])
  const open = settings.navMode === 'open' || (settings.navMode === 'auto' && wide)

  return (
    <Glass liquid className={`rail${open ? ' rail--open' : ''}`} data-open={open} aria-label="Sections">
      <div ref={dropRef} className="drop" aria-hidden="true" />
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          data-key={it.id}
          className={`rail__item${tab === it.id ? ' is-active' : ''}`}
          title={open ? undefined : it.label}
          aria-current={tab === it.id ? 'page' : undefined}
          onClick={() => onChange(it.id)}
        >
          <span className="rail__icon">{it.icon}</span>
          <span className="rail__label">{it.label}</span>
          {badges[it.id] ? <span className="rail__badge">{badges[it.id]}</span> : null}
        </button>
      ))}
      <button
        type="button"
        className="rail__item rail__toggle"
        title={open ? 'Collapse the sidebar' : 'Expand the sidebar'}
        aria-expanded={open}
        onClick={() => void updateSettings({ navMode: open ? 'closed' : 'open' })}
      >
        <span className="rail__icon">{open ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}</span>
        <span className="rail__label">Collapse</span>
      </button>
    </Glass>
  )
}
