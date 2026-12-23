import { describe, expect, it } from 'vitest'
import { cleanIpcError, ensureProtocol, fmtBytes, fmtDuration, fmtEta, fmtSpeed, hostOf, isUrl } from '../src/renderer/src/lib/format'

describe('fmtBytes / fmtSpeed', () => {
  it('scales units and picks sensible precision', () => {
    expect(fmtBytes(0)).toBe('—')
    expect(fmtBytes(512)).toBe('512 B')
    expect(fmtBytes(1536)).toBe('1.5 KB')
    expect(fmtBytes(181_649_549)).toBe('173 MB')
    expect(fmtBytes(5 * 1024 ** 4)).toBe('5.0 TB')
    expect(fmtSpeed(2048)).toBe('2.0 KB/s')
    expect(fmtSpeed(undefined)).toBe('—')
  })
})

describe('fmtDuration / fmtEta', () => {
  it('formats durations as m:ss or h:mm:ss', () => {
    expect(fmtDuration(19)).toBe('0:19')
    expect(fmtDuration(61.4)).toBe('1:01')
    expect(fmtDuration(3725)).toBe('1:02:05')
    expect(fmtDuration(undefined)).toBe('')
  })
  it('formats ETAs with the right unit', () => {
    expect(fmtEta(0)).toBe('—')
    expect(fmtEta(42)).toBe('42s')
    expect(fmtEta(125)).toBe('2m 05s')
    expect(fmtEta(3700)).toBe('1h 01m')
  })
})

describe('url helpers', () => {
  it('extracts hosts and recognises URL-ish text', () => {
    expect(hostOf('https://www.youtube.com/watch?v=1')).toBe('youtube.com')
    expect(hostOf('garbage')).toBe('garbage')
    expect(isUrl('youtube.com/watch?v=1')).toBe(true)
    expect(isUrl('https://x.com/a/b')).toBe(true)
    expect(isUrl('just words')).toBe(false)
    expect(ensureProtocol('example.com')).toBe('https://example.com')
    expect(ensureProtocol('http://example.com')).toBe('http://example.com')
  })
})

describe('cleanIpcError', () => {
  it('drops the Electron IPC prefix and the error class name', () => {
    expect(cleanIpcError("Error invoking remote method 'binaries:ensure': Error: No internet connection.")).toBe('No internet connection.')
    expect(cleanIpcError("Error invoking remote method 'x': TypeError: fetch failed")).toBe('fetch failed')
    expect(cleanIpcError('Plain message')).toBe('Plain message')
  })
})

describe('count formatters (Trends)', () => {
  it('compacts counts the way platforms show them', async () => {
    const { fmtCompact, fmtAgo, fmtMultiplier, fmtPct } = await import('../src/renderer/src/lib/format')
    expect(fmtCompact(950)).toBe('950')
    expect(fmtCompact(12_400)).toBe('12.4K')
    expect(fmtCompact(123_456)).toBe('123K')
    expect(fmtCompact(1_234_567)).toBe('1.2M')
    expect(fmtCompact(3_000_000_000)).toBe('3B')
    expect(fmtCompact(undefined)).toBe('—')
    expect(fmtMultiplier(4.26)).toBe('×4.3')
    expect(fmtMultiplier(12.4)).toBe('×12')
    expect(fmtMultiplier(undefined)).toBe('')
    expect(fmtPct(0.0432)).toBe('4.3%')
    expect(fmtPct(0.25)).toBe('25%')
    expect(fmtPct(undefined)).toBe('—')
  })
  it('describes ages relative to now', async () => {
    const { fmtAgo } = await import('../src/renderer/src/lib/format')
    const now = Date.UTC(2026, 11, 2, 12)
    const h = 3_600_000
    expect(fmtAgo(now - 10_000, now)).toBe('just now')
    expect(fmtAgo(now - 5 * 60_000, now)).toBe('5m ago')
    expect(fmtAgo(now - 3 * h, now)).toBe('3h ago')
    expect(fmtAgo(now - 2 * 24 * h, now)).toBe('2d ago')
    expect(fmtAgo(now - 20 * 24 * h, now)).toBe('3w ago')
    expect(fmtAgo(now - 90 * 24 * h, now)).toBe('3mo ago')
    expect(fmtAgo(now - 800 * 24 * h, now)).toBe('2y ago')
    expect(fmtAgo(undefined, now)).toBe('')
  })
})
