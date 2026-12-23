import { describe, expect, it } from 'vitest'
import { classifyNiche, DEFAULT_SEED_TEXT, NICHES, parseSeedChannels, ytCategoryNiche } from '../src/main/trends/niche'

describe('classifyNiche', () => {
  it('votes by whole-word keyword hits, strongest first, at most three', () => {
    expect(classifyNiche('How we built our SaaS startup dashboard in Notion')).toEqual(['saas'])
    expect(classifyNiche('Marketing hooks that went viral: 3 copywriting tips')[0]).toBe('marketing')
    expect(classifyNiche('Introducing our new feature: now available in beta')).toContain('releases')
    expect(classifyNiche('Veritasium explains quantum physics').includes('scitech')).toBe(true)
    expect(classifyNiche('a funny prank gone wrong (comedy skit)')).toEqual(['entertainment'])
    expect(classifyNiche('').length).toBe(0)
    expect(classifyNiche('marketing tips for saas founders: learn seo in 60 seconds').length).toBeLessThanOrEqual(3)
  })
  it('does not match inside other words', () => {
    // "add" must not hit "ad", "apple" must not hit "app"
    expect(classifyNiche('please add the apple').includes('marketing')).toBe(false)
    expect(classifyNiche('please add the apple').includes('saas')).toBe(false)
  })
  it('keeps the keyword lists free of duplicates', () => {
    for (const n of NICHES) expect(new Set(n.keywords).size).toBe(n.keywords.length)
  })
})

describe('ytCategoryNiche', () => {
  it('maps the chart categories', () => {
    expect(ytCategoryNiche('28')).toBe('scitech')
    expect(ytCategoryNiche(27)).toBe('education')
    expect(ytCategoryNiche('24')).toBe('entertainment')
    expect(ytCategoryNiche('22')).toBeUndefined()
    expect(ytCategoryNiche(undefined)).toBeUndefined()
  })
})

describe('parseSeedChannels', () => {
  it('reads niche-prefixed handles, bare handles, URLs and ids; skips comments and duplicates', () => {
    const text = [
      '# comment',
      '',
      'marketing: @HubSpot',
      '@Figma',
      'scitech: https://www.youtube.com/@veritasium/videos',
      'education: youtube.com/channel/UCsooa4yRKGN_zEE8iknghZA',
      'saas: @hubspot',
      'bogus: @NotANiche'
    ].join('\n')
    expect(parseSeedChannels(text)).toEqual([
      { niche: 'marketing', handle: 'HubSpot' },
      { niche: 'saas', handle: 'Figma' },
      { niche: 'scitech', handle: 'veritasium' },
      { niche: 'education', handle: 'UCsooa4yRKGN_zEE8iknghZA' },
      { niche: 'saas', handle: 'NotANiche' }
    ])
  })
  it('parses the built-in list without losing a line', () => {
    const seeds = parseSeedChannels(DEFAULT_SEED_TEXT)
    const lines = DEFAULT_SEED_TEXT.split('\n').filter((l) => l && !l.startsWith('#'))
    expect(seeds.length).toBe(lines.length)
    expect(seeds.every((s) => NICHES.some((n) => n.id === s.niche))).toBe(true)
  })
})
