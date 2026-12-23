import { describe, expect, it } from 'vitest'
import { bitrateForSize, heightForBitrate, planConversion, progressSeconds, scaleFilter, splitPath, videoCodecArgs } from '../src/main/convert-plan'

const src = { path: 'C:\\Videos\\clip.mov', duration: 120, width: 1920, height: 1080, hasVideo: true, hasAudio: true }

describe('bitrateForSize / heightForBitrate', () => {
  it('derives a video bitrate that lands on the target after audio and overhead', () => {
    // 25 MB over 120 s ≈ 1706 kbps total → minus 128k audio, 3.5% headroom
    const v = bitrateForSize(25, 120, 128)
    expect(v).toBeGreaterThan(1450)
    expect(v).toBeLessThan(1550)
    expect(bitrateForSize(1, 3600, 128)).toBe(120) // never below the floor
    expect(bitrateForSize(25, 0, 128)).toBe(1500) // unknown duration: sane default
  })
  it('caps the resolution when the bitrate cannot carry the pixels', () => {
    expect(heightForBitrate(300, 1080)).toBe(360)
    expect(heightForBitrate(900, 1080)).toBe(480)
    expect(heightForBitrate(2000, 1080)).toBe(720)
    expect(heightForBitrate(4000, 2160)).toBe(1080)
    expect(heightForBitrate(8000, 2160)).toBeUndefined()
    expect(heightForBitrate(300, undefined)).toBeUndefined()
  })
})

describe('scaleFilter / splitPath', () => {
  it('scales down only, keeping even widths', () => {
    expect(scaleFilter(720, 1080)).toEqual(['-vf', 'scale=-2:min(720\\,ih)'])
    expect(scaleFilter(720, 480)).toEqual([])
    expect(scaleFilter(undefined, 1080)).toEqual([])
  })
  it('splits Windows and POSIX paths', () => {
    expect(splitPath('C:\\Videos\\clip.final.mov')).toEqual({ dir: 'C:\\Videos', base: 'clip.final', ext: 'mov' })
    expect(splitPath('/tmp/a')).toEqual({ dir: '/tmp', base: 'a', ext: '' })
  })
})

describe('planConversion', () => {
  it('builds a two-pass H.264 plan for a size target, next to the source', () => {
    const p = planConversion(src, { preset: 'size', targetMB: 25 })
    expect(p.label).toBe('25 MB')
    expect(p.output).toBe('C:\\Videos\\clip - 25 MB.mp4')
    expect(p.passes).toHaveLength(2)
    expect(p.passes[0]).toContain('-pass')
    expect(p.passes[0][p.passes[0].indexOf('-pass') + 1]).toBe('1')
    expect(p.passes[0]).toContain('-an')
    expect(p.passes[1][p.passes[1].indexOf('-pass') + 1]).toBe('2')
    expect(p.passes[1]).toContain('aac')
    expect(p.passes[1].at(-1)).toBe(p.output)
    expect(p.passes[1]).toContain('-progress')
  })
  it('drops to a lower resolution automatically for tiny targets, and honours an explicit cap', () => {
    const tiny = planConversion({ ...src, duration: 600 }, { preset: 'size', targetMB: 8 })
    expect(tiny.passes[1].join(' ')).toMatch(/scale=-2:min\((360|480)\\,ih\)/)
    const capped = planConversion(src, { preset: 'size', targetMB: 100, maxHeight: 720 })
    expect(capped.passes[1].join(' ')).toContain('scale=-2:min(720\\,ih)')
  })
  it('builds compat and compress plans with the right codecs and container flags', () => {
    const c = planConversion(src, { preset: 'compat' })
    expect(c.output.endsWith('clip - H.264.mp4')).toBe(true)
    expect(c.passes[0]).toEqual(expect.arrayContaining(['libx264', '-crf', '20', 'yuv420p', '+faststart']))
    const h = planConversion(src, { preset: 'compress', maxHeight: 1080 })
    expect(h.passes[0]).toEqual(expect.arrayContaining(['libx265', 'hvc1']))
    expect(h.passes[0].join(' ')).not.toContain('scale=') // 1080 source, 1080 cap: no scaling
  })
  it('extracts audio and respects the chosen output folder', () => {
    const a = planConversion(src, { preset: 'audio', audioFormat: 'm4a', outputDir: 'D:\\Out' })
    expect(a.output).toBe('D:\\Out\\clip - audio.m4a')
    expect(a.passes[0]).toEqual(expect.arrayContaining(['-vn', 'aac', '256k']))
    const m = planConversion(src, { preset: 'audio' })
    expect(m.output.endsWith('.mp3')).toBe(true)
    expect(m.passes[0]).toContain('libmp3lame')
  })
  it('omits audio mapping for silent sources', () => {
    const p = planConversion({ ...src, hasAudio: false }, { preset: 'compat' })
    expect(p.passes[0]).toContain('-an')
    expect(p.passes[0]).not.toContain('0:a:0')
  })
})

describe('progressSeconds', () => {
  it('reads ffmpeg -progress lines', () => {
    expect(progressSeconds('out_time_us=61500000')).toBe(61.5)
    expect(progressSeconds('out_time_ms=61500000')).toBe(61.5)
    expect(progressSeconds('out_time=00:01:01.500000')).toBe(61.5)
    expect(progressSeconds('speed=3.2x')).toBeNull()
  })
})

describe('hardware encoders', () => {
  it('parses the encoder listing', async () => {
    const { parseEncoderList, CANDIDATES } = await import('../src/main/hwenc')
    const list = parseEncoderList(
      [
        'Encoders:',
        ' V....D h264_nvenc           NVIDIA NVENC H.264 encoder (codec h264)',
        ' V..... h264_qsv             H.264 (Intel Quick Sync Video acceleration) (codec h264)',
        ' A....D aac_mf               AAC via MediaFoundation (codec aac)',
        ' VFS..D libx264              libx264 H.264 / AVC (codec h264)'
      ].join('\n')
    )
    expect([...list]).toEqual(['h264_nvenc', 'h264_qsv', 'aac_mf', 'libx264'])
    expect(CANDIDATES.h264[0].vendor).toBe('nvenc')
    expect(CANDIDATES.hevc.map((c) => c.vendor)).not.toContain('mf')
  })
  it('routes presets to the detected GPU encoder and keeps the CPU path otherwise', () => {
    const q = planConversion(src, { preset: 'compat' }, { h264: 'qsv', hevc: 'qsv' })
    expect(q.hw).toBe('qsv')
    expect(q.passes[0]).toEqual(expect.arrayContaining(['h264_qsv', '-global_quality', '25', 'nv12']))
    const n = planConversion(src, { preset: 'compress' }, { h264: 'nvenc', hevc: 'nvenc' })
    expect(n.passes[0]).toEqual(expect.arrayContaining(['hevc_nvenc', '-cq', '26', 'hvc1']))
    // size target on a GPU is a single pass with VBR rate control
    const s = planConversion(src, { preset: 'size', targetMB: 25 }, { h264: 'nvenc', hevc: null })
    expect(s.passes).toHaveLength(1)
    expect(s.passes[0]).toEqual(expect.arrayContaining(['h264_nvenc', '-rc', 'vbr', '-multipass', 'fullres', '-maxrate']))
    expect(s.passes[0]).not.toContain('-pass')
    // HEVC requested but only H.264 is accelerated → CPU x265
    const c = planConversion(src, { preset: 'compress' }, { h264: 'qsv', hevc: null })
    expect(c.hw).toBeNull()
    expect(c.passes[0]).toContain('libx265')
    // audio never uses the GPU
    expect(planConversion(src, { preset: 'audio' }, { h264: 'qsv', hevc: 'qsv' }).hw).toBeNull()
  })
  it('maps quality levels onto each vendor\'s knobs', () => {
    expect(videoCodecArgs('h264', { crf: 20 }, 'amf')).toEqual(expect.arrayContaining(['h264_amf', '-qp_i', '20', '-qp_p', '22']))
    expect(videoCodecArgs('h264', { crf: 20 }, 'mf')).toEqual(expect.arrayContaining(['h264_mf', '-rate_control', 'quality', '-quality', '60']))
    expect(videoCodecArgs('hevc', { kbps: 2000 }, 'qsv')).toEqual(expect.arrayContaining(['hevc_qsv', '-b:v', '2000k', '-maxrate', '2500k', '-bufsize', '4000k']))
    expect(videoCodecArgs('h264', { crf: 20 }, null)).toEqual(expect.arrayContaining(['libx264', '-crf', '20']))
  })
})

describe('platform preset', () => {
  it('follows the ladder by short side and frame rate', async () => {
    const { platformTarget, fmtKbps } = await import('../src/shared/platforms')
    expect(platformTarget('youtube', { width: 1920, height: 1080, fps: 30 })).toMatchObject({ tier: 1080, videoKbps: 8000, audioKbps: 384, scale: false })
    expect(platformTarget('youtube', { width: 3840, height: 2160, fps: 59.94 })).toMatchObject({ tier: 2160, videoKbps: 60000 })
    // vertical 4K on Instagram: short side comes down to 1080 and 60 fps is reduced to 30
    expect(platformTarget('instagram', { width: 2160, height: 3840, fps: 60 })).toEqual({ short: 1080, scale: true, tier: 1080, videoKbps: 5000, audioKbps: 128, fpsCap: 30 })
    // a user cap below the platform limit wins; small sources are never scaled up
    expect(platformTarget('tiktok', { width: 1080, height: 1920, fps: 30 }, 720)).toMatchObject({ short: 720, scale: true, tier: 720, videoKbps: 4000 })
    expect(platformTarget('x', { width: 640, height: 360 })).toMatchObject({ short: 360, scale: false, tier: 360, videoKbps: 1000 })
    expect(platformTarget('facebook', {})).toMatchObject({ short: undefined, tier: 1080, videoKbps: 8000 })
    expect([fmtKbps(8000), fmtKbps(2500), fmtKbps(800)]).toEqual(['8 Mbps', '2.5 Mbps', '800 kbps'])
  })
  it('plans one bitrate-targeted H.264 pass named after the platform', () => {
    const p = planConversion({ ...src, fps: 30 }, { preset: 'platform', platform: 'youtube' })
    expect(p.label).toBe('YouTube · 8 Mbps')
    expect(p.output).toBe('C:\\Videos\\clip - YouTube 1080p.mp4')
    expect(p.passes).toHaveLength(1)
    const a = p.passes[0].join(' ')
    expect(a).toContain('-c:v libx264')
    expect(a).toContain('-b:v 8000k -pix_fmt yuv420p -maxrate 10000k -bufsize 16000k')
    expect(a).toContain('-c:a aac -b:a 384k -ar 48000')
    expect(a).not.toContain('-vf')
    expect(a).not.toContain('-pass')
  })
  it('scales the short side, caps the frame rate and leaves the H.264 level to a hardware encoder', () => {
    const tall = { path: '/v/reel.mov', duration: 30, width: 2160, height: 3840, fps: 60, hasVideo: true, hasAudio: false }
    const p = planConversion(tall, { preset: 'platform', platform: 'instagram' }, { h264: 'qsv' })
    const a = p.passes[0].join(' ')
    expect(p.hw).toBe('qsv')
    expect(p.output).toBe('/v/reel - Instagram 1080p.mp4')
    expect(a).toContain('-c:v h264_qsv')
    expect(a).toContain('-b:v 5000k')
    expect(a).toContain('-vf scale=1080:-2 -r 30 -an')
    expect(a).not.toContain('-level')
    const wide = planConversion({ ...src, width: 3840, height: 2160 }, { preset: 'platform', platform: 'facebook', maxHeight: 720 })
    expect(wide.passes[0].join(' ')).toContain('-vf scale=-2:720')
  })
  it('reads frame rates from ffprobe fractions and banner decimals', async () => {
    const { parseFps } = await import('../src/main/convert-plan')
    expect(parseFps('30000/1001')).toBe(29.97)
    expect(parseFps('60/1')).toBe(60)
    expect(parseFps('23.98')).toBe(23.98)
    expect(parseFps('0/0')).toBeUndefined()
    expect(parseFps(undefined)).toBeUndefined()
  })
})
