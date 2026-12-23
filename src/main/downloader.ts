import { EventEmitter } from 'node:events'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { childEnv, ffmpegPath } from './binaries'
import { ensureModel, ensureWhisper, whisperThreads } from './whisper'
import { whisperExtraArgs } from './binaries-util'
import { groupSegments, parseWhisperProgress, segmentsFromJson, toMarkdown, toSrt, wordCount, type WhisperJson } from './transcript'
import { planConversion, PRESET_LABEL, progressSeconds, type Plan } from './convert-plan'
import { probeFile } from './convert'
import { detectHardwareEncoders, VENDOR_NAME } from './hwenc'
import { parseProgress, phaseOf, PROGRESS_PREFIX } from './progress'
import { getSettings } from './settings'
import { buildDownloadArgs, cleanError, resolveOutDir } from './ytdlp'
import { clipEncoderArgs, clipLabel, clipSeconds, printedPath } from './ytdlp-util'
import type { ConvertRequest, DownloadRequest, HwVendor, Job, TranscribeRequest } from '@shared/types'

const isWin = process.platform === 'win32'
const ACTIVE = new Set(['starting', 'downloading', 'processing'])

/**
 * Files yt-dlp wrote before a clip run failed (the thumbnail it fetches ahead of
 * `--embed-thumbnail`), so a retry starts clean. yt-dlp's own log names the path through the
 * console encoding, which mangles non-Latin titles, so the file is found by its ASCII clip suffix
 * in the job's folder instead.
 */
function removeSideFiles(job: Job): void {
  const clip = job.options.clip
  if (!clip) return
  const suffix = ` [clip ${clipLabel(clip)}]`
  const dir = resolveOutDir(job.options)
  let names: string[]
  try {
    names = fs.readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (/\.(jpe?g|png|webp)$/i.test(name) && name.slice(0, name.lastIndexOf('.')).endsWith(suffix)) fs.rmSync(path.join(dir, name), { force: true })
  }
}

/** Where a clip job keeps the whole video while it is fetched and cut locally. */
const clipTempDir = (id: string): string => path.join(app.getPath('temp'), `vfetch-clip-${id.slice(0, 8)}`)

/** ffmpeg (the section downloader) could not read the stream: a server refusal or unreadable input. */
function inputRefused(job: Job): boolean {
  const tail = job.log.slice(-60).join('\n')
  return /Server returned 4\d\d|HTTP error 4\d\d|Error opening input|Invalid data found when processing input|Connection reset|Failed to resolve|Protocol not found/i.test(tail)
}

export class Downloader extends EventEmitter {
  jobs: Job[] = []
  private procs = new Map<string, ChildProcess>()
  private stopping = new Set<string>()
  /** Clip jobs whose hardware encode failed and which now run on the CPU */
  private clipCpuOnly = new Set<string>()
  /** Clip jobs whose site refused ffmpeg's direct section fetch: whole download, then a local cut */
  private clipLocal = new Set<string>()
  private timer: NodeJS.Timeout | null = null

  constructor() {
    super()
  }

  // ---------- public API ----------

  add(req: DownloadRequest): Job {
    const job: Job = {
      id: randomUUID(),
      url: req.url,
      title: req.title || req.url,
      thumbnail: req.thumbnail,
      uploader: req.uploader,
      duration: req.duration,
      status: 'queued',
      phase: 'Waiting in queue',
      progress: 0,
      downloaded: 0,
      total: 0,
      speed: 0,
      eta: 0,
      part: 0,
      log: [],
      createdAt: Date.now(),
      options: req.options
    }
    this.jobs.unshift(job)
    this.emitUpdate()
    this.tick()
    return job
  }

  /** Queue a local-file conversion; it runs through the same slots as downloads. */
  addConvert(req: ConvertRequest): Job {
    const o = req.options
    const audio = o.preset === 'audio'
    const job: Job = {
      id: randomUUID(),
      kind: 'convert',
      convert: o,
      url: req.input,
      title: path.basename(req.input),
      status: 'queued',
      phase: 'Waiting in queue',
      progress: 0,
      downloaded: 0,
      total: 0,
      speed: 0,
      eta: 0,
      part: 0,
      log: [],
      createdAt: Date.now(),
      options: {
        quality: 'best',
        container: audio ? (o.audioFormat ?? 'mp3') : 'mp4',
        subtitles: false,
        embedThumbnail: false,
        embedMetadata: false
      }
    }
    this.jobs.unshift(job)
    this.emitUpdate()
    this.tick()
    return job
  }

  addTranscribe(req: TranscribeRequest): Job {
    const job: Job = {
      id: randomUUID(),
      kind: 'transcribe',
      transcribe: { model: req.options?.model ?? getSettings().transcribeModel, source: req.source },
      url: req.input,
      title: req.title ?? path.basename(req.input),
      thumbnail: req.thumbnail,
      duration: req.duration,
      status: 'queued',
      phase: 'Waiting in queue',
      progress: 0,
      downloaded: 0,
      total: 0,
      speed: 0,
      eta: 0,
      part: 0,
      log: [],
      createdAt: Date.now(),
      options: { quality: 'best', container: 'mp4', subtitles: false, embedThumbnail: false, embedMetadata: false }
    }
    this.jobs.unshift(job)
    this.emitUpdate()
    this.tick()
    return job
  }

  pause(id: string): void {
    const job = this.get(id)
    if (!job) return
    if (job.status === 'queued') {
      job.status = 'paused'
      job.phase = 'Paused'
      this.emitUpdate()
      return
    }
    if (ACTIVE.has(job.status)) {
      this.stopping.add(id)
      this.killProc(id)
      job.status = 'paused'
      job.phase = 'Paused'
      job.speed = 0
      job.eta = 0
      this.emitUpdate()
      this.tick()
    }
  }

  resume(id: string): void {
    const job = this.get(id)
    if (!job || !['paused', 'error', 'cancelled'].includes(job.status)) return
    job.status = 'queued'
    job.phase = 'Waiting in queue'
    job.error = undefined
    this.emitUpdate()
    this.tick()
  }

  cancel(id: string): void {
    const job = this.get(id)
    if (!job) return
    if (ACTIVE.has(job.status)) {
      this.stopping.add(id)
      this.killProc(id)
    } else if (job.status !== 'completed') this.dropClipTemp(id)
    job.status = 'cancelled'
    job.phase = 'Cancelled'
    job.speed = 0
    job.eta = 0
    this.emitUpdate()
    this.tick()
  }

  private dropClipTemp(id: string): void {
    if (this.clipLocal.has(id)) fs.rmSync(clipTempDir(id), { recursive: true, force: true })
  }

  remove(id: string): void {
    this.cancel(id)
    this.jobs = this.jobs.filter((j) => j.id !== id)
    this.emitUpdate()
  }

  clearFinished(): void {
    this.jobs = this.jobs.filter((j) => !['completed', 'error', 'cancelled'].includes(j.status))
    this.emitUpdate()
  }

  pauseAll(): void {
    for (const j of this.jobs) if (j.status === 'queued' || ACTIVE.has(j.status)) this.pause(j.id)
  }

  resumeAll(): void {
    for (const j of this.jobs) if (j.status === 'paused') this.resume(j.id)
  }

  shutdown(): void {
    for (const id of this.procs.keys()) {
      this.stopping.add(id)
      this.killProc(id)
    }
  }

  // ---------- internals ----------

  private get(id: string): Job | undefined {
    return this.jobs.find((j) => j.id === id)
  }

  private killProc(id: string): void {
    const p = this.procs.get(id)
    if (!p || !p.pid) return
    if (isWin) {
      spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true }).on('error', () => p.kill())
    } else {
      try {
        process.kill(-p.pid, 'SIGTERM')
      } catch {
        p.kill('SIGTERM')
      }
    }
    this.procs.delete(id)
  }

  private tick(): void {
    const max = Math.max(1, getSettings().maxConcurrent)
    const running = this.jobs.filter((j) => ACTIVE.has(j.status)).length
    const slots = max - running
    if (slots <= 0) return
    const queued = [...this.jobs].reverse().filter((j) => j.status === 'queued')
    for (const job of queued.slice(0, slots)) void this.start(job)
  }

  private async start(job: Job): Promise<void> {
    if (job.kind === 'convert') return this.startConvert(job)
    if (job.kind === 'transcribe') return this.startTranscribe(job)
    job.status = 'starting'
    job.phase = 'Preparing'
    job.part = 0
    job.progress = 0
    job.log = []
    this.emitUpdate()

    // Clips are re-encoded at the cut (see clipArgs): a proven hardware encoder makes that several
    // times faster than x264, and the CPU takes over if the real encode fails (see 'close' below).
    let clipHw: HwVendor | null = null
    if (job.options.clip && !this.clipCpuOnly.has(job.id) && getSettings().gpuEncoding) {
      const ff = await ffmpegPath()
      clipHw = ff ? (await detectHardwareEncoders(ff)).h264 : null
      if (job.status !== 'starting') return // cancelled while probing
    }
    job.hw = job.options.clip && clipHw ? VENDOR_NAME[clipHw] : undefined
    if (this.clipCpuOnly.has(job.id)) pushLog(job, 'Hardware encode failed; cutting the clip on the CPU')

    // Local mode: the site refused ffmpeg's direct fetch of the section (bilibili answers 403 to
    // anything but yt-dlp's own downloader), so the whole video is fetched to a temp folder and the
    // range is cut from the file afterwards (see cutLocally).
    const local = !!job.options.clip && this.clipLocal.has(job.id)
    const tempDir = local ? clipTempDir(job.id) : ''
    const dlOptions = local ? { ...job.options, clip: undefined, embedThumbnail: false, embedMetadata: false, outputDir: tempDir } : job.options
    if (local) pushLog(job, 'The site refuses direct section fetches; downloading the whole video and cutting it locally')

    let bin: string
    let args: string[]
    try {
      ;({ bin, args } = await buildDownloadArgs(
        {
          url: job.url,
          title: job.title,
          thumbnail: job.thumbnail,
          options: dlOptions
        },
        clipHw
      ))
    } catch (e) {
      this.fail(job, (e as Error).message)
      return
    }
    if (job.status !== 'starting') return // cancelled while preparing

    const proc = spawn(bin, args, {
      windowsHide: true,
      env: childEnv(),
      detached: !isWin
    })
    this.procs.set(job.id, proc)

    let stdoutBuf = ''
    let stderrBuf = ''
    let lastPlain = ''
    let errText = ''

    const handleLine = (line: string): void => {
      const l = line.trim()
      if (!l) return
      // Output that trickles in after a pause/cancel must not resurrect the job.
      if (this.stopping.has(job.id) || job.status === 'paused' || job.status === 'cancelled') return
      pushLog(job, l)

      if (l.startsWith(PROGRESS_PREFIX)) {
        this.applyProgress(job, l.slice(PROGRESS_PREFIX.length))
        return
      }
      if (l.startsWith('[download] Destination:')) {
        job.part += 1
        job.status = 'downloading'
        job.phase = job.part > 1 ? `Downloading part ${job.part}` : 'Downloading'
        job.progress = 0
        return
      }
      if (/has already been downloaded/.test(l)) {
        job.status = 'downloading'
        job.progress = 100
        job.phase = 'Already downloaded'
        return
      }
      const phase = phaseOf(l)
      if (phase) {
        job.status = 'processing'
        job.phase = phase
        job.speed = 0
        job.eta = 0
        return
      }
      if (l.startsWith('ERROR:')) {
        errText = l.replace(/^ERROR:\s*/, '')
        return
      }
      if (!l.startsWith('[') && !l.startsWith('WARNING')) lastPlain = printedPath(l)
    }

    proc.stdout.setEncoding('utf8').on('data', (d: string) => {
      stdoutBuf += d
      const parts = stdoutBuf.split(/\r?\n|\r/)
      stdoutBuf = parts.pop() ?? ''
      for (const p of parts) handleLine(p)
      this.emitUpdate()
    })
    // Clip downloads run through ffmpeg, whose `-progress` lines arrive on stderr (see clipArgs).
    const clipLen = job.options.clip ? clipSeconds(job.options.clip) : 0
    const clipStarted = Date.now()
    const onClipProgress = (t: string): boolean => {
      if (!clipLen) return false
      const secs = progressSeconds(t)
      if (secs !== null) {
        if (job.status === 'starting') job.status = 'downloading'
        if (job.phase !== 'Cutting clip') job.phase = 'Cutting clip'
        job.progress = Math.min(99, (secs / clipLen) * 100)
        const elapsed = (Date.now() - clipStarted) / 1000
        const rate = elapsed > 0 ? secs / elapsed : 0
        job.eta = rate > 0 ? Math.max(0, (clipLen - secs) / rate) : 0
        return true
      }
      return /^(frame|fps|stream_|bitrate|total_size|dup_frames|drop_frames|speed|progress)=/.test(t)
    }
    proc.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderrBuf += d
      const parts = stderrBuf.split(/\r?\n|\r/)
      stderrBuf = parts.pop() ?? ''
      let moved = false
      for (const p of parts) {
        const t = p.trim()
        if (!t) continue
        if (onClipProgress(t)) {
          moved = true
          continue
        }
        pushLog(job, t)
        if (t.startsWith('ERROR:')) errText = t.replace(/^ERROR:\s*/, '')
      }
      if (moved) this.emitUpdate()
    })

    proc.on('error', (e) => {
      this.procs.delete(job.id)
      this.fail(job, e.message)
      this.tick()
    })

    proc.on('close', (code) => {
      if (stdoutBuf.trim()) handleLine(stdoutBuf)
      this.procs.delete(job.id)
      if (this.stopping.has(job.id)) {
        this.stopping.delete(job.id)
        // A paused clip keeps its partial video to resume from; a cancelled one must not leave it behind.
        if (job.status === 'cancelled') this.dropClipTemp(job.id)
        this.tick()
        return
      }
      if (code === 0 && local) {
        if (!lastPlain || !fs.existsSync(lastPlain)) {
          this.fail(job, 'The full download finished but its file was not found')
        } else {
          void this.cutLocally(job, lastPlain, tempDir, this.clipCpuOnly.has(job.id) ? null : clipHw)
          return
        }
      } else if (code === 0) {
        job.status = 'completed'
        job.phase = 'Completed'
        job.progress = 100
        job.speed = 0
        job.eta = 0
        job.finishedAt = Date.now()
        if (lastPlain && fs.existsSync(lastPlain)) {
          job.filepath = lastPlain
          try {
            job.total = fs.statSync(lastPlain).size
            job.downloaded = job.total
          } catch {
            /* ignore */
          }
          // Trends → Transcribe: the download was only a means to the transcript.
          if (job.options.transcribeAfter)
            this.addTranscribe({ input: lastPlain, title: job.title, thumbnail: job.thumbnail, duration: job.duration, source: job.url })
        }
      } else if (job.options.clip && !local && (inputRefused(job) || !clipHw || this.clipCpuOnly.has(job.id))) {
        // ffmpeg could not read the stream at all (403, bad data), or both encoders failed on the
        // section: fetch the whole video with yt-dlp's own downloader and cut the range locally.
        removeSideFiles(job)
        this.clipLocal.add(job.id)
        job.status = 'queued'
        job.phase = 'Direct section fetch refused; fetching the whole video'
        job.progress = 0
        this.emitUpdate()
        this.tick()
        return
      } else if (clipHw && !this.clipCpuOnly.has(job.id)) {
        // Some drivers pass the 0.2 s test encode and choke on real input: cut again on the CPU.
        removeSideFiles(job)
        this.clipCpuOnly.add(job.id)
        job.status = 'queued'
        job.phase = `${job.hw} failed; retrying on the CPU`
        job.progress = 0
        this.emitUpdate()
        this.tick()
        return
      } else {
        if (local) fs.rmSync(tempDir, { recursive: true, force: true })
        if (job.options.clip) removeSideFiles(job)
        this.fail(job, errText || cleanError(job.log.join('\n')) || `yt-dlp exited with code ${code}`)
      }
      this.emitUpdate()
      this.tick()
    })
  }

  /**
   * Local clip cut: the whole video sits in `full` (a temp folder); cut the job's range into the
   * job's output folder with the same encoder choice as a section download, retry on the CPU if the
   * hardware encoder fails on real input, then drop the temp copy.
   */
  private async cutLocally(job: Job, full: string, tempDir: string, hw: HwVendor | null): Promise<void> {
    const clip = job.options.clip!
    const ff = await ffmpegPath()
    if (!ff) {
      this.fail(job, 'ffmpeg is not installed. Install it from Settings → Components.')
      this.tick()
      return
    }
    const ext = path.extname(full).slice(1) || job.options.container
    const stem = path.basename(full, path.extname(full))
    const outDir = resolveOutDir(job.options)
    const out = path.join(outDir, `${stem} [clip ${clipLabel(clip)}].${ext}`)
    const len = clipSeconds(clip)
    const container = job.options.container
    const audioOnly = container === 'mp3' || container === 'm4a'
    const run = async (vendor: HwVendor | null): Promise<'ok' | 'stopped' | string> => {
      job.hw = vendor ? VENDOR_NAME[vendor] : undefined
      job.status = 'processing'
      job.phase = 'Cutting clip'
      job.progress = 0
      this.emitUpdate()
      const enc = audioOnly ? ['-c', 'copy'] : clipEncoderArgs(container, vendor)
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-ss', String(Math.max(0, clip.start)), '-t', String(len), '-i', full, ...enc, '-metadata', `title=${job.title}`, '-progress', 'pipe:1', '-nostats', out]
      return this.runFfmpeg(job, ff, args, len, 0, 1)
    }
    try {
      fs.mkdirSync(outDir, { recursive: true })
      let r = await run(hw)
      if (r !== 'ok' && r !== 'stopped' && hw) {
        pushLog(job, `${VENDOR_NAME[hw]} failed (${r}); cutting on the CPU`)
        fs.rmSync(out, { force: true })
        r = await run(null)
      }
      if (r === 'stopped' || this.stopping.has(job.id)) return
      if (r !== 'ok') {
        this.fail(job, r)
        return
      }
      job.status = 'completed'
      job.phase = 'Completed'
      job.progress = 100
      job.speed = 0
      job.eta = 0
      job.finishedAt = Date.now()
      job.filepath = out
      try {
        job.total = fs.statSync(out).size
        job.downloaded = job.total
      } catch {
        /* ignore */
      }
      if (job.options.transcribeAfter) this.addTranscribe({ input: out, title: job.title, thumbnail: job.thumbnail, duration: job.duration, source: job.url })
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
      this.emitUpdate()
      this.tick()
    }
  }

  private applyProgress(job: Job, payload: string): void {
    const p = parseProgress(payload)
    job.downloaded = p.downloaded
    job.total = p.total
    job.speed = p.speed
    job.eta = p.eta
    if (p.progress !== null) job.progress = p.progress
    if (!p.finished && job.status !== 'processing') {
      job.status = 'downloading'
      if (!job.phase.startsWith('Downloading')) job.phase = 'Downloading'
    }
  }

  /**
   * Run a conversion plan with ffmpeg: one or two passes, progress from `-progress pipe:1`.
   * Pausing kills ffmpeg; resuming starts the plan over (ffmpeg cannot resume an encode).
   */
  private async startConvert(job: Job): Promise<void> {
    job.status = 'starting'
    job.phase = 'Reading file'
    job.progress = 0
    job.log = []
    job.speed = 0
    job.eta = 0
    this.emitUpdate()

    const ff = await ffmpegPath()
    if (!ff) return this.fail(job, 'ffmpeg is not installed. Install it from Settings → Components.')
    const info = await probeFile(job.url)
    if (info.error) return this.fail(job, info.error)
    if (job.status !== 'starting') return // cancelled while probing
    const o = job.convert!
    if (o.preset !== 'audio' && !info.hasVideo) return this.fail(job, 'This file has no video track. Use Audio only.')
    if (o.preset === 'audio' && !info.hasAudio) return this.fail(job, 'This file has no audio track.')

    const source = {
      path: job.url,
      duration: info.duration,
      width: info.width,
      height: info.height,
      fps: info.fps,
      hasVideo: info.hasVideo,
      hasAudio: info.hasAudio
    }
    job.duration = info.duration
    job.total = info.size

    // Prefer a hardware encoder that proved itself on this machine; fall back to the CPU if the
    // real encode still fails (some drivers accept a test clip and choke on real input).
    const hwInfo = getSettings().gpuEncoding ? await detectHardwareEncoders(ff) : null
    let plan: Plan = planConversion(source, o, hwInfo ? { h264: hwInfo.h264, hevc: hwInfo.hevc } : undefined)
    job.hw = plan.hw ? VENDOR_NAME[plan.hw] : undefined
    try {
      fs.mkdirSync(path.dirname(plan.output), { recursive: true })
    } catch {
      /* ffmpeg will report it */
    }

    const runPlan = async (): Promise<'ok' | 'stopped' | string> => {
      const passes = plan.passes.length
      for (let p = 0; p < passes; p++) {
        if (job.status !== 'starting' && job.status !== 'downloading') return 'stopped'
        job.status = 'downloading'
        const label = (o.preset === 'platform' ? plan.label : PRESET_LABEL[o.preset]) + (job.hw ? ` · ${job.hw}` : '')
        job.phase = passes > 1 ? `${label} · pass ${p + 1} of ${passes}` : label
        this.emitUpdate()
        const r = await this.runFfmpeg(job, ff, plan.passes[p], info.duration, p, passes)
        if (r !== 'ok') return r
      }
      return 'ok'
    }

    let result = await runPlan()
    if (result !== 'ok' && result !== 'stopped' && plan.hw) {
      pushLog(job, `${job.hw} failed (${result}); retrying on the CPU`)
      fs.rmSync(plan.output, { force: true })
      plan = planConversion(source, o)
      job.hw = undefined
      job.progress = 0
      result = await runPlan()
    }
    if (result === 'stopped' || this.stopping.has(job.id)) return
    if (result !== 'ok') {
      this.fail(job, result)
      this.tick()
      return
    }

    job.status = 'completed'
    job.phase = 'Completed'
    job.progress = 100
    job.speed = 0
    job.eta = 0
    job.finishedAt = Date.now()
    job.filepath = plan.output
    try {
      job.total = fs.statSync(plan.output).size
      job.downloaded = job.total
    } catch {
      /* ignore */
    }
    // Two-pass log files are scratch; clean them up.
    const { dir, name } = path.parse(plan.output)
    for (const f of [`.${name}.2pass-0.log`, `.${name}.2pass-0.log.mbtree`]) fs.rmSync(path.join(dir, f), { force: true })
    this.emitUpdate()
    this.tick()
  }

  /** One ffmpeg pass; resolves 'ok', 'stopped' (pause/cancel, already handled), or an error message. */
  private runFfmpeg(job: Job, ff: string, args: string[], duration: number, pass: number, passes: number): Promise<'ok' | 'stopped' | string> {
    return new Promise((resolve) => {
      const proc = spawn(ff, args, { windowsHide: true, env: childEnv(), detached: !isWin })
      this.procs.set(job.id, proc)
      let buf = ''
      let err = ''
      const started = Date.now()
      proc.stdout.setEncoding('utf8').on('data', (d: string) => {
        buf += d
        const lines = buf.split(/\r?\n/)
        buf = lines.pop() ?? ''
        for (const line of lines) {
          const secs = progressSeconds(line)
          if (secs !== null && duration > 0) {
            const within = Math.min(1, secs / duration)
            job.progress = Math.min(100, ((pass + within) / passes) * 100)
            const elapsed = (Date.now() - started) / 1000
            const rate = elapsed > 0 ? secs / elapsed : 0 // media seconds per wall second
            job.speed = 0
            job.eta = rate > 0 ? Math.max(0, (duration - secs) / rate + (passes - pass - 1) * (duration / rate)) : 0
          }
        }
        this.emitUpdate()
      })
      proc.stderr.setEncoding('utf8').on('data', (d: string) => {
        err += d
        pushLog(job, d.trim())
      })
      proc.on('error', (e) => {
        this.procs.delete(job.id)
        resolve(e.message)
      })
      proc.on('close', (code) => {
        this.procs.delete(job.id)
        if (this.stopping.has(job.id)) {
          this.stopping.delete(job.id)
          this.tick()
          resolve('stopped')
          return
        }
        if (code === 0) resolve('ok')
        else {
          const last = err.trim().split(/\r?\n/).filter(Boolean).at(-1) ?? `ffmpeg exited with code ${code}`
          resolve(last.slice(0, 300))
        }
      })
    })
  }

  /**
   * Transcribe: make sure whisper.cpp and the model are here (first use downloads them), pull
   * the audio out as 16 kHz mono WAV with ffmpeg, run whisper-cli, then write `<name>.transcript.md`
   * (timestamped paragraphs) and `<name>.transcript.srt` next to the media file.
   */
  private async startTranscribe(job: Job): Promise<void> {
    job.status = 'starting'
    job.phase = 'Preparing'
    job.progress = 0
    job.log = []
    job.speed = 0
    job.eta = 0
    this.emitUpdate()

    const o = job.transcribe!
    const report = (phase: string, percent: number): void => {
      job.phase = phase
      job.progress = percent
      this.emitUpdate()
    }
    const wav = path.join(app.getPath('temp'), `vfetch-${job.id}.wav`)
    const { dir, name } = path.parse(job.url)
    const outBase = path.join(dir, `${name}.transcript`)
    try {
      const ff = await ffmpegPath()
      if (!ff) return this.fail(job, 'ffmpeg is not installed. Install it from Settings → Components.')
      const cli = await ensureWhisper(report)
      const model = await ensureModel(o.model, report)
      if (job.status !== 'starting') return // paused or cancelled during the downloads
      const info = await probeFile(job.url)
      if (info.error) return this.fail(job, info.error)
      if (!info.hasAudio) return this.fail(job, 'This file has no audio track to transcribe.')
      if (job.status !== 'starting') return
      job.duration = job.duration || info.duration

      job.status = 'downloading'
      job.phase = 'Extracting audio'
      job.progress = 0
      this.emitUpdate()
      const wavArgs = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', '-i', job.url, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav]
      const r1 = await this.runFfmpeg(job, ff, wavArgs, info.duration, 0, 1)
      if (r1 === 'stopped') return
      if (r1 !== 'ok') {
        this.fail(job, r1)
        this.tick()
        return
      }

      job.phase = `Transcribing · ${o.model} model`
      job.progress = 0
      this.emitUpdate()
      const args = ['-m', model, '-f', wav, '-l', 'auto', '-t', String(whisperThreads()), ...whisperExtraArgs(process.platform, process.arch), '-pp', '-np', '-oj', '-of', outBase]
      const r2 = await this.runWhisper(job, cli, args)
      if (r2 === 'stopped') return
      if (r2 !== 'ok') {
        this.fail(job, r2)
        this.tick()
        return
      }

      const json = JSON.parse(fs.readFileSync(`${outBase}.json`, 'utf8')) as WhisperJson
      const segs = segmentsFromJson(json)
      const paras = groupSegments(segs)
      const md = toMarkdown(
        { title: job.title, source: o.source ?? path.basename(job.url), duration: job.duration, language: json.result?.language, model: o.model },
        paras
      )
      fs.writeFileSync(`${outBase}.md`, md, 'utf8')
      fs.writeFileSync(`${outBase}.srt`, toSrt(segs), 'utf8')
      fs.rmSync(`${outBase}.json`, { force: true })

      job.status = 'completed'
      job.phase = `Transcript saved · ${wordCount(paras).toLocaleString()} words`
      job.progress = 100
      job.finishedAt = Date.now()
      job.filepath = `${outBase}.md`
      job.total = Buffer.byteLength(md)
      job.downloaded = job.total
      this.emitUpdate()
      this.tick()
    } catch (e) {
      const now = job.status as string // pause or cancel may have changed it while we awaited
      if (this.stopping.has(job.id) || now === 'paused' || now === 'cancelled') return
      this.fail(job, (e as Error).message)
      this.tick()
    } finally {
      fs.rmSync(wav, { force: true })
    }
  }

  /** One whisper-cli run; progress comes from its `-pp` callback lines. */
  private runWhisper(job: Job, cli: string, args: string[]): Promise<'ok' | 'stopped' | string> {
    return new Promise((resolve) => {
      const proc = spawn(cli, args, { windowsHide: true, env: childEnv(), cwd: path.dirname(cli), detached: !isWin })
      this.procs.set(job.id, proc)
      let err = ''
      const started = Date.now()
      const onLine = (line: string): void => {
        const pct = parseWhisperProgress(line)
        if (pct === null) return
        job.progress = Math.min(100, pct)
        const elapsed = (Date.now() - started) / 1000
        job.eta = pct > 0 ? Math.max(0, (elapsed * (100 - pct)) / pct) : 0
        this.emitUpdate()
      }
      const feed = (chunk: string, keep: boolean): void => {
        for (const line of chunk.split(/\r?\n/)) {
          if (!line.trim()) continue
          onLine(line)
          if (keep && parseWhisperProgress(line) === null) pushLog(job, line.trim())
        }
      }
      proc.stdout.setEncoding('utf8').on('data', (d: string) => feed(d, false))
      proc.stderr.setEncoding('utf8').on('data', (d: string) => {
        err += d
        feed(d, true)
      })
      proc.on('error', (e) => {
        this.procs.delete(job.id)
        resolve(e.message)
      })
      proc.on('close', (code) => {
        this.procs.delete(job.id)
        if (this.stopping.has(job.id)) {
          this.stopping.delete(job.id)
          this.tick()
          resolve('stopped')
          return
        }
        if (code === 0) resolve('ok')
        else {
          const last = err.trim().split(/\r?\n/).filter((l) => l && parseWhisperProgress(l) === null).at(-1) ?? `whisper exited with code ${code}`
          resolve(last.slice(0, 300))
        }
      })
    })
  }

  private fail(job: Job, message: string): void {
    job.status = 'error'
    job.phase = 'Failed'
    job.error = message
    job.speed = 0
    job.eta = 0
    job.finishedAt = Date.now()
    this.emitUpdate()
  }

  private emitUpdate(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.emit('update', this.jobs)
    }, 120)
  }
}

function pushLog(job: Job, line: string): void {
  if (line.startsWith(PROGRESS_PREFIX)) return
  job.log.push(line)
  if (job.log.length > 200) job.log.splice(0, job.log.length - 200)
}

