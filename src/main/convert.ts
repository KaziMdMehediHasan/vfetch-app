import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { childEnv, ffmpegPath, ffprobePath } from './binaries'
import { parseFps } from './convert-plan'
import type { ProbeInfo } from '@shared/types'

/** Describe a local media file with ffprobe (falls back to ffmpeg's banner when ffprobe is missing). */
export async function probeFile(file: string): Promise<ProbeInfo> {
  const base: ProbeInfo = {
    path: file,
    name: path.basename(file),
    size: 0,
    duration: 0,
    hasVideo: false,
    hasAudio: false
  }
  try {
    base.size = fs.statSync(file).size
  } catch {
    return { ...base, error: 'File not found' }
  }

  const probe = await ffprobePath()
  if (probe) {
    try {
      const out = await run(probe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])
      const j = JSON.parse(out) as {
        format?: { duration?: string }
        streams?: { codec_type?: string; codec_name?: string; width?: number; height?: number; duration?: string; avg_frame_rate?: string; r_frame_rate?: string }[]
      }
      const streams = j.streams ?? []
      const v = streams.find((s) => s.codec_type === 'video' && !/^(png|mjpeg|bmp|gif)$/.test(s.codec_name ?? ''))
      const a = streams.find((s) => s.codec_type === 'audio')
      return {
        ...base,
        duration: Number(j.format?.duration ?? v?.duration ?? a?.duration ?? 0) || 0,
        width: v?.width,
        height: v?.height,
        fps: parseFps(v?.avg_frame_rate) ?? parseFps(v?.r_frame_rate),
        hasVideo: !!v,
        hasAudio: !!a,
        videoCodec: v?.codec_name,
        audioCodec: a?.codec_name
      }
    } catch (e) {
      return { ...base, error: `Not a media file ffmpeg can read (${(e as Error).message.split('\n')[0].slice(0, 80)})` }
    }
  }

  // No ffprobe: read what ffmpeg prints about the input.
  const ff = await ffmpegPath()
  if (!ff) return { ...base, error: 'ffmpeg is not installed' }
  const text = await run(ff, ['-hide_banner', '-i', file]).catch((e: Error & { stderr?: string }) => e.stderr ?? e.message)
  const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text)
  const vid = /Stream #\d+:\d+.*?: Video: (\w+).*?(\d{2,5})x(\d{2,5})/.exec(text)
  const aud = /Stream #\d+:\d+.*?: Audio: (\w+)/.exec(text)
  if (!d && !vid && !aud) return { ...base, error: 'Not a media file ffmpeg can read' }
  return {
    ...base,
    duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
    width: vid ? Number(vid[2]) : undefined,
    height: vid ? Number(vid[3]) : undefined,
    fps: vid ? parseFps(/([\d.]+) fps/.exec(text)?.[1]) : undefined,
    hasVideo: !!vid,
    hasAudio: !!aud,
    videoCodec: vid?.[1],
    audioCodec: aud?.[1]
  }
}

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, env: childEnv(), maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = err as Error & { stderr?: string }
        e.stderr = String(stderr)
        reject(e)
      } else resolve(String(stdout) || String(stderr))
    })
  })
}
