export function fmtBytes(n?: number): string {
  if (!n || !Number.isFinite(n)) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${units[i]}`
}

export function fmtSpeed(bps?: number): string {
  if (!bps || !Number.isFinite(bps)) return '—'
  return `${fmtBytes(bps)}/s`
}

export function fmtDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec)) return ''
  const s = Math.round(sec)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`
}

export function fmtEta(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '—'
  if (sec < 60) return `${Math.round(sec)}s`
  if (sec < 3600) return `${Math.floor(sec / 60)}m ${pad(Math.round(sec % 60))}s`
  return `${Math.floor(sec / 3600)}h ${pad(Math.floor((sec % 3600) / 60))}m`
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Counts the way platforms show them: 950, 12.4K, 1.2M, 3B. */
export function fmtCompact(n?: number): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—'
  const abs = Math.abs(n)
  const sign = n < 0 ? '-' : ''
  const scale = (v: number, unit: string): string => `${sign}${(v >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toString()}${unit}`
  if (abs >= 1e9) return scale(abs / 1e9, 'B')
  if (abs >= 1e6) return scale(abs / 1e6, 'M')
  if (abs >= 1e3) return scale(abs / 1e3, 'K')
  return `${sign}${Math.round(abs)}`
}

/** "just now", "3h ago", "2d ago", "3w ago", "5mo ago", "2y ago"; `now` is injectable for tests. */
export function fmtAgo(ms?: number, now = Date.now()): string {
  if (!ms || !Number.isFinite(ms)) return ''
  const s = Math.max(0, (now - ms) / 1000)
  if (s < 45) return 'just now'
  const m = s / 60
  if (m < 60) return `${Math.round(m)}m ago`
  const h = m / 60
  if (h < 24) return `${Math.round(h)}h ago`
  const d = h / 24
  if (d < 7) return `${Math.round(d)}d ago`
  if (d < 30) return `${Math.round(d / 7)}w ago`
  if (d < 365) return `${Math.round(d / 30)}mo ago`
  return `${Math.round(d / 365)}y ago`
}

/** "×4.2", "×12", "×150" */
export function fmtMultiplier(x?: number): string {
  if (x === undefined || !Number.isFinite(x)) return ''
  return `×${x >= 10 ? Math.round(x) : Math.round(x * 10) / 10}`
}

/** 0.0432 → "4.3%" */
export function fmtPct(x?: number): string {
  if (x === undefined || !Number.isFinite(x)) return '—'
  const p = x * 100
  return `${p >= 10 ? Math.round(p) : Math.round(p * 10) / 10}%`
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function isUrl(s: string): boolean {
  return /^(https?:\/\/)?([\w-]+\.)+[a-z]{2,}(\/\S*)?$/i.test(s.trim())
}

export function ensureProtocol(s: string): string {
  const t = s.trim()
  return /^https?:\/\//i.test(t) ? t : `https://${t}`
}

/** Parse "1:12", "01:12:05", "72" or "1h12m" into seconds; NaN when unreadable. */
export function parseClock(s: string): number {
  const t = s.trim().toLowerCase()
  if (!t) return NaN
  if (/^\d+(\.\d+)?$/.test(t)) return Number(t)
  const hm = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/.exec(t)
  if (hm && (hm[1] || hm[2] || hm[3]))
    return Number(hm[1] ?? 0) * 3600 + Number(hm[2] ?? 0) * 60 + Number(hm[3] ?? 0)
  const parts = t.split(':').map((p) => p.trim())
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => p === '' || !/^\d+(\.\d+)?$/.test(p))) return NaN
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0)
}

/** Seconds → "m:ss" or "h:mm:ss", keeping tenths when present. */
export function fmtClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = whole % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Electron prefixes errors thrown from ipcMain.handle; strip that before showing the message. */
export function cleanIpcError(message: string): string {
  return message.replace(/^Error invoking remote method '[^']+': (?:[A-Za-z]*Error: )?/, '').trim()
}
