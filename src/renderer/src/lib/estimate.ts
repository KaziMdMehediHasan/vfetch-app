import type { Container, FormatInfo, Quality } from '@shared/types'

/**
 * Rough download size for the chosen quality and container, from yt-dlp's per-format sizes.
 * Picks the best video stream at or under the cap plus the best audio stream, or audio alone for
 * audio containers. Returns undefined when the formats carry no sizes.
 */
export function estimateSize(formats: FormatInfo[], quality: Quality, container: Container): number | undefined {
  if (!formats.length) return undefined
  const audioOnly = container === 'mp3' || container === 'm4a'
  const cap = quality === 'best' ? Infinity : Number(quality)

  const audio = formats.filter((f) => f.acodec && !f.vcodec && f.filesize)
  const bestAudio = audio.sort((a, b) => (b.tbr ?? 0) - (a.tbr ?? 0))[0]
  if (audioOnly) return bestAudio?.filesize

  // Video candidates at or under the cap; prefer the tallest, then the largest file at that height.
  const video = formats.filter((f) => f.vcodec && f.height && f.height <= cap * 1.05 && f.filesize)
  if (!video.length) return bestAudio?.filesize
  const top = Math.max(...video.map((f) => f.height!))
  const atTop = video.filter((f) => f.height === top)
  const bestVideo = atTop.sort((a, b) => (b.filesize ?? 0) - (a.filesize ?? 0))[0]
  // Combined streams already include audio.
  const needsAudio = !bestVideo.acodec
  return (bestVideo.filesize ?? 0) + (needsAudio ? bestAudio?.filesize ?? 0 : 0)
}
