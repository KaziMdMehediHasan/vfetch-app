/**
 * Keeps the bundled engines current: yt-dlp, ffmpeg, Deno and whisper.cpp. `checkEngines` only
 * looks (GitHub release metadata, no downloads); `installEngines` applies the chosen ones. A weekly
 * check runs in the background and the renderer asks the user before anything is installed. Only
 * copies in our own bin folder are touched; a copy the OS or a package manager installed is
 * reported as "system" and left alone. Nothing is replaced while a job is running, because Windows
 * will not let a running exe be overwritten.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {
  binDir,
  childEnv,
  denoUrl,
  downloadFile,
  ensureDeno,
  ffmpegZipUrl,
  findFile,
  installFfmpegFrom,
  locate,
  makeRunnable,
  readManifest,
  shippedWhisper,
  unzip,
  updateYtdlp,
  versionOf,
  writeManifest
} from './binaries'
import { ffmpegSources, ffmpegVersionFromBanner, ffmpegVersionFromUrl } from './binaries-util'
import { WHISPER_ASSET, WHISPER_TAG, whisperDir } from './whisper'
import { cmpVersions, isNewerThan, pickRelease, type EngineName, type EngineResult, type GhRelease, type UpdateSummary } from './updates-util'

const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'
export const WEEK = 7 * 24 * 3600 * 1000

async function gh<T>(route: string): Promise<T> {
  const res = await fetch(`https://api.github.com${route}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'vfetch-updater' }
  })
  if (!res.ok) throw new Error(res.status === 403 ? 'GitHub rate limit reached, try again in an hour' : `GitHub API ${res.status} for ${route}`)
  return (await res.json()) as T
}

/** Replace a file in place, keeping the old one until the new one is down (restored on failure). */
function swapFile(target: string, fresh: string): void {
  const old = `${target}.old`
  fs.rmSync(old, { force: true })
  if (fs.existsSync(target)) fs.renameSync(target, old)
  try {
    fs.copyFileSync(fresh, target)
  } catch (e) {
    if (fs.existsSync(old)) fs.renameSync(old, target)
    throw e
  }
  fs.rmSync(old, { force: true })
}

function tmpDir(name: string): string {
  const d = path.join(binDir(), `${name}-update`)
  fs.rmSync(d, { recursive: true, force: true })
  fs.mkdirSync(d, { recursive: true })
  return d
}

/** What a look at one engine found, and how to apply the update when one is available. */
interface Probe {
  result: EngineResult
  apply?: () => Promise<EngineResult>
}

const ytdlpVersion = (file: string): Promise<string> => versionOf(file, ['--version'], (o) => o.split(/\r?\n/)[0] ?? '')
const ffmpegVersion = (file: string): Promise<string> => versionOf(file, ['-version'], ffmpegVersionFromBanner)
const denoVersion = (file: string): Promise<string> => versionOf(file, ['--version'], (o) => /deno (\S+)/.exec(o)?.[1] ?? '')

// ---------- yt-dlp ----------

async function probeYtdlp(): Promise<Probe> {
  const found = await locate('yt-dlp')
  if (!found) return { result: { state: 'missing' } }
  if (found.source === 'system') return { result: { state: 'system' } }
  const installed = await ytdlpVersion(found.path)
  const latest = await gh<GhRelease>('/repos/yt-dlp/yt-dlp/releases/latest')
  if (cmpVersions(latest.tag_name, installed) <= 0) return { result: { state: 'current', version: installed } }
  return {
    result: { state: 'available', version: installed, latest: latest.tag_name },
    apply: async () => ({ state: 'updated', version: await updateYtdlp() })
  }
}

// ---------- ffmpeg ----------

async function probeFfmpeg(): Promise<Probe> {
  const found = await locate('ffmpeg')
  if (!found) return { result: { state: 'missing' } }
  if (found.source === 'system') return { result: { state: 'system' } }
  if (isMac) return probeFfmpegMac(found.path)
  if (!isWin) return { result: { state: 'system' } }
  const installed = await ffmpegVersion(found.path)
  const latest = await gh<GhRelease>('/repos/yt-dlp/FFmpeg-Builds/releases/latest')
  const asset = latest.assets.find((a) => a.name === path.basename(ffmpegZipUrl))
  if (!asset) return { result: { state: 'error', message: 'no Windows build in the latest release' } }
  const installedAt = readManifest().ffmpegInstalledAt ?? fs.statSync(found.path).mtimeMs
  if (!isNewerThan(asset.updated_at, installedAt)) return { result: { state: 'current', version: installed } }
  return {
    result: { state: 'available', version: installed, latest: `build of ${asset.updated_at.slice(0, 10)}` },
    apply: async () => {
      const tmp = tmpDir('ffmpeg')
      const zip = path.join(tmp, 'ffmpeg.zip')
      await downloadFile(asset.browser_download_url, zip, () => {})
      await unzip(zip, tmp)
      for (const name of ['ffmpeg.exe', 'ffprobe.exe']) {
        const fresh = findFile(tmp, name)
        if (fresh) swapFile(path.join(binDir(), name), fresh)
      }
      fs.rmSync(tmp, { recursive: true, force: true })
      writeManifest({ ffmpegInstalledAt: Date.now() })
      return { state: 'updated', version: await ffmpegVersion(found.path) }
    }
  }
}

/** macOS: the build server's "latest" link redirects to a URL that carries the version. */
async function probeFfmpegMac(file: string): Promise<Probe> {
  const src = ffmpegSources(process.platform, process.arch)[0]
  const installed = await ffmpegVersion(file)
  // GET, not HEAD: this server answers every other HEAD with a 404. The redirect has no body to speak of.
  const res = await fetch(src.ffmpeg, { redirect: 'manual' })
  await res.body?.cancel()
  const latest = ffmpegVersionFromUrl(res.headers.get('location'))
  if (!latest) return { result: { state: 'error', message: `${src.name} did not say which build is newest` } }
  if (cmpVersions(latest, installed) <= 0) return { result: { state: 'current', version: installed } }
  return {
    result: { state: 'available', version: installed, latest },
    apply: async () => {
      // Downloaded, signed if needed and test-run in a scratch folder before the old pair is replaced.
      const tmp = tmpDir('ffmpeg')
      try {
        await installFfmpegFrom(src, tmp, () => {})
        for (const name of ['ffmpeg', 'ffprobe']) swapFile(path.join(binDir(), name), path.join(tmp, name))
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true })
      }
      writeManifest({ ffmpegInstalledAt: Date.now() })
      return { state: 'updated', version: await ffmpegVersion(file) }
    }
  }
}

// ---------- Deno ----------

async function probeDeno(): Promise<Probe> {
  const found = await locate('deno')
  const latest = await gh<GhRelease>('/repos/denoland/deno/releases/latest')
  if (!found) {
    return {
      result: { state: 'available', latest: latest.tag_name.replace(/^v/, '') },
      apply: async () => {
        await ensureDeno(() => {})
        const got = await locate('deno')
        return got ? { state: 'updated', version: await denoVersion(got.path) } : { state: 'error', message: 'Deno did not install' }
      }
    }
  }
  if (found.source === 'system') return { result: { state: 'system' } }
  const installed = await denoVersion(found.path)
  if (cmpVersions(latest.tag_name, installed) <= 0) return { result: { state: 'current', version: installed } }
  return {
    result: { state: 'available', version: installed, latest: latest.tag_name.replace(/^v/, '') },
    apply: async () => {
      const tmp = tmpDir('deno')
      const zip = path.join(tmp, 'deno.zip')
      await downloadFile(denoUrl(), zip, () => {})
      await unzip(zip, tmp)
      const fresh = findFile(tmp, isWin ? 'deno.exe' : 'deno')
      if (!fresh) throw new Error('the Deno archive had no executable')
      swapFile(found.path, fresh)
      await makeRunnable(found.path)
      fs.rmSync(tmp, { recursive: true, force: true })
      return { state: 'updated', version: await denoVersion(found.path) }
    }
  }
}

// ---------- whisper.cpp ----------

/** The CLI must at least start and print its help before we trust a new build. */
function smokeTest(cli: string): Promise<boolean> {
  return new Promise((resolve) => {
    const p = spawn(cli, ['--help'], { windowsHide: true, env: childEnv(), cwd: path.dirname(cli) })
    p.on('error', () => resolve(false))
    p.on('close', (code) => resolve(code === 0))
  })
}

async function probeWhisper(): Promise<Probe> {
  // macOS: the engine is part of the app and changes with it.
  if (shippedWhisper()) return { result: { state: 'current', version: WHISPER_TAG } }
  if (!isWin) return { result: { state: 'system' } }
  const dir = whisperDir()
  const cli = ['whisper-cli.exe', 'main.exe'].map((n) => path.join(dir, n)).find((p) => fs.existsSync(p))
  if (!cli) return { result: { state: 'missing' } } // installed by the first transcription, not by the updater
  const installedTag = readManifest().whisperTag ?? WHISPER_TAG
  const releases = await gh<GhRelease[]>('/repos/ggml-org/whisper.cpp/releases?per_page=15')
  const best = pickRelease(releases, WHISPER_ASSET)
  if (!best || best.tag === installedTag) return { result: { state: 'current', version: installedTag } }
  const installedRel = releases.find((r) => r.tag_name === installedTag)
  if (installedRel && installedRel.published_at >= best.publishedAt) return { result: { state: 'current', version: installedTag } }
  return {
    result: { state: 'available', version: installedTag, latest: best.tag },
    apply: async () => {
      const tmp = tmpDir('whisper')
      const zip = path.join(tmp, 'whisper.zip')
      await downloadFile(best.url, zip, () => {})
      await unzip(zip, tmp)
      const fresh = findFile(tmp, 'whisper-cli.exe') ?? findFile(tmp, 'main.exe')
      if (!fresh || !(await smokeTest(fresh))) {
        fs.rmSync(tmp, { recursive: true, force: true })
        return { state: 'error', message: `build ${best.tag} did not start; kept ${installedTag}` }
      }
      for (const ent of fs.readdirSync(path.dirname(fresh), { withFileTypes: true })) {
        if (ent.isFile()) swapFile(path.join(dir, ent.name), path.join(path.dirname(fresh), ent.name))
      }
      fs.rmSync(tmp, { recursive: true, force: true })
      writeManifest({ whisperTag: best.tag })
      return { state: 'updated', version: best.tag }
    }
  }
}

// ---------- orchestration ----------

const PROBES: Record<EngineName, () => Promise<Probe>> = { ytdlp: probeYtdlp, deno: probeDeno, ffmpeg: probeFfmpeg, whisper: probeWhisper }

/** Look at every engine; nothing is downloaded or replaced. */
export async function checkEngines(): Promise<UpdateSummary> {
  const out = {} as UpdateSummary
  for (const name of Object.keys(PROBES) as EngineName[]) {
    try {
      out[name] = (await PROBES[name]()).result
    } catch (e) {
      out[name] = { state: 'error', message: (e as Error).message }
    }
  }
  return out
}

/** Install the named engines. `busy` says whether jobs are running, in which case nothing is replaced. */
export async function installEngines(names: EngineName[], busy: () => boolean): Promise<Partial<UpdateSummary>> {
  const out: Partial<UpdateSummary> = {}
  for (const name of names) {
    if (busy()) {
      out[name] = { state: 'postponed' }
      continue
    }
    try {
      const probe = await PROBES[name]()
      out[name] = probe.apply ? await probe.apply() : probe.result
    } catch (e) {
      out[name] = { state: 'error', message: (e as Error).message }
    }
  }
  return out
}

/** The weekly look: null when it ran less than a week ago. */
export async function runWeekly(lastCheck: number, now = Date.now()): Promise<UpdateSummary | null> {
  if (now - lastCheck < WEEK) return null
  return checkEngines()
}
