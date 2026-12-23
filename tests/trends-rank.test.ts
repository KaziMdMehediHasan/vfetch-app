import { describe, expect, it } from 'vitest'
import type { Snapshot, TrendItem } from '../src/shared/types'
import { baselineFromViews, computeMetrics, downsample, halfLifeHours, inWindow, median, p95, rank, type RankInput } from '../src/main/trends/rank'

const H = 3_600_000
const NOW = Date.UTC(2026, 11, 2, 12, 0, 0)

function item(id: string, over: Partial<TrendItem> & { views?: number; likes?: number; comments?: number; shares?: number; ageH?: number }): TrendItem {
  const { views, likes, comments, shares, ageH = 24, ...rest } = over
  return {
    id,
    platform: 'youtube',
    platformId: id,
    url: `https://youtube.com/watch?v=${id}`,
    format: 'short',
    niches: [],
    source: 'chart',
    firstSeenAt: NOW - ageH * H,
    lastSeenAt: NOW,
    publishedAt: NOW - ageH * H,
    metrics: { views, likes, comments, shares },
    ...rest
  }
}

const snap = (itemId: string, hoursAgo: number, views: number): Snapshot => ({ itemId, takenAt: NOW - hoursAgo * H, views })

describe('helpers', () => {
  it('median, p95, baseline and downsample', () => {
    expect(median([])).toBeUndefined()
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(p95([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])).toBe(100)
    expect(p95([5])).toBe(5)
    expect(baselineFromViews([10, 20, 30])).toEqual({ medianViews: undefined, sampleCount: 3 })
    expect(baselineFromViews([10, 20, 30, 40])).toEqual({ medianViews: 25, sampleCount: 4 })
    expect(downsample([1, 2, 3], 24)).toEqual([1, 2, 3])
    const d = downsample(Array.from({ length: 100 }, (_, i) => i), 24)
    expect(d.length).toBe(24)
    expect(d[0]).toBe(0)
    expect(d[23]).toBe(99)
  })
  it('windows and half-lives', () => {
    expect(halfLifeHours('24h')).toBe(12)
    expect(halfLifeHours('all')).toBe(Infinity)
    expect(inWindow(item('a', { ageH: 5 }), NOW, '24h')).toBe(true)
    expect(inWindow(item('a', { ageH: 30 }), NOW, '24h')).toBe(false)
    expect(inWindow(item('a', { ageH: 30 * 24 * 10 }), NOW, 'all')).toBe(true)
  })
})

describe('computeMetrics', () => {
  it('engagement and share rate only when views are known', () => {
    const m = computeMetrics({ item: item('a', { views: 1000, likes: 50, comments: 10, shares: 5 }), snapshots: [] }, NOW, '7d')
    expect(m.engagement).toBeCloseTo(0.065)
    expect(m.shareRate).toBeCloseTo(0.005)
    const none = computeMetrics({ item: item('b', { likes: 50 }), snapshots: [] }, NOW, '7d')
    expect(none.engagement).toBeUndefined()
    expect(none.shareRate).toBeUndefined()
  })
  it('outlier needs a baseline with at least four samples', () => {
    const base = (sampleCount: number) => ({ id: 'youtube:c', platform: 'youtube' as const, handle: 'c', medianViews: 1000, sampleCount, seed: false })
    expect(computeMetrics({ item: item('a', { views: 5000 }), snapshots: [], baseline: base(3) }, NOW, '7d').outlier).toBeUndefined()
    expect(computeMetrics({ item: item('a', { views: 5000 }), snapshots: [], baseline: base(4) }, NOW, '7d').outlier).toBe(5)
  })
  it('velocity from two readings at least an hour apart, else views per hour of age', () => {
    const two = computeMetrics({ item: item('a', { views: 1200, ageH: 48 }), snapshots: [snap('a', 10, 200), snap('a', 0, 1200)] }, NOW, '7d')
    expect(two.velocity).toBe(100)
    expect(two.spark).toEqual([200, 1200])
    const one = computeMetrics({ item: item('a', { views: 480, ageH: 48 }), snapshots: [snap('a', 0, 480)] }, NOW, '7d')
    expect(one.velocity).toBe(10)
    expect(one.spark).toBeUndefined()
    const old = computeMetrics({ item: item('a', { views: 1200, ageH: 48 }), snapshots: [snap('a', 24 * 10, 200), snap('a', 0, 1200)] }, NOW, '7d')
    // the old reading is outside the 7-day window
    expect(old.velocity).toBe(1200 / 48)
    const noDate = computeMetrics({ item: item('a', { views: 480, publishedAt: undefined }), snapshots: [] }, NOW, '7d')
    expect(noDate.velocity).toBeUndefined()
  })
})

describe('rank', () => {
  const inputs: RankInput[] = [
    { item: item('big', { views: 5_000_000, likes: 100_000, comments: 2000, ageH: 20 }), snapshots: [] },
    {
      item: item('outlier', { views: 50_000, likes: 5000, comments: 400, shares: 900, ageH: 30, authorId: 'youtube:small' }),
      snapshots: [snap('outlier', 20, 5000), snap('outlier', 0, 50_000)],
      baseline: { id: 'youtube:small', platform: 'youtube', handle: 'small', medianViews: 2000, sampleCount: 12, seed: true }
    },
    { item: item('fresh', { views: 20_000, likes: 1000, ageH: 2 }), snapshots: [] },
    { item: item('stale', { views: 900_000, ageH: 24 * 20 }), snapshots: [] },
    { item: item('noviews', { likes: 10, ageH: 5 }), snapshots: [] },
    { item: item('viewsonly', { views: 300, ageH: 5, publishedAt: undefined }), snapshots: [] }
  ]

  it('respects the window and sorts by each key with undefined last', () => {
    const week = rank(inputs, { now: NOW, window: '7d', sort: 'views' })
    expect(week.map((r) => r.id)).toEqual(['big', 'outlier', 'fresh', 'viewsonly', 'noviews'])
    const all = rank(inputs, { now: NOW, window: 'all', sort: 'views' })
    expect(all.map((r) => r.id)[0]).toBe('big')
    expect(all.find((r) => r.id === 'stale')).toBeTruthy()

    expect(rank(inputs, { now: NOW, window: '7d', sort: 'outlier' })[0].id).toBe('outlier')
    expect(rank(inputs, { now: NOW, window: '7d', sort: 'outlier' }).at(-1)?.id).toBe('noviews')
    expect(rank(inputs, { now: NOW, window: '7d', sort: 'newest' })[0].id).toBe('fresh')
    expect(rank(inputs, { now: NOW, window: '7d', sort: 'velocity' })[0].id).toBe('big')
    const eng = rank(inputs, { now: NOW, window: '7d', sort: 'engagement' })
    expect(eng[0].id).toBe('outlier')
  })

  it('blends the available metrics and decays with age', () => {
    const top = rank(inputs, { now: NOW, window: '7d', sort: 'top' })
    const by = Object.fromEntries(top.map((r) => [r.id, r]))
    expect(by.outlier.outlier).toBe(25)
    expect(by.outlier.baselineCount).toBe(12)
    expect(by.outlier.spark).toEqual([5000, 50_000])
    // the outlier (25× its channel, strong engagement) outranks the raw-view giant on "Top"
    expect(top[0].id).toBe('outlier')
    // an item with views only still scores; one with no views at all scores 0
    expect(by.viewsonly.score).toBeGreaterThan(0)
    expect(by.noviews.score).toBe(0)
    // each output carries every input field
    expect(by.big.metrics.views).toBe(5_000_000)
  })

  it('halves the score after exactly one half-life', () => {
    const a = rank([{ item: item('a', { views: 1000, likes: 10, ageH: 1 }), snapshots: [] }], { now: NOW, window: '24h', sort: 'top' })[0]
    const b = rank([{ item: item('a', { views: 1000, likes: 10, ageH: 13 }), snapshots: [] }], { now: NOW, window: '24h', sort: 'top' })[0]
    // same pool normalisation (single item), only age differs: 13 h vs 1 h = one 12 h half-life apart
    expect(b.score / a.score).toBeCloseTo(0.5, 5)
  })

  it('applies the limit', () => {
    expect(rank(inputs, { now: NOW, window: 'all', sort: 'views', limit: 2 }).length).toBe(2)
  })
})
