import { execFile } from 'node:child_process'
import { childEnv } from './binaries'
import type { HwInfo, HwVendor } from '@shared/types'

/**
 * Hardware encoder detection. ffmpeg listing an encoder means it was compiled in, not that the
 * driver on this machine can run it (a GPU may be present with no usable encode library), so
 * each candidate is proven with a tiny real encode. Results are cached for the process.
 */

export const VENDOR_NAME: Record<HwVendor, string> = {
  nvenc: 'NVIDIA NVENC',
  qsv: 'Intel Quick Sync',
  amf: 'AMD AMF',
  mf: 'Windows Media Foundation'
}

/** Encoders to try, best first. MediaFoundation is a last resort and only for H.264. */
export const CANDIDATES: Record<'h264' | 'hevc', { vendor: HwVendor; encoder: string }[]> = {
  h264: [
    { vendor: 'nvenc', encoder: 'h264_nvenc' },
    { vendor: 'qsv', encoder: 'h264_qsv' },
    { vendor: 'amf', encoder: 'h264_amf' },
    { vendor: 'mf', encoder: 'h264_mf' }
  ],
  hevc: [
    { vendor: 'nvenc', encoder: 'hevc_nvenc' },
    { vendor: 'qsv', encoder: 'hevc_qsv' },
    { vendor: 'amf', encoder: 'hevc_amf' }
  ]
}

/** Names of encoders present in `ffmpeg -encoders` output. Pure. */
export function parseEncoderList(text: string): Set<string> {
  const out = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[VAS][.A-Z]{5}\s+(\S+)/.exec(line)
    if (m) out.add(m[1])
  }
  return out
}

let cached: Promise<HwInfo> | null = null
let cachedFor: string | null = null

export function detectHardwareEncoders(ffmpeg: string): Promise<HwInfo> {
  if (cached && cachedFor === ffmpeg) return cached
  cachedFor = ffmpeg
  cached = detect(ffmpeg).catch((): HwInfo => ({ h264: null, hevc: null, tested: {}, checkedAt: Date.now() }))
  return cached
}

export function resetHardwareEncoderCache(): void {
  cached = null
  cachedFor = null
}

async function detect(ffmpeg: string): Promise<HwInfo> {
  // Apple's VideoToolbox is left out on purpose. Measured on an M4 (2026-12-23): a 4K60 cut took
  // twice as long as libx264 veryfast and came out twice as big, HEVC needed 3.5x the size for the
  // same VMAF, and bitrate mode fell apart at the rates "Target size" uses.
  if (process.platform === 'darwin') return { h264: null, hevc: null, tested: {}, checkedAt: Date.now() }
  const listing = await run(ffmpeg, ['-hide_banner', '-encoders'], 15_000).catch(() => '')
  const present = parseEncoderList(listing)
  const info: HwInfo = { h264: null, hevc: null, tested: {}, checkedAt: Date.now() }
  for (const codec of ['h264', 'hevc'] as const) {
    for (const c of CANDIDATES[codec]) {
      if (!present.has(c.encoder)) {
        info.tested[c.encoder] = 'not in this ffmpeg build'
        continue
      }
      const err = await testEncode(ffmpeg, c.encoder)
      info.tested[c.encoder] = err ?? 'ok'
      if (!err) {
        info[codec] = c.vendor
        break
      }
    }
  }
  return info
}

/** A 0.2 s encode of a synthetic frame; null on success, otherwise the first error line. */
async function testEncode(ffmpeg: string, encoder: string): Promise<string | null> {
  const pix = encoder.endsWith('_qsv') ? 'nv12' : 'yuv420p'
  try {
    await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `nullsrc=s=320x240:d=0.2,format=${pix}`, '-c:v', encoder, '-f', 'null', '-'], 12_000)
    return null
  } catch (e) {
    const msg = (e as Error & { stderr?: string }).stderr || (e as Error).message
    return msg.split(/\r?\n/).find((l) => l.trim()) ?? 'failed'
  }
}

function run(file: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, env: childEnv(), timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = err as Error & { stderr?: string }
        e.stderr = String(stderr)
        reject(e)
      } else resolve(String(stdout) + String(stderr))
    })
  })
}
