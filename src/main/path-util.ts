/**
 * Pure PATH building for child processes and tool lookup (no Electron, so it is testable).
 *
 * macOS gives an app opened from Finder or the Dock a minimal PATH (/usr/bin:/bin:/usr/sbin:/sbin)
 * that leaves out Homebrew and MacPorts, so `which ffmpeg` failed even with ffmpeg installed. On
 * macOS and Linux the usual package-manager folders are appended after the inherited PATH, so a
 * PATH the user set up still wins and only the missing folders are filled in.
 */

/** Folders package managers install command-line tools into, beyond the system defaults. */
export function extraToolDirs(platform: string, home: string | undefined): string[] {
  if (platform === 'win32') return []
  const dirs =
    platform === 'darwin'
      ? ['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/opt/local/bin']
      : ['/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin', '/snap/bin']
  if (home) dirs.push(`${home}/.local/bin`)
  return dirs
}

/** macOS's own list of trusted certificate authorities. */
const MAC_CERTS = '/etc/ssl/cert.pem'

/**
 * Where OpenSSL-based tools find trusted certificates. The static ffmpeg downloaded on macOS brings
 * no list of its own, so every https input failed with "certificate verify failed" (clips fell back
 * to fetching the whole video). A value the user already set wins.
 */
export function certEnv(platform: string, env: Record<string, string | undefined>, exists: (file: string) => boolean): { SSL_CERT_FILE?: string } {
  if (platform !== 'darwin' || env.SSL_CERT_FILE || env.SSL_CERT_DIR || !exists(MAC_CERTS)) return {}
  return { SSL_CERT_FILE: MAC_CERTS }
}

/** The app's own bin folder first, then the inherited PATH, then any missing package-manager folders. */
export function buildSearchPath(
  binDir: string,
  inherited: string | undefined,
  platform: string,
  home: string | undefined
): string {
  const delimiter = platform === 'win32' ? ';' : ':'
  const parts = [binDir, ...(inherited ?? '').split(delimiter), ...extraToolDirs(platform, home)]
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of parts) {
    const p = raw.trim()
    if (!p) continue
    const key = platform === 'win32' ? p.toLowerCase() : p
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out.join(delimiter)
}
