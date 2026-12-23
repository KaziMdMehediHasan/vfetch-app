import { describe, expect, it } from 'vitest'
import { fmtExportMarkdown } from '../src/main/trends/export'
import type { SavedItem, TrendItem } from '../src/shared/types'

describe('fmtExportMarkdown', () => {
  it('writes one section per saved video with link, metrics, tags and notes', () => {
    const item: TrendItem = {
      id: 'youtube:a',
      platform: 'youtube',
      platformId: 'a',
      url: 'https://www.youtube.com/shorts/a',
      authorName: 'Acme',
      title: 'Stop doing this in your onboarding',
      format: 'short',
      duration: 42,
      publishedAt: Date.UTC(2026, 10, 30),
      niches: ['saas'],
      source: 'seed',
      firstSeenAt: 1,
      lastSeenAt: 2,
      metrics: { views: 123456, likes: 7890, comments: 12 }
    }
    const saved: SavedItem = { itemId: 'youtube:a', collectionId: 'default', status: 'used', job: 'demo', hook: 'pain point', why: 'Opens on the product', savedAt: 1, updatedAt: 1 }
    const md = fmtExportMarkdown('Swipe file', [{ item, saved }], Date.UTC(2026, 11, 2))
    expect(md).toContain('# Swipe file')
    expect(md).toContain('1 video')
    expect(md).toContain('## Stop doing this in your onboarding')
    expect(md).toContain('- Link: https://www.youtube.com/shorts/a')
    expect(md).toContain('YouTube · Acme · short')
    expect(md).toContain('Views 123,456 · Likes 7,890 · Comments 12')
    expect(md).toContain('Status: used · job: demo · hook: pain point')
    expect(md).toContain('**Why it works:** Opens on the product')
    expect(md).toContain('Published: 2026-11-30')
  })
  it('falls back to the caption or URL as the heading', () => {
    const base: TrendItem = { id: 'x:1', platform: 'x', platformId: '1', url: 'https://x.com/a/status/1', format: 'unknown', niches: [], source: 'passive', firstSeenAt: 0, lastSeenAt: 0, metrics: {} }
    const saved: SavedItem = { itemId: 'x:1', collectionId: 'default', status: 'new', savedAt: 0, updatedAt: 0 }
    expect(fmtExportMarkdown('C', [{ item: { ...base, caption: 'first line\nsecond' }, saved }], 0)).toContain('## first line')
    expect(fmtExportMarkdown('C', [{ item: base, saved }], 0)).toContain('## https://x.com/a/status/1')
    expect(fmtExportMarkdown('C', [{ item: base, saved }], 0)).toContain('Views — · Likes —')
  })
})
