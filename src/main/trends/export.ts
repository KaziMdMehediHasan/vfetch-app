// Pure: the Markdown export of a swipe-file collection. Covered by tests/trends-export.test.ts.
import type { SavedItem, TrendItem } from '@shared/types'

const PLATFORM_LABEL: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', x: 'X' }

const n = (v?: number): string => (v === undefined ? '—' : v.toLocaleString('en-US'))

export function fmtExportMarkdown(name: string, rows: { item: TrendItem; saved: SavedItem }[], now: number): string {
  const lines: string[] = [`# ${name}`, '', `Exported from VFetch on ${new Date(now).toISOString().slice(0, 10)} · ${rows.length} video${rows.length === 1 ? '' : 's'}`, '']
  for (const { item, saved } of rows) {
    const title = item.title?.trim() || item.caption?.trim().split('\n')[0] || item.url
    lines.push(`## ${title.slice(0, 140)}`, '')
    lines.push(`- Link: ${item.url}`)
    lines.push(`- Platform: ${PLATFORM_LABEL[item.platform] ?? item.platform}${item.authorName ? ` · ${item.authorName}` : ''}${item.format === 'short' ? ' · short' : ''}`)
    if (item.duration) lines.push(`- Length: ${Math.round(item.duration)} s`)
    if (item.publishedAt) lines.push(`- Published: ${new Date(item.publishedAt).toISOString().slice(0, 10)}`)
    const m = item.metrics
    lines.push(`- Views ${n(m.views)} · Likes ${n(m.likes)} · Comments ${n(m.comments)}${m.shares !== undefined ? ` · Shares ${n(m.shares)}` : ''}${m.saves !== undefined ? ` · Saves ${n(m.saves)}` : ''}`)
    const tags = [saved.job && `job: ${saved.job}`, saved.format && `format: ${saved.format}`, saved.hook && `hook: ${saved.hook}`].filter(Boolean)
    lines.push(`- Status: ${saved.status}${tags.length ? ` · ${tags.join(' · ')}` : ''}`)
    if (saved.why?.trim()) lines.push('', `**Why it works:** ${saved.why.trim()}`)
    if (saved.note?.trim()) lines.push('', saved.note.trim())
    lines.push('')
  }
  return lines.join('\n')
}
