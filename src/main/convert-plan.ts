/** Pure planning for local conversions: picks bitrates, filters and ffmpeg arguments. */
import type { ConvertOptions, ConvertPreset, HwVendor } from '@shared/types'
import { PLATFORMS, fmtKbps, platformTarget } from '@shared/platforms'

/** Which hardware encoder (if any) to use per codec; null/undefined means the CPU encoder. */
export type HwChoice = { h264?: HwVendor | null; hevc?: HwVendor | null }

export interface Source {
  path: string
  duration: number
  width?: number
  height?: number
  /** Frames per second, when known */
  fps?: number
  hasVideo: boolean
  hasAudio: boolean
}

export interface Plan {
  /** Output file path */
  output: string
  /** ffmpeg argument lists, run in order (two for a two-pass encode) */
  passes: string[][]
  /** Human label, e.g. "25 MB" or "HEVC" */
  label: string
  /** Hardware encoder family used, or null for CPU */
  hw: HwVendor | null
}

/**
 * Video encoder arguments for a codec at either a quality level (CRF-like) or a bitrate target.
 * Each hardware family has its own knobs; the values are chosen to match the CPU presets' look.
 */
export function videoCodecArgs(
  codec: 'h264' | 'hevc',
  mode: { crf: number } | { kbps: number },
  vendor: HwVendor | null | undefined
): string[] {
  const tag = codec === 'hevc' ? ['-tag:v', 'hvc1'] : ['-profile:v', 'high', '-level', '4.1']
  if ('kbps' in mode) {
    const { kbps } = mode
    const rate = ['-b:v', `${kbps}k`, '-maxrate', `${Math.round(kbps * 1.25)}k`, '-bufsize', `${kbps * 2}k`]
    switch (vendor) {
      case 'nvenc':
        return ['-c:v', `${codec}_nvenc`, '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-multipass', 'fullres', ...rate, '-pix_fmt', 'yuv420p', ...tag]
      case 'qsv':
        return ['-c:v', `${codec}_qsv`, '-preset', 'slower', '-look_ahead', '1', ...rate, '-pix_fmt', 'nv12', ...tag]
      case 'amf':
        return ['-c:v', `${codec}_amf`, '-quality', 'quality', '-rc', 'vbr_peak', ...rate, '-pix_fmt', 'yuv420p', ...tag]
      case 'mf':
        return ['-c:v', `${codec}_mf`, '-rate_control', 'pc_vbr', ...rate, '-pix_fmt', 'yuv420p']
      default:
        // CPU: two-pass is set up by the caller
        return ['-c:v', codec === 'hevc' ? 'libx265' : 'libx264', '-preset', 'medium', '-b:v', `${kbps}k`, '-pix_fmt', 'yuv420p']
    }
  }
  const { crf } = mode
  switch (vendor) {
    case 'nvenc':
      return ['-c:v', `${codec}_nvenc`, '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-pix_fmt', 'yuv420p', ...tag]
    case 'qsv':
      // Quick Sync's ICQ scale runs richer than x264 CRF at the same number; offset to match the size.
      return ['-c:v', `${codec}_qsv`, '-preset', 'slower', '-global_quality', String(crf + (codec === 'h264' ? 5 : 1)), '-look_ahead', '1', '-pix_fmt', 'nv12', ...tag]
    case 'amf':
      return ['-c:v', `${codec}_amf`, '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf + 2), '-pix_fmt', 'yuv420p', ...tag]
    case 'mf':
      return ['-c:v', `${codec}_mf`, '-rate_control', 'quality', '-quality', String(Math.max(1, Math.min(100, 100 - crf * 2))), '-pix_fmt', 'yuv420p']
    default:
      return codec === 'hevc'
        ? ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', ...tag]
        : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf), '-pix_fmt', 'yuv420p', ...tag]
  }
}

export const PRESET_LABEL: Record<ConvertPreset, string> = {
  size: 'Target size',
  platform: 'For a platform',
  compat: 'Play anywhere',
  compress: 'Smallest file',
  audio: 'Audio only'
}

const AUDIO_KBPS = 128

/** Split a path into directory, base name and extension without node:path (keeps this testable). */
export function splitPath(p: string): { dir: string; base: string; ext: string } {
  const i = Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))
  const dir = i >= 0 ? p.slice(0, i) : ''
  const file = i >= 0 ? p.slice(i + 1) : p
  const j = file.lastIndexOf('.')
  return { dir, base: j > 0 ? file.slice(0, j) : file, ext: j > 0 ? file.slice(j + 1) : '' }
}

/** Video bitrate (kbps) that lands a two-pass encode on the target size, with headroom for container overhead. */
export function bitrateForSize(targetMB: number, duration: number, audioKbps: number): number {
  if (!(duration > 0)) return 1500
  const totalKbps = (targetMB * 8 * 1024 * 0.965) / duration
  return Math.max(120, Math.floor(totalKbps - audioKbps))
}

/** A height cap that keeps the bitrate reasonable for the pixels it has to cover. */
export function heightForBitrate(kbps: number, sourceHeight: number | undefined): 1080 | 720 | 480 | 360 | undefined {
  if (!sourceHeight) return undefined
  if (kbps < 500 && sourceHeight > 360) return 360
  if (kbps < 1200 && sourceHeight > 480) return 480
  if (kbps < 2500 && sourceHeight > 720) return 720
  if (kbps < 6000 && sourceHeight > 1080) return 1080
  return undefined
}

/** ffmpeg scale filter capping the height while keeping aspect and even dimensions; never upscales. */
export function scaleFilter(maxHeight: number | undefined, sourceHeight: number | undefined): string[] {
  if (!maxHeight) return []
  if (sourceHeight && sourceHeight <= maxHeight) return []
  return ['-vf', `scale=-2:min(${maxHeight}\\,ih)`]
}

/** ffprobe frame rates are fractions ("30000/1001"); the ffmpeg banner prints a decimal. */
export function parseFps(v: string | undefined): number | undefined {
  if (!v) return undefined
  const [n, d] = v.split('/').map(Number)
  const fps = d === undefined ? n : d > 0 ? n / d : NaN
  return Number.isFinite(fps) && fps > 0 && fps < 1000 ? Math.round(fps * 1000) / 1000 : undefined
}

/** Scale so the short side is `short` (width for a vertical clip), keeping aspect and even dimensions. */
export function shortSideFilter(short: number, src: { width?: number; height?: number }): string[] {
  const portrait = !!src.width && !!src.height && src.height > src.width
  return ['-vf', portrait ? `scale=${short}:-2` : `scale=-2:${short}`]
}

/** Drop the fixed H.264 level: 4.1 is too low for 1080p60 and anything larger, so let the encoder pick. */
function withoutLevel(args: string[]): string[] {
  const i = args.indexOf('-level')
  return i < 0 ? args : [...args.slice(0, i), ...args.slice(i + 2)]
}

function outputName(src: Source, suffix: string, ext: string, outputDir?: string): string {
  const { dir, base } = splitPath(src.path)
  const folder = outputDir ?? dir
  const sep = folder.includes('\\') || /^[A-Za-z]:/.test(folder) ? '\\' : '/'
  return `${folder}${folder ? sep : ''}${base} - ${suffix}.${ext}`
}

const COMMON_IN = ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats']
const MP4_OUT = ['-movflags', '+faststart']

export function planConversion(src: Source, o: ConvertOptions, hw?: HwChoice): Plan {
  const audioArgs = src.hasAudio ? ['-c:a', 'aac', '-b:a', `${AUDIO_KBPS}k`] : ['-an']
  const mapV = ['-map', '0:v:0', ...(src.hasAudio ? ['-map', '0:a:0'] : [])]

  if (o.preset === 'audio') {
    const fmt = o.audioFormat ?? 'mp3'
    const codec = fmt === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '320k'] : ['-c:a', 'aac', '-b:a', '256k']
    const output = outputName(src, 'audio', fmt, o.outputDir)
    return {
      output,
      label: fmt.toUpperCase(),
      hw: null,
      passes: [[...COMMON_IN, '-i', src.path, '-vn', '-map', '0:a:0', ...codec, output]]
    }
  }

  if (o.preset === 'platform') {
    // One constrained-VBR pass at the platform's recommended bitrate. The platform re-encodes the
    // upload anyway, so landing exactly on a size matters less than not starving the picture.
    const platform = o.platform ?? 'youtube'
    const t = platformTarget(platform, src, o.maxHeight)
    const vendor = hw?.h264 ?? null
    const name = PLATFORMS[platform].label
    const output = outputName(src, `${name} ${t.tier}p`, 'mp4', o.outputDir)
    const video = withoutLevel(videoCodecArgs('h264', { kbps: t.videoKbps }, vendor))
    const cpuRate = vendor ? [] : ['-maxrate', `${Math.round(t.videoKbps * 1.25)}k`, '-bufsize', `${t.videoKbps * 2}k`, '-profile:v', 'high']
    const scale = t.scale && t.short ? shortSideFilter(t.short, src) : !t.short ? scaleFilter(Math.min(PLATFORMS[platform].maxShort, o.maxHeight ?? Infinity), undefined) : []
    return {
      output,
      label: `${name} · ${fmtKbps(t.videoKbps)}`,
      hw: vendor,
      passes: [
        [
          ...COMMON_IN,
          '-i',
          src.path,
          ...mapV,
          ...video,
          ...cpuRate,
          ...scale,
          ...(t.fpsCap ? ['-r', String(t.fpsCap)] : []),
          ...(src.hasAudio ? ['-c:a', 'aac', '-b:a', `${t.audioKbps}k`, '-ar', '48000'] : ['-an']),
          ...MP4_OUT,
          output
        ]
      ]
    }
  }

  if (o.preset === 'compat') {
    const vendor = hw?.h264 ?? null
    const output = outputName(src, 'H.264', 'mp4', o.outputDir)
    return {
      output,
      label: 'H.264',
      hw: vendor,
      passes: [
        [
          ...COMMON_IN,
          '-i',
          src.path,
          ...mapV,
          ...videoCodecArgs('h264', { crf: 20 }, vendor),
          ...scaleFilter(o.maxHeight, src.height),
          ...audioArgs,
          ...MP4_OUT,
          output
        ]
      ]
    }
  }

  if (o.preset === 'compress') {
    const vendor = hw?.hevc ?? null
    const output = outputName(src, 'HEVC', 'mp4', o.outputDir)
    return {
      output,
      label: 'HEVC',
      hw: vendor,
      passes: [
        [
          ...COMMON_IN,
          '-i',
          src.path,
          ...mapV,
          ...videoCodecArgs('hevc', { crf: 26 }, vendor),
          ...scaleFilter(o.maxHeight, src.height),
          ...audioArgs,
          ...MP4_OUT,
          output
        ]
      ]
    }
  }

  // size: H.264 aimed at the target. CPU = two-pass x264; a hardware encoder does it in one
  // pass with its own rate control (NVENC runs an internal multipass).
  const targetMB = o.targetMB ?? 25
  const audioKbps = src.hasAudio ? (targetMB <= 10 ? 96 : AUDIO_KBPS) : 0
  const vk = bitrateForSize(targetMB, src.duration, audioKbps)
  const autoCap = heightForBitrate(vk, src.height)
  const cap = o.maxHeight && autoCap ? Math.min(o.maxHeight, autoCap) : (o.maxHeight ?? autoCap)
  const output = outputName(src, `${targetMB} MB`, 'mp4', o.outputDir)
  const sizeAudio = src.hasAudio ? ['-c:a', 'aac', '-b:a', `${audioKbps}k`] : ['-an']
  const vendor = hw?.h264 ?? null

  if (vendor) {
    return {
      output,
      label: `${targetMB} MB`,
      hw: vendor,
      passes: [
        [
          ...COMMON_IN,
          '-i',
          src.path,
          ...mapV,
          ...videoCodecArgs('h264', { kbps: vk }, vendor),
          ...scaleFilter(cap, src.height),
          ...sizeAudio,
          ...MP4_OUT,
          output
        ]
      ]
    }
  }

  const { dir, base } = splitPath(output)
  const passlog = `${dir}${dir ? (dir.includes('\\') ? '\\' : '/') : ''}.${base}.2pass`
  const video = [...videoCodecArgs('h264', { kbps: vk }, null), ...scaleFilter(cap, src.height)]
  const nul = process.platform === 'win32' ? 'NUL' : '/dev/null'
  return {
    output,
    label: `${targetMB} MB`,
    hw: null,
    passes: [
      [...COMMON_IN, '-i', src.path, '-map', '0:v:0', ...video, '-pass', '1', '-passlogfile', passlog, '-an', '-f', 'mp4', nul],
      [
        ...COMMON_IN,
        '-i',
        src.path,
        ...mapV,
        ...video,
        '-maxrate',
        `${Math.round(vk * 1.25)}k`,
        '-bufsize',
        `${vk * 2}k`,
        '-pass',
        '2',
        '-passlogfile',
        passlog,
        ...sizeAudio,
        ...MP4_OUT,
        output
      ]
    ]
  }
}

/** Parse one key=value line of `ffmpeg -progress` output into seconds done, or null. */
export function progressSeconds(line: string): number | null {
  const m = /^out_time_(us|ms)=(\d+)/.exec(line.trim())
  if (m) return Number(m[2]) / 1_000_000
  const t = /^out_time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line.trim())
  if (t) return Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3])
  return null
}
