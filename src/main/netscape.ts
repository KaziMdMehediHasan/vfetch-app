/** Netscape cookies.txt serialisation (the format yt-dlp reads). Pure. */

export interface CookieLike {
  name: string
  value: string
  domain?: string
  path?: string
  secure?: boolean
  httpOnly?: boolean
  /** seconds since epoch */
  expirationDate?: number
}

export function toNetscape(cookies: CookieLike[], comment = 'Exported by VFetch'): string {
  const lines = ['# Netscape HTTP Cookie File', `# ${comment}`, '']
  for (const c of cookies) {
    const domain = c.domain ?? ''
    if (!domain) continue
    const includeSub = domain.startsWith('.') ? 'TRUE' : 'FALSE'
    const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0
    const prefix = c.httpOnly ? '#HttpOnly_' : ''
    lines.push(
      [prefix + domain, includeSub, c.path ?? '/', c.secure ? 'TRUE' : 'FALSE', String(expiry), c.name, c.value].join('\t')
    )
  }
  return lines.join('\n') + '\n'
}
