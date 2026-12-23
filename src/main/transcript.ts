/**
 * Pure helpers for transcripts: whisper.cpp JSON → paragraphs → Markdown / SRT, and the progress
 * line parser. No Electron or filesystem here so it can be unit-tested.
 */

export interface Segment {
  /** Start and end in milliseconds */
  from: number
  to: number
  text: string
}

export interface Paragraph {
  from: number
  to: number
  text: string
}

export interface TranscriptMeta {
  title: string
  /** File name or URL the audio came from */
  source: string
  /** Seconds */
  duration?: number
  /** ISO 639-1 code whisper detected, e.g. "en" */
  language?: string
  /** Model label, e.g. "base" */
  model: string
  /** ISO date; defaults to today */
  date?: string
}

/** Shape of whisper-cli's `-oj` output, reduced to what we read. */
export interface WhisperJson {
  result?: { language?: string }
  transcription?: { offsets?: { from: number; to: number }; text?: string }[]
}

/** Segments out of whisper-cli JSON, trimmed, empty ones dropped. */
export function segmentsFromJson(json: WhisperJson): Segment[] {
  const out: Segment[] = []
  for (const s of json.transcription ?? []) {
    const text = (s.text ?? '').trim()
    if (!text || !s.offsets) continue
    // whisper marks non-speech as [BLANK_AUDIO], (music) etc.; keep speech only
    if (/^[[(].*[\])]$/.test(text)) continue
    out.push({ from: s.offsets.from, to: s.offsets.to, text })
  }
  return out
}

/** `whisper_print_progress_callback: progress =  42%` → 42, or null for other lines. */
export function parseWhisperProgress(line: string): number | null {
  const m = /progress\s*=\s*(\d+)%/.exec(line)
  return m ? Number(m[1]) : null
}

const ENDS_SENTENCE = /[.!?]["')\]]?$/

/**
 * Fold whisper's phrase-sized segments into readable paragraphs. A new paragraph starts after a
 * silence longer than `gapMs`, or once a paragraph that just finished a sentence has grown past
 * `maxMs` or `maxChars`.
 */
export function groupSegments(
  segs: Segment[],
  { gapMs = 1800, maxMs = 45_000, maxChars = 600 }: { gapMs?: number; maxMs?: number; maxChars?: number } = {}
): Paragraph[] {
  const out: Paragraph[] = []
  let cur: Paragraph | null = null
  for (const s of segs) {
    if (cur) {
      const gap = s.from - cur.to
      const long = cur.to - cur.from >= maxMs || cur.text.length >= maxChars
      if (gap > gapMs || (long && ENDS_SENTENCE.test(cur.text))) {
        out.push(cur)
        cur = null
      }
    }
    if (!cur) cur = { from: s.from, to: s.to, text: s.text }
    else {
      cur.to = s.to
      cur.text += (cur.text.endsWith('-') ? '' : ' ') + s.text
    }
  }
  if (cur) out.push(cur)
  return out
}

/** 83_000 ms → "01:23"; past an hour → "1:01:23". */
export function fmtStamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

function srtStamp(ms: number): string {
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const f = ms % 1000
  const p = (n: number, w: number): string => String(n).padStart(w, '0')
  return `${p(h, 2)}:${p(m, 2)}:${p(s, 2)},${p(f, 3)}`
}

/** SubRip text from segments (one cue per whisper segment). */
export function toSrt(segs: Segment[]): string {
  return segs.map((s, i) => `${i + 1}\n${srtStamp(s.from)} --> ${srtStamp(s.to)}\n${s.text}\n`).join('\n')
}

/** The Markdown document: a small header, then one timestamped paragraph per group. */
export function toMarkdown(meta: TranscriptMeta, paragraphs: Paragraph[]): string {
  const lines: string[] = []
  lines.push(`# ${meta.title}`, '')
  lines.push(`- Source: ${meta.source}`)
  if (meta.duration) lines.push(`- Duration: ${fmtStamp(meta.duration * 1000)}`)
  if (meta.language) lines.push(`- Language: ${meta.language}`)
  lines.push(`- Transcribed with whisper.cpp (${meta.model} model) on ${meta.date ?? new Date().toISOString().slice(0, 10)}`)
  lines.push('', '---', '')
  if (!paragraphs.length) lines.push('_No speech was detected._', '')
  for (const p of paragraphs) lines.push(`**[${fmtStamp(p.from)}]** ${p.text}`, '')
  return lines.join('\n')
}

/** Word count of a transcript, for the queue row. */
export function wordCount(paragraphs: Paragraph[]): number {
  return paragraphs.reduce((n, p) => n + p.text.split(/\s+/).filter(Boolean).length, 0)
}
