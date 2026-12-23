// The parser registry: which hosts the capture attaches to and which parser reads each one.
import type { TrendPlatform } from '@shared/types'
import { creativeCenter } from './creative-center'
import { facebook } from './facebook'
import { instagram } from './instagram'
import { tiktok } from './tiktok'
import { x } from './x'
import { youtube } from './youtube'
import { hostMatches, hostOf, type PlatformParser } from './common'

export type { PlatformParser } from './common'
export { JSON_MIME, hostOf } from './common'

/** Most specific host first: ads.tiktok.com must win over tiktok.com */
export const PARSERS: PlatformParser[] = [creativeCenter, tiktok, instagram, facebook, x, youtube]

/** Every host the capture may attach to, per platform (for the Settings hints and tests) */
export const PLATFORM_HOSTS: Record<TrendPlatform, string[]> = PARSERS.reduce(
  (acc, p) => {
    acc[p.platform] = [...(acc[p.platform] ?? []), ...p.hosts]
    return acc
  },
  {} as Record<TrendPlatform, string[]>
)

/** The parser for a page host (with or without www.), or undefined. */
export function parserForHost(host: string): PlatformParser | undefined {
  const h = host.toLowerCase().replace(/^(www|m|mobile)\./, '')
  if (!h) return undefined
  return PARSERS.find((p) => p.hosts.some((ph) => hostMatches(h, ph)))
}

/** The parser for a page URL, or undefined when the page is not on a platform the capture reads. */
export const parserForUrl = (url: string): PlatformParser | undefined => parserForHost(hostOf(url))
