/**
 * Upload targets per platform: the bitrate, resolution, frame-rate and audio a re-encode should aim
 * for so the platform's own transcode starts from a clean, right-sized file. Pure, shared by the
 * main process (ffmpeg arguments) and the renderer (the summary line and size estimate).
 *
 * Video bitrates are kbps for H.264 at up to 30 fps, keyed by the short side of the frame (so a
 * vertical 1080×1920 clip uses the 1080 tier). YouTube's ladder is its published recommendation for
 * SDR uploads; the other platforms publish limits rather than a ladder, so those rows sit at the
 * commonly recommended values inside each platform's limits.
 */
import type { Platform } from './types'

export interface PlatformSpec {
  label: string
  /** Largest short side worth uploading; anything bigger is scaled down */
  maxShort: number
  /** Highest frame rate the platform keeps; faster sources are reduced to this */
  maxFps: 30 | 60
  /** AAC bitrate in kbps */
  audioKbps: number
  /** Video kbps at ≤ 30 fps per short-side tier */
  kbps: Partial<Record<Tier, number>>
}

const TIERS = [360, 480, 720, 1080, 1440, 2160] as const
type Tier = (typeof TIERS)[number]

/** Above 30 fps every platform's guidance is roughly half as much again. */
const HIGH_FPS_FACTOR = 1.5

export const PLATFORMS: Record<Platform, PlatformSpec> = {
  youtube: { label: 'YouTube', maxShort: 2160, maxFps: 60, audioKbps: 384, kbps: { 360: 1000, 480: 2500, 720: 5000, 1080: 8000, 1440: 16000, 2160: 40000 } },
  facebook: { label: 'Facebook', maxShort: 1080, maxFps: 60, audioKbps: 128, kbps: { 360: 1000, 480: 2000, 720: 4000, 1080: 8000 } },
  instagram: { label: 'Instagram', maxShort: 1080, maxFps: 30, audioKbps: 128, kbps: { 360: 1000, 480: 2000, 720: 3500, 1080: 5000 } },
  tiktok: { label: 'TikTok', maxShort: 1080, maxFps: 60, audioKbps: 128, kbps: { 360: 1000, 480: 2000, 720: 4000, 1080: 6000 } },
  x: { label: 'X', maxShort: 1080, maxFps: 60, audioKbps: 128, kbps: { 360: 1000, 480: 2000, 720: 5000, 1080: 8000 } },
  linkedin: { label: 'LinkedIn', maxShort: 1080, maxFps: 60, audioKbps: 128, kbps: { 360: 1000, 480: 2500, 720: 5000, 1080: 8000 } },
  snapchat: { label: 'Snapchat', maxShort: 1080, maxFps: 30, audioKbps: 128, kbps: { 360: 1000, 480: 2000, 720: 3500, 1080: 5000 } }
}

export const PLATFORM_ORDER: Platform[] = ['youtube', 'facebook', 'instagram', 'tiktok', 'x', 'linkedin', 'snapchat']

export interface PlatformTarget {
  /** Short side of the output in pixels; undefined when the source size is unknown */
  short?: number
  /** True when the source is larger than the output and has to be scaled */
  scale: boolean
  /** The ladder tier the bitrate came from (shown as "1080p") */
  tier: number
  videoKbps: number
  audioKbps: number
  /** Set when the source runs faster than the platform keeps */
  fpsCap?: number
}

/** What to encode for `platform` given the source frame; `maxShort` is the user's optional lower cap. */
export function platformTarget(
  platform: Platform,
  src: { width?: number; height?: number; fps?: number },
  maxShort?: number
): PlatformTarget {
  const spec = PLATFORMS[platform]
  const limit = Math.min(spec.maxShort, maxShort ?? Infinity)
  const srcShort = src.width && src.height ? Math.min(src.width, src.height) : undefined
  const short = srcShort ? Math.min(srcShort, limit) : undefined
  const tiers = TIERS.filter((t) => spec.kbps[t] !== undefined)
  // The smallest tier that covers the frame; unknown sizes are assumed to fill the limit.
  const tier = tiers.find((t) => t >= (short ?? limit)) ?? tiers[tiers.length - 1]
  const fps = Math.min(src.fps && src.fps > 0 ? src.fps : 30, spec.maxFps)
  const base = spec.kbps[tier] as number
  return {
    short,
    scale: !!srcShort && srcShort > limit,
    tier,
    videoKbps: Math.round(fps > 32 ? base * HIGH_FPS_FACTOR : base),
    audioKbps: spec.audioKbps,
    fpsCap: src.fps && src.fps > spec.maxFps + 1 ? spec.maxFps : undefined
  }
}

/** "8 Mbps", "2.5 Mbps", "800 kbps" */
export function fmtKbps(kbps: number): string {
  if (kbps < 1000) return `${kbps} kbps`
  const m = kbps / 1000
  return `${Number.isInteger(m) ? m : m.toFixed(1)} Mbps`
}
