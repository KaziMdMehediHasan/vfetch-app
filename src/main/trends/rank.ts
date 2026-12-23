// Pure ranking: outlier multiplier, velocity, engagement and the blended "Top" score.
// No Electron imports; covered by tests/trends-rank.test.ts.
import type { AccountBaseline, RankedItem, SavedItem, Snapshot, TrendItem, TrendSort, TrendWindow } from '@shared/types'

export interface RankInput {
  item: TrendItem
  /** Any order; only readings inside the window are used */
  snapshots: Snapshot[]
  baseline?: AccountBaseline
  saved?: SavedItem
}

export interface RankOptions {
  now: number
  window: TrendWindow
  sort: TrendSort
  limit?: number
}

const H = 3_600_000

/** Window length in ms; undefined means everything */
export const WINDOW_MS: Record<TrendWindow, number | undefined> = {
  '24h': 24 * H,
  '7d': 7 * 24 * H,
  '30d': 30 * 24 * H,
  '90d': 90 * 24 * H,
  all: undefined
}

/** Recency decay: after one half-life an item's score halves. Infinity disables decay. */
export function halfLifeHours(window: TrendWindow): number {
  switch (window) {
    case '24h':
      return 12
    case '7d':
      return 72
    case '30d':
      return 240
    case '90d':
      return 720
    default:
      return Infinity
  }
}

/** Fewer recent posts than this and the account has no usable baseline */
export const MIN_BASELINE_SAMPLES = 4

export function median(nums: number[]): number | undefined {
  const a = nums.filter((n) => Number.isFinite(n)).sort((x, y) => x - y)
  if (!a.length) return undefined
  const mid = a.length >> 1
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2
}

export function baselineFromViews(views: number[]): { medianViews?: number; sampleCount: number } {
  const v = views.filter((n) => Number.isFinite(n) && n >= 0)
  return { medianViews: v.length >= MIN_BASELINE_SAMPLES ? median(v) : undefined, sampleCount: v.length }
}

/** The 95th percentile (nearest rank) of the finite values, or undefined when empty */
export function p95(nums: number[]): number | undefined {
  const a = nums.filter((n) => Number.isFinite(n)).sort((x, y) => x - y)
  if (!a.length) return undefined
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(a.length * 0.95) - 1))]
}

/** The item's own clock: when it was published, else when the app first saw it */
export const itemTime = (item: TrendItem): number => item.publishedAt ?? item.firstSeenAt

export function inWindow(item: TrendItem, now: number, window: TrendWindow): boolean {
  const span = WINDOW_MS[window]
  return span === undefined || itemTime(item) >= now - span
}

/** Down-sample to at most `max` points, keeping the first and last */
export function downsample(values: number[], max = 24): number[] {
  if (values.length <= max) return values
  const out: number[] = []
  for (let i = 0; i < max; i++) out.push(values[Math.round((i * (values.length - 1)) / (max - 1))])
  return out
}

export interface Metrics {
  ageH: number
  engagement?: number
  shareRate?: number
  outlier?: number
  velocity?: number
  spark?: number[]
}

export function computeMetrics(input: RankInput, now: number, window: TrendWindow): Metrics {
  const { item, baseline } = input
  const m = item.metrics
  const ageH = Math.max(1, (now - itemTime(item)) / H)
  const views = m.views

  let engagement: number | undefined
  let shareRate: number | undefined
  if (views && views > 0) {
    const parts = [m.likes, m.comments, m.shares, m.saves].filter((x): x is number => typeof x === 'number' && Number.isFinite(x))
    if (parts.length) engagement = parts.reduce((a, b) => a + b, 0) / views
    if (typeof m.shares === 'number') shareRate = m.shares / views
  }

  let outlier: number | undefined
  if (views !== undefined && baseline?.medianViews && baseline.medianViews > 0 && baseline.sampleCount >= MIN_BASELINE_SAMPLES)
    outlier = views / baseline.medianViews

  const span = WINDOW_MS[window]
  const since = span === undefined ? -Infinity : now - span
  const snaps = input.snapshots
    .filter((s) => s.takenAt >= since && typeof s.views === 'number')
    .sort((a, b) => a.takenAt - b.takenAt)

  let velocity: number | undefined
  if (snaps.length >= 2) {
    const first = snaps[0]
    const last = snaps[snaps.length - 1]
    const dh = (last.takenAt - first.takenAt) / H
    if (dh >= 1) velocity = Math.max(0, ((last.views as number) - (first.views as number)) / dh)
  }
  if (velocity === undefined && item.publishedAt && views !== undefined) velocity = views / ageH

  const spark = snaps.length >= 2 ? downsample(snaps.map((s) => s.views as number)) : undefined
  return { ageH, engagement, shareRate, outlier, velocity, spark }
}

const WEIGHTS = { outlier: 0.35, velocity: 0.25, views: 0.2, engagement: 0.2 }

const cmpDesc = (a: number | undefined, b: number | undefined): number => {
  if (a === undefined && b === undefined) return 0
  if (a === undefined) return 1
  if (b === undefined) return -1
  return b - a
}

/**
 * Rank the candidate pool. Every metric is normalised against the pool's own 95th percentile on a
 * log scale (one 50M-view outlier must not flatten everything else), blended over the metrics the
 * platform actually delivered, then decayed by age with the window's half-life.
 */
export function rank(inputs: RankInput[], opts: RankOptions): RankedItem[] {
  const { now, window, sort } = opts
  const pool = inputs.filter((i) => inWindow(i.item, now, window))
  const scored = pool.map((input) => ({ input, m: computeMetrics(input, now, window) }))

  const norm = (vals: (number | undefined)[]): ((x: number | undefined) => number | undefined) => {
    const top = p95(vals.filter((v): v is number => v !== undefined && v > 0))
    const denom = top && top > 0 ? Math.log1p(top) : 0
    return (x) => (x === undefined || denom === 0 ? undefined : Math.min(1.2, Math.max(0, Math.log1p(Math.max(0, x)) / denom)))
  }
  const nOutlier = norm(scored.map((s) => s.m.outlier))
  const nVelocity = norm(scored.map((s) => s.m.velocity))
  const nViews = norm(scored.map((s) => s.input.item.metrics.views))
  const nEngagement = norm(scored.map((s) => s.m.engagement))
  const half = halfLifeHours(window)

  const ranked: RankedItem[] = scored.map(({ input, m }) => {
    const parts: [number | undefined, number][] = [
      [nOutlier(m.outlier), WEIGHTS.outlier],
      [nVelocity(m.velocity), WEIGHTS.velocity],
      [nViews(input.item.metrics.views), WEIGHTS.views],
      [nEngagement(m.engagement), WEIGHTS.engagement]
    ]
    let sum = 0
    let wsum = 0
    for (const [v, w] of parts) {
      if (v === undefined) continue
      sum += v * w
      wsum += w
    }
    const decay = Number.isFinite(half) ? Math.pow(0.5, m.ageH / half) : 1
    const score = wsum > 0 ? (sum / wsum) * decay : 0
    return {
      ...input.item,
      outlier: m.outlier,
      velocity: m.velocity,
      engagement: m.engagement,
      shareRate: m.shareRate,
      score,
      spark: m.spark,
      saved: input.saved,
      baselineCount: input.baseline?.sampleCount,
      baselineViews: input.baseline?.medianViews
    }
  })

  const tie = (a: RankedItem, b: RankedItem): number => cmpDesc(a.metrics.views, b.metrics.views) || a.id.localeCompare(b.id)
  const by: Record<TrendSort, (a: RankedItem, b: RankedItem) => number> = {
    top: (a, b) => b.score - a.score || tie(a, b),
    outlier: (a, b) => cmpDesc(a.outlier, b.outlier) || tie(a, b),
    views: (a, b) => tie(a, b),
    velocity: (a, b) => cmpDesc(a.velocity, b.velocity) || tie(a, b),
    engagement: (a, b) => cmpDesc(a.engagement, b.engagement) || tie(a, b),
    newest: (a, b) => cmpDesc(a.publishedAt ?? a.firstSeenAt, b.publishedAt ?? b.firstSeenAt) || tie(a, b)
  }
  ranked.sort(by[sort] ?? by.top)
  return opts.limit ? ranked.slice(0, opts.limit) : ranked
}
