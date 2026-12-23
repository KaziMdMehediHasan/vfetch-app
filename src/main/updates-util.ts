/** Pure helpers for the engine updater: version comparison, release picking, result summaries. */

export interface GhAsset {
  name: string
  browser_download_url: string
  updated_at: string
}

export interface GhRelease {
  tag_name: string
  published_at: string
  assets: GhAsset[]
}

export type EngineName = 'ytdlp' | 'ffmpeg' | 'deno' | 'whisper'

export type EngineState =
  | 'available' // a newer build exists; nothing installed yet
  | 'updated' // a newer build was installed
  | 'current' // already the latest
  | 'system' // not ours to touch (installed by the OS / package manager)
  | 'missing' // not installed; nothing to update
  | 'postponed' // in use by a running job; try again later
  | 'error'

export interface EngineResult {
  state: EngineState
  version?: string
  latest?: string
  message?: string
}

export type UpdateSummary = Record<EngineName, EngineResult>

export const ENGINE_LABEL: Record<EngineName, string> = {
  ytdlp: 'yt-dlp',
  ffmpeg: 'ffmpeg',
  deno: 'Deno',
  whisper: 'whisper.cpp'
}

/** Compare dotted versions numerically ("2026.11.23" vs "2026.10.26", "v2.9.8" vs "2.10.0"); > 0 when a is newer. */
export function cmpVersions(a: string, b: string): number {
  const parse = (v: string): number[] =>
    v
      .trim()
      .replace(/^v/i, '')
      .split(/[.\-+]/)
      .map((p) => Number.parseInt(p, 10))
      .map((n) => (Number.isFinite(n) ? n : 0))
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d) return d
  }
  return 0
}

/** The newest release that ships the asset we need (whisper.cpp tags are build numbers, not semver). */
export function pickRelease(releases: GhRelease[], assetName: string): { tag: string; url: string; publishedAt: string } | null {
  let best: { tag: string; url: string; publishedAt: string } | null = null
  for (const r of releases) {
    const a = r.assets.find((x) => x.name === assetName)
    if (!a) continue
    if (!best || r.published_at > best.publishedAt) best = { tag: r.tag_name, url: a.browser_download_url, publishedAt: r.published_at }
  }
  return best
}

/** A rolling asset (ffmpeg's "latest" build) counts as new when it was republished after we installed ours. */
export function isNewerThan(assetUpdatedAt: string, installedAtMs: number): boolean {
  const t = Date.parse(assetUpdatedAt)
  return Number.isFinite(t) && t > installedAtMs + 60_000
}

/** One line for a toast: what is available or changed, or that everything is current. */
export function summarize(s: Partial<UpdateSummary>): string {
  const keys = Object.keys(s) as EngineName[]
  const pick = (state: EngineState): EngineName[] => keys.filter((k) => s[k]?.state === state)
  const parts: string[] = []
  const available = pick('available')
  const updated = pick('updated')
  const postponed = pick('postponed')
  const errors = pick('error')
  if (available.length) parts.push(`Updates available: ${available.map((k) => `${ENGINE_LABEL[k]} ${s[k]?.latest ?? ''}`.trim()).join(', ')}`)
  if (updated.length) parts.push(`Updated ${updated.map((k) => `${ENGINE_LABEL[k]}${s[k]?.version ? ` to ${s[k]?.version}` : ''}`).join(', ')}`)
  if (postponed.length) parts.push(`${postponed.map((k) => ENGINE_LABEL[k]).join(', ')} will update after the current jobs finish`)
  if (errors.length) parts.push(`Could not check ${errors.map((k) => `${ENGINE_LABEL[k]}${s[k]?.message ? ` (${s[k]?.message})` : ''}`).join(', ')}`)
  if (!parts.length) return 'Everything is up to date'
  return parts.join(' · ')
}
