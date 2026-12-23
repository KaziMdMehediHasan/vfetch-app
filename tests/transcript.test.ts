import { describe, expect, it } from 'vitest'
import { fmtStamp, groupSegments, parseWhisperProgress, segmentsFromJson, toMarkdown, toSrt, wordCount } from '../src/main/transcript'

const json = {
  result: { language: 'en' },
  transcription: [
    { offsets: { from: 0, to: 2400 }, text: ' Hello there.' },
    { offsets: { from: 2400, to: 5000 }, text: ' This is a test.' },
    { offsets: { from: 5000, to: 6000 }, text: ' [BLANK_AUDIO]' },
    { offsets: { from: 9000, to: 12000 }, text: ' After a pause.' },
    { offsets: { from: 12000, to: 13000 }, text: '   ' }
  ]
}

describe('segmentsFromJson', () => {
  it('trims text and drops blanks and non-speech markers', () => {
    const segs = segmentsFromJson(json)
    expect(segs.map((s) => s.text)).toEqual(['Hello there.', 'This is a test.', 'After a pause.'])
    expect(segs[0]).toEqual({ from: 0, to: 2400, text: 'Hello there.' })
  })
})

describe('parseWhisperProgress', () => {
  it('reads the percent from the progress callback line', () => {
    expect(parseWhisperProgress('whisper_print_progress_callback: progress =  42%')).toBe(42)
    expect(parseWhisperProgress('progress = 100%')).toBe(100)
    expect(parseWhisperProgress('whisper_init_from_file_with_params_no_state: loading model')).toBeNull()
  })
})

describe('groupSegments', () => {
  it('starts a new paragraph after a long silence', () => {
    const ps = groupSegments(segmentsFromJson(json))
    expect(ps).toHaveLength(2)
    expect(ps[0]).toEqual({ from: 0, to: 5000, text: 'Hello there. This is a test.' })
    expect(ps[1].from).toBe(9000)
  })
  it('breaks a long paragraph only at a sentence end', () => {
    const segs = []
    for (let i = 0; i < 10; i++) segs.push({ from: i * 10_000, to: i * 10_000 + 9000, text: i % 2 ? 'done.' : 'still going' })
    const ps = groupSegments(segs, { maxMs: 30_000 })
    // 0-39s runs past 30s on "still going" (no break), then breaks after "done." at 39s
    expect(ps[0].text).toBe('still going done. still going done.')
    expect(ps.every((p) => p.text.endsWith('done.') || p === ps.at(-1))).toBe(true)
  })
  it('joins hyphen-split words without a space', () => {
    const ps = groupSegments([
      { from: 0, to: 1000, text: 'some-' },
      { from: 1000, to: 2000, text: 'thing' }
    ])
    expect(ps[0].text).toBe('some-thing')
  })
})

describe('fmtStamp / toSrt / toMarkdown', () => {
  it('formats stamps with hours only when needed', () => {
    expect(fmtStamp(83_000)).toBe('01:23')
    expect(fmtStamp(3_683_000)).toBe('1:01:23')
  })
  it('writes SubRip cues', () => {
    const srt = toSrt([{ from: 1500, to: 2750, text: 'Hi' }])
    expect(srt).toBe('1\n00:00:01,500 --> 00:00:02,750\nHi\n')
  })
  it('writes a Markdown document with a header and timestamped paragraphs', () => {
    const ps = groupSegments(segmentsFromJson(json))
    const md = toMarkdown({ title: 'Clip', source: 'clip.mp4', duration: 13, language: 'en', model: 'base', date: '2026-11-10' }, ps)
    expect(md).toContain('# Clip')
    expect(md).toContain('- Duration: 00:13')
    expect(md).toContain('- Language: en')
    expect(md).toContain('**[00:00]** Hello there. This is a test.')
    expect(md).toContain('**[00:09]** After a pause.')
    expect(wordCount(ps)).toBe(9)
  })
  it('says so when nothing was spoken', () => {
    expect(toMarkdown({ title: 'Silent', source: 'x.wav', model: 'tiny' }, [])).toContain('_No speech was detected._')
  })
})
