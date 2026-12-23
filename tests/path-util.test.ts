import { describe, expect, it } from 'vitest'
import { buildSearchPath, extraToolDirs, certEnv } from '../src/main/path-util'

describe('buildSearchPath', () => {
  it('adds Homebrew and MacPorts to the minimal PATH macOS gives Finder-launched apps', () => {
    const p = buildSearchPath('/Users/me/Library/Application Support/VFetch/bin', '/usr/bin:/bin:/usr/sbin:/sbin', 'darwin', '/Users/me')
    expect(p.split(':')).toEqual([
      '/Users/me/Library/Application Support/VFetch/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
      '/opt/homebrew/bin',
      '/opt/homebrew/sbin',
      '/usr/local/bin',
      '/opt/local/bin',
      '/Users/me/.local/bin'
    ])
  })
  it('keeps the user PATH order and drops duplicates and empty entries', () => {
    const p = buildSearchPath('/app/bin', '/usr/local/bin::/opt/homebrew/bin:/usr/bin', 'darwin', undefined)
    expect(p).toBe('/app/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/opt/homebrew/sbin:/opt/local/bin')
  })
  it('leaves Windows PATH alone apart from the app folder, case-insensitively', () => {
    expect(extraToolDirs('win32', 'C:\\Users\\me')).toEqual([])
    expect(buildSearchPath('C:\\App\\bin', 'C:\\Windows;c:\\app\\BIN;C:\\Tools', 'win32', undefined)).toBe('C:\\App\\bin;C:\\Windows;C:\\Tools')
    expect(buildSearchPath('C:\\App\\bin', undefined, 'win32', undefined)).toBe('C:\\App\\bin')
  })
  it('covers the common Linux install folders', () => {
    expect(extraToolDirs('linux', '/home/me')).toEqual(['/usr/local/bin', '/home/linuxbrew/.linuxbrew/bin', '/snap/bin', '/home/me/.local/bin'])
  })
})

describe('certEnv', () => {
  const yes = (): boolean => true
  it("points macOS tools at the system's certificate list", () => {
    expect(certEnv('darwin', {}, yes)).toEqual({ SSL_CERT_FILE: '/etc/ssl/cert.pem' })
    expect(certEnv('darwin', {}, () => false)).toEqual({})
  })
  it('leaves other systems and a list the user chose alone', () => {
    expect(certEnv('win32', {}, yes)).toEqual({})
    expect(certEnv('darwin', { SSL_CERT_FILE: '/my/ca.pem' }, yes)).toEqual({})
    expect(certEnv('darwin', { SSL_CERT_DIR: '/my/certs' }, yes)).toEqual({})
  })
})
