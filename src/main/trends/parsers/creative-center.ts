// TikTok Creative Center (ads.tiktok.com): the public "trending videos" tables for a region and
// industry. Videos arrive as `item_id` rows with like/comment/share counts and a cover image.
import type { TrendItem } from '@shared/types'
import { isObj, parseJsonChunks, pickNum, pickStr, str, toEpochMs, walk } from '../walk'
import { makeItem, safeParse, type PlatformParser } from './common'

const WANTS = /\/creative_radar_api\//i

export const creativeCenter: PlatformParser = {
  platform: 'tiktok',
  name: 'creative-center',
  hosts: ['ads.tiktok.com'],
  wants: (url) => WANTS.test(url),
  parse: (text, _pageUrl, now) =>
    safeParse(() => {
      const out: TrendItem[] = []
      for (const doc of parseJsonChunks(text)) {
        walk(doc, (node) => {
          const id = str(node.item_id, 40)
          if (!id || !/^\d{6,}$/.test(id)) return
          const itemUrl = pickStr(node, 'item_url', 'video_url')
          const cover = pickStr(node, 'cover', 'cover_url', 'origin_cover')
          if (!itemUrl && !cover) return
          const likes = pickNum(node, 'like', 'like_cnt', 'digg_count')
          const comments = pickNum(node, 'comment', 'comment_cnt', 'comment_count')
          const shares = pickNum(node, 'share', 'share_cnt', 'share_count')
          const views = pickNum(node, 'play', 'play_cnt', 'play_count', 'vv', 'video_views')
          if (likes === undefined && comments === undefined && shares === undefined && views === undefined) return
          const author = isObj(node.author) ? node.author : undefined
          const handle = pickStr(author, 'unique_id', 'uniqueId', 'handle')
          out.push(
            makeItem(
              {
                platform: 'tiktok',
                platformId: id,
                url: itemUrl && /tiktok\.com/i.test(itemUrl) ? itemUrl : `https://www.tiktok.com/@${handle ?? '_'}/video/${id}`,
                authorHandle: handle,
                authorName: pickStr(author, 'nick_name', 'nickname', 'name'),
                title: str(node.title, 300),
                caption: pickStr(node, 'desc', 'description'),
                thumb: cover,
                duration: pickNum(node, 'duration', 'video_duration'),
                publishedAt: toEpochMs(node.create_time ?? node.publish_time),
                region: str(node.region ?? node.country_code, 4)?.toUpperCase(),
                metrics: { views, likes, comments, shares }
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
