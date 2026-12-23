import type { JSX } from 'react'
import { useMemo, useState, type FormEvent } from 'react'
import { Copy, Download, Film, Globe, Music, Play, Radio, Search, ShieldAlert, Trash2, Zap } from 'lucide-react'
import { Button, Chip, Empty, Glass } from './ui'
import { fmtBytes, hostOf } from '../lib/format'
import { useApp } from '../store'
import type { CapturedStream } from '@shared/types'

export function CaptureTab({ captures, onClear }: { captures: CapturedStream[]; onClear: () => void }): JSX.Element {
  const { settings, toast, goTo, openInBrowser, downloadUrl } = useApp()
  const [url, setUrl] = useState('')

  // One page often yields a master playlist plus one playlist per quality. The master carries every
  // quality, so renditions stay out of the list while their master is there, and masters sort first.
  const shown = useMemo(() => {
    const hasMaster = (c: CapturedStream): boolean =>
      captures.some((m) => m.id !== c.id && m.kind === 'hls' && !m.rendition && m.pageUrl === c.pageUrl)
    const list = captures.filter((c) => !(c.rendition && hasMaster(c)))
    const rank = (c: CapturedStream): number => (c.kind === 'hls' || c.kind === 'dash' ? (c.rendition ? 2 : 0) : 1)
    return [...list].sort((a, b) => rank(a) - rank(b) || b.capturedAt - a.capturedAt)
  }, [captures])

  const open = (e: FormEvent): void => {
    e.preventDefault()
    openInBrowser(url.trim() || undefined)
  }

  const download = async (c: CapturedStream): Promise<void> => {
    if (c.kind === 'embed') {
      // A player page: yt-dlp extracts it like any other link, with the host page as Referer.
      await window.api.addJob({
        url: c.url,
        title: c.pageTitle || `${c.provider ?? 'Embedded'} video`,
        options: {
          quality: settings.defaultQuality,
          container: settings.defaultContainer,
          subtitles: settings.subtitles,
          embedThumbnail: settings.embedThumbnail,
          embedMetadata: settings.embedMetadata,
          headers: c.headers,
          useBuiltinCookies: true
        }
      })
      toast('Embedded video added to queue', 'ok')
      goTo('queue')
      return
    }
    const audio = c.contentType.startsWith('audio/')
    // Two streams from one page would otherwise share a filename and overwrite each other's parts
    // mid-download (seen with a master and a rendition queued together), so siblings get a tag.
    const base = c.pageTitle || hostOf(c.pageUrl) || 'Captured stream'
    const siblings = shown.filter((x) => x.id !== c.id && x.kind !== 'embed' && x.pageUrl === c.pageUrl)
    const stem = ((): string => {
      try {
        return decodeURIComponent(new URL(c.url).pathname.split('/').pop() ?? '').replace(/\.[a-z0-9]+$/i, '')
      } catch {
        return ''
      }
    })()
    const tag = !siblings.length
      ? ''
      : c.kind === 'file' && stem
        ? ` [${stem}]`
        : ` [${c.variants?.length ? c.variants[c.variants.length - 1] : c.kind.toUpperCase()} ${c.id.slice(0, 4)}]`
    await window.api.addJob({
      url: c.url,
      title: base,
      options: {
        quality: settings.defaultQuality,
        container: audio ? 'm4a' : settings.defaultContainer === 'mp3' || settings.defaultContainer === 'm4a' ? 'mp4' : settings.defaultContainer,
        subtitles: false,
        embedThumbnail: false,
        embedMetadata: settings.embedMetadata,
        headers: c.headers,
        useBuiltinCookies: true,
        filenameHint: `${base}${tag}`
      }
    })
    toast('Captured stream added to queue', 'ok')
    goTo('queue')
  }

  const copy = async (text: string): Promise<void> => {
    await navigator.clipboard.writeText(text)
    toast('Copied', 'ok')
  }

  const kindLabel = (c: CapturedStream): string => {
    if (c.kind === 'embed') return `Embedded · ${c.provider ?? 'player'}`
    if (c.kind === 'hls') return 'HLS'
    if (c.kind === 'dash') return 'DASH'
    return (c.contentType.split('/')[1] || 'file').toUpperCase()
  }

  return (
    <>
      <Glass className="hero fade-up">
        <div>
          <h1 className="hero__title">Capture from any site.</h1>
          <p className="hero__sub">
            For sites that block downloaders or need a login, browse the page inside VFetch and press play. Every video
            stream the page loads, and every embedded player it contains, is captured here, ready to save.
          </p>
        </div>
        <form className="urlrow" onSubmit={open}>
          <div className="inputwrap">
            <Globe size={18} />
            <input
              className="input input--icon"
              placeholder="Enter a page URL to open in the Browser tab"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              spellCheck={false}
            />
          </div>
          <Button type="submit" variant="primary" size="lg">
            <Zap size={18} /> Open in Browser
          </Button>
        </form>
        <div className="steps">
          <div className="step">
            <span className="step__n">1</span>
            <span className="step__t">Browse</span>
            <span className="step__d">Open the page in the Browser tab. Log in if the site requires it.</span>
          </div>
          <div className="step">
            <span className="step__n">2</span>
            <span className="step__t">Play</span>
            <span className="step__d">Start the video. VFetch listens to the network and records every media stream.</span>
          </div>
          <div className="step">
            <span className="step__n">3</span>
            <span className="step__t">Save</span>
            <span className="step__d">Pick the stream below. Headers and cookies are carried over automatically.</span>
          </div>
        </div>
      </Glass>

      <Glass lg className="toolbar fade-up">
        <div className="toolbar__title">
          <Radio size={18} />
          Captured streams
          <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>
            {shown.length}
          </span>
        </div>
        <div className="toolbar__actions">
          {captures.length > 0 && (
            <Button size="sm" variant="ghost" onClick={onClear}>
              <Trash2 size={14} /> Clear
            </Button>
          )}
        </div>
      </Glass>

      {captures.length === 0 ? (
        <Glass className="fade-up">
          <Empty
            icon={<Radio size={28} />}
            title="No streams captured yet"
            sub="Open a page in the Browser tab and play the video. HLS, DASH and direct MP4/WebM streams appear here, along with embedded players such as Vimeo or YouTube."
          />
        </Glass>
      ) : (
        shown.map((c) => (
          <Glass lg key={c.id} className="cap fade-up">
            <div className="cap__icon">
              {c.kind === 'embed' ? (
                <Play size={22} />
              ) : c.contentType.startsWith('audio/') ? (
                <Music size={22} />
              ) : c.kind === 'file' ? (
                <Film size={22} />
              ) : (
                <Radio size={22} />
              )}
            </div>
            <div className="cap__body">
              <p className="cap__title" title={c.pageTitle}>
                {c.pageTitle || hostOf(c.pageUrl) || 'Untitled page'}
              </p>
              <div className="cap__url" title={c.url}>
                {c.url}
              </div>
              <div className="cap__meta">
                <Chip tone="accent">{kindLabel(c)}</Chip>
                {c.size ? <Chip>{fmtBytes(c.size)}</Chip> : null}
                {c.variants?.slice(0, 6).map((v) => (
                  <Chip key={v}>{v}</Chip>
                ))}
                {c.drm && (
                  <Chip tone="err">
                    <ShieldAlert size={12} /> DRM protected · cannot be saved
                  </Chip>
                )}
                <Chip>{hostOf(c.url)}</Chip>
              </div>
            </div>
            <div className="row">
              <Button size="sm" icon title="Copy URL" onClick={() => void copy(c.url)}>
                <Copy size={14} />
              </Button>
              {c.kind === 'embed' && (
                <Button size="sm" title="Pick quality and format first" onClick={() => downloadUrl(c.url, c.headers)}>
                  <Search size={14} /> Analyze
                </Button>
              )}
              <Button size="sm" variant="primary" disabled={c.drm} onClick={() => void download(c)}>
                <Download size={14} /> Save
              </Button>
            </div>
          </Glass>
        ))
      )}
    </>
  )
}
