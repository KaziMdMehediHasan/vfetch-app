import { describe, expect, it } from 'vitest'
import { ffmpegSources, ffmpegVersionFromBanner, ffmpegVersionFromUrl, looksOffline, whisperExtraArgs } from '../src/main/binaries-util'
import { cmpVersions } from '../src/main/updates-util'

describe('ffmpegSources', () => {
  it('gives macOS a primary and a fallback build per architecture', () => {
    const arm = ffmpegSources('darwin', 'arm64')
    expect(arm.map((s) => s.kind)).toEqual(['zip', 'gz'])
    expect(arm[0].ffmpeg).toBe('https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip')
    expect(arm[0].ffprobe).toBe('https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffprobe.zip')
    expect(arm[1].ffprobe).toBe('https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffprobe-darwin-arm64.gz')
    const intel = ffmpegSources('darwin', 'x64')
    expect(intel[0].ffmpeg).toContain('/macos/amd64/')
    expect(intel[1].ffmpeg).toContain('ffmpeg-darwin-x64.gz')
  })
  it('keeps Windows on the single yt-dlp zip and covers Linux', () => {
    const win = ffmpegSources('win32', 'x64')
    expect(win).toHaveLength(1)
    expect(win[0].ffmpeg).toBe(win[0].ffprobe)
    expect(win[0].ffmpeg).toContain('ffmpeg-master-latest-win64-gpl.zip')
    expect(ffmpegSources('linux', 'arm64')[0].ffmpeg).toContain('ffmpeg-linux-arm64.gz')
  })
})

describe('looksOffline', () => {
  it('recognises connection failures, including ones wrapped in fetch causes', () => {
    expect(looksOffline(new TypeError('fetch failed'))).toBe(true)
    expect(looksOffline(Object.assign(new Error('x'), { cause: Object.assign(new Error('getaddrinfo ENOTFOUND github.com'), { code: 'ENOTFOUND' }) }))).toBe(true)
    expect(looksOffline(new Error('Download stalled: no data for 60 seconds'))).toBe(true)
  })
  it('does not treat a bad server response as offline', () => {
    expect(looksOffline(new Error('Download failed (HTTP 404) for https://example.com/a.zip'))).toBe(false)
    expect(looksOffline(undefined)).toBe(false)
  })
})

describe('whisperExtraArgs', () => {
  it('runs Intel Macs on the CPU and leaves everything else alone', () => {
    expect(whisperExtraArgs('darwin', 'x64')).toEqual(['-ng'])
    expect(whisperExtraArgs('darwin', 'arm64')).toEqual([])
    expect(whisperExtraArgs('win32', 'x64')).toEqual([])
  })
})

describe('ffmpegVersionFromUrl', () => {
  it('reads the version out of the build server redirect', () => {
    expect(ffmpegVersionFromUrl('https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip')).toBe('9.1')
    expect(ffmpegVersionFromUrl('https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.0.1/ffprobe.zip')).toBe('9.0.1')
  })
  it('gives nothing for snapshots, other links or no redirect', () => {
    expect(ffmpegVersionFromUrl('https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip')).toBeNull()
    expect(ffmpegVersionFromUrl('')).toBeNull()
    expect(ffmpegVersionFromUrl(null)).toBeNull()
  })
  it('compares with the version each kind of build prints', () => {
    const installed = (v: string): string => ffmpegVersionFromBanner(`ffmpeg version ${v} Copyright (c) 2000-2026 the FFmpeg developers`)
    expect(installed('9.1-https://www.martin-riedl.de')).toBe('9.1')
    expect(installed('N-125000-gabcdef-20261201')).toBe('N-125000-gabcdef-20261201')
    expect(ffmpegVersionFromBanner('')).toBe('')
    expect(cmpVersions('9.1', installed('9.1-https://www.martin-riedl.de'))).toBe(0)
    expect(cmpVersions('9.1', installed('9.0.1-https://www.martin-riedl.de'))).toBeGreaterThan(0)
    expect(cmpVersions('9.1', installed('6.1.1'))).toBeGreaterThan(0)
  })
})
