// Pure: niche definitions, the keyword classifier, YouTube category mapping and seed-channel parsing.
// No Electron imports; covered by tests/trends-niche.test.ts.
import type { Niche } from '@shared/types'

export interface NicheDef {
  id: Niche
  label: string
  /** Whole words or phrases; a hit in the title, caption or tags votes for the niche */
  keywords: string[]
}

export const NICHES: NicheDef[] = [
  {
    id: 'saas',
    label: 'SaaS & product',
    keywords: [
      'saas', 'startup', 'startups', 'founder', 'founders', 'b2b', 'product demo', 'software', 'app', 'apps',
      'tool', 'tools', 'workflow', 'workflows', 'automation', 'automate', 'crm', 'dashboard', 'productivity',
      'no-code', 'no code', 'nocode', 'indie hacker', 'indiehacker', 'mrr', 'arr', 'bootstrapped', 'build in public',
      'notion', 'figma', 'slack', 'zapier', 'airtable', 'ai agent', 'ai agents', 'ai tool', 'ai tools', 'ai app',
      'vibe coding', 'built with', 'template', 'templates', 'integration', 'onboarding', 'pricing', 'free trial',
      'customers', 'users', 'product', 'feature', 'features', 'plugin', 'extension', 'api'
    ]
  },
  {
    id: 'marketing',
    label: 'Marketing',
    keywords: [
      'marketing', 'marketer', 'marketers', 'growth', 'growth hack', 'ads', 'ad', 'advertising', 'seo', 'brand',
      'branding', 'content strategy', 'content creator', 'copywriting', 'copy', 'funnel', 'conversion', 'conversions',
      'landing page', 'email marketing', 'newsletter', 'social media', 'viral', 'engagement', 'audience', 'campaign',
      'influencer', 'creator economy', 'go to market', 'gtm', 'sales', 'leads', 'lead gen', 'hook', 'hooks',
      'reels', 'tiktok tips', 'algorithm', 'followers', 'subscribers', 'personal brand', 'storytelling'
    ]
  },
  {
    id: 'education',
    label: 'Education',
    keywords: [
      'learn', 'learning', 'tutorial', 'how to', 'howto', 'explained', 'explainer', 'course', 'lesson', 'lessons',
      'study', 'teacher', 'school', 'university', 'exam', 'tips', 'guide', 'beginner', 'beginners', 'crash course',
      'in 60 seconds', 'did you know', 'facts', 'history', 'math', 'maths', 'language', 'english', 'skills',
      'step by step', 'mistakes', 'for beginners', 'masterclass', 'lecture'
    ]
  },
  {
    id: 'scitech',
    label: 'Science & tech',
    keywords: [
      'tech', 'technology', 'ai', 'artificial intelligence', 'science', 'scientist', 'gadget', 'gadgets', 'review',
      'unboxing', 'coding', 'code', 'programming', 'programmer', 'developer', 'developers', 'physics', 'space',
      'nasa', 'robot', 'robots', 'robotics', 'engineering', 'engineer', 'iphone', 'android', 'chatgpt', 'openai',
      'llm', 'machine learning', 'quantum', 'rocket', 'chip', 'chips', 'gpu', 'nvidia', 'apple', 'google',
      'microsoft', 'tesla', 'spacex', 'ev', 'battery', 'biology', 'chemistry', 'experiment', 'laptop', 'pc', 'linux',
      'javascript', 'python', 'react', 'cursor', 'claude', 'gemini', 'copilot'
    ]
  },
  {
    id: 'entertainment',
    label: 'Entertainment',
    keywords: [
      'comedy', 'funny', 'prank', 'pranks', 'movie', 'movies', 'trailer', 'music video', 'reaction', 'vlog',
      'celebrity', 'skit', 'sketch', 'meme', 'memes', 'gaming', 'game', 'gameplay', 'episode', 'series', 'netflix',
      'concert', 'challenge', 'stand up', 'standup', 'lol', 'song', 'dance', 'anime', 'fortnite', 'minecraft',
      'highlights', 'nba', 'football', 'soccer', 'ufc', 'wwe', 'drama', 'reality'
    ]
  },
  {
    id: 'releases',
    label: 'Latest releases',
    keywords: [
      'launch', 'launching', 'launched', 'release', 'released', 'releasing', 'new feature', 'new features',
      'announcing', 'announcement', 'introducing', 'now available', 'just dropped', 'v2', 'v3', 'beta',
      'early access', 'product hunt', 'coming soon', 'sneak peek', 'changelog', "what's new", 'whats new',
      'first look', 'hands on', 'hands-on', 'unveiled', 'reveal', 'revealed', 'keynote', 'wwdc', 'ces'
    ]
  }
]

export const NICHE_LABEL: Record<Niche, string> = Object.fromEntries(NICHES.map((n) => [n.id, n.label])) as Record<Niche, string>

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// One alternation per niche, compiled once. Word boundaries keep "ad" out of "add" and "app" out of "apple".
const MATCHERS: { id: Niche; re: RegExp }[] = NICHES.map((n) => ({
  id: n.id,
  re: new RegExp(`(?:^|[^a-z0-9])(?:${n.keywords.map(escape).join('|')})(?![a-z0-9])`, 'g')
}))

/**
 * Niches a text (title + caption + tags) votes for, strongest first, at most three.
 * Pure keyword voting: cheap, explainable, and good enough as a tie-breaker next to the
 * chart category and the seed list that place most items.
 */
export function classifyNiche(text: string): Niche[] {
  const t = ` ${text.toLowerCase().replace(/[’']/g, "'")} `
  const votes: { id: Niche; n: number }[] = []
  for (const m of MATCHERS) {
    const n = (t.match(m.re) ?? []).length
    if (n > 0) votes.push({ id: m.id, n })
  }
  votes.sort((a, b) => b.n - a.n)
  return votes.slice(0, 3).map((v) => v.id)
}

/** YouTube category ids worth a daily most-popular chart, and the niche each one stands for */
export const YT_CHART_CATEGORIES: { id: string; label: string; niche?: Niche }[] = [
  { id: '', label: 'All' },
  { id: '28', label: 'Science & Technology', niche: 'scitech' },
  { id: '27', label: 'Education', niche: 'education' },
  { id: '24', label: 'Entertainment', niche: 'entertainment' },
  { id: '26', label: 'Howto & Style', niche: 'education' },
  { id: '22', label: 'People & Blogs' }
]

const YT_CATEGORY_NICHE: Record<string, Niche> = {
  '28': 'scitech',
  '27': 'education',
  '26': 'education',
  '24': 'entertainment',
  '23': 'entertainment',
  '1': 'entertainment',
  '10': 'entertainment',
  '17': 'entertainment',
  '20': 'entertainment'
}

export function ytCategoryNiche(id: string | number | undefined): Niche | undefined {
  return id === undefined ? undefined : YT_CATEGORY_NICHE[String(id)]
}

export interface SeedChannel {
  niche: Niche
  /** Handle without the @, or a UC… channel id */
  handle: string
}

/** Built-in tracked channels; the owner can replace the list in Settings. Handles are resolved on first fetch. */
export const DEFAULT_SEED_TEXT = [
  '# One channel per line: niche: @handle (or a channel id). Niches: saas, marketing, education, scitech, entertainment, releases',
  'saas: @Notion',
  'saas: @Figma',
  'saas: @canva',
  'saas: @shopify',
  'saas: @clickup',
  'saas: @Zapier',
  'saas: @Webflow',
  'saas: @Framer',
  'saas: @VercelHQ',
  'saas: @Supabase',
  'saas: @mondaydotcom',
  'saas: @airtable',
  'saas: @MiroHQ',
  'saas: @Atlassian',
  'saas: @Slack',
  'saas: @asana',
  'saas: @Zendesk',
  'saas: @intercom',
  'marketing: @HubSpot',
  'marketing: @semrush',
  'marketing: @AhrefsCom',
  'marketing: @NeilPatel',
  'marketing: @alexhormozi',
  'marketing: @GaryVee',
  'education: @TEDEd',
  'education: @CrashCourse',
  'education: @khanacademy',
  'education: @TED',
  'scitech: @veritasium',
  'scitech: @mkbhd',
  'scitech: @Mrwhosetheboss',
  'scitech: @Fireship',
  'scitech: @kurzgesagt',
  'scitech: @TwoMinutePapers'
].join('\n')

const NICHE_IDS = new Set<string>(NICHES.map((n) => n.id))

/**
 * Parse the Settings text. Accepts `niche: @handle`, `@handle` (defaults to saas), a channel URL
 * (`youtube.com/@handle`, `/channel/UC…`) or a bare UC… id. Blank lines and `#` comments are skipped;
 * duplicates keep the first niche.
 */
export function parseSeedChannels(text: string): SeedChannel[] {
  const out: SeedChannel[] = []
  const seen = new Set<string>()
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    let niche: Niche = 'saas'
    let rest = line
    const m = /^([a-z]+)\s*:\s*(.+)$/i.exec(line)
    if (m && !/^https?$/i.test(m[1])) {
      // An unknown prefix still marks where the handle starts; it just gets the default niche.
      if (NICHE_IDS.has(m[1].toLowerCase())) niche = m[1].toLowerCase() as Niche
      rest = m[2].trim()
    }
    const url = /youtube\.com\/(?:channel\/|c\/|user\/)?(@?[^/?\s]+)/i.exec(rest)
    let handle = (url ? url[1] : rest).replace(/^@/, '').replace(/[,\s].*$/, '')
    handle = handle.replace(/\/.*$/, '')
    if (!handle) continue
    const key = handle.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ niche, handle })
  }
  return out
}
