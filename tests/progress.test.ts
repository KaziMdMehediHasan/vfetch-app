import { describe, expect, it } from 'vitest'
import { parseProgress, phaseOf, PROGRESS_PREFIX, PROGRESS_TEMPLATE } from '../src/main/progress'

describe('parseProgress', () => {
  it('computes percentage from byte totals', () => {
    const p = parseProgress('downloading|500|2000|NA|1024|12|NA|NA')
    expect(p).toMatchObject({ status: 'downloading', downloaded: 500, total: 2000, speed: 1024, eta: 12, finished: false })
    expect(p.progress).toBeCloseTo(25)
  })
  it('falls back to the estimated total, then to fragments', () => {
    expect(parseProgress('downloading|250|NA|1000|0|0|NA|NA').progress).toBeCloseTo(25)
    expect(parseProgress('downloading|0|NA|NA|0|0|3|12').progress).toBeCloseTo(25)
    expect(parseProgress('downloading|0|NA|NA|0|0|NA|NA').progress).toBeNull()
  })
  it('caps at 100 and zeroes speed/eta when finished', () => {
    expect(parseProgress('downloading|3000|2000|NA|5|5|NA|NA').progress).toBe(100)
    const done = parseProgress('finished|2000|2000|NA|999|999|NA|NA')
    expect(done).toMatchObject({ finished: true, progress: 100, speed: 0, eta: 0 })
  })
  it('treats garbage as zero rather than NaN', () => {
    const p = parseProgress('downloading|abc|||||')
    expect(p.downloaded).toBe(0)
    expect(p.total).toBe(0)
    expect(Number.isNaN(p.speed)).toBe(false)
  })
})

describe('progress template', () => {
  it('starts with the marker the queue looks for', () => {
    expect(PROGRESS_TEMPLATE.startsWith(`download:${PROGRESS_PREFIX}`)).toBe(true)
    expect(PROGRESS_TEMPLATE.split('|')).toHaveLength(8)
  })
})

describe('phaseOf', () => {
  it('names post-processing steps and ignores other lines', () => {
    expect(phaseOf('[Merger] Merging formats into "x.mp4"')).toBe('Merging video and audio')
    expect(phaseOf('[ExtractAudio] Destination: x.mp3')).toBe('Extracting audio')
    expect(phaseOf('[EmbedThumbnail] ffmpeg: Adding thumbnail')).toBe('Embedding thumbnail')
    expect(phaseOf('[Metadata] Adding metadata')).toBe('Writing metadata')
    expect(phaseOf('[FixupM3u8] Fixing MPEG-TS')).toBe('Finalizing file')
    expect(phaseOf('[VideoRemuxer] Remuxing')).toBe('Converting')
    expect(phaseOf('[MoveFiles] Moving file')).toBe('Moving file')
    expect(phaseOf('[download] Destination: x')).toBeNull()
    expect(phaseOf('plain text')).toBeNull()
  })
})
