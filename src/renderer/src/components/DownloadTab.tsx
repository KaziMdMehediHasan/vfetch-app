import type { JSX } from 'react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AlertCircle, ClipboardPaste, Film, Globe, Link2, ListVideo, Scissors, Search, X } from 'lucide-react'
import { ClipEditor, type ClipRange } from './ClipEditor'
import { Logo } from './TitleBar'
import { Button, Checkbox, Chip, Glass, Segmented, Spinner, Toggle } from './ui'
import { useApp } from '../store'
import { estimateSize } from '../lib/estimate'
import { fmtBytes, fmtClock, fmtDuration, hostOf, isUrl } from '../lib/format'
import type { Container, DownloadOptions, MediaInfo, Quality } from '@shared/types'


const QUALITIES: { value: Quality; label: string; h: number }[] = [
  { value: 'best', label: 'Best', h: Infinity },
  { value: '2160', label: '4K', h: 2160 },
  { value: '1440', label: '1440p', h: 1440 },
  { value: '1080', label: '1080p', h: 1080 },
  { value: '720', label: '720p', h: 720 },
  { value: '480', label: '480p', h: 480 },
  { value: '360', label: '360p', h: 360 }
]

export function DownloadTab({
  incoming,
  active
}: {
  incoming: { url: string; n: number; headers?: Record<string, string> } | null
  /** Whether this tab is the one showing; Ctrl+V anywhere only applies then. */
  active: boolean
}): JSX.Element {
  const { settings, toast, goTo, openInBrowser } = useApp()
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(false)
  const [info, setInfo] = useState<MediaInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Request headers (Referer etc.) that came with a hand-off from the Browser tab; sent with the download too.
  const [extraHeaders, setExtraHeaders] = useState<Record<string, string> | undefined>(undefined)
  // For links that belong to a playlist: analyze the whole list or just the one video.
  const [scope, setScope] = useState<'playlist' | 'video'>('playlist')
  // Save playlist entries into a folder named after the playlist, numbered in order.
  const [folder, setFolder] = useState(true)
  // Clip mode: save only chosen time ranges, one file per range.
  const [clipping, setClipping] = useState(false)
  const [clips, setClips] = useState<ClipRange[]>([])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [opts, setOpts] = useState<DownloadOptions>(() => ({
    quality: settings.defaultQuality,
    container: settings.defaultContainer,
    subtitles: settings.subtitles,
    embedThumbnail: settings.embedThumbnail,
    embedMetadata: settings.embedMetadata
  }))

  useEffect(() => {
    setOpts((o) => ({
      ...o,
      quality: settings.defaultQuality,
      container: settings.defaultContainer,
      subtitles: settings.subtitles,
      embedThumbnail: settings.embedThumbnail,
      embedMetadata: settings.embedMetadata
    }))
  }, [settings])

  const analyze = async (target = url, headers = extraHeaders, only: 'playlist' | 'video' = scope): Promise<void> => {
    const t = target.trim()
    if (!t) return
    setLoading(true)
    setError(null)
    setInfo(null)
    try {
      const res = await window.api.fetchInfo(t, { ...(headers ? { headers } : {}), noPlaylist: only === 'video' })
      setInfo(res)
      if (res.entries) setSelected(new Set(res.entries.map((e) => e.id)))
      setClipping(false)
      setClips(res.duration ? [{ start: 0, end: Math.min(30, res.duration) }] : [])
    } catch (e) {
      setError((e as Error).message.replace(/^Error invoking remote method '[^']+': Error: /, ''))
    } finally {
      setLoading(false)
    }
  }

  // A URL handed over from the Browser tab: show it and analyze immediately.
  useEffect(() => {
    if (!incoming) return
    setUrl(incoming.url)
    setExtraHeaders(incoming.headers)
    void analyze(incoming.url, incoming.headers)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming?.n])

  const takeText = (text: string): void => {
    const t = text.trim()
    if (!t) return
    setUrl(t)
    setExtraHeaders(undefined)
    if (isUrl(t)) void analyze(t, undefined)
  }

  const paste = async (): Promise<void> => {
    const text = (await window.api.readClipboard()).trim()
    if (!text) return toast('Clipboard is empty', 'info')
    takeText(text)
  }

  // Ctrl+V anywhere on this tab: the link is read before it reaches the field.
  useEffect(() => {
    if (!active) return
    const onPaste = (e: ClipboardEvent): void => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return
      const text = e.clipboardData?.getData('text') ?? ''
      if (isUrl(text.trim())) {
        e.preventDefault()
        takeText(text)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, scope, extraHeaders])

  const submit = (e: FormEvent): void => {
    e.preventDefault()
    // Hand-off headers only apply to the URL they came with.
    void analyze(url, url.trim() === incoming?.url ? extraHeaders : undefined)
  }

  const chooseDir = async (): Promise<void> => {
    const dir = await window.api.chooseDirectory()
    if (dir) setOpts({ ...opts, outputDir: dir })
  }

  const audio = opts.container === 'mp3' || opts.container === 'm4a'
  // A YouTube watch link that also names a playlist can be taken either way.
  const hasList = /[?&]list=/.test(url) && /[?&]v=/.test(url)

  const qualityOptions = useMemo(() => {
    const max = info?.heights[0] ?? Infinity
    return QUALITIES.map((q) => ({
      value: q.value,
      label: q.label,
      disabled: audio || (q.h !== Infinity && info ? q.h > max * 1.05 : false)
    }))
  }, [info, audio])

  const canClip = !!info && info.type === 'video' && !!info.duration && !info.isLive
  const clipSeconds = clips.reduce((s, c) => s + (c.end - c.start), 0)
  const estimate = useMemo(() => {
    if (!info || info.type !== 'video') return undefined
    const full = estimateSize(info.formats, opts.quality, opts.container)
    if (full === undefined) return undefined
    // Clips scale roughly with their share of the running time.
    return clipping && info.duration ? Math.round(full * Math.min(1, clipSeconds / info.duration)) : full
  }, [info, opts.quality, opts.container, clipping, clipSeconds])

  const download = async (): Promise<void> => {
    if (!info) return
    if (info.type === 'playlist' && info.entries) {
      const picks = info.entries.filter((e) => selected.has(e.id))
      if (!picks.length) return toast('Select at least one video', 'info')
      await window.api.addJobs(
        picks.map((e) => ({
          url: e.url,
          title: e.title,
          thumbnail: e.thumbnail,
          duration: e.duration,
          uploader: e.uploader,
          options: {
            ...opts,
            // Media found on an ordinary page by the generic extractor may be hotlink-protected.
            headers: info.extractor === 'Generic' ? { Referer: info.webpageUrl || info.url, ...extraHeaders } : extraHeaders,
            playlist: folder
              ? { title: info.title, index: info.entries!.indexOf(e) + 1, count: info.entries!.length }
              : undefined
          }
        }))
      )
      toast(`${picks.length} video${picks.length > 1 ? 's' : ''} added to queue`, 'ok')
    } else if (clipping && clips.length) {
      await window.api.addJobs(
        clips.map((c) => ({
          url: info.webpageUrl || info.url,
          title: info.title,
          thumbnail: info.thumbnail,
          duration: c.end - c.start,
          uploader: info.uploader,
          options: { ...opts, headers: extraHeaders, clip: c }
        }))
      )
      toast(clips.length === 1 ? 'Clip added to queue' : `${clips.length} clips added to queue`, 'ok')
    } else {
      await window.api.addJob({
        url: info.webpageUrl || info.url,
        title: info.title,
        thumbnail: info.thumbnail,
        duration: info.duration,
        uploader: info.uploader,
        options: { ...opts, headers: extraHeaders }
      })
      toast('Added to queue', 'ok')
    }
    goTo('queue')
  }

  const toggleEntry = (id: string): void =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  const saveTo = opts.outputDir || settings.outputDir

  // ----- motion: the link box rests centred while the screen is empty and glides up when a result
  // arrives; the result card eases in beneath it and fades away when the link is cleared. -----
  const hasResult = !!info || !!error
  const heroRef = useRef<HTMLDivElement>(null)
  const tipRef = useRef<HTMLParagraphElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const errRef = useRef<HTMLDivElement>(null)
  const lastTops = useRef<Map<HTMLElement, number>>(new Map())

  // FLIP: remember where the box and tip were, and when layout moves them, animate from the old
  // spot to the new one with a soft spring. Transforms only, so nothing else reflows.
  useLayoutEffect(() => {
    for (const el of [heroRef.current, tipRef.current]) {
      if (!el) continue
      const top = el.getBoundingClientRect().top
      const prev = lastTops.current.get(el)
      lastTops.current.set(el, top)
      if (prev !== undefined && Math.abs(prev - top) > 1) {
        el.animate([{ transform: `translateY(${prev - top}px)` }, { transform: 'translateY(0)' }], {
          duration: 640,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
        })
      }
    }
  }, [hasResult, info?.id, error])

  // Window resizes move things without a state change; keep the remembered positions current.
  useEffect(() => {
    const sync = (): void => {
      for (const el of [heroRef.current, tipRef.current]) if (el) lastTops.current.set(el, el.getBoundingClientRect().top)
    }
    window.addEventListener('resize', sync)
    return () => window.removeEventListener('resize', sync)
  }, [])

  // The result card eases in: slightly low and squashed, overshoots a touch, settles.
  useLayoutEffect(() => {
    const el = cardRef.current ?? errRef.current
    if (!el) return
    el.style.transformOrigin = '50% 0%'
    el.animate(
      [
        { opacity: 0, transform: 'translateY(28px) scaleY(0.94)', offset: 0, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        { opacity: 1, transform: 'translateY(-3px) scaleY(1.01)', offset: 0.7, easing: 'ease-out' },
        { opacity: 1, transform: 'none', offset: 1 }
      ],
      { duration: 560, delay: 120, fill: 'backwards' }
    )
  }, [info?.id, error])

  const clearResult = async (): Promise<void> => {
    const el = cardRef.current ?? errRef.current
    if (el) {
      await el
        .animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(14px) scaleY(0.97)' }], {
          duration: 200,
          easing: 'ease-in',
          fill: 'forwards'
        })
        .finished.catch(() => {})
    }
    setInfo(null)
    setError(null)
    setClipping(false)
  }

  const clearAll = (): void => {
    setUrl('')
    setExtraHeaders(undefined)
    void clearResult()
    heroRef.current?.querySelector('input')?.focus()
  }

  return (
    <div className={`dl${hasResult ? ' has-result' : ''}`}>
      <Glass className="hero" ref={heroRef}>
        <div>
          <h1 className="hero__title">Save any video.</h1>
          <p className="hero__sub">Paste a link from YouTube, Instagram, X, TikTok, Vimeo, Reddit or 1,800 other sites.</p>
        </div>
        <form className="urlrow" onSubmit={submit}>
          <div className="inputwrap">
            <Link2 size={18} />
            <input
              className="input input--icon input--with-btn"
              placeholder="Paste a video link"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value)
                if (!e.target.value.trim() && (info || error)) void clearResult()
              }}
              onPaste={(e) => {
                const t = e.clipboardData.getData('text').trim()
                if (isUrl(t)) {
                  e.preventDefault()
                  takeText(t)
                }
              }}
              spellCheck={false}
              autoFocus
            />
            {url ? (
              <button type="button" className="field-btn" title="Clear" onClick={clearAll}>
                <X size={16} />
              </button>
            ) : (
              <button type="button" className="field-btn" title="Paste from clipboard" onClick={() => void paste()}>
                <ClipboardPaste size={16} />
              </button>
            )}
          </div>
          <Button type="submit" size="lg" disabled={loading || !url.trim()}>
            {loading ? <Spinner /> : <Search size={17} />}
            {loading ? 'Analyzing…' : 'Analyze'}
          </Button>
        </form>
      </Glass>

      {error && (
        <Glass lg className="errorbox" ref={errRef}>
          <AlertCircle size={20} />
          <div className="grow">
            <p className="errorbox__title">Couldn&apos;t read this link</p>
            <p className="errorbox__msg">{error}</p>
            {/Unsupported URL|No video formats|Unable to extract|no video/i.test(error) && (
              <p className="errorbox__msg">
                No downloader knows this page. If it plays a video, open it in the Browser tab and press play: the stream it
                loads is captured and can be saved from the Captures tab.
              </p>
            )}
            <div className="errorbox__actions">
              <Button
                size="sm"
                onClick={() => {
                  openInBrowser(url)
                  goTo('capture')
                }}
              >
                <Globe size={14} /> Open in Browser tab
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void analyze()}>
                Try again
              </Button>
              {/Sign in|login|cookies|private|age/i.test(error) && (
                <Button size="sm" variant="ghost" onClick={() => goTo('settings')}>
                  Cookie settings
                </Button>
              )}
            </div>
          </div>
        </Glass>
      )}

      {info && (
        <Glass className="media" ref={cardRef}>
          <div className="media__side">
            <div className="media__thumb">
              {info.thumbnail ? <img src={info.thumbnail} alt="" /> : <Film size={36} />}
              {info.duration ? (
                <Chip tone="solid" className="media__dur">
                  {fmtDuration(info.duration)}
                </Chip>
              ) : null}
              {info.type === 'playlist' && (
                <Chip tone="solid" className="media__dur">
                  <ListVideo size={12} /> {info.entries?.length ?? 0} videos
                </Chip>
              )}
            </div>
            <div>
              <p className="saveto__label">Save to</p>
              <div className="saveto__row">
                <span className="saveto__path" title={saveTo}>
                  {saveTo}
                  {info.type === 'playlist' && folder ? `\\${info.title}` : ''}
                </span>
                <button type="button" className="linkbtn" onClick={() => void chooseDir()}>
                  Change
                </button>
              </div>
            </div>
          </div>

          <div className="media__body">
            <h2 className="media__title" title={info.title}>
              {info.title}
            </h2>
            <div className="media__meta">
              <Chip>{info.extractor}</Chip>
              {info.uploader && <span>{info.uploader}</span>}
              {info.heights[0] ? <span>Up to {info.heights[0]}p</span> : <span>{hostOf(info.webpageUrl)}</span>}
              {info.isLive && <Chip tone="err">Live</Chip>}
            </div>

            <div className="opts">
              <div className="opts__row">
                <span className="opts__label">Format</span>
                <Segmented<Container>
                  chips
                  value={opts.container}
                  onChange={(container) => setOpts({ ...opts, container })}
                  options={[
                    { value: 'mp4', label: 'MP4' },
                    { value: 'mkv', label: 'MKV' },
                    { value: 'webm', label: 'WebM' },
                    { value: 'mp3', label: 'MP3' },
                    { value: 'm4a', label: 'M4A' }
                  ]}
                />
              </div>
              <div className="opts__row">
                <span className="opts__label">Quality</span>
                <Segmented<Quality> chips value={opts.quality} onChange={(quality) => setOpts({ ...opts, quality })} options={qualityOptions} />
              </div>
              <div className="opts__row">
                <span className="opts__label">Extras</span>
                <div className="toggles">
                  <Toggle label="Thumbnail" on={opts.embedThumbnail} onChange={(embedThumbnail) => setOpts({ ...opts, embedThumbnail })} />
                  <Toggle label="Metadata" on={opts.embedMetadata} onChange={(embedMetadata) => setOpts({ ...opts, embedMetadata })} />
                  {!audio && <Toggle label="Subtitles" on={opts.subtitles} onChange={(subtitles) => setOpts({ ...opts, subtitles })} />}
                </div>
              </div>
              {canClip && (
                <div className="opts__row">
                  <span className="opts__label">Clip</span>
                  <Toggle
                    label={
                      <>
                        <Scissors size={13} /> Save only a part of the video
                      </>
                    }
                    on={clipping}
                    onChange={setClipping}
                  />
                </div>
              )}
            </div>

            {canClip && clipping && (
              <ClipEditor duration={info.duration!} previewUrl={info.previewUrl} clips={clips} onChange={setClips} />
            )}

            {hasList && (
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="muted" style={{ fontSize: 13 }}>
                  This link is part of a playlist
                </span>
                <Segmented<'playlist' | 'video'>
                  small
                  value={scope}
                  onChange={(v) => {
                    setScope(v)
                    void analyze(url, extraHeaders, v)
                  }}
                  options={[
                    { value: 'playlist', label: 'Whole playlist' },
                    { value: 'video', label: 'This video only' }
                  ]}
                />
              </div>
            )}

            {info.type === 'playlist' && info.entries && (
              <div className="stack" style={{ gap: 8 }}>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {selected.size} of {info.entries.length} selected
                  </span>
                  <div className="row">
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(info.entries!.map((e) => e.id)))}>
                      All
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                      None
                    </Button>
                  </div>
                </div>
                <Toggle label="Save into a folder named after the playlist, numbered in order" on={folder} onChange={setFolder} />
                <div className="entries">
                  {info.entries.map((e, i) => (
                    <div key={e.id + i} className="entry" onClick={() => toggleEntry(e.id)}>
                      <Checkbox on={selected.has(e.id)} />
                      <div className="entry__thumb">{e.thumbnail && <img src={e.thumbnail} alt="" />}</div>
                      <span className="entry__title" title={e.title}>
                        {e.title}
                      </span>
                      <span className="muted">{fmtDuration(e.duration)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="media__foot">
              <div>
                {info.type === 'video' ? (
                  <>
                    <p className="est__label">Estimated size</p>
                    <div className="est__value">{estimate ? `≈ ${fmtBytes(estimate)}` : '—'}</div>
                  </>
                ) : (
                  <>
                    <p className="est__label">Selected</p>
                    <div className="est__value">
                      {selected.size} of {info.entries?.length ?? 0}
                    </div>
                  </>
                )}
              </div>
              <Button variant="primary" size="lg" onClick={() => void download()}>
                <Logo size={18} variant="mono" />
                {info.type === 'playlist'
                  ? selected.size === (info.entries?.length ?? 0)
                    ? `Download all ${selected.size} videos`
                    : `Download ${selected.size} video${selected.size === 1 ? '' : 's'}`
                  : clipping && clips.length
                    ? clips.length === 1
                      ? `Download clip · ${fmtClock(clips[0].end - clips[0].start)}`
                      : `Download ${clips.length} clips`
                    : 'Download'}
              </Button>
            </div>
          </div>
        </Glass>
      )}

      <p className="tip" ref={tipRef}>
        Tip: press {window.api.platform === 'darwin' ? '⌘V' : 'Ctrl V'} anywhere. VFetch reads the link before you reach the field.
      </p>
    </div>
  )
}
