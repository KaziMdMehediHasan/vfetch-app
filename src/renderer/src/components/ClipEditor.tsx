import type { JSX } from 'react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import { ChevronLeft, ChevronRight, Crosshair, Pause, Play, Plus, X } from 'lucide-react'
import { Button } from './ui'
import { fmtClock, parseClock } from '../lib/format'

export type ClipRange = { start: number; end: number }

const MIN_LEN = 0.5
/** Below this share of the video, a magnified track appears for fine placement. */
const FINE_BELOW = 0.08

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const snap = (v: number): number => Math.round(v * 10) / 10
const fmtFine = (s: number): string => {
  const base = fmtClock(s)
  const tenth = Math.round((s - Math.floor(s)) * 10)
  return tenth ? `${base}.${tenth}` : base
}

type Which = 'start' | 'end'
type Window = { from: number; to: number }

/**
 * Pick one or more time ranges of a video. A filmstrip timeline with two red handles, a
 * magnified track for short ranges, typed start/end times with nudge buttons, drag labels,
 * keyboard control (arrows nudge, I/O set in/out at the playhead, Space plays), and a live
 * preview that scrubs with the handles and plays just the selected range.
 */
export function ClipEditor({
  duration,
  previewUrl,
  clips,
  onChange
}: {
  duration: number
  previewUrl?: string
  clips: ClipRange[]
  onChange: (clips: ClipRange[]) => void
}): JSX.Element {
  const [active, setActive] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [playhead, setPlayhead] = useState<number | null>(null)
  const [previewOk, setPreviewOk] = useState(!!previewUrl)
  const [dragging, setDragging] = useState<Which | null>(null)
  const [filmReady, setFilmReady] = useState(false)
  const video = useRef<HTMLVideoElement>(null)
  const film = useRef<HTMLCanvasElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const seekRaf = useRef(0)

  // Always edit the latest list: field commits and key presses can arrive before React has
  // re-rendered the callbacks that would otherwise capture an older `clips`.
  const clipsRef = useRef(clips)
  clipsRef.current = clips

  const cur = clips[Math.min(active, clips.length - 1)] ?? { start: 0, end: duration }
  const len = cur.end - cur.start
  const fine = len / duration < FINE_BELOW
  const pad = Math.max(2, len)
  const fineWin: Window = { from: clamp(cur.start - pad, 0, duration), to: clamp(cur.end + pad, 0, duration) }

  useEffect(() => setPreviewOk(!!previewUrl), [previewUrl])

  // ----- model -----

  const update = useCallback(
    (index: number, patch: Partial<ClipRange>): void => {
      const next = clipsRef.current.map((c, i) => {
        if (i !== index) return c
        let { start, end } = { ...c, ...patch }
        start = clamp(snap(start), 0, duration)
        end = clamp(snap(end), 0, duration)
        if (end - start < MIN_LEN) {
          if (patch.start !== undefined) end = clamp(start + MIN_LEN, 0, duration)
          else start = clamp(end - MIN_LEN, 0, duration)
          if (end - start < MIN_LEN) start = clamp(end - MIN_LEN, 0, duration)
        }
        return { start, end }
      })
      clipsRef.current = next
      onChange(next)
    },
    [duration, onChange]
  )

  const seek = useCallback(
    (t: number): void => {
      const v = video.current
      if (!v || !previewOk) return
      cancelAnimationFrame(seekRaf.current)
      seekRaf.current = requestAnimationFrame(() => {
        v.currentTime = t
      })
    },
    [previewOk]
  )

  // ----- preview playback -----

  const stop = useCallback((): void => {
    const v = video.current
    if (v && !v.paused) v.pause()
    setPlaying(false)
    setPlayhead(null)
  }, [])

  const play = async (): Promise<void> => {
    const v = video.current
    if (!v) return
    if (v.currentTime < cur.start || v.currentTime >= cur.end - 0.05) v.currentTime = cur.start
    try {
      await v.play()
      setPlaying(true)
    } catch {
      setPreviewOk(false)
    }
  }

  const onTime = (): void => {
    const v = video.current
    if (!v) return
    setPlayhead(v.currentTime)
    if (!v.paused && v.currentTime >= cur.end) {
      v.pause()
      v.currentTime = cur.start
      setPlaying(false)
    }
  }

  const headTime = (): number => video.current?.currentTime ?? cur.start

  // ----- filmstrip: real frames drawn from a second, hidden copy of the preview -----

  useEffect(() => {
    setFilmReady(false)
    if (!previewUrl || !previewOk) return
    const canvas = film.current
    if (!canvas) return
    const grab = document.createElement('video')
    grab.muted = true
    grab.preload = 'auto'
    grab.src = previewUrl
    let cancelled = false
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const run = async (): Promise<void> => {
      await new Promise<void>((res, rej) => {
        grab.onloadedmetadata = () => res()
        grab.onerror = () => rej(new Error('preview failed'))
      })
      const W = canvas.width
      const H = canvas.height
      const cols = Math.max(8, Math.round(W / (H * (16 / 9))))
      const cw = W / cols
      for (let i = 0; i < cols && !cancelled; i++) {
        const t = ((i + 0.5) / cols) * grab.duration
        await new Promise<void>((res) => {
          grab.onseeked = () => res()
          grab.currentTime = t
        })
        if (cancelled) return
        try {
          ctx.drawImage(grab, i * cw, 0, cw + 0.5, H)
        } catch {
          return
        }
        setFilmReady(true)
      }
    }
    void run().catch(() => {})
    return () => {
      cancelled = true
      grab.removeAttribute('src')
      grab.load()
    }
  }, [previewUrl, previewOk])

  // ----- pointer dragging on either track -----

  const beginDrag = (e: ReactPointerEvent<HTMLElement>, which: Which, index: number, trackEl: HTMLDivElement, win: Window): void => {
    setActive(index)
    setDragging(which)
    stop()
    const timeAt = (clientX: number): number => {
      const r = trackEl.getBoundingClientRect()
      return snap(clamp(win.from + ((clientX - r.left) / r.width) * (win.to - win.from), 0, duration))
    }
    const move = (ev: PointerEvent): void => {
      const t = timeAt(ev.clientX)
      update(index, { [which]: t })
      seek(t)
    }
    const up = (): void => {
      setDragging(null)
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    move(e.nativeEvent)
  }

  // ----- keyboard: arrows nudge the focused handle; I/O set in/out at the playhead; Space plays -----

  const nudge = (which: Which, delta: number): void => {
    // Read the latest value so held-down or rapid key presses accumulate instead of repeating.
    const list = clipsRef.current
    const c = list[Math.min(active, list.length - 1)]
    if (!c) return
    const t = c[which] + delta
    update(active, { [which]: t })
    seek(clamp(t, 0, duration))
  }

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    const target = e.target as HTMLElement
    const onHandle = target.dataset.handle as Which | undefined
    if (target.tagName === 'INPUT') return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (!onHandle) return
      e.preventDefault()
      nudge(onHandle, (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1))
    } else if (e.key === 'i' || e.key === 'I') {
      e.preventDefault()
      update(active, { start: headTime() })
    } else if (e.key === 'o' || e.key === 'O') {
      e.preventDefault()
      update(active, { end: headTime() })
    } else if (e.key === ' ' && previewOk) {
      e.preventDefault()
      if (playing) stop()
      else void play()
    }
  }

  // ----- clips list -----

  const addClip = (): void => {
    const last = clips[clips.length - 1]
    const start = clamp(snap(last ? last.end : 0), 0, Math.max(0, duration - MIN_LEN))
    const end = clamp(snap(start + Math.min(15, duration - start)), start + MIN_LEN, duration)
    onChange([...clips, { start, end }])
    setActive(clips.length)
    seek(start)
  }
  const removeClip = (i: number): void => {
    const next = clips.filter((_, k) => k !== i)
    onChange(next)
    setActive(Math.max(0, Math.min(active, next.length - 1)))
  }

  const total = clips.reduce((s, c) => s + (c.end - c.start), 0)

  return (
    <div className="clip" ref={root} tabIndex={-1} onKeyDown={onKey}>
      {previewOk && previewUrl && (
        <div className="clip__preview" onClick={() => (playing ? stop() : void play())}>
          <video
            ref={video}
            src={previewUrl}
            preload="metadata"
            playsInline
            onTimeUpdate={onTime}
            onLoadedMetadata={() => seek(cur.start)}
            onError={() => setPreviewOk(false)}
            onEnded={stop}
          />
          <button
            type="button"
            className={`clip__play${playing ? ' is-playing' : ''}`}
            title={playing ? 'Pause (Space)' : 'Play this range (Space)'}
            onClick={(e) => {
              e.stopPropagation()
              if (playing) stop()
              else void play()
            }}
          >
            {playing ? <Pause size={18} /> : <Play size={18} style={{ marginLeft: 2 }} />}
          </button>
          <span className="clip__time mono">
            {fmtFine(playhead ?? cur.start)} / {fmtClock(duration)}
          </span>
          <span className="clip__keys">I set start · O set end · Space play</span>
        </div>
      )}

      <Track
        win={{ from: 0, to: duration }}
        cur={cur}
        clips={clips}
        active={active}
        playhead={playhead}
        dragging={dragging}
        duration={duration}
        film={film}
        filmReady={filmReady}
        onPick={(i) => {
          setActive(i)
          seek(clips[i].start)
        }}
        onDrag={beginDrag}
        onTrackPress={(t) => {
          const which: Which = Math.abs(t - cur.start) <= Math.abs(t - cur.end) ? 'start' : 'end'
          update(active, { [which]: t })
          seek(t)
          return which
        }}
      />
      {fine && (
        <Track
          fineTrack
          win={fineWin}
          cur={cur}
          clips={clips}
          active={active}
          playhead={playhead}
          dragging={dragging}
          duration={duration}
          onPick={(i) => setActive(i)}
          onDrag={beginDrag}
          onTrackPress={(t) => {
            const which: Which = Math.abs(t - cur.start) <= Math.abs(t - cur.end) ? 'start' : 'end'
            update(active, { [which]: t })
            seek(t)
            return which
          }}
        />
      )}

      <div className="clip__row">
        <TimeField
          label="Start"
          value={cur.start}
          max={duration}
          onCommit={(t) => update(active, { start: t })}
          onNudge={(d) => nudge('start', d)}
          onHere={previewOk ? () => update(active, { start: headTime() }) : undefined}
          hereTitle="Set start to the playhead (I)"
        />
        <span className="clip__dash">–</span>
        <TimeField
          label="End"
          value={cur.end}
          max={duration}
          onCommit={(t) => update(active, { end: t })}
          onNudge={(d) => nudge('end', d)}
          onHere={previewOk ? () => update(active, { end: headTime() }) : undefined}
          hereTitle="Set end to the playhead (O)"
        />
        <span className="clip__len mono">{fmtFine(len)} long</span>
      </div>
      <div className="clip__row">
        <div className="clip__list">
          {clips.map((c, i) => (
            <button
              key={i}
              type="button"
              className={`clipchip${i === active ? ' is-active' : ''}`}
              onClick={() => {
                setActive(i)
                seek(c.start)
              }}
            >
              <span className="mono">
                {fmtClock(c.start)}–{fmtClock(c.end)}
              </span>
              {clips.length > 1 && (
                <span
                  className="clipchip__x"
                  role="button"
                  aria-label="Remove clip"
                  onClick={(e) => {
                    e.stopPropagation()
                    removeClip(i)
                  }}
                >
                  <X size={12} />
                </span>
              )}
            </button>
          ))}
          <Button size="sm" variant="ghost" onClick={addClip} disabled={clips.length >= 20}>
            <Plus size={14} /> Add clip
          </Button>
        </div>
      </div>
      {clips.length > 1 && (
        <p className="clip__total">
          {clips.length} clips · {fmtClock(total)} in total · saved as separate files
        </p>
      )}
    </div>
  )
}

// ---------- timeline track ----------

function Track({
  win,
  cur,
  clips,
  active,
  playhead,
  dragging,
  duration,
  film,
  filmReady,
  fineTrack,
  onPick,
  onDrag,
  onTrackPress
}: {
  win: Window
  cur: ClipRange
  clips: ClipRange[]
  active: number
  playhead: number | null
  dragging: Which | null
  duration: number
  film?: React.RefObject<HTMLCanvasElement | null>
  filmReady?: boolean
  fineTrack?: boolean
  onPick: (i: number) => void
  onDrag: (e: ReactPointerEvent<HTMLElement>, which: Which, index: number, track: HTMLDivElement, win: Window) => void
  onTrackPress: (t: number) => Which
}): JSX.Element {
  const el = useRef<HTMLDivElement>(null)
  const span = Math.max(0.1, win.to - win.from)
  const pct = (t: number): string => `${(clamp(t - win.from, 0, span) / span) * 100}%`
  const visible = (c: ClipRange): boolean => c.end > win.from && c.start < win.to

  const timeAt = (clientX: number): number => {
    const r = el.current!.getBoundingClientRect()
    return snap(clamp(win.from + ((clientX - r.left) / r.width) * span, 0, duration))
  }

  const handle = (which: Which): JSX.Element => (
    <div
      className={`clip__handle${dragging === which ? ' is-dragging' : ''}`}
      data-handle={which}
      role="slider"
      tabIndex={0}
      aria-label={which === 'start' ? 'Clip start' : 'Clip end'}
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={cur[which]}
      aria-valuetext={fmtFine(cur[which])}
      style={{ left: pct(cur[which]) }}
      onPointerDown={(e) => {
        e.stopPropagation()
        ;(e.currentTarget as HTMLElement).focus()
        onDrag(e, which, active, el.current!, win)
      }}
    >
      <span className="clip__tip mono">{fmtFine(cur[which])}</span>
    </div>
  )

  const wide = (cur.end - cur.start) / span > 0.12

  return (
    <div className={`clip__trackwrap${fineTrack ? ' clip__trackwrap--fine' : ''}`}>
      {fineTrack && (
        <div className="clip__scale mono">
          <span>{fmtFine(win.from)}</span>
          <span className="clip__scale-label">fine tune</span>
          <span>{fmtFine(win.to)}</span>
        </div>
      )}
      <div
        ref={el}
        className={`clip__track${fineTrack ? ' clip__track--fine' : ''}${filmReady ? ' has-film' : ''}`}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).dataset.handle) return
          const which = onTrackPress(timeAt(e.clientX))
          onDrag(e, which, active, el.current!, win)
        }}
      >
        {film && <canvas ref={film} className="clip__film" width={960} height={44} />}
        {clips.map((c, i) =>
          i === active || !visible(c) ? null : (
            <div
              key={i}
              className="clip__band clip__band--other"
              style={{ left: pct(c.start), width: pct(c.end - c.start) }}
              onPointerDown={(e) => {
                e.stopPropagation()
                onPick(i)
              }}
            />
          )
        )}
        <div className="clip__band" style={{ left: pct(cur.start), width: pct(cur.end - cur.start) }}>
          {wide && <span className="clip__band-label mono">{fmtFine(cur.end - cur.start)}</span>}
        </div>
        {handle('start')}
        {handle('end')}
        {playhead !== null && playhead >= win.from && playhead <= win.to && <div className="clip__playhead" style={{ left: pct(playhead) }} />}
      </div>
    </div>
  )
}

// ---------- typed time with nudge buttons ----------

function TimeField({
  label,
  value,
  max,
  onCommit,
  onNudge,
  onHere,
  hereTitle
}: {
  label: string
  value: number
  max: number
  onCommit: (t: number) => void
  onNudge: (delta: number) => void
  /** Set this time from the preview's playhead */
  onHere?: () => void
  hereTitle?: string
}): JSX.Element {
  const [text, setText] = useState(fmtFine(value))
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!editing) setText(fmtFine(value))
  }, [value, editing])
  const commit = (): void => {
    const t = parseClock(text)
    if (Number.isFinite(t)) onCommit(clamp(t, 0, max))
    setEditing(false)
  }
  return (
    <div className="timefield">
      <span className="timefield__label">{label}</span>
      <button type="button" className="clip__nudge" title="−0.1 s (Shift: −1 s)" onClick={(e) => onNudge(e.shiftKey ? -1 : -0.1)}>
        <ChevronLeft size={14} />
      </button>
      <input
        className="input input--sm input--mono timefield__input"
        value={text}
        onFocus={(e) => {
          setEditing(true)
          e.currentTarget.select()
        }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setText(fmtFine(value))
            setEditing(false)
            ;(e.currentTarget as HTMLInputElement).blur()
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault()
            onNudge((e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 0.1))
          }
        }}
        spellCheck={false}
      />
      <button type="button" className="clip__nudge" title="+0.1 s (Shift: +1 s)" onClick={(e) => onNudge(e.shiftKey ? 1 : 0.1)}>
        <ChevronRight size={14} />
      </button>
      {onHere && (
        <button type="button" className="clip__nudge clip__here" title={hereTitle} onClick={onHere}>
          <Crosshair size={14} />
        </button>
      )}
    </div>
  )
}
