/**
 * Pure helpers for fetching the runtime tools (no Electron, so they are testable): where each
 * platform gets ffmpeg from, and how a failed download is explained to someone non-technical.
 */

export interface FfmpegSource {
  /** Shown in the log when a source fails and the next one is tried */
  name: string
  /** 'zip' holds one executable; 'gz' is the executable gzipped */
  kind: 'zip' | 'gz'
  ffmpeg: string
  ffprobe: string
}

/**
 * Static ffmpeg + ffprobe builds, tried in order. Windows: yt-dlp's FFmpeg builds (one zip with
 * both). macOS: Martin Riedl's builds (current FFmpeg, Developer ID signed, both architectures),
 * then the ffmpeg-static GitHub release as a fallback. Linux: ffmpeg-static only.
 */
export function ffmpegSources(platform: string, arch: string): FfmpegSource[] {
  const fs6 = 'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/'
  if (platform === 'win32') {
    const zip = 'https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip'
    return [{ name: 'yt-dlp FFmpeg-Builds', kind: 'zip', ffmpeg: zip, ffprobe: zip }]
  }
  if (platform === 'darwin') {
    const a = arch === 'arm64' ? 'arm64' : 'amd64'
    const mr = `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${a}/release/`
    const es = arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64'
    return [
      { name: 'ffmpeg.martin-riedl.de', kind: 'zip', ffmpeg: `${mr}ffmpeg.zip`, ffprobe: `${mr}ffprobe.zip` },
      { name: 'ffmpeg-static (GitHub)', kind: 'gz', ffmpeg: `${fs6}ffmpeg-${es}.gz`, ffprobe: `${fs6}ffprobe-${es}.gz` }
    ]
  }
  const es = arch === 'arm64' ? 'linux-arm64' : 'linux-x64'
  return [{ name: 'ffmpeg-static (GitHub)', kind: 'gz', ffmpeg: `${fs6}ffmpeg-${es}.gz`, ffprobe: `${fs6}ffprobe-${es}.gz` }]
}

/**
 * martin-riedl.de answers its "latest" link with a redirect to the actual build, for example
 * `/download/macos/arm64/1795207104_9.1/ffmpeg.zip`: that names the newest version without
 * downloading anything.
 */
export function ffmpegVersionFromUrl(url: string | null | undefined): string | null {
  return /\/\d+_(\d+(?:\.\d+)*)\/ff(?:mpeg|probe)\.zip/.exec(url ?? '')?.[1] ?? null
}

/** The version in `ffmpeg -version`, without the web address some builders append to it. */
export function ffmpegVersionFromBanner(out: string): string {
  return (/ffmpeg version (\S+)/.exec(out)?.[1] ?? '').replace(/-https?:.*$/, '')
}

/** The whisper.cpp build both platforms use: downloaded on Windows, shipped inside the macOS app.
 *  Changing it means rebuilding resources/bin/darwin (scripts/build-whisper-mac.sh). */
export const WHISPER_TAG = 'b5454'

const OFFLINE_CODES = /\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENETDOWN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET)\b/

/** Whether a fetch failure looks like "no connection" rather than a bad server response. */
export function looksOffline(e: unknown): boolean {
  let cur: unknown = e
  for (let depth = 0; cur && depth < 4; depth++) {
    const err = cur as { message?: string; code?: string; name?: string; cause?: unknown }
    const text = `${err.name ?? ''} ${err.code ?? ''} ${err.message ?? ''}`
    if (OFFLINE_CODES.test(text) || /fetch failed|network|stalled/i.test(text)) return true
    cur = err.cause
  }
  return false
}

export const OFFLINE_MESSAGE =
  'No internet connection. VFetch downloads its components once on first launch. Connect to the internet and setup will continue by itself.'

/** Extra whisper-cli flags per machine: Intel Macs run on the CPU, where Metal is unreliable. */
export function whisperExtraArgs(platform: string, arch: string): string[] {
  return platform === 'darwin' && arch !== 'arm64' ? ['-ng'] : []
}
