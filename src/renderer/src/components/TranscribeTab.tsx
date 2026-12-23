import type { JSX } from 'react'
import { useEffect, useState, type DragEvent } from 'react'
import { FileAudio, FileVideo, Plus, ScrollText, Upload, X } from 'lucide-react'
import { Button, Glass, Segmented, Spinner } from './ui'
import { useApp } from '../store'
import { deviceName } from '../lib/device'
import { fmtBytes, fmtClock } from '../lib/format'
import type { ProbeInfo, TranscribeStatus, WhisperModel } from '@shared/types'

const DEVICE = deviceName(window.api.platform)
// The macOS app ships the engine; only the model has to be fetched.
const SHIPS_ENGINE = window.api.platform === 'darwin'

const MODELS: { value: WhisperModel; label: string; mb: number; hint: string }[] = [
  { value: 'tiny', label: 'Fastest', mb: 75, hint: 'Rough but quick; fine for finding what was said where.' },
  { value: 'base', label: 'Balanced', mb: 142, hint: 'Good everyday accuracy, several times faster than real time.' },
  { value: 'small', label: 'Accurate', mb: 466, hint: 'The cleanest word-by-word text; slower on older CPUs.' }
]

/**
 * Transcribe a local file. Everything runs on this computer through whisper.cpp: the engine and model
 * are fetched once, then the feature works with no network at all.
 */
export function TranscribeTab({ active }: { active: boolean }): JSX.Element {
  const { toast, goTo, settings } = useApp()
  const [files, setFiles] = useState<ProbeInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [over, setOver] = useState(false)
  const [model, setModel] = useState<WhisperModel>(settings.transcribeModel)
  const [status, setStatus] = useState<TranscribeStatus | null>(null)

  useEffect(() => {
    setModel(settings.transcribeModel)
  }, [settings.transcribeModel])

  useEffect(() => {
    if (active) void window.api.transcribeStatus().then(setStatus)
  }, [active])

  const addPaths = async (paths: string[]): Promise<void> => {
    const fresh = paths.filter((p) => p && !files.some((f) => f.path === p))
    if (!fresh.length) return
    setLoading(true)
    try {
      const infos = await window.api.probeFiles(fresh)
      setFiles((cur) => [...cur, ...infos])
      const bad = infos.filter((i) => i.error || !i.hasAudio)
      if (bad.length) toast(bad.length === 1 ? 'That file has no audio to transcribe' : `${bad.length} files have no audio to transcribe`, 'err')
    } finally {
      setLoading(false)
    }
  }

  const onDrop = (e: DragEvent<HTMLElement>): void => {
    e.preventDefault()
    setOver(false)
    const list = Array.from(e.dataTransfer.files)
    if (!list.length) return
    void addPaths(window.api.pathsForFiles(list))
  }

  // Dropping anywhere on this tab counts, not just on the zone.
  useEffect(() => {
    if (!active) return
    const prevent = (e: Event): void => e.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => {
      window.removeEventListener('dragover', prevent)
      window.removeEventListener('drop', prevent)
    }
  }, [active])

  const pick = async (): Promise<void> => {
    const paths = await window.api.chooseFiles()
    if (paths.length) await addPaths(paths)
  }

  const ready = files.filter((f) => !f.error && f.hasAudio)
  const info = MODELS.find((m) => m.value === model)!
  const offline = !!status && status.engine && status.models.includes(model)
  const totalSec = ready.reduce((s, f) => s + (f.duration || 0), 0)

  const start = async (): Promise<void> => {
    if (!ready.length) return
    await window.api.addTranscribes(ready.map((f) => ({ input: f.path, title: f.name, duration: f.duration, options: { model } })))
    toast(ready.length === 1 ? 'Transcript added to queue' : `${ready.length} transcripts added to queue`, 'ok')
    setFiles([])
    goTo('queue')
  }

  return (
    <>
      <Glass className="hero fade-up">
        <div>
          <h1 className="hero__title">Transcribe any video.</h1>
          <p className="hero__sub">
            Drop a video or audio file and get a word-by-word transcript as Markdown and SubRip, written next to the file.
            It all runs on this {DEVICE}, so it works with no internet connection.
          </p>
        </div>
        <div
          className={`dropzone${over ? ' is-over' : ''}${files.length ? ' has-files' : ''}`}
          onDragEnter={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          onClick={() => void pick()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && void pick()}
        >
          <div className="dropzone__icon">{loading ? <Spinner /> : <Upload size={22} />}</div>
          <div>
            <p className="dropzone__title">{files.length ? 'Drop more files, or click to browse' : 'Drop video or audio files here, or click to choose'}</p>
            <p className="dropzone__sub">MP4, MKV, MOV, WebM, MP3, WAV, M4A and anything else ffmpeg reads · any language</p>
          </div>
        </div>
      </Glass>

      {files.length > 0 && (
        <Glass className="media fade-up">
          <div className="media__side">
            <div className="filelist">
              {files.map((f) => (
                <div key={f.path} className={`filerow${f.error || !f.hasAudio ? ' is-error' : ''}`} title={f.path}>
                  <span className="filerow__icon">{f.hasVideo ? <FileVideo size={16} /> : <FileAudio size={16} />}</span>
                  <div className="filerow__body">
                    <p className="filerow__name">{f.name}</p>
                    <p className="filerow__meta mono">
                      {f.error
                        ? f.error
                        : !f.hasAudio
                          ? 'No audio track'
                          : [f.duration ? fmtClock(f.duration) : null, f.audioCodec?.toUpperCase(), fmtBytes(f.size)].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <button type="button" className="filerow__x" title="Remove" onClick={() => setFiles((cur) => cur.filter((x) => x.path !== f.path))}>
                    <X size={14} />
                  </button>
                </div>
              ))}
              <Button size="sm" variant="ghost" onClick={() => void pick()}>
                <Plus size={14} /> Add files
              </Button>
            </div>
          </div>

          <div className="media__body">
            <h2 className="media__title">{files.length === 1 ? files[0].name : `${files.length} files`}</h2>
            <div className="opts">
              <div className="opts__row">
                <span className="opts__label">Model</span>
                <Segmented<WhisperModel> small value={model} onChange={setModel} options={MODELS.map((m) => ({ value: m.value, label: m.label }))} />
              </div>
              <p className="field-help">{info.hint}</p>
              <p className="field-help">
                {status === null
                  ? `Checking what is on this ${DEVICE}…`
                  : offline
                    ? `whisper.cpp and the ${info.label} model are on this ${DEVICE}. Works offline.`
                    : `First run downloads ${SHIPS_ENGINE ? '' : 'whisper.cpp (20 MB) and '}the ${info.label} model (${info.mb} MB). After that it works offline; you can fetch ${SHIPS_ENGINE ? 'it' : 'them'} ahead of time under Settings.`}
              </p>
            </div>
            <div className="media__foot">
              <div>
                <p className="saveto__label">Output</p>
                <p className="mono" style={{ margin: 0 }}>
                  {ready.length === 1 ? `${ready[0].name.replace(/\.[^.]+$/, '')}.transcript.md` : `${ready.length} transcripts`}
                  {totalSec ? ` · ${fmtClock(totalSec)} of audio` : ''}
                </p>
              </div>
              <Button variant="primary" size="lg" disabled={!ready.length} onClick={() => void start()}>
                <ScrollText size={18} /> Transcribe
              </Button>
            </div>
          </div>
        </Glass>
      )}

      <p className="tip fade-up">Tip: videos you download get a Transcribe button in the queue, so you rarely need this page for them.</p>
    </>
  )
}
