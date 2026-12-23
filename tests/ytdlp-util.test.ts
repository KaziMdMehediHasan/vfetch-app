import { describe, expect, it } from 'vitest'
import {
  cleanError,
  formatArgs,
  headerArgs,
  normalizeInfo,
  outputTemplate,
  playlistFolder,
  sanitizeFilename
} from '../src/main/ytdlp-util'
import type { DownloadOptions } from '../src/shared/types'

describe('cleanError', () => {
  it('prefers the last ERROR line and strips the extractor prefix', () => {
    const err = ['WARNING: something', 'ERROR: [youtube] abc: Video unavailable', 'ERROR: [youtube] abc: Sign in to confirm'].join('\n')
    expect(cleanError(err)).toBe('Sign in to confirm')
  })
  it('falls back to the last non-empty line', () => {
    expect(cleanError('first\nlast line\n\n')).toBe('last line')
    expect(cleanError('')).toBe('')
  })
  it('truncates very long messages', () => {
    expect(cleanError('ERROR: ' + 'x'.repeat(2000)).length).toBe(600)
  })
})

describe('sanitizeFilename', () => {
  it('removes characters Windows rejects and collapses whitespace', () => {
    expect(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j')
    expect(sanitizeFilename('  spaced   out  ')).toBe('spaced out')
  })
  it('never returns an empty name and caps the length', () => {
    expect(sanitizeFilename('???')).toBe('video')
    expect(sanitizeFilename('x'.repeat(500)).length).toBe(150)
  })
})

describe('normalizeInfo', () => {
  it('normalises a single video with sorted unique heights and subtitle detection', () => {
    const info = normalizeInfo(
      {
        id: 'abc',
        title: 'Title',
        webpage_url: 'https://y/x',
        duration: 61.4,
        thumbnails: [{ url: 'small.jpg' }, { url: 'big.jpg' }],
        uploader: 'Someone',
        extractor_key: 'Youtube',
        formats: [
          { format_id: '18', ext: 'mp4', height: 360, vcodec: 'avc1', acodec: 'mp4a', filesize: 100 },
          { format_id: '22', ext: 'mp4', height: 720, vcodec: 'avc1', acodec: 'none' },
          { format_id: '137', ext: 'mp4', height: 1080, vcodec: 'avc1', acodec: 'none', filesize_approx: 5 },
          { format_id: '137b', ext: 'mp4', height: 1080 },
          { ext: 'mp4', height: 4000 }
        ],
        automatic_captions: { en: [] }
      },
      'https://y/x'
    )
    expect(info.type).toBe('video')
    expect(info.heights).toEqual([1080, 720, 360])
    expect(info.formats.map((f) => f.id)).toEqual(['18', '22', '137', '137b'])
    expect(info.formats[1].acodec).toBeUndefined()
    expect(info.formats[2].filesize).toBe(5)
    expect(info.thumbnail).toBe('big.jpg')
    expect(info.duration).toBeCloseTo(61.4)
    expect(info.hasSubtitles).toBe(true)
    expect(info.extractor).toBe('Youtube')
  })
  it('normalises a playlist and drops entries without an id or url', () => {
    const info = normalizeInfo(
      {
        _type: 'playlist',
        id: 'PL1',
        title: 'My list',
        entries: [{ id: 'a', url: 'https://y/a', title: 'A', duration: 10 }, null, { title: 'orphan' }]
      },
      'https://y/list'
    )
    expect(info.type).toBe('playlist')
    expect(info.entries?.[0].url).toBe('https://y/a')
    expect(info.entries?.map((e) => e.id)).toEqual(['a'])
    expect(info.title).toBe('My list')
  })
  it('gives generic-page entries their own media URL, not the page they all share', () => {
    const page = 'https://site.example/post'
    const info = normalizeInfo(
      {
        _type: 'playlist',
        id: 'post',
        title: 'Post',
        webpage_url: page,
        extractor_key: 'Generic',
        entries: [
          { id: 'post-1', title: 'Post (1)', url: 'https://cdn.example/a.mp4', webpage_url: page },
          { id: 'post-2', title: 'Post (2)', url: 'https://cdn.example/b.mp4', webpage_url: page },
          { id: 'yt', title: 'Real page', url: 'https://www.youtube.com/watch?v=x', webpage_url: 'https://www.youtube.com/watch?v=x' }
        ]
      },
      page
    )
    expect(info.entries?.map((e) => e.url)).toEqual(['https://cdn.example/a.mp4', 'https://cdn.example/b.mp4', 'https://www.youtube.com/watch?v=x'])
  })
})

describe('canonicalMediaUrl', () => {
  it('drops the language segment from bilibili international URLs and leaves everything else alone', async () => {
    const { canonicalMediaUrl } = await import('../src/main/ytdlp-util')
    expect(canonicalMediaUrl('https://www.bilibili.com/en/video/BV1pL486ZE8D/?spm_id_from=x')).toBe('https://www.bilibili.com/video/BV1pL486ZE8D/?spm_id_from=x')
    expect(canonicalMediaUrl('https://bilibili.com/ja/bangumi/play/ep1')).toBe('https://www.bilibili.com/bangumi/play/ep1')
    expect(canonicalMediaUrl('https://www.bilibili.com/video/BV1pL486ZE8D')).toBe('https://www.bilibili.com/video/BV1pL486ZE8D')
    expect(canonicalMediaUrl('https://www.bilibili.com/en')).toBe('https://www.bilibili.com/en')
    expect(canonicalMediaUrl('https://www.youtube.com/watch?v=x')).toBe('https://www.youtube.com/watch?v=x')
    expect(canonicalMediaUrl('not a url')).toBe('not a url')
  })
})

describe('headerArgs', () => {
  it('maps referer and user agent to their flags and the rest to --add-headers', () => {
    expect(headerArgs({ Referer: 'https://p', 'User-Agent': 'UA', Origin: 'https://o', Cookie: 'a=b', Empty: '' })).toEqual([
      '--referer',
      'https://p',
      '--user-agent',
      'UA',
      '--add-headers',
      'Origin:https://o'
    ])
    expect(headerArgs(undefined)).toEqual([])
  })
})

describe('formatArgs', () => {
  const base: DownloadOptions = { quality: 'best', container: 'mp4', subtitles: false, embedThumbnail: false, embedMetadata: false }
  it('builds an mp4 request capped at a height with h264/aac preference', () => {
    expect(formatArgs({ ...base, quality: '1080' }, 'en.*')).toEqual([
      '-f',
      'bv*+ba/b',
      '--merge-output-format',
      'mp4',
      '-S',
      'res:1080,vcodec:h264,acodec:aac'
    ])
  })
  it('always sorts by resolution first, so a combined 360p file never beats video-only 4K', () => {
    // Regression: "vcodec:h264,acodec:aac" alone let YouTube's combined 360p (format 18) win.
    const best = formatArgs(base, '')
    expect(best[best.indexOf('-S') + 1]).toBe('res,vcodec:h264,acodec:aac')
    expect(formatArgs({ ...base, container: 'webm' }, '')).toContain('res,ext:webm:webm')
    expect(formatArgs({ ...base, container: 'mkv' }, '')).toEqual(['-f', 'bv*+ba/b', '--merge-output-format', 'mkv', '-S', 'res'])
  })
  it('extracts audio for mp3/m4a and ignores quality', () => {
    expect(formatArgs({ ...base, container: 'mp3', quality: '720' }, '')).toEqual([
      '-f',
      'ba/b',
      '-x',
      '--audio-format',
      'mp3',
      '--audio-quality',
      '0'
    ])
  })
  it('adds subtitle flags with the configured languages', () => {
    const args = formatArgs({ ...base, subtitles: true }, 'de,en')
    expect(args).toContain('--embed-subs')
    expect(args[args.indexOf('--sub-langs') + 1]).toBe('de,en')
    expect(formatArgs({ ...base, subtitles: true }, '')[formatArgs({ ...base, subtitles: true }, '').indexOf('--sub-langs') + 1]).toBe('en.*')
  })
})

describe('outputTemplate', () => {
  it('uses a sanitised hint when present, else the user template, else the default', () => {
    expect(outputTemplate('My: video?', '%(title)s.%(ext)s')).toBe('My video.%(ext)s')
    expect(outputTemplate(undefined, '%(title)s.%(ext)s')).toBe('%(title)s.%(ext)s')
    expect(outputTemplate(undefined, '')).toBe('%(title).180B [%(id)s].%(ext)s')
  })
  it('numbers playlist entries with enough zero padding for the playlist length', () => {
    expect(outputTemplate(undefined, '%(title)s.%(ext)s', { index: 3, count: 17 })).toBe('03 - %(title).160B [%(id)s].%(ext)s')
    expect(outputTemplate(undefined, '', { index: 7, count: 250 })).toBe('007 - %(title).160B [%(id)s].%(ext)s')
    // an explicit filename hint still wins (captured streams)
    expect(outputTemplate('hint', '', { index: 1, count: 2 })).toBe('hint.%(ext)s')
  })
})

describe('playlistFolder', () => {
  it('makes a safe folder name and never returns an empty one', () => {
    expect(playlistFolder('Official Blender Open Movies')).toBe('Official Blender Open Movies')
    expect(playlistFolder('Mix: "Best" of 2024?')).toBe('Mix Best of 2024')
    expect(playlistFolder('???')).toBe('video')
  })
})
