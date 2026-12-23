import type { JSX } from 'react'
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import { FileAudio, FileVideo, FolderOpen, Plus, Upload, Wand2, X } from 'lucide-react'
import { Button, Chip, Glass, Segmented, Spinner, Toggle } from './ui'
import { useApp } from '../store'
import { fmtBytes, fmtClock } from '../lib/format'
import { PLATFORMS, PLATFORM_ORDER, fmtKbps, platformTarget } from '@shared/platforms'
import type { ConvertOptions, ConvertPreset, HwInfo, Platform, ProbeInfo } from '@shared/types'

// macOS always encodes on the CPU (see hwenc.ts), so there is no GPU state to show.
const CPU_ONLY = window.api.platform === 'darwin'
const VENDOR: Record<string, string> = { nvenc: 'NVIDIA NVENC', qsv: 'Intel Quick Sync', amf: 'AMD AMF', mf: 'Media Foundation' }

type Target = '8' | '25' | '50' | '100'
type Cap = 'keep' | '1080' | '720' | '480'

const PRESETS: { value: ConvertPreset; label: string; hint: string }[] = [
  { value: 'size', label: 'Target size', hint: 'Fits a size limit: messaging apps, email, uploads.' },
  { value: 'platform', label: 'For a platform', hint: 'Bitrate, resolution and audio set to what the platform recommends for uploads.' },
  { value: 'compat', label: 'Play anywhere', hint: 'H.264 MP4 at high quality. Opens on any device.' },
  { value: 'compress', label: 'Smallest file', hint: 'HEVC at the same visual quality in roughly half the space.' },
  { value: 'audio', label: 'Audio only', hint: 'Keep the sound, drop the picture.' }
]

/** Rough output size for the summary line; the encoder decides the real number. */
function estimateOut(f: ProbeInfo, o: ConvertOptions): number | undefined {
  if (f.error || !f.duration) return undefined
  const sec = f.duration
  if (o.preset === 'size') return (o.targetMB ?? 25) * 1024 * 1024
  if (o.preset === 'platform') {
    const t = platformTarget(o.platform ?? 'youtube', f, o.maxHeight)
    return ((t.videoKbps + (f.hasAudio ? t.audioKbps : 0)) * 1000 * sec) / 8
  }
  if (o.preset === 'audio') return ((o.audioFormat === 'm4a' ? 256 : 320) * 1000 * sec) / 8
  const h = Math.min(f.height ?? 1080, o.maxHeight ?? f.height ?? 1080)
  const px = h * h * (16 / 9)
  // bits per pixel per second for CRF 20 h264 vs CRF 26 hevc, plus 128k audio
  const bpp = o.preset === 'compat' ? 0.11 : 0.05
  return ((px * 30 * bpp + 128_000) * sec) / 8
}

export function ConvertTab({ active }: { active: boolean }): JSX.Element {
  const { toast, goTo, settings } = useApp()
  const [files, setFiles] = useState<ProbeInfo[]>([])
  const [hw, setHw] = useState<HwInfo | null | undefined>(undefined)
  // Encoder detection runs real ffmpeg test encodes; only pay for it once this tab is opened.
  useEffect(() => {
    if (active && !CPU_ONLY && hw === undefined) void window.api.hardwareEncoders().then(setHw)
  }, [active, hw])
  const [loading, setLoading] = useState(false)
  const [over, setOver] = useState(false)
  const [preset, setPreset] = useState<ConvertPreset>('size')
  const [target, setTarget] = useState<Target>('25')
  const [platform, setPlatform] = useState<Platform>('youtube')
  const [cap, setCap] = useState<Cap>('keep')
  const [audioFormat, setAudioFormat] = useState<'mp3' | 'm4a'>('mp3')
  const [nextToSource, setNextToSource] = useState(true)
  const [outputDir, setOutputDir] = useState<string | undefined>(undefined)
  const inputRef = useRef<HTMLInputElement>(null)

  const options: ConvertOptions = useMemo(
    () => ({
      preset,
      targetMB: preset === 'size' ? Number(target) : undefined,
      platform: preset === 'platform' ? platform : undefined,
      maxHeight: cap === 'keep' || preset === 'audio' ? undefined : (Number(cap) as 1080 | 720 | 480),
      audioFormat: preset === 'audio' ? audioFormat : undefined,
      outputDir: nextToSource ? undefined : outputDir
    }),
    [preset, target, platform, cap, audioFormat, nextToSource, outputDir]
  )

  const addPaths = async (paths: string[]): Promise<void> => {
    const fresh = paths.filter((p) => p && !files.some((f) => f.path === p))
    if (!fresh.length) return
    setLoading(true)
    try {
      const infos = await window.api.probeFiles(fresh)
      setFiles((cur) => [...cur, ...infos])
      const bad = infos.filter((i) => i.error)
      if (bad.length) toast(`${bad.length} file${bad.length > 1 ? 's' : ''} could not be read`, 'err')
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

  const chooseOut = async (): Promise<void> => {
    const dir = await window.api.chooseDirectory()
    if (dir) {
      setOutputDir(dir)
      setNextToSource(false)
    }
  }

  const ready = files.filter((f) => !f.error && (preset === 'audio' ? f.hasAudio : f.hasVideo))
  const skipped = files.length - ready.length - files.filter((f) => f.error).length
  const totalOut = ready.reduce((s, f) => s + (estimateOut(f, options) ?? 0), 0)

  // What the platform preset will actually encode, described from the first usable file.
  const platformLine = ((): string | null => {
    if (preset !== 'platform') return null
    const first = ready.find((f) => f.hasVideo)
    if (!first) return null
    const spec = PLATFORMS[platform]
    const t = platformTarget(platform, first, options.maxHeight)
    const parts = [`${t.tier}p`, `${fmtKbps(t.videoKbps)} video`, `${t.audioKbps}k audio`]
    if (t.fpsCap) parts.push(`${t.fpsCap} fps`)
    return `${spec.label}: ${parts.join(' · ')}${ready.length > 1 ? ' (set per file)' : ''}`
  })()

  const convert = async (): Promise<void> => {
    if (!ready.length) return
    await window.api.addConverts(ready.map((f) => ({ input: f.path, options })))
    toast(ready.length === 1 ? 'Conversion added to queue' : `${ready.length} conversions added to queue`, 'ok')
    setFiles([])
    goTo('queue')
  }

  return (
    <>
      <Glass className="hero fade-up">
        <div>
          <h1 className="hero__title">Convert a file.</h1>
          <p className="hero__sub">Shrink a video to a size limit, fit it to a platform's upload bitrate, make it play anywhere, squeeze it with HEVC, or keep just the audio.</p>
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
          <input ref={inputRef} type="file" hidden multiple />
          <div className="dropzone__icon">{loading ? <Spinner /> : <Upload size={22} />}</div>
          <div>
            <p className="dropzone__title">{files.length ? 'Drop more files, or click to browse' : 'Drop video or audio files here'}</p>
            <p className="dropzone__sub">MP4, MKV, MOV, AVI, WebM, MP3, WAV, FLAC and anything else ffmpeg reads</p>
          </div>
        </div>
      </Glass>

      {files.length > 0 && (
        <Glass className="media fade-up">
          <div className="media__side">
            <div className="filelist">
              {files.map((f) => (
                <div key={f.path} className={`filerow${f.error ? ' is-error' : ''}`} title={f.path}>
                  <span className="filerow__icon">{f.hasVideo ? <FileVideo size={16} /> : <FileAudio size={16} />}</span>
                  <div className="filerow__body">
                    <p className="filerow__name">{f.name}</p>
                    <p className="filerow__meta mono">
                      {f.error
                        ? f.error
                        : [
                            f.duration ? fmtClock(f.duration) : null,
                            f.width && f.height ? `${f.width}×${f.height}` : null,
                            f.videoCodec?.toUpperCase() ?? f.audioCodec?.toUpperCase(),
                            fmtBytes(f.size)
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="filerow__x"
                    title="Remove"
                    onClick={() => setFiles((cur) => cur.filter((x) => x.path !== f.path))}
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
              <Button size="sm" variant="ghost" onClick={() => void pick()}>
                <Plus size={14} /> Add files
              </Button>
            </div>
            <div>
              <p className="saveto__label">Save to</p>
              <div className="saveto__row">
                <span className="saveto__path" title={nextToSource ? 'Same folder as each source file' : outputDir}>
                  {nextToSource ? 'Next to each original' : outputDir}
                </span>
                <button type="button" className="linkbtn" onClick={() => void chooseOut()}>
                  Change
                </button>
              </div>
              {!nextToSource && (
                <div style={{ marginTop: 8 }}>
                  <Toggle label="Save next to the originals instead" on={nextToSource} onChange={setNextToSource} />
                </div>
              )}
            </div>
          </div>

          <div className="media__body">
            <h2 className="media__title">
              {files.length === 1 ? files[0].name : `${files.length} files`}
            </h2>
            <div className="opts">
              <div className="opts__row">
                <span className="opts__label">Preset</span>
                <Segmented<ConvertPreset>
                  chips
                  value={preset}
                  onChange={setPreset}
                  options={PRESETS.map((p) => ({ value: p.value, label: p.label }))}
                />
              </div>
              <p className="opts__hint">
                {PRESETS.find((p) => p.value === preset)?.hint}
                {preset !== 'audio' && !CPU_ONLY && (
                  <>
                    {' '}
                    {hw === undefined ? (
                      <Chip>Checking GPU…</Chip>
                    ) : !settings.gpuEncoding ? (
                      <Chip title="GPU encoding is turned off in Settings → Components">CPU encoding</Chip>
                    ) : hw && (preset === 'compress' ? hw.hevc : hw.h264) ? (
                      <Chip tone="ok" title="Encodes on the graphics card; several times faster">
                        GPU · {VENDOR[(preset === 'compress' ? hw.hevc : hw.h264) as string]}
                      </Chip>
                    ) : (
                      <Chip title="No working hardware encoder for this codec on this machine">CPU encoding</Chip>
                    )}
                  </>
                )}
              </p>
              {preset === 'platform' && (
                <>
                  <div className="opts__row">
                    <span className="opts__label">Platform</span>
                    <Segmented<Platform>
                      chips
                      value={platform}
                      onChange={setPlatform}
                      options={PLATFORM_ORDER.map((p) => ({ value: p, label: PLATFORMS[p].label }))}
                    />
                  </div>
                  {platformLine && <p className="opts__hint mono">{platformLine}</p>}
                </>
              )}
              {preset === 'size' && (
                <div className="opts__row">
                  <span className="opts__label">Size</span>
                  <Segmented<Target>
                    chips
                    value={target}
                    onChange={setTarget}
                    options={[
                      { value: '8', label: '8 MB' },
                      { value: '25', label: '25 MB' },
                      { value: '50', label: '50 MB' },
                      { value: '100', label: '100 MB' }
                    ]}
                  />
                </div>
              )}
              {preset !== 'audio' && (
                <div className="opts__row">
                  <span className="opts__label">Resolution</span>
                  <Segmented<Cap>
                    chips
                    value={cap}
                    onChange={setCap}
                    options={[
                      { value: 'keep', label: preset === 'platform' ? 'Auto' : 'Keep' },
                      { value: '1080', label: '1080p' },
                      { value: '720', label: '720p' },
                      { value: '480', label: '480p' }
                    ]}
                  />
                </div>
              )}
              {preset === 'audio' && (
                <div className="opts__row">
                  <span className="opts__label">Format</span>
                  <Segmented<'mp3' | 'm4a'>
                    chips
                    value={audioFormat}
                    onChange={setAudioFormat}
                    options={[
                      { value: 'mp3', label: 'MP3 · 320k' },
                      { value: 'm4a', label: 'M4A · 256k' }
                    ]}
                  />
                </div>
              )}
            </div>

            {skipped > 0 && (
              <div className="media__meta">
                <Chip tone="warn">
                  {skipped} file{skipped > 1 ? 's' : ''} skipped: {preset === 'audio' ? 'no audio track' : 'no video track'}
                </Chip>
              </div>
            )}

            <div className="media__foot">
              <div>
                <p className="est__label">{preset === 'size' ? 'Target per file' : 'Estimated output'}</p>
                <div className="est__value">{totalOut ? `≈ ${fmtBytes(totalOut)}` : '—'}</div>
              </div>
              <Button variant="primary" size="lg" disabled={!ready.length || loading} onClick={() => void convert()}>
                <Wand2 size={18} />
                {ready.length > 1 ? `Convert ${ready.length} files` : 'Convert'}
              </Button>
            </div>
          </div>
        </Glass>
      )}

      {files.length === 0 && (
        <p className="tip fade-up">
          <FolderOpen size={12} style={{ verticalAlign: -2 }} /> Converted files are saved next to the originals with the preset in the name, so nothing is
          ever overwritten.
        </p>
      )}
    </>
  )
}
