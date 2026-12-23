// Instagram web: the Reels tab, explore and profile grids use the private `/api/v1/` endpoints
// (`items[].media` with `code`, `play_count`, `video_duration`) and the GraphQL "Polaris" queries,
// which wrap the same media objects or the older `shortcode` / `video_view_count` shape.
import type { TrendItem } from '@shared/types'
import { get, isObj, parseJsonChunks, pickNum, pickStr, str, toEpochMs, walk } from '../walk'
import { makeItem, safeParse, type PlatformParser } from './common'

const WANTS = /\/api\/v1\/(clips|feed|tags|discover|media|users\/[^/]+\/(clips|feed))|\/graphql\/query|\/api\/graphql/i

/** Largest candidate of an image_versions2 list */
function bestCandidate(v: unknown): string | undefined {
  const list = get(v, 'candidates')
  if (!Array.isArray(list)) return undefined
  let best: { url: string; w: number } | undefined
  for (const c of list) {
    if (!isObj(c)) continue
    const url = str(c.url, 2000)
    if (!url) continue
    const w = pickNum(c, 'width') ?? 0
    if (!best || w > best.w) best = { url, w }
  }
  return best?.url
}

export const instagram: PlatformParser = {
  platform: 'instagram',
  name: 'instagram',
  hosts: ['instagram.com'],
  wants: (url) => WANTS.test(url),
  parse: (text, _pageUrl, now) =>
    safeParse(() => {
      const out: TrendItem[] = []
      for (const doc of parseJsonChunks(text)) {
        walk(doc, (node) => {
          const code = str(node.code, 60) ?? str(node.shortcode, 60)
          if (!code || !/^[\w-]{5,}$/.test(code)) return
          const views = pickNum(node, 'play_count', 'ig_play_count', 'view_count', 'video_view_count', 'video_play_count', 'fb_play_count')
          const duration = pickNum(node, 'video_duration')
          const isVideo =
            node.media_type === 2 ||
            node.is_video === true ||
            views !== undefined ||
            duration !== undefined ||
            Array.isArray(node.video_versions) ||
            typeof node.video_dash_manifest === 'string' ||
            isObj(node.clips_metadata)
          if (!isVideo) return
          const user = isObj(node.user) ? node.user : isObj(node.owner) ? node.owner : undefined
          const handle = pickStr(user, 'username')
          const likes = pickNum(node, 'like_count', 'edge_media_preview_like.count', 'edge_liked_by.count')
          const comments = pickNum(node, 'comment_count', 'edge_media_to_comment.count', 'edge_media_preview_comment.count')
          // A video with no count at all is a stub (a story, a tagged mention); nothing to rank.
          if (views === undefined && likes === undefined && comments === undefined) return
          const caption = pickStr(node, 'caption.text', 'edge_media_to_caption.edges.0.node.text', 'accessibility_caption')
          out.push(
            makeItem(
              {
                platform: 'instagram',
                platformId: code,
                url: `https://www.instagram.com/reel/${code}/`,
                authorHandle: handle,
                authorId: handle ? undefined : pickStr(user, 'pk', 'id'),
                authorName: pickStr(user, 'full_name'),
                caption,
                thumb: bestCandidate(node.image_versions2) ?? pickStr(node, 'display_url', 'thumbnail_url', 'thumbnail_src', 'display_uri'),
                duration,
                publishedAt: toEpochMs(node.taken_at ?? node.taken_at_timestamp ?? node.device_timestamp),
                short: duration === undefined ? node.product_type === 'clips' || isObj(node.clips_metadata) || undefined : undefined,
                metrics: {
                  views,
                  likes,
                  comments,
                  shares: pickNum(node, 'reshare_count', 'share_count'),
                  saves: pickNum(node, 'save_count', 'saved_collection_count')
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
