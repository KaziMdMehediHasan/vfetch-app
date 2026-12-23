import type { Niche, TrendPlatform, TrendSort, TrendWindow, TrendsQuery, SavedStatus } from '@shared/types'

export const PLATFORMS: TrendPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'x']

export const PLATFORM_LABEL: Record<TrendPlatform, string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
  facebook: 'Facebook',
  x: 'X'
}

/** Two-letter marks for the card corner; the chip system carries them, no brand icons needed */
export const PLATFORM_MARK: Record<TrendPlatform, string> = { youtube: 'YT', tiktok: 'TT', instagram: 'IG', facebook: 'FB', x: 'X' }

export const NICHE_OPTIONS: { value: Niche | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'saas', label: 'SaaS & product' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'education', label: 'Education' },
  { value: 'scitech', label: 'Science & tech' },
  { value: 'entertainment', label: 'Entertainment' },
  { value: 'releases', label: 'Latest releases' }
]

export const WINDOW_OPTIONS: { value: TrendWindow; label: string }[] = [
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'all', label: 'All time' }
]

export const SORT_OPTIONS: { value: TrendSort; label: string }[] = [
  { value: 'top', label: 'Top' },
  { value: 'outlier', label: 'Outlier' },
  { value: 'views', label: 'Most viewed' },
  { value: 'velocity', label: 'Fastest growing' },
  { value: 'engagement', label: 'Most engaged' },
  { value: 'newest', label: 'Newest' }
]

export const STATUS_LABEL: Record<SavedStatus, string> = { new: 'New', used: 'Used', won: 'Won', flopped: 'Flopped' }

/** Suggestion chips for the three tag families (free text is always allowed) */
export const TAGS = {
  job: ['awareness', 'demo', 'feature', 'launch', 'social proof', 'education', 'hiring'],
  format: ['talking head', 'screen record', 'text on screen', 'skit', 'listicle', 'before / after', 'UGC', 'founder story'],
  hook: ['question', 'bold claim', 'pain point', 'before / after', 'curiosity gap', 'stop doing X', 'POV', 'numbered promise']
}

export const DEFAULT_QUERY: TrendsQuery = {
  view: 'trending',
  niche: 'all',
  platforms: [...PLATFORMS],
  window: '7d',
  sort: 'top',
  shortsOnly: false
}

const KEY = 'trends.query'

export function loadQuery(): TrendsQuery {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return DEFAULT_QUERY
    const q = JSON.parse(raw) as Partial<TrendsQuery>
    return { ...DEFAULT_QUERY, ...q, platforms: Array.isArray(q.platforms) && q.platforms.length ? q.platforms : [...PLATFORMS] }
  } catch {
    return DEFAULT_QUERY
  }
}

export function storeQuery(q: TrendsQuery): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(q))
  } catch {
    /* private mode or quota; the tab just reopens on its defaults */
  }
}

/** Outlier bands: 2× notable (quiet), 5× hit (lime), 10× viral (red). */
export function outlierTone(x?: number): 'accent' | 'ok' | undefined {
  if (x === undefined) return undefined
  if (x >= 10) return 'accent'
  if (x >= 2) return 'ok'
  return undefined
}

/** YouTube keeps a 9:16 thumbnail for Shorts under this name; it 404s for ordinary videos. */
export function verticalThumb(platform: TrendPlatform, platformId: string, format: string): string | undefined {
  return platform === 'youtube' && format === 'short' ? `https://i.ytimg.com/vi/${platformId}/oar2.jpg` : undefined
}

/**
 * Image sources to try in order for a card: the 9:16 Shorts frame, then the local thumbnail cache
 * (captured platforms sign their image URLs and let them expire; main keeps a copy under
 * vfetch://thumb/<id>), then the URL as stored. Each one falls through to the next on error.
 */
export function thumbSources(item: { id: string; platform: TrendPlatform; platformId: string; format: string; thumb?: string }): string[] {
  const out: string[] = []
  const vertical = verticalThumb(item.platform, item.platformId, item.format)
  if (vertical) out.push(vertical)
  if (item.thumb && item.platform !== 'youtube') out.push(`vfetch://thumb/${encodeURIComponent(item.id)}`)
  if (item.thumb) out.push(item.thumb)
  return out
}
