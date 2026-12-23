import type { JSX } from 'react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { animateEnter } from './lib/useDrop'
import { pickEffects, readDeviceCaps } from './lib/effects'
import { Background } from './components/Background'
import { BrowserTab } from './components/BrowserTab'
import { CaptureTab } from './components/CaptureTab'
import { ConvertTab } from './components/ConvertTab'
import { TranscribeTab } from './components/TranscribeTab'
import { TrendsTab } from './components/trends/TrendsTab'
import { DownloadTab } from './components/DownloadTab'
import { Nav } from './components/Nav'
import { QueueTab } from './components/QueueTab'
import { SettingsTab } from './components/SettingsTab'
import { SetupOverlay } from './components/SetupOverlay'
import { UpdatePrompt } from './components/UpdatePrompt'
import { TitleBar } from './components/TitleBar'
import { Toasts, type ToastItem } from './components/Toasts'
import { AppContext, type Tab, type ToastKind } from './store'
import type { BinaryStatus, CapturedStream, EngineName, Job, Settings, UpdateSummary } from '@shared/types'

const TAB_ORDER: Tab[] = ['download', 'browser', 'trends', 'convert', 'transcribe', 'queue', 'capture', 'settings']

export default function App(): JSX.Element {
  const [tab, setTab] = useState<Tab>('download')
  const [settings, setSettings] = useState<Settings | null>(null)
  const [jobs, setJobs] = useState<Job[]>([])
  const [captures, setCaptures] = useState<CapturedStream[]>([])
  const [binaries, setBinaries] = useState<BinaryStatus | null>(null)
  // The weekly engine check found newer builds; the prompt installs them and restarts.
  const [updates, setUpdates] = useState<UpdateSummary | null>(null)
  const [updating, setUpdating] = useState(false)
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const toastId = useRef(0)
  const panes = useRef<Record<Tab, HTMLDivElement | null>>({
    download: null,
    browser: null,
    trends: null,
    convert: null,
    transcribe: null,
    queue: null,
    capture: null,
    settings: null
  })
  const prevTab = useRef<Tab>(tab)
  // A URL handed to the Download tab from elsewhere (the Browser tab's "Download this page").
  const [incoming, setIncoming] = useState<{ url: string; n: number; headers?: Record<string, string> } | null>(null)

  // The newly selected pane flows in from the direction of travel, matching the nav drop.
  useLayoutEffect(() => {
    if (prevTab.current === tab) return
    const dir = TAB_ORDER.indexOf(tab) > TAB_ORDER.indexOf(prevTab.current) ? 1 : -1
    prevTab.current = tab
    const pane = panes.current[tab]
    if (pane) animateEnter(pane, dir, 'y')
  }, [tab])

  // Scroll-edge fades: fade an edge only when content continues past it (see .content in the CSS).
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = contentRef.current
    if (!el) return
    let raf = 0
    const update = (): void => {
      raf = 0
      const atTop = el.scrollTop <= 2
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= 2
      el.style.setProperty('--fade-top', atTop ? '0px' : '40px')
      el.style.setProperty('--fade-bottom', atBottom ? '0px' : '56px')
    }
    const schedule = (): void => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    el.addEventListener('scroll', schedule, { passive: true })
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    // Content height changes (cards appearing, tab switches) are not resizes of the box itself.
    const mo = new MutationObserver(schedule)
    mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] })
    update()
    return () => {
      el.removeEventListener('scroll', schedule)
      ro.disconnect()
      mo.disconnect()
      if (raf) cancelAnimationFrame(raf)
    }
  }, [settings !== null])

  // Leaving the Browser tab: photograph the page first so the tab can animate back in later.
  const [snap, setSnap] = useState<string | null>(null)
  const switchTab = useCallback(
    (next: Tab) => {
      setTab((cur) => {
        if (cur === 'browser' && next !== 'browser') {
          void window.api.browserSnapshot().then((s) => {
            setSnap(s)
            setTab(next)
          })
          return cur
        }
        return next
      })
    },
    []
  )

  // macOS menu bar: ⌘1 to ⌘7 and ⌘comma pick a section.
  useEffect(() => {
    const go = (t: string | null): void => void (TAB_ORDER.includes(t as Tab) && switchTab(t as Tab))
    void window.api.openedOn().then(go)
    return window.api.onGoTo(go)
  }, [switchTab])

  useEffect(() => {
    void window.api.getSettings().then(setSettings)
    void window.api.listJobs().then(setJobs)
    void window.api.listCaptures().then(setCaptures)
    void window.api.getBinaryStatus().then(setBinaries)
    const offBin = window.api.onBinariesStatus(setBinaries)
    const offUpd = window.api.onUpdatesAvailable(setUpdates)
    const offJobs = window.api.onJobsUpdate((j) => setJobs([...j]))
    const offCap = window.api.onCapture((c) =>
      setCaptures((list) => {
        const i = list.findIndex((x) => x.id === c.id)
        if (i >= 0) {
          const n = [...list]
          n[i] = c
          return n
        }
        return [c, ...list]
      })
    )
    return () => {
      offJobs()
      offCap()
      offBin()
      offUpd()
    }
  }, [])

  // Theme
  useEffect(() => {
    if (!settings) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    // Dark is glass over Gunmetal; light is frosted white. System follows the OS.
    const apply = (): void => {
      document.documentElement.dataset.theme = settings.theme === 'system' ? (mq.matches ? 'dark' : 'light') : settings.theme
    }
    apply()
    mq.addEventListener('change', apply)
    if (settings.windowEffect !== 'none' && window.api.platform === 'win32') document.documentElement.dataset.effect = settings.windowEffect
    else delete document.documentElement.dataset.effect
    return () => mq.removeEventListener('change', apply)
  }, [settings])

  // Rendering budget: lite on small machines or by choice (see lib/effects.ts).
  useEffect(() => {
    if (!settings) return
    const apply = (): void => {
      document.documentElement.dataset.effects = pickEffects(settings.effects, readDeviceCaps())
    }
    apply()
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [settings?.effects])

  const applyUpdates = useCallback(async () => {
    if (!updates) return
    const names = (Object.keys(updates) as EngineName[]).filter((k) => updates[k].state === 'available')
    setUpdating(true)
    try {
      const r = await window.api.installUpdates(names)
      const results = Object.values(r)
      if (results.some((x) => x?.state === 'postponed')) {
        toast('Finish or cancel the running jobs first, then update from Settings → Components', 'err')
        return
      }
      const failed = (Object.keys(r) as EngineName[]).filter((k) => r[k]?.state === 'error')
      if (failed.length) {
        toast(`Could not update ${failed.join(', ')}${r[failed[0]]?.message ? `: ${r[failed[0]]?.message}` : ''}`, 'err')
        setUpdates(null)
        return
      }
      await window.api.relaunch()
    } finally {
      setUpdating(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updates])

  const toast = useCallback((message: string, kind: ToastKind = 'info') => {
    const id = ++toastId.current
    setToasts((t) => [...t, { id, message, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200)
  }, [])

  const updateSettings = useCallback(async (patch: Partial<Settings>) => {
    const next = await window.api.saveSettings(patch)
    setSettings(next)
  }, [])

  const openInBrowser = useCallback((url?: string) => {
    void window.api.browserNewTab(url)
    setTab('browser')
  }, [])

  const downloadUrl = useCallback(
    (url: string, headers?: Record<string, string>) => {
      setIncoming((p) => ({ url, n: (p?.n ?? 0) + 1, headers }))
      switchTab('download')
    },
    [switchTab]
  )

  const activeCount = useMemo(
    () => jobs.filter((j) => ['queued', 'starting', 'downloading', 'processing'].includes(j.status)).length,
    [jobs]
  )

  const ctx = useMemo(
    () => (settings ? { settings, updateSettings, toast, goTo: switchTab, openInBrowser, downloadUrl } : null),
    [settings, updateSettings, toast, switchTab, openInBrowser, downloadUrl]
  )

  return (
    <>
      <Background />
      <div className="app">
        <TitleBar />
        {ctx && (
          <AppContext.Provider value={ctx}>
            <main className="shell">
              <Nav tab={tab} onChange={switchTab} badges={{ queue: activeCount }} />
              <div ref={contentRef} className={`content${tab === 'browser' ? ' content--wide' : ''}`}>
                {/* Every tab stays mounted so an analyzed link or typed URL survives switching tabs. */}
                <div className="tabpane tabpane--fill" hidden={tab !== 'download'} ref={(el) => void (panes.current.download = el)}>
                  <DownloadTab incoming={incoming} active={tab === 'download'} />
                </div>
                <div
                  className="tabpane tabpane--fill"
                  hidden={tab !== 'browser'}
                  ref={(el) => void (panes.current.browser = el)}
                >
                  <BrowserTab active={tab === 'browser'} captureCount={captures.length} snapshot={snap} />
                </div>
                <div className="tabpane" hidden={tab !== 'trends'} ref={(el) => void (panes.current.trends = el)}>
                  <TrendsTab active={tab === 'trends'} />
                </div>
                <div className="tabpane" hidden={tab !== 'convert'} ref={(el) => void (panes.current.convert = el)}>
                  <ConvertTab active={tab === 'convert'} />
                </div>
                <div className="tabpane" hidden={tab !== 'transcribe'} ref={(el) => void (panes.current.transcribe = el)}>
                  <TranscribeTab active={tab === 'transcribe'} />
                </div>
                <div className="tabpane" hidden={tab !== 'queue'} ref={(el) => void (panes.current.queue = el)}>
                  <QueueTab jobs={jobs} />
                </div>
                <div className="tabpane" hidden={tab !== 'capture'} ref={(el) => void (panes.current.capture = el)}>
                  <CaptureTab
                    captures={captures}
                    onClear={() => {
                      void window.api.clearCaptures()
                      setCaptures([])
                    }}
                  />
                </div>
                <div className="tabpane" hidden={tab !== 'settings'} ref={(el) => void (panes.current.settings = el)}>
                  <SettingsTab binaries={binaries} onBinariesChange={setBinaries} active={tab === 'settings'} />
                </div>
              </div>
            </main>
          </AppContext.Provider>
        )}
      </div>
      <Toasts items={toasts} />
      {binaries && !binaries.ready && <SetupOverlay status={binaries} onDone={setBinaries} />}
      {updates && binaries?.ready && <UpdatePrompt summary={updates} busy={updating} onUpdate={() => void applyUpdates()} onLater={() => setUpdates(null)} />}
    </>
  )
}
