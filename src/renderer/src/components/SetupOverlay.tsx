import type { JSX } from 'react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, Download, RotateCw, WifiOff } from 'lucide-react'
import { Logo } from './TitleBar'
import { Button, Glass, Progress, Spinner } from './ui'
import { cleanIpcError } from '../lib/format'
import type { BinaryStatus, SetupProgress } from '@shared/types'

type Phase = 'installing' | 'offline' | 'error'

/**
 * First-launch setup. Starts on its own: the components download as soon as the window opens, so
 * nobody has to know what yt-dlp or ffmpeg is. Without a connection it waits and resumes when the
 * computer comes back online; any other failure offers Try again.
 */
export function SetupOverlay({
  status,
  onDone
}: {
  status: BinaryStatus
  onDone: (s: BinaryStatus) => void
}): JSX.Element {
  const [progress, setProgress] = useState<SetupProgress | null>(null)
  const [phase, setPhase] = useState<Phase>('installing')
  const [error, setError] = useState<string | null>(null)
  const [have, setHave] = useState(status)
  const running = useRef(false)
  const lastProgress = useRef<SetupProgress | null>(null)

  useEffect(
    () =>
      window.api.onSetupProgress((p) => {
        lastProgress.current = p
        setProgress(p)
      }),
    []
  )

  const install = useCallback(async (): Promise<void> => {
    if (running.current) return
    running.current = true
    setPhase('installing')
    setError(null)
    setProgress(null)
    try {
      const s = await window.api.ensureBinaries()
      if (s.ready) onDone(s)
      else {
        setHave(s)
        setPhase('error')
        setError('Some components did not install. Try again.')
      }
    } catch (e) {
      const offline = lastProgress.current?.offline || !navigator.onLine
      setPhase(offline ? 'offline' : 'error')
      setError(cleanIpcError((e as Error).message))
      void window.api.getBinaryStatus().then(setHave)
    } finally {
      running.current = false
    }
  }, [onDone])

  // Start right away on first launch.
  useEffect(() => {
    void install()
  }, [install])

  // Offline: resume as soon as the connection is back, and check again every 15 s in case the
  // browser's online event never fires (captive portals, VPNs coming up).
  useEffect(() => {
    if (phase !== 'offline') return
    const retry = (): void => void install()
    window.addEventListener('online', retry)
    const t = window.setInterval(() => navigator.onLine && retry(), 15_000)
    return () => {
      window.removeEventListener('online', retry)
      window.clearInterval(t)
    }
  }, [phase, install])

  const busy = phase === 'installing'

  const row = (label: string, ok: boolean): JSX.Element => (
    <div className="setup__item">
      <span>{label}</span>
      <span className="row" style={{ color: ok ? 'var(--ok)' : 'var(--text-3)' }}>
        {ok ? <Check size={15} /> : <Download size={14} />}
        {ok ? 'Ready' : busy ? 'Downloading' : 'Not installed yet'}
      </span>
    </div>
  )

  return (
    <div className="overlay">
      <Glass className="setup fade-up">
        <div className="setup__icon">
          <Logo size={28} variant="mono" />
        </div>
        <div>
          <h2 className="setup__title">{busy ? 'Setting up VFetch' : phase === 'offline' ? 'Waiting for internet' : 'Setup did not finish'}</h2>
          <p className="setup__sub">
            VFetch is getting the free, open-source tools it uses to download, convert and transcribe video. This happens once, takes a
            minute or two, and everything stays on this computer.
          </p>
        </div>
        <div className="setup__list">
          {row('Video downloader (yt-dlp)', !!have.ytdlp)}
          {row('Media engine (ffmpeg)', !!have.ffmpeg)}
          {row('YouTube helper (Deno)', !!have.jsRuntime)}
        </div>
        {busy && (
          <div className="stack" style={{ gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span className="row">
                <Spinner /> {progress && !progress.error ? progress.stage : 'Getting ready'}
              </span>
              <span className="muted">{progress?.detail}</span>
            </div>
            <Progress
              value={progress?.percent ?? 0}
              state={progress && progress.percent > 0 && !progress.error ? 'active' : 'indeterminate'}
            />
          </div>
        )}
        {phase === 'offline' && (
          <div className="row" style={{ color: 'var(--text-2)', fontSize: 13, alignItems: 'flex-start' }}>
            <WifiOff size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}
        {phase === 'error' && error && (
          <div className="row" style={{ color: 'var(--err)', fontSize: 13, alignItems: 'flex-start' }}>
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span className="sel">{error}</span>
          </div>
        )}
        {!busy && (
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Button variant="primary" size="lg" onClick={() => void install()}>
              <RotateCw size={18} />
              Try again
            </Button>
          </div>
        )}
      </Glass>
    </div>
  )
}
