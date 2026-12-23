/** yt-dlp progress-line format and parsing. Pure; shared by the argument builder and the queue. */

export const PROGRESS_PREFIX = '__PRISM__'
export const PROGRESS_TEMPLATE =
  `download:${PROGRESS_PREFIX}%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|` +
  `%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s`

export interface Progress {
  status: string
  downloaded: number
  total: number
  speed: number
  eta: number
  /** 0–100, or null when nothing can be inferred yet */
  progress: number | null
  finished: boolean
}

/** Parse the payload that follows PROGRESS_PREFIX on a progress line. */
export function parseProgress(payload: string): Progress {
  const [status, downloaded, total, totalEst, speed, eta, fragIdx, fragCount] = payload.split('|')
  const n = (v: string | undefined): number => {
    const x = Number(v)
    return Number.isFinite(x) ? x : 0
  }
  const d = n(downloaded)
  const t = n(total) || n(totalEst)
  let progress: number | null = null
  if (t > 0) progress = Math.min(100, (d / t) * 100)
  else if (n(fragCount) > 0) progress = Math.min(100, (n(fragIdx) / n(fragCount)) * 100)
  const finished = status === 'finished'
  return {
    status: status ?? '',
    downloaded: d,
    total: t,
    speed: finished ? 0 : n(speed),
    eta: finished ? 0 : n(eta),
    progress: finished ? 100 : progress,
    finished
  }
}

/** Human phase for a yt-dlp post-processing log line, or null if the line is not one. */
export function phaseOf(line: string): string | null {
  if (line.startsWith('[Merger]')) return 'Merging video and audio'
  if (line.startsWith('[ExtractAudio]')) return 'Extracting audio'
  if (line.startsWith('[EmbedThumbnail]') || line.startsWith('[ThumbnailsConvertor]')) return 'Embedding thumbnail'
  if (line.startsWith('[Metadata]')) return 'Writing metadata'
  if (line.startsWith('[EmbedSubtitle]')) return 'Embedding subtitles'
  if (line.startsWith('[FixupM3u8]') || line.startsWith('[Fixup')) return 'Finalizing file'
  if (line.startsWith('[VideoRemuxer]') || line.startsWith('[VideoConvertor]')) return 'Converting'
  if (line.startsWith('[MoveFiles]')) return 'Moving file'
  return null
}
