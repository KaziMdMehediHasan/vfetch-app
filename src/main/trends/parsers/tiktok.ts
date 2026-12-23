// TikTok web: the For You feed, explore, search, hashtag and profile pages all deliver video items
// of the same shape (`id` + `author.uniqueId` + `stats`/`statsV2`), whatever the endpoint.
import type { TrendItem } from '@shared/types'
import { isObj, parseJsonChunks, pickNum, pickStr, str, toEpochMs, walk } from '../walk'
import { makeItem, safeParse, type PlatformParser } from './common'

const WANTS = /\/api\/(recommend|explore|search|challenge|post|related|item|music|preload)\/|\/api\/item_list\//i

export const tiktok: PlatformParser = {
  platform: 'tiktok',
  name: 'tiktok',
  hosts: ['tiktok.com'],
  wants: (url) => WANTS.test(url),
  parse: (text, _pageUrl, now) =>
    safeParse(() => {
      const out: TrendItem[] = []
      for (const doc of parseJsonChunks(text)) {
        walk(doc, (node) => {
          const id = str(node.id, 40)
          if (!id || !/^\d{6,}$/.test(id) || !isObj(node.author)) return
          const handle = str(node.author.uniqueId, 80)
          if (!handle) return
          const stats = isObj(node.stats) ? node.stats : undefined
          const statsV2 = isObj(node.statsV2) ? node.statsV2 : undefined
          if (!stats && !statsV2) return
          const video = isObj(node.video) ? node.video : {}
          const metric = (k: string): number | undefined => pickNum(stats, k) ?? pickNum(statsV2, k)
          out.push(
            makeItem(
              {
                platform: 'tiktok',
                platformId: id,
                url: `https://www.tiktok.com/@${handle}/video/${id}`,
                authorHandle: handle,
                authorName: str(node.author.nickname, 120),
                caption: str(node.desc, 1000),
                thumb: pickStr(video, 'cover', 'originCover', 'dynamicCover') ?? pickStr(node, 'cover'),
                duration: pickNum(video, 'duration'),
                publishedAt: toEpochMs(node.createTime),
                region: str(node.locationCreated, 4),
                metrics: {
                  views: metric('playCount'),
                  likes: metric('diggCount'),
                  comments: metric('commentCount'),
                  shares: metric('shareCount') ?? metric('repostCount'),
                  saves: metric('collectCount')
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
