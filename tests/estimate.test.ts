import { describe, expect, it } from 'vitest'
import { estimateSize } from '../src/renderer/src/lib/estimate'
import type { FormatInfo } from '../src/shared/types'

const F = (p: Partial<FormatInfo> & { id: string }): FormatInfo => ({ ext: 'mp4', ...p })

const formats: FormatInfo[] = [
  F({ id: '140', acodec: 'mp4a', tbr: 129, filesize: 10 }),
  F({ id: '251', acodec: 'opus', tbr: 130, filesize: 9 }),
  F({ id: '18', vcodec: 'avc1', acodec: 'mp4a', height: 360, filesize: 27 }),
  F({ id: '136', vcodec: 'avc1', height: 720, filesize: 83 }),
  F({ id: '137', vcodec: 'avc1', height: 1080, filesize: 150 }),
  F({ id: '248', vcodec: 'vp9', height: 1080, filesize: 120 }),
  F({ id: '313', vcodec: 'vp9', height: 2160, filesize: 600 })
]

describe('estimateSize', () => {
  it('adds the tallest video at or under the cap to the best audio', () => {
    expect(estimateSize(formats, 'best', 'mp4')).toBe(600 + 9)
    expect(estimateSize(formats, '1080', 'mp4')).toBe(150 + 9)
    expect(estimateSize(formats, '720', 'mkv')).toBe(83 + 9)
  })
  it('does not add audio for a combined stream', () => {
    expect(estimateSize(formats, '360', 'mp4')).toBe(27)
  })
  it('returns audio only for audio containers', () => {
    expect(estimateSize(formats, 'best', 'mp3')).toBe(9)
    expect(estimateSize(formats, '1080', 'm4a')).toBe(9)
  })
  it('handles missing sizes gracefully', () => {
    expect(estimateSize([], 'best', 'mp4')).toBeUndefined()
    expect(estimateSize([F({ id: 'x', vcodec: 'avc1', height: 720 })], 'best', 'mp4')).toBeUndefined()
  })
})
