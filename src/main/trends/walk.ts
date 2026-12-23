// A defensive walker for JSON the embedded browser captures from social sites. The shapes change
// without notice, so parsers look for *signatures* (a node carrying this set of keys) rather than
// paths, and this file keeps that cheap and bounded. No Electron imports; tests/trends-walk.test.ts.

export type Obj = Record<string, unknown>

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export const WALK_MAX_DEPTH = 48
export const WALK_MAX_NODES = 80_000

export interface WalkStats {
  /** Objects and arrays visited */
  nodes: number
  /** A cap was hit; whatever was below it was not looked at */
  truncated: boolean
}

/**
 * Depth-first, document order, over every object in `root`. `visit` sees each plain object with its
 * depth and may return `false` to skip that object's children (an item found; nothing nested matters).
 * Arrays are traversed but not visited. Hard caps on depth and node count keep a hostile or huge
 * body from stalling the main process.
 */
export function walk(root: unknown, visit: (node: Obj, depth: number) => boolean | void, opts: { maxDepth?: number; maxNodes?: number } = {}): WalkStats {
  const maxDepth = opts.maxDepth ?? WALK_MAX_DEPTH
  const maxNodes = opts.maxNodes ?? WALK_MAX_NODES
  const stats: WalkStats = { nodes: 0, truncated: false }
  const stack: { v: unknown; d: number }[] = [{ v: root, d: 0 }]
  while (stack.length) {
    const { v, d } = stack.pop() as { v: unknown; d: number }
    if (v === null || typeof v !== 'object') continue
    if (stats.nodes >= maxNodes) {
      stats.truncated = true
      break
    }
    stats.nodes++
    if (d >= maxDepth) {
      stats.truncated = true
      continue
    }
    if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push({ v: v[i], d: d + 1 })
      continue
    }
    const o = v as Obj
    if (visit(o, d) === false) continue
    const keys = Object.keys(o)
    for (let i = keys.length - 1; i >= 0; i--) stack.push({ v: o[keys[i]], d: d + 1 })
  }
  return stats
}

/** A finite number from a number, bigint, numeric string ("12345", "12,345") or compact count ("1.2K"). */
export function num(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'bigint') return Number(v)
  if (typeof v === 'string') return compactNum(v)
  return undefined
}

const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 }

/**
 * "1,234", "1.2K", "3.4M views", "12 345" → a number; words before the digits ("Views: 12") are not
 * accepted, and "3 days ago" is rejected because of the trailing word, so counts cannot be read from
 * relative dates by mistake. Returns undefined for anything else.
 */
export function compactNum(s: string): number | undefined {
  const m = /^\s*([0-9][0-9.,\u00a0 ]*)\s*([kmbKMB])?\s*(?:views?|plays?|likes?|comments?|shares?|reposts?|bookmarks?|vues?|\+)?\s*$/.exec(s)
  if (!m) return undefined
  const digits = m[1].replace(/[,\u00a0 ]/g, '')
  if (!/^\d+(\.\d+)?$/.test(digits)) return undefined
  const n = Number(digits)
  if (!Number.isFinite(n)) return undefined
  const mul = m[2] ? SUFFIX[m[2].toLowerCase()] : 1
  return Math.round(n * mul)
}

/** A trimmed, non-empty string at most `max` characters long. */
export function str(v: unknown, max = 600): string | undefined {
  if (typeof v !== 'string') return undefined
  const t = v.trim()
  return t ? t.slice(0, max) : undefined
}

/** Value at a dotted path ("a.b.0.c"); undefined when any step is missing. */
export function get(o: unknown, path: string): unknown {
  let cur: unknown = o
  for (const key of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Obj)[key]
  }
  return cur
}

/** The first defined value among several dotted paths. */
export function pick(o: unknown, ...paths: string[]): unknown {
  for (const p of paths) {
    const v = get(o, p)
    if (v !== undefined && v !== null) return v
  }
  return undefined
}

/** Number at the first path that holds one (see `num`). */
export function pickNum(o: unknown, ...paths: string[]): number | undefined {
  for (const p of paths) {
    const v = num(get(o, p))
    if (v !== undefined) return v
  }
  return undefined
}

/** String at the first path that holds one. */
export function pickStr(o: unknown, ...paths: string[]): string | undefined {
  for (const p of paths) {
    const v = str(get(o, p))
    if (v !== undefined) return v
  }
  return undefined
}

/** Seconds or milliseconds since the epoch, an ISO date or a Twitter-style date → ms epoch. */
export function toEpochMs(v: unknown): number | undefined {
  if (typeof v === 'number' || typeof v === 'bigint') {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0) return undefined
    // Anything before 2001 in milliseconds is really seconds.
    return n < 1e11 ? n * 1000 : n
  }
  if (typeof v === 'string') {
    const t = v.trim()
    if (/^\d{9,13}$/.test(t)) return toEpochMs(Number(t))
    const p = Date.parse(t)
    return Number.isFinite(p) && p > 0 ? p : undefined
  }
  return undefined
}

const MAX_CHUNKS = 64

const SCRIPT_JSON = /<script[^>]*(?:type="application\/json"|id="__UNIVERSAL_DATA_FOR_REHYDRATION__"|id="SIGI_STATE")[^>]*>([\s\S]*?)<\/script>/gi

/**
 * The JSON blocks an HTML page embeds for its first screen: Instagram and Facebook ship them as
 * `<script type="application/json" data-sjs>`, TikTok as `__UNIVERSAL_DATA_FOR_REHYDRATION__`.
 * Each block is returned as text for a parser to read; tiny and oversized blocks are skipped.
 */
export function extractScriptJson(html: string, opts: { max?: number; minLength?: number; maxLength?: number } = {}): string[] {
  if (typeof html !== 'string') return []
  const max = opts.max ?? MAX_CHUNKS
  const minLength = opts.minLength ?? 64
  const maxLength = opts.maxLength ?? 3 * 1024 * 1024
  const out: string[] = []
  const re = new RegExp(SCRIPT_JSON.source, 'gi')
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) && out.length < max) {
    const json = m[1].trim()
    if (json.length < minLength || json.length > maxLength) continue
    if (json[0] !== '{' && json[0] !== '[') continue
    out.push(json)
  }
  return out
}

/**
 * Parse one captured body into JSON documents. Social sites prefix bodies with `for (;;);` or
 * `)]}'`, and Relay streams several documents separated by newlines; each line is tried on its own
 * when the whole does not parse. Never throws; an unreadable body yields an empty array.
 */
export function parseJsonChunks(text: string): unknown[] {
  if (typeof text !== 'string') return []
  let t = text.replace(/^\uFEFF/, '').replace(/^\s*(for\s*\(;;\);|\)\]\}'|while\s*\(1\);)\s*/, '')
  t = t.trim()
  if (!t) return []
  try {
    return [JSON.parse(t)]
  } catch {
    /* maybe several documents */
  }
  const out: unknown[] = []
  for (const line of t.split(/\r?\n/)) {
    const l = line.replace(/^\s*(for\s*\(;;\);|\)\]\}')\s*/, '').trim()
    if (!l || (l[0] !== '{' && l[0] !== '[')) continue
    try {
      out.push(JSON.parse(l))
    } catch {
      /* skip the broken line */
    }
    if (out.length >= MAX_CHUNKS) break
  }
  return out
}
