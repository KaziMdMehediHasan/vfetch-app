// Facebook web: Reels and Watch feeds arrive as Relay GraphQL documents (often several per body,
// one per line). A video node carries `id`, `playable_duration_in_ms` (or `is_reel`) and a
// `feedback` object with the reaction, comment and share counts.
import type { TrendItem } from '@shared/types'
import { isObj, parseJsonChunks, pickNum, pickStr, str, toEpochMs, walk } from '../walk'
import { makeItem, safeParse, type PlatformParser } from './common'

const WANTS = /\/api\/graphql\/?|\/ajax\/|\/watch\/|\/reel\//i

export const facebook: PlatformParser = {
  platform: 'facebook',
  name: 'facebook',
  hosts: ['facebook.com', 'fb.watch'],
  wants: (url) => WANTS.test(url),
  parse: (text, _pageUrl, now) =>
    safeParse(() => {
      const out: TrendItem[] = []
      for (const doc of parseJsonChunks(text)) {
        walk(doc, (node) => {
          const id = str(node.id, 40)
          if (!id || !/^\d{6,}$/.test(id)) return
          const durationMs = pickNum(node, 'playable_duration_in_ms', 'length_in_ms')
          const isReel = node.is_reel === true || node.__typename === 'Video' || pickStr(node, 'video_type', 'content_category') === 'reel'
          if (durationMs === undefined && !isReel) return
          if (!isObj(node.feedback) && pickNum(node, 'play_count', 'video_view_count') === undefined) return
          const fb = isObj(node.feedback) ? node.feedback : {}
          const owner = isObj(node.owner) ? node.owner : isObj(node.video_owner) ? node.video_owner : undefined
          const ownerUrl = pickStr(owner, 'url', 'profile_url')
          const handle = ownerUrl ? /facebook\.com\/([^/?#]+)/i.exec(ownerUrl)?.[1] : undefined
          const likes = pickNum(fb, 'reaction_count.count', 'reactors.count', 'top_reactions.count', 'i18n_reaction_count', 'likers.count', 'reaction_count')
          const comments = pickNum(
            fb,
            'comment_count.total_count',
            'total_comment_count',
            'comments_count_summary_renderer.feedback.comment_rendering_instance.comments.total_count',
            'comment_rendering_instance.comments.total_count',
            'comments.total_count',
            'i18n_comment_count'
          )
          const shares = pickNum(fb, 'share_count.count', 'share_count_reduced', 'i18n_share_count', 'share_count')
          const views = pickNum(node, 'play_count', 'video_view_count', 'view_count', 'playCount') ?? pickNum(fb, 'video_view_count', 'play_count', 'view_count', 'seen_by_count')
          if (likes === undefined && comments === undefined && shares === undefined && views === undefined) return
          const caption = pickStr(
            node,
            'creation_story.message.text',
            'creation_story.comet_sections.message.story.message.text',
            'message.text',
            'savable_description.text',
            'title.text',
            'name'
          )
          const permalink = pickStr(node, 'url', 'permalink_url', 'permalinkUrl')
          out.push(
            makeItem(
              {
                platform: 'facebook',
                platformId: id,
                url: permalink && /facebook\.com|fb\.watch/i.test(permalink) ? permalink : `https://www.facebook.com/reel/${id}`,
                authorHandle: handle && !/^\d+$/.test(handle) && handle !== 'profile.php' ? handle : undefined,
                authorId: pickStr(owner, 'id'),
                authorName: pickStr(owner, 'name'),
                title: pickStr(node, 'title.text'),
                caption,
                thumb: pickStr(node, 'preferred_thumbnail.image.uri', 'thumbnailImage.uri', 'image.uri', 'first_frame_thumbnail', 'thumbnail_uri', 'poster.uri'),
                duration: durationMs !== undefined ? durationMs / 1000 : undefined,
                publishedAt: toEpochMs(node.publish_time ?? node.creation_time ?? node.created_time),
                short: node.is_reel === true || undefined,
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
