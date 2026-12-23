import { describe, expect, it } from 'vitest'
import { cmpVersions, isNewerThan, pickRelease, summarize, type UpdateSummary } from '../src/main/updates-util'

describe('cmpVersions', () => {
  it('compares dotted versions numerically and ignores a leading v', () => {
    expect(cmpVersions('2026.11.23', '2026.10.26')).toBeGreaterThan(0)
    expect(cmpVersions('2026.10.26', '2026.11.23')).toBeLessThan(0)
    expect(cmpVersions('v2.10.0', '2.9.8')).toBeGreaterThan(0)
    expect(cmpVersions('2.9.8', 'v2.9.8')).toBe(0)
    expect(cmpVersions('2.9', '2.9.0')).toBe(0)
  })
})

describe('pickRelease', () => {
  const rel = (tag: string, published_at: string, names: string[]) => ({
    tag_name: tag,
    published_at,
    assets: names.map((name) => ({ name, browser_download_url: `https://x/${tag}/${name}`, updated_at: published_at }))
  })
  it('takes the newest release that actually ships the asset', () => {
    const r = pickRelease(
      [
        rel('v1.9.5', '2026-10-06T10:00:00Z', []), // tag-only release, no binaries
        rel('b5454', '2026-10-06T09:00:00Z', ['whisper-blas-bin-x64.zip']),
        rel('b5130', '2026-09-11T00:00:00Z', ['whisper-blas-bin-x64.zip'])
      ],
      'whisper-blas-bin-x64.zip'
    )
    expect(r?.tag).toBe('b5454')
    expect(r?.url).toBe('https://x/b5454/whisper-blas-bin-x64.zip')
  })
  it('returns null when no release has it', () => {
    expect(pickRelease([rel('v1', '2026-01-01T00:00:00Z', ['other.zip'])], 'whisper-blas-bin-x64.zip')).toBeNull()
  })
})

describe('isNewerThan', () => {
  it('needs the asset to be republished clearly after the install', () => {
    const installed = Date.parse('2026-11-01T12:00:00Z')
    expect(isNewerThan('2026-11-02T12:00:00Z', installed)).toBe(true)
    expect(isNewerThan('2026-11-01T12:00:30Z', installed)).toBe(false)
    expect(isNewerThan('not a date', installed)).toBe(false)
  })
})

describe('summarize', () => {
  const base: UpdateSummary = {
    ytdlp: { state: 'current' },
    ffmpeg: { state: 'system' },
    deno: { state: 'current' },
    whisper: { state: 'missing' }
  }
  it('says so when nothing changed', () => {
    expect(summarize(base)).toBe('Everything is up to date')
  })
  it('names what can be installed, with the reason for a failed check', () => {
    expect(summarize({ ...base, ytdlp: { state: 'available', version: '2026.11.23', latest: '2026.12.01' }, whisper: { state: 'error', message: 'offline' } })).toBe(
      'Updates available: yt-dlp 2026.12.01 · Could not check whisper.cpp (offline)'
    )
  })
  it('lists updates, postponements and failures', () => {
    expect(summarize({ ...base, ytdlp: { state: 'updated', version: '2026.11.23' }, deno: { state: 'postponed' }, whisper: { state: 'error' } })).toBe(
      'Updated yt-dlp to 2026.11.23 · Deno will update after the current jobs finish · Could not check whisper.cpp'
    )
  })
})
