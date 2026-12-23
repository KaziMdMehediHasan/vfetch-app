// X web: every timeline (home, search, profile, media, a thread) is a GraphQL query whose tweets
// carry `rest_id`, `legacy` counts, `views.count` and, for video posts, `extended_entities.media`
// with a `video` entry. The author's handle moved from `legacy` to `core` in 2025; both are read.
import type { TrendItem } from '@shared/types'
import { get, isObj, parseJsonChunks, pickNum, pickStr, str, toEpochMs, walk } from '../walk'
import { makeItem, safeParse, type PlatformParser } from './common'

const WANTS =
  /\/i\/api\/graphql\/[^/]+\/(SearchTimeline|HomeTimeline|HomeLatestTimeline|UserTweets|UserMedia|TweetDetail|Bookmarks|ListLatestTimeline|ExplorePage|CommunityTweetsTimeline|UserHighlightsTweets)/i

type Media = { thumb?: string; durationMs?: number }

function videoMedia(legacy: unknown): Media | undefined {
  const media = get(legacy, 'extended_entities.media') ?? get(legacy, 'entities.media')
  if (!Array.isArray(media)) return undefined
  for (const m of media) {
    if (!isObj(m)) continue
    const type = str(m.type, 20)
    if (type !== 'video' && type !== 'animated_gif') continue
    return { thumb: pickStr(m, 'media_url_https', 'media_url'), durationMs: pickNum(m, 'video_info.duration_millis') }
  }
  return undefined
}

export const x: PlatformParser = {
  platform: 'x',
  name: 'x',
  hosts: ['x.com', 'twitter.com'],
  wants: (url) => WANTS.test(url),
  parse: (text, _pageUrl, now) =>
    safeParse(() => {
      const out: TrendItem[] = []
      for (const doc of parseJsonChunks(text)) {
        walk(doc, (node) => {
          const id = str(node.rest_id, 40)
          if (!id || !/^\d{6,}$/.test(id) || !isObj(node.legacy)) return
          const legacy = node.legacy
          const media = videoMedia(legacy)
          if (!media) return
          const user = get(node, 'core.user_results.result')
          const handle = pickStr(user, 'core.screen_name', 'legacy.screen_name')
          const name = pickStr(user, 'core.name', 'legacy.name')
          const retweets = pickNum(legacy, 'retweet_count')
          const quotes = pickNum(legacy, 'quote_count')
          out.push(
            makeItem(
              {
                platform: 'x',
                platformId: id,
                url: `https://x.com/${handle ?? 'i'}/status/${id}`,
                authorHandle: handle,
                authorId: handle ? undefined : pickStr(user, 'rest_id'),
                authorName: name,
                caption: pickStr(node, 'note_tweet.note_tweet_results.result.text') ?? pickStr(legacy, 'full_text'),
                thumb: media.thumb,
                duration: media.durationMs !== undefined ? media.durationMs / 1000 : undefined,
                publishedAt: toEpochMs(legacy.created_at),
                metrics: {
                  views: pickNum(node, 'views.count'),
                  likes: pickNum(legacy, 'favorite_count'),
                  comments: pickNum(legacy, 'reply_count'),
                  shares: retweets === undefined && quotes === undefined ? undefined : (retweets ?? 0) + (quotes ?? 0),
                  saves: pickNum(legacy, 'bookmark_count')
                }
              },
              now
            )
          )
          return false
        })
      }
      return out
    })
}
