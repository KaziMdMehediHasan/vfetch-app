import { describe, expect, it } from 'vitest'
import { clipArgs, clipEncoderArgs, clipLabel, clipSeconds, outputTemplate, pickPreview, printedPath } from '../src/main/ytdlp-util'
import { fmtClock, parseClock } from '../src/renderer/src/lib/format'

describe('clipLabel / clipArgs', () => {
  it('labels ranges compactly and with hours when needed', () => {
    expect(clipLabel({ start: 72, end: 108 })).toBe('1m12s-1m48s')
    expect(clipLabel({ start: 0, end: 5.4 })).toBe('0m00s-0m05s')
    expect(clipLabel({ start: 3725, end: 3800 })).toBe('1h02m05s-1h03m20s')
  })
  it('emits a download-sections range with keyframe cuts, never a zero-length one', () => {
    expect(clipArgs({ start: 72, end: 108 })).toEqual([
      '--download-sections',
      '*72.00-108.00',
      '--force-keyframes-at-cuts',
      '--downloader-args',
      'ffmpeg:-progress pipe:2 -nostats -c:v libx264 -preset veryfast -crf 20 -pix_fmt yuv420p -c:a aac -b:a 192k'
    ])
    expect(clipSeconds({ start: 72, end: 108 })).toBe(36)
    expect(clipSeconds({ start: 10, end: 10 })).toBe(0.1)
    expect(clipArgs({ start: 10, end: 10 })[1]).toBe('*10.00-10.10')
    expect(clipArgs({ start: -3, end: 4 })[1]).toBe('*0.00-4.00')
    expect(clipArgs(undefined)).toEqual([])
  })
  it('re-encodes the cut with the proven hardware encoder, a fast CPU preset, VP9 for webm, nothing for audio', () => {
    // Everything rides on the single ffmpeg: key; yt-dlp would drop it for a separate ffmpeg_o key.
    const qsv = clipArgs({ start: 1, end: 2 }, 'mp4', 'qsv')
    expect(qsv.filter((a) => a.startsWith('ffmpeg'))).toHaveLength(1)
    expect(qsv[4]).toMatch(/^ffmpeg:-progress pipe:2 -nostats -c:v h264_qsv .* -c:a aac -b:a 192k$/)
    expect(clipEncoderArgs('mkv', 'nvenc').slice(0, 2)).toEqual(['-c:v', 'h264_nvenc'])
    expect(clipEncoderArgs('mp4', null).slice(0, 4)).toEqual(['-c:v', 'libx264', '-preset', 'veryfast'])
    expect(clipEncoderArgs('webm', 'qsv').slice(0, 2)).toEqual(['-c:v', 'libvpx-vp9'])
    expect(clipEncoderArgs('mp3', 'qsv')).toEqual([])
    expect(clipArgs({ start: 1, end: 2 }, 'm4a', 'qsv')[4]).toBe('ffmpeg:-progress pipe:2 -nostats')
  })
  it('adds the clip range to the filename before the extension in every template form', () => {
    const clip = { start: 72, end: 108 }
    // The default template's title cap tightens for clips so the longer name stays under MAX_PATH.
    expect(outputTemplate(undefined, '', undefined, clip)).toBe('%(title).120B [%(id)s] [clip 1m12s-1m48s].%(ext)s')
    expect(outputTemplate(undefined, '%(title).180B [%(id)s].%(ext)s', undefined, clip)).toBe('%(title).120B [%(id)s] [clip 1m12s-1m48s].%(ext)s')
    expect(outputTemplate('hint', '', undefined, clip)).toBe('hint [clip 1m12s-1m48s].%(ext)s')
    expect(outputTemplate(undefined, '', { index: 2, count: 9 }, clip)).toBe('02 - %(title).160B [%(id)s] [clip 1m12s-1m48s].%(ext)s')
    expect(outputTemplate(undefined, '%(title)s', undefined, clip)).toBe('%(title)s [clip 1m12s-1m48s]')
  })
})

describe('pickPreview', () => {
  const f = (o: Record<string, unknown>): Record<string, unknown> => ({ vcodec: 'avc1', acodec: 'mp4a', ext: 'mp4', protocol: 'https', ...o })
  it('prefers the sharpest progressive mp4 at or under 480p', () => {
    const url = pickPreview([
      f({ url: 'https://a/144', height: 144 }),
      f({ url: 'https://a/360', height: 360 }),
      f({ url: 'https://a/720', height: 720 }),
      f({ url: 'https://a/1080', height: 1080 })
    ])
    expect(url).toBe('https://a/360')
  })
  it('falls back to the smallest stream when everything is above 480p, and skips unplayable ones', () => {
    expect(pickPreview([f({ url: 'https://a/720', height: 720 }), f({ url: 'https://a/1080', height: 1080 })])).toBe('https://a/720')
    expect(
      pickPreview([
        f({ url: 'https://a/v', height: 360, acodec: 'none' }), // video only
        f({ url: 'https://a/hls.m3u8', height: 360, protocol: 'm3u8_native' }), // not progressive
        f({ url: 'https://a/webm', height: 360, ext: 'webm' }),
        f({ height: 360 }) // no url
      ])
    ).toBeUndefined()
  })
})

describe('parseClock / fmtClock', () => {
  it('reads the common ways people type a time', () => {
    expect(parseClock('1:12')).toBe(72)
    expect(parseClock('01:02:05')).toBe(3725)
    expect(parseClock('90')).toBe(90)
    expect(parseClock('1m12s')).toBe(72)
    expect(parseClock('2h')).toBe(7200)
    expect(parseClock('0:05.5')).toBe(5.5)
    expect(Number.isNaN(parseClock('abc'))).toBe(true)
    expect(Number.isNaN(parseClock('1:'))).toBe(true)
  })
  it('formats back to m:ss or h:mm:ss', () => {
    expect(fmtClock(72)).toBe('1:12')
    expect(fmtClock(3725.9)).toBe('1:02:05')
    expect(fmtClock(-1)).toBe('0:00')
  })
})

describe('printedPath', () => {
  it('decodes the JSON-printed path so emoji survive, and passes plain lines through', () => {
    const real = 'C:\\Users\\x\\Ye Kya Ho Gaya \u{1F61C}\u{1F923} [id].mp4'
    expect(printedPath(JSON.stringify(real))).toBe(real)
    expect(printedPath('C:\\Users\\x\\plain.mp4')).toBe('C:\\Users\\x\\plain.mp4')
    expect(printedPath('"not json')).toBe('"not json')
  })
})
