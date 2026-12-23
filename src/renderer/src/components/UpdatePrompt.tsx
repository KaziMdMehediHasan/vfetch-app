import type { JSX } from 'react'
import { ArrowRight, RefreshCw } from 'lucide-react'
import { Button, Glass, Spinner } from './ui'
import { Logo } from './TitleBar'
import type { EngineName, UpdateSummary } from '@shared/types'

const LABEL: Record<EngineName, string> = { ytdlp: 'yt-dlp · site extractor', ffmpeg: 'ffmpeg · media engine', deno: 'Deno · JavaScript runtime', whisper: 'whisper.cpp · transcription' }

/** Shown by the weekly check when newer engine builds exist; installing restarts the app. */
export function UpdatePrompt({
  summary,
  busy,
  onUpdate,
  onLater
}: {
  summary: UpdateSummary
  busy: boolean
  onUpdate: () => void
  onLater: () => void
}): JSX.Element {
  const items = (Object.keys(summary) as EngineName[]).filter((k) => summary[k].state === 'available')
  return (
    <div className="overlay">
      <Glass className="setup fade-up">
        <div className="setup__icon">
          <Logo size={28} variant="mono" />
        </div>
        <div>
          <h2 className="setup__title">Updates are ready</h2>
          <p className="setup__sub">
            Newer builds of the engines VFetch relies on are out. Installing takes a moment and VFetch restarts afterwards. If a download is running,
            finish or cancel it first.
          </p>
        </div>
        <div className="setup__list">
          {items.map((k) => (
            <div key={k} className="setup__item">
              <span>{LABEL[k]}</span>
              <span className="muted row" style={{ gap: 6 }}>
                {summary[k].version && (
                  <>
                    {summary[k].version} <ArrowRight size={12} />
                  </>
                )}
                {summary[k].latest}
              </span>
            </div>
          ))}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <Button variant="ghost" onClick={onLater} disabled={busy}>
            Later
          </Button>
          <Button variant="primary" onClick={onUpdate} disabled={busy}>
            {busy ? <Spinner /> : <RefreshCw size={16} />} Update and restart
          </Button>
        </div>
      </Glass>
    </div>
  )
}
