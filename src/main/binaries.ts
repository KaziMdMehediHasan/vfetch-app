import { app, net } from 'electron'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import { buildSearchPath, certEnv } from './path-util'
import { OFFLINE_MESSAGE, WHISPER_TAG, ffmpegSources, ffmpegVersionFromBanner, looksOffline, type FfmpegSource } from './binaries-util'
import type { BinaryInfo, BinaryStatus, SetupProgress } from '@shared/types'

const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'

export const binDir = (): string => path.join(app.getPath('userData'), 'bin')
const exe = (name: string): string => (isWin ? `${name}.exe` : name)

export function childEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...certEnv(process.platform, process.env, fs.existsSync),
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    // Also what `which` searches, so Homebrew/MacPorts tools are found when launched from Finder.
    PATH: buildSearchPath(binDir(), process.env.PATH, process.platform, process.env.HOME)
  }
}

function run(
  file: string,
  args: string[],
  timeout = 15000
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve) => {
    try {
      execFile(
        file,
        args,
        { timeout, windowsHide: true, maxBuffer: 1024 * 1024 * 8, env: childEnv() },
        (err, stdout, stderr) => {
          resolve({
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
            code: err ? 1 : 0
          })
        }
      )
    } catch (e) {
      // macOS refuses a damaged or wrong-architecture binary by throwing here, not in the callback.
      resolve({ stdout: '', stderr: (e as Error).message, code: 1 })
    }
  })
}

export async function which(cmd: string): Promise<string | null> {
  const { stdout, code } = await run(isWin ? 'where' : 'which', [cmd], 8000)
  if (code !== 0) return null
  const first = stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.length > 0)
  return first ?? null
}

/** Testing switch: behave like a machine with nothing installed (ignore Homebrew, PATH tools). */
export const ignoreSystemTools = (): boolean => process.env.VFETCH_IGNORE_SYSTEM_TOOLS === '1'

export async function locate(name: string): Promise<{ path: string; source: 'bundled' | 'system' } | null> {
  const local = path.join(binDir(), exe(name))
  if (fs.existsSync(local)) return { path: local, source: 'bundled' }
  if (ignoreSystemTools()) return null
  const sys = await which(name)
  return sys ? { path: sys, source: 'system' } : null
}

/**
 * `--version` of a binary, remembered per file size + mtime in the manifest so the probe runs once
 * per build: yt-dlp alone takes ~1.5 s to unpack itself, and status is asked for at every launch.
 */
export async function versionOf(file: string, args: string[], pick: (out: string) => string): Promise<string> {
  let key = ''
  try {
    const st = fs.statSync(file)
    key = `${st.size}:${Math.round(st.mtimeMs)}`
  } catch {
    /* system binaries on PATH may not stat; just run */
  }
  const cached = key ? readManifest().versions?.[file] : undefined
  if (cached && cached.key === key) return cached.version
  // Generous: yt-dlp_macos unpacks itself on first start, which takes long under Rosetta.
  const { stdout, stderr } = await run(file, args, 45_000)
  const version = pick(`${stdout}\n${stderr}`.trim()) || 'unknown'
  if (key && version !== 'unknown') writeManifest({ versions: { ...(readManifest().versions ?? {}), [file]: { key, version } } })
  return version
}

/** Unzip on demand; the zip library is only loaded when something actually needs unpacking. */
export async function unzip(zip: string, dir: string): Promise<void> {
  const { default: extract } = await import('extract-zip')
  await extract(zip, { dir })
}

export async function getStatus(): Promise<BinaryStatus> {
  const [yt, ff, js] = await Promise.all([locateYtdlp(), locateFfmpeg(), locateJsRuntime()])
  return { ytdlp: yt, ffmpeg: ff, jsRuntime: js, whisper: locateWhisper(), ready: Boolean(yt && ff) }
}

/** The whisper-cli that ships inside the macOS app (resources/bin/darwin in development). */
export function shippedWhisper(): string | null {
  if (!isMac) return null
  const p = app.isPackaged
    ? path.join(process.resourcesPath, 'bin', 'whisper-cli')
    : path.join(app.getAppPath(), 'resources', 'bin', 'darwin', 'whisper-cli')
  return fs.existsSync(p) ? p : null
}

/** whisper.cpp: inside the app on macOS, else in bin/whisper with the build tag recorded at install. */
function locateWhisper(): BinaryInfo | null {
  const shipped = shippedWhisper()
  if (shipped) return { path: shipped, version: WHISPER_TAG, source: 'bundled' }
  const dir = path.join(binDir(), 'whisper')
  for (const name of ['whisper-cli', 'main']) {
    const p = path.join(dir, exe(name))
    if (fs.existsSync(p)) return { path: p, version: readManifest().whisperTag ?? 'installed', source: 'bundled' }
  }
  return null
}

/** What we installed and when; lets the updater tell a fresh upstream build from the one we have. */
export interface EngineManifest {
  ffmpegInstalledAt?: number
  whisperTag?: string
  /** `--version` results keyed by binary path, valid while the file's size + mtime match */
  versions?: Record<string, { key: string; version: string }>
}
const manifestFile = (): string => path.join(binDir(), 'engines.json')
export function readManifest(): EngineManifest {
  try {
    return JSON.parse(fs.readFileSync(manifestFile(), 'utf8')) as EngineManifest
  } catch {
    return {}
  }
}
export function writeManifest(patch: EngineManifest): void {
  fs.mkdirSync(binDir(), { recursive: true })
  fs.writeFileSync(manifestFile(), JSON.stringify({ ...readManifest(), ...patch }, null, 2))
}

async function locateYtdlp(): Promise<BinaryInfo | null> {
  const found = await locate('yt-dlp')
  if (!found) return null
  const version = await versionOf(found.path, ['--version'], (o) => o.split(/\r?\n/)[0] ?? '')
  return { ...found, version }
}

async function locateFfmpeg(): Promise<BinaryInfo | null> {
  const found = await locate('ffmpeg')
  if (!found) return null
  const version = await versionOf(found.path, ['-version'], ffmpegVersionFromBanner)
  return { ...found, version }
}

async function locateJsRuntime(): Promise<(BinaryInfo & { name: string }) | null> {
  const deno = await locate('deno')
  if (deno) {
    const version = await versionOf(deno.path, ['--version'], (o) => /deno (\S+)/.exec(o)?.[1] ?? '')
    return { ...deno, version, name: 'deno' }
  }
  const node = await locate('node')
  if (node) {
    const version = await versionOf(node.path, ['--version'], (o) => o.split(/\r?\n/)[0] ?? '')
    return { ...node, version, name: 'node' }
  }
  return null
}

/** Arguments that tell yt-dlp where the helper binaries live. */
export async function envArgs(): Promise<string[]> {
  const args: string[] = []
  const ff = await locate('ffmpeg')
  if (ff) args.push('--ffmpeg-location', path.dirname(ff.path))
  const js = await locateJsRuntime()
  if (js) args.push('--js-runtimes', `${js.name}:${js.path}`)
  return args
}

export async function ytdlpPath(): Promise<string> {
  const found = await locate('yt-dlp')
  if (!found) throw new Error('yt-dlp is not installed. Open Settings and install the components.')
  return found.path
}

// ---------- downloading helpers ----------

export async function downloadFile(
  url: string,
  dest: string,
  onProgress: (got: number, total: number) => void
): Promise<void> {
  // Abort when no bytes arrive for a minute, so a dead connection fails instead of hanging forever.
  const ctl = new AbortController()
  let idle: NodeJS.Timeout | undefined
  const arm = (): void => {
    clearTimeout(idle)
    idle = setTimeout(() => ctl.abort(new Error('Download stalled: no data for 60 seconds')), 60_000)
  }
  arm()
  try {
    await fetchTo(url, dest, ctl.signal, arm, onProgress)
  } catch (e) {
    throw ctl.signal.aborted ? (ctl.signal.reason as Error) : e
  } finally {
    clearTimeout(idle)
  }
}

async function fetchTo(
  url: string,
  dest: string,
  signal: AbortSignal,
  onData: () => void,
  onProgress: (got: number, total: number) => void
): Promise<void> {
  const res = await fetch(url, { redirect: 'follow', signal })
  if (!res.ok || !res.body) throw new Error(`Download failed (HTTP ${res.status}) for ${url}`)
  const total = Number(res.headers.get('content-length') ?? 0)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  const ws = fs.createWriteStream(tmp)
  const reader = res.body.getReader()
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    got += value.byteLength
    onData()
    if (!ws.write(value)) await new Promise<void>((r) => ws.once('drain', () => r()))
    onProgress(got, total)
  }
  await new Promise<void>((resolve, reject) => ws.end((err?: Error | null) => (err ? reject(err) : resolve())))
  fs.renameSync(tmp, dest)
  if (!isWin) fs.chmodSync(dest, 0o755)
}

export function findFile(root: string, name: string): string | null {
  const stack = [root]
  while (stack.length) {
    const dir = stack.pop()!
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name)
      if (ent.isDirectory()) stack.push(p)
      else if (ent.name.toLowerCase() === name.toLowerCase()) return p
    }
  }
  return null
}

export const ytdlpUrl = (): string => {
  const base = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/'
  if (isWin) return `${base}yt-dlp.exe`
  if (isMac) return `${base}yt-dlp_macos`
  return `${base}yt-dlp_linux`
}

export const denoUrl = (): string => {
  const base = 'https://github.com/denoland/deno/releases/latest/download/'
  if (isWin) return `${base}deno-x86_64-pc-windows-msvc.zip`
  if (isMac)
    return `${base}${process.arch === 'arm64' ? 'deno-aarch64-apple-darwin.zip' : 'deno-x86_64-apple-darwin.zip'}`
  return `${base}${process.arch === 'arm64' ? 'deno-aarch64-unknown-linux-gnu.zip' : 'deno-x86_64-unknown-linux-gnu.zip'}`
}

/**
 * Apple Silicon only runs signed code. Downloads keep their own signature (Developer ID for
 * ffmpeg and Deno); anything whose signature does not verify gets an ad-hoc one so it can start.
 */
export async function makeRunnable(file: string): Promise<void> {
  if (isWin) return
  fs.chmodSync(file, 0o755)
  if (!isMac) return
  const ok = await run('/usr/bin/codesign', ['--verify', file])
  if (ok.code !== 0) await run('/usr/bin/codesign', ['--force', '--sign', '-', file], 60_000)
}

/** Fetch ffmpeg and ffprobe, trying each source in turn until one gives working binaries. */
async function installFfmpeg(dir: string, report: (p: SetupProgress) => void): Promise<void> {
  let lastErr: unknown
  for (const src of ffmpegSources(process.platform, process.arch)) {
    try {
      await installFfmpegFrom(src, dir, report)
      return
    } catch (e) {
      lastErr = e
      for (const t of ['ffmpeg', 'ffprobe']) fs.rmSync(path.join(dir, exe(`${t}.new`)), { force: true })
      if (looksOffline(e)) break // another server will not help without a connection
    }
  }
  throw lastErr
}

/**
 * Everything is unpacked, signed and test-run under a `.new` name and only then renamed into place,
 * so nothing else in the app can ever find a half-written tool.
 */
export async function installFfmpegFrom(src: FfmpegSource, dir: string, report: (p: SetupProgress) => void): Promise<void> {
  const tools = ['ffmpeg', 'ffprobe'] as const
  // Windows: one zip holds both executables.
  const urls = src.ffmpeg === src.ffprobe ? [src.ffmpeg] : tools.map((t) => src[t])
  for (let i = 0; i < urls.length; i++) {
    const label = urls.length === 1 ? 'ffmpeg' : tools[i]
    const stage = `Downloading ${label}`
    report({ stage, percent: 0 })
    const tmpFile = path.join(dir, `${label}.download`)
    await downloadFile(urls[i], tmpFile, (g, t) => report({ stage, detail: fmtBytes(g, t), percent: t ? (g / t) * 100 : 0 }))
    report({ stage: `Unpacking ${label}`, percent: 100 })
    const wanted = urls.length === 1 ? tools : [tools[i]]
    if (src.kind === 'zip') {
      const tmp = path.join(dir, `${label}-extract`)
      fs.rmSync(tmp, { recursive: true, force: true })
      await unzip(tmpFile, tmp)
      for (const t of wanted) {
        const found = findFile(tmp, exe(t))
        if (!found) throw new Error(`The ${src.name} download did not contain ${exe(t)}`)
        fs.copyFileSync(found, path.join(dir, exe(`${t}.new`)))
      }
      fs.rmSync(tmp, { recursive: true, force: true })
    } else {
      await pipeline(fs.createReadStream(tmpFile), zlib.createGunzip(), fs.createWriteStream(path.join(dir, exe(`${wanted[0]}.new`))))
    }
    fs.rmSync(tmpFile, { force: true })
  }
  for (const t of tools) {
    const file = path.join(dir, exe(`${t}.new`))
    await makeRunnable(file)
    const probe = await run(file, ['-hide_banner', '-version'], 30_000)
    if (probe.code !== 0) throw new Error(`${t} from ${src.name} did not start on this computer`)
  }
  for (const t of tools) fs.renameSync(path.join(dir, exe(`${t}.new`)), path.join(dir, exe(t)))
}

/** The rolling Windows build; the updater looks its asset up by this name. */
export const ffmpegZipUrl = ffmpegSources('win32', 'x64')[0].ffmpeg

export function fmtBytes(got: number, total: number): string {
  const mb = (n: number): string => `${(n / 1048576).toFixed(1)} MB`
  return total ? `${mb(got)} / ${mb(total)}` : mb(got)
}

/** Thrown when setup cannot reach the internet; the setup screen waits for a connection. */
export class OfflineError extends Error {
  readonly offline = true
  constructor() {
    super(OFFLINE_MESSAGE)
  }
}

let setup: Promise<BinaryStatus> | null = null

/** First-launch install. One run at a time: a second caller gets the run already in progress. */
export function ensureAll(report: (p: SetupProgress) => void): Promise<BinaryStatus> {
  setup ??= installMissing(report)
    .catch((e: unknown) => {
      if (e instanceof OfflineError || looksOffline(e) || !net.isOnline()) throw new OfflineError()
      throw e
    })
    .finally(() => (setup = null))
  return setup
}

/** Resolves once no first-launch install is running, whichever way it ended. */
export async function setupSettled(): Promise<void> {
  await setup?.catch(() => {})
}

async function installMissing(report: (p: SetupProgress) => void): Promise<BinaryStatus> {
  const dir = binDir()
  fs.mkdirSync(dir, { recursive: true })
  const status = await getStatus()
  if (status.ready && status.jsRuntime) {
    report({ stage: 'Ready', percent: 100, done: true })
    return status
  }
  if (!net.isOnline()) throw new OfflineError()

  if (!status.ytdlp) {
    const stage = 'Downloading yt-dlp'
    report({ stage, percent: 0 })
    const fresh = path.join(dir, `${exe('yt-dlp')}.new`)
    await downloadFile(ytdlpUrl(), fresh, (g, t) => report({ stage, detail: fmtBytes(g, t), percent: t ? (g / t) * 100 : 0 }))
    await makeRunnable(fresh)
    fs.renameSync(fresh, path.join(dir, exe('yt-dlp')))
  }

  if (!status.ffmpeg) {
    await installFfmpeg(dir, report)
    writeManifest({ ffmpegInstalledAt: Date.now() })
  }

  if (!status.jsRuntime) await ensureDeno(report)

  report({ stage: 'Ready', percent: 100, done: true })
  return getStatus()
}

/**
 * Deno is yt-dlp's preferred runtime for YouTube's JavaScript challenges; a Node that happens to be
 * on PATH works most of the time but has broken on new player builds, which throttles every
 * download. Fetch Deno into our bin folder whenever it is missing, even if Node is around.
 */
export async function ensureDeno(report: (p: SetupProgress) => void): Promise<void> {
  if (await locate('deno')) return
  const dir = binDir()
  fs.mkdirSync(dir, { recursive: true })
  const stage = 'Downloading JavaScript runtime (Deno)'
  report({ stage, percent: 0 })
  const zip = path.join(dir, 'deno.zip')
  await downloadFile(denoUrl(), zip, (g, t) => report({ stage, detail: fmtBytes(g, t), percent: t ? (g / t) * 100 : 0 }))
  report({ stage: 'Extracting Deno', percent: 100 })
  const tmp = path.join(dir, 'deno-extract')
  fs.rmSync(tmp, { recursive: true, force: true })
  await unzip(zip, tmp)
  const fresh = findFile(tmp, exe('deno'))
  if (!fresh) throw new Error('The Deno archive had no executable')
  await makeRunnable(fresh)
  fs.renameSync(fresh, path.join(dir, exe('deno')))
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.rmSync(zip, { force: true })
}

export async function updateYtdlp(): Promise<string> {
  const found = await locate('yt-dlp')
  if (!found) throw new Error('yt-dlp is not installed')
  if (found.source === 'bundled') {
    const tmp = `${found.path}.new`
    await downloadFile(ytdlpUrl(), tmp, () => {})
    await makeRunnable(tmp)
    fs.renameSync(tmp, found.path)
  } else {
    await new Promise<void>((resolve) => {
      const p = spawn(found.path, ['-U'], { windowsHide: true, env: childEnv() })
      p.on('close', () => resolve())
      p.on('error', () => resolve())
    })
  }
  const st = await locateYtdlp()
  return st?.version ?? 'unknown'
}

/** Full path to ffmpeg (bundled first, then PATH), or null when absent. */
export async function ffmpegPath(): Promise<string | null> {
  return (await locate('ffmpeg'))?.path ?? null
}

/** ffprobe ships beside ffmpeg; look there first, then on PATH. */
export async function ffprobePath(): Promise<string | null> {
  const ff = await ffmpegPath()
  if (ff) {
    const sibling = path.join(path.dirname(ff), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')
    if (fs.existsSync(sibling)) return sibling
  }
  return (await locate('ffprobe'))?.path ?? null
}
