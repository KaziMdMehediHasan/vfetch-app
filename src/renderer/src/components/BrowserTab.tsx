import type { JSX } from 'react'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ArrowRight, Compass, Download, Globe, Plus, Radio, RotateCw, Search, X } from 'lucide-react'
import { Button, Glass } from './ui'
import { useApp } from '../store'
import type { BrowserState } from '@shared/types'

const EMPTY: BrowserState = { tabs: [], activeId: null, captureCount: 0 }

/**
 * The Browser tab. The page itself is a native view the main process draws over the
 * `.browser__view` box; this component owns the tab strip and address bar and keeps the
 * main process informed of where that box is.
 */
export function BrowserTab({
  active,
  captureCount,
  snapshot
}: {
  active: boolean
  captureCount: number
  /** Picture of the page taken when the tab was last left; shown while the pane animates in. */
  snapshot: string | null
}): JSX.Element {
  const { goTo, downloadUrl } = useApp()
  const [state, setState] = useState<BrowserState>(EMPTY)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [startUrl, setStartUrl] = useState('')
  const viewRef = useRef<HTMLDivElement>(null)
  const tab = state.tabs.find((t) => t.id === state.activeId) ?? null
  const hasTabs = state.tabs.length > 0

  useEffect(() => {
    void window.api.browserState().then(setState)
    return window.api.onBrowserState(setState)
  }, [])

  // Keep the address bar in sync with the page unless the user is typing in it.
  useEffect(() => {
    if (!editing) setDraft(tab?.url && tab.url !== 'about:blank' ? tab.url : '')
  }, [tab?.url, tab?.id, editing])

  // Report where the native view should sit; hide it when this tab is not showing.
  // On activation the box (showing the last snapshot) plays the pane entrance first, and the
  // live view is revealed only once that motion has settled, exactly over the picture.
  useLayoutEffect(() => {
    const el = viewRef.current
    if (!active || !el) {
      window.api.browserSetBounds({ x: 0, y: 0, width: 0, height: 0 }, false)
      return
    }
    let revealed = false
    let cancelled = false
    const send = (): void => {
      if (!revealed || cancelled) return
      const r = el.getBoundingClientRect()
      window.api.browserSetBounds(
        { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
        true
      )
    }
    const reveal = (): void => {
      revealed = true
      send()
    }
    // The pane's entrance animation is started by the parent right after this effect; wait a
    // frame so it exists, then reveal when it finishes (or at once if there is none).
    const raf = requestAnimationFrame(() => {
      const anims = el.getAnimations()
      if (!anims.length) return reveal()
      Promise.all(anims.map((a) => a.finished)).then(reveal, () => {})
    })
    // Window resizes are handled in the main process from the insets reported here; the
    // observer only needs to fire when the toolbar or layout around the view changes.
    const ro = new ResizeObserver(send)
    ro.observe(el)
    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [active, hasTabs])

  const go = (e: FormEvent): void => {
    e.preventDefault()
    const u = draft.trim()
    if (!u) return
    setEditing(false)
    void window.api.browserNavigate(tab?.id ?? null, u)
  }

  const start = (e: FormEvent): void => {
    e.preventDefault()
    void window.api.browserNewTab(startUrl.trim() || undefined)
    setStartUrl('')
  }

  const cmd = (c: 'back' | 'forward' | 'reload' | 'stop'): void => {
    void window.api.browserCmd(tab?.id ?? null, c)
  }

  const canDownload = !!tab && !!tab.url && tab.url !== 'about:blank'

  // A fragment, so the toolbar and the view box are direct children of the pane and animate in
  // with the same stagger as cards on the other tabs.
  return (
    <>
      <Glass lg className="browser__bar">
        <div className="tabstrip">
          {state.tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`btab${t.id === state.activeId ? ' is-active' : ''}${t.sleeping ? ' is-asleep' : ''}`}
              title={t.sleeping ? `${t.url} (asleep, reloads when opened)` : t.url}
              onClick={() => void window.api.browserActivate(t.id)}
            >
              {t.favicon ? <img className="btab__ico" src={t.favicon} alt="" /> : <Globe size={13} />}
              <span className="btab__title">{t.title}</span>
              <span
                className="btab__close"
                role="button"
                aria-label="Close tab"
                onClick={(e) => {
                  e.stopPropagation()
                  void window.api.browserCloseTab(t.id)
                }}
              >
                <X size={12} />
              </span>
            </button>
          ))}
          <button type="button" className="btab btab--new" title="New tab" onClick={() => void window.api.browserNewTab()}>
            <Plus size={14} />
          </button>
        </div>
        <div className="browser__nav">
          <Button size="sm" icon title="Back" disabled={!tab?.canGoBack} onClick={() => cmd('back')}>
            <ArrowLeft size={15} />
          </Button>
          <Button size="sm" icon title="Forward" disabled={!tab?.canGoForward} onClick={() => cmd('forward')}>
            <ArrowRight size={15} />
          </Button>
          <Button
            size="sm"
            icon
            title={tab?.loading ? 'Stop' : 'Reload'}
            disabled={!tab}
            onClick={() => cmd(tab?.loading ? 'stop' : 'reload')}
          >
            {tab?.loading ? <X size={15} /> : <RotateCw size={15} />}
          </Button>
          <form className="browser__url" onSubmit={go}>
            <div className="inputwrap">
              <Search size={16} />
              <input
                className="input input--icon input--sm"
                placeholder="Paste a page URL or search"
                value={draft}
                onFocus={(e) => {
                  setEditing(true)
                  e.currentTarget.select()
                }}
                onBlur={() => setEditing(false)}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
              />
            </div>
          </form>
          <Button size="sm" variant="primary" disabled={!canDownload} onClick={() => tab && downloadUrl(tab.url)}>
            <Download size={14} /> Download this page
          </Button>
          <Button size="sm" variant={captureCount > 0 ? 'default' : 'ghost'} title="Captured streams" onClick={() => goTo('capture')}>
            <Radio size={14} /> {captureCount}
          </Button>
        </div>
      </Glass>

      {hasTabs ? (
        <div
          ref={viewRef}
          className="browser__view"
          style={snapshot ? { backgroundImage: `url(${snapshot})` } : undefined}
        />
      ) : (
        <Glass className="browser__start">
          <div className="browser__start-icon">
            <Compass size={28} />
          </div>
          <div>
            <h2 className="browser__start-title">Browse inside VFetch</h2>
            <p className="hero__sub" style={{ margin: 0 }}>
              Open any site here instead of a heavy browser. Log in if you need to, play a video, then press
              <b> Download this page</b> or pick a captured stream.
            </p>
          </div>
          <form className="urlrow browser__start-row" onSubmit={start}>
            <div className="inputwrap">
              <Globe size={18} />
              <input
                className="input input--icon"
                placeholder="Paste a URL or type a search"
                value={startUrl}
                onChange={(e) => setStartUrl(e.target.value)}
                spellCheck={false}
                autoFocus
              />
            </div>
            <Button type="submit" variant="primary" size="lg">
              <Compass size={18} /> Open
            </Button>
          </form>
        </Glass>
      )}
    </>
  )
}
