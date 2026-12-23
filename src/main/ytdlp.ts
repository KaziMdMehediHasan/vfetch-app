import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { childEnv, envArgs, ytdlpPath } from './binaries'
import { exportBuiltinCookies } from './cookies'
import { PROGRESS_TEMPLATE } from './progress'
import { getSettings } from './settings'
import { canonicalMediaUrl, cleanError, clipArgs, formatArgs, headerArgs, normalizeInfo, outputTemplate, playlistFolder } from './ytdlp-util'
import type { DownloadOptions, DownloadRequest, HwVendor, MediaInfo, Settings } from '@shared/types'

export { PROGRESS_PREFIX, PROGRESS_TEMPLATE } from './progress'
export { cleanError, sanitizeFilename } from './ytdlp-util'

const isWin = process.platform === 'win32'

/** Flags shared by metadata lookups and downloads. */
export async function commonArgs(settings: Settings, opts?: Partial<DownloadOptions>): Promise<string[]> {
  const args = ['--no-colors', '--newline', '--no-check-certificates', '--ignore-config', ...(await envArgs())]

  const useBuiltin = opts?.useBuiltinCookies || settings.cookieSource === 'builtin'
  if (useBuiltin) {
    const file = await exportBuiltinCookies()
    args.push('--cookies', file)
  } else if (settings.cookieSource !== 'none') {
    args.push('--cookies-from-browser', settings.cookieSource)
  }

  if (settings.proxy.trim()) args.push('--proxy', settings.proxy.trim())
  if (settings.speedLimit.trim()) args.push('--limit-rate', settings.speedLimit.trim())
  args.push(...headerArgs(opts?.headers))
  return args
}

export async function fetchInfo(rawUrl: string, opts?: Partial<DownloadOptions>): Promise<MediaInfo> {
  const url = canonicalMediaUrl(rawUrl)
  const settings = getSettings()
  const bin = await ytdlpPath()
  const args = [...(await commonArgs(settings, opts)), '-J', '--flat-playlist', '--no-warnings']
  if (opts?.noPlaylist) args.push('--no-playlist')
  args.push(url)

  // Flat playlist listings page through YouTube at roughly 100 videos a second or so; a long
  // playlist needs well over the minute a single video does.
  const TIMEOUT_MS = 240_000
  const raw = await new Promise<string>((resolve, reject) => {
    const p = spawn(bin, args, { windowsHide: true, env: childEnv() })
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      p.kill()
      reject(new Error(`Timed out while reading media information (${TIMEOUT_MS / 1000}s).`))
    }, TIMEOUT_MS)
    p.stdout.setEncoding('utf8').on('data', (d: string) => (out += d))
    p.stderr.setEncoding('utf8').on('data', (d: string) => (err += d))
    p.on('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
    p.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0 && out.trim()) resolve(out)
      else reject(new Error(cleanError(err) || `yt-dlp exited with code ${code}`))
    })
  })

  return normalizeInfo(JSON.parse(raw), url)
}

/** `clipHw`: the hardware encoder to re-encode a clip with (null/undefined = CPU); ignored without a clip. */
/** Where a job's file goes: its own folder, else the playlist's folder, else the Settings folder. */
export function resolveOutDir(o: DownloadOptions): string {
  const settings = getSettings()
  return o.outputDir || (o.playlist ? path.join(settings.outputDir, playlistFolder(o.playlist.title)) : settings.outputDir)
}

export async function buildDownloadArgs(req: DownloadRequest, clipHw?: HwVendor | null): Promise<{ bin: string; args: string[]; outDir: string }> {
  const settings = getSettings()
  const bin = await ytdlpPath()
  const o = req.options
  // Playlist entries go into a folder named after the playlist, inside the chosen output folder.
  const outDir = resolveOutDir(o)
  fs.mkdirSync(outDir, { recursive: true })

  const args = [
    ...(await commonArgs(settings, o)),
    '--no-playlist',
    '--continue',
    '--no-simulate',
    '--no-quiet',
    '--progress',
    '--progress-template',
    PROGRESS_TEMPLATE,
    '--print',
    // JSON-encoded (%j) so the path survives the console encoding: yt-dlp strips characters it
    // cannot encode (emoji in titles) from plain --print output, and the file then can't be found.
    'after_move:%(filepath)j',
    '-o',
    path.join(outDir, outputTemplate(o.filenameHint, settings.filenameTemplate, o.playlist, o.clip)),
    '--retries',
    '10',
    '--fragment-retries',
    '10',
    '--concurrent-fragments',
    '4'
  ]
  if (isWin) args.push('--windows-filenames')
  args.push(...formatArgs(o, settings.subtitleLangs))
  args.push(...clipArgs(o.clip, o.container, clipHw))
  if (o.embedThumbnail) args.push('--embed-thumbnail')
  if (o.embedMetadata) args.push('--embed-metadata')
  args.push('--', canonicalMediaUrl(req.url))
  return { bin, args, outDir }
}
