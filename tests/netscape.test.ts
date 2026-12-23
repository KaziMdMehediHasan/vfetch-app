import { describe, expect, it } from 'vitest'
import { toNetscape } from '../src/main/netscape'

describe('toNetscape', () => {
  it('writes the header and one tab-separated line per cookie', () => {
    const out = toNetscape(
      [
        { name: 'sid', value: 'abc', domain: '.example.com', path: '/', secure: true, httpOnly: true, expirationDate: 1700000000.9 },
        { name: 'theme', value: 'dark', domain: 'example.com', path: '/app', secure: false, httpOnly: false },
        { name: 'nodomain', value: 'x' }
      ],
      'test'
    )
    const lines = out.split('\n')
    expect(lines[0]).toBe('# Netscape HTTP Cookie File')
    expect(lines[1]).toBe('# test')
    expect(lines[2]).toBe('')
    expect(lines[3]).toBe('#HttpOnly_.example.com\tTRUE\t/\tTRUE\t1700000000\tsid\tabc')
    expect(lines[4]).toBe('example.com\tFALSE\t/app\tFALSE\t0\ttheme\tdark')
    expect(lines).toHaveLength(6) // the domain-less cookie is skipped; trailing newline
    expect(out.endsWith('\n')).toBe(true)
  })
})
