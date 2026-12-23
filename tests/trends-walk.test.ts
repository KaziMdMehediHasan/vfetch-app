import { describe, expect, it } from 'vitest'
import { compactNum, extractScriptJson, get, num, parseJsonChunks, pick, pickNum, str, toEpochMs, walk } from '../src/main/trends/walk'

describe('walk', () => {
  it('visits every object in document order and lets the visitor prune a subtree', () => {
    const seen: string[] = []
    const doc = { a: { name: 'a', kids: [{ name: 'a1' }, { name: 'a2', deep: { name: 'a2x' } }] }, b: { name: 'b' } }
    const stats = walk(doc, (n) => {
      if (typeof n.name === 'string') seen.push(n.name)
      return n.name !== 'a2'
    })
    expect(seen).toEqual(['a', 'a1', 'a2', 'b'])
    expect(stats.truncated).toBe(false)
    expect(stats.nodes).toBeGreaterThan(4)
  })
  it('stops at the node cap and the depth cap without throwing', () => {
    const wide = { list: Array.from({ length: 500 }, (_, i) => ({ i })) }
    let visited = 0
    const s1 = walk(wide, () => void visited++, { maxNodes: 50 })
    expect(s1.truncated).toBe(true)
    expect(visited).toBeLessThanOrEqual(50)

    let deep: Record<string, unknown> = { leaf: true }
    for (let i = 0; i < 200; i++) deep = { child: deep }
    let leafSeen = false
    const s2 = walk(deep, (n) => void (n.leaf === true && (leafSeen = true)), { maxDepth: 20 })
    expect(s2.truncated).toBe(true)
    expect(leafSeen).toBe(false)
  })
  it('ignores primitives and null roots', () => {
    expect(walk(null, () => {}).nodes).toBe(0)
    expect(walk('text', () => {}).nodes).toBe(0)
    expect(walk([1, 2, 3], () => {}).nodes).toBe(1)
  })
})

describe('num / compactNum / str', () => {
  it('reads numbers, bigints, numeric strings and compact counts', () => {
    expect(num(42)).toBe(42)
    expect(num(42n)).toBe(42)
    expect(num('1234')).toBe(1234)
    expect(num('12,345')).toBe(12345)
    expect(num('1.2K')).toBe(1200)
    expect(num('3.4M views')).toBe(3_400_000)
    expect(num('2B')).toBe(2_000_000_000)
    expect(num(' 7 ')).toBe(7)
  })
  it('rejects what is not a count', () => {
    expect(num(NaN)).toBeUndefined()
    expect(num(Infinity)).toBeUndefined()
    expect(num(null)).toBeUndefined()
    expect(num('')).toBeUndefined()
    expect(num('lots')).toBeUndefined()
    expect(num('3 days ago')).toBeUndefined()
    expect(num({})).toBeUndefined()
    expect(num([1])).toBeUndefined()
    expect(compactNum('1.2.3')).toBeUndefined()
  })
  it('trims and caps strings', () => {
    expect(str('  hi  ')).toBe('hi')
    expect(str('')).toBeUndefined()
    expect(str('   ')).toBeUndefined()
    expect(str(5)).toBeUndefined()
    expect(str('x'.repeat(1000), 10)).toHaveLength(10)
  })
})

describe('get / pick / pickNum', () => {
  const o = { a: { b: [{ c: 'first' }, { c: 'second' }] }, n: '12', z: null }
  it('follows dotted paths through objects and arrays', () => {
    expect(get(o, 'a.b.1.c')).toBe('second')
    expect(get(o, 'a.b.5.c')).toBeUndefined()
    expect(get(o, 'a.x.y')).toBeUndefined()
    expect(get(null, 'a')).toBeUndefined()
  })
  it('returns the first path that holds a value, skipping null', () => {
    expect(pick(o, 'z', 'missing', 'a.b.0.c')).toBe('first')
    expect(pickNum(o, 'a', 'n')).toBe(12)
    expect(pickNum(o, 'missing')).toBeUndefined()
  })
})

describe('toEpochMs', () => {
  it('accepts seconds, milliseconds, ISO and Twitter dates', () => {
    expect(toEpochMs(1764400000)).toBe(1764400000000)
    expect(toEpochMs(1764400000000)).toBe(1764400000000)
    expect(toEpochMs('1764400000')).toBe(1764400000000)
    expect(toEpochMs('2026-11-29T14:02:11.000Z')).toBe(Date.UTC(2026, 10, 29, 14, 2, 11))
    expect(toEpochMs('Sat Nov 29 14:02:11 +0000 2026')).toBe(Date.UTC(2026, 10, 29, 14, 2, 11))
    expect(toEpochMs(0)).toBeUndefined()
    expect(toEpochMs('yesterday')).toBeUndefined()
    expect(toEpochMs(undefined)).toBeUndefined()
  })
})

describe('extractScriptJson', () => {
  it('returns the JSON script blocks of a page, skipping tiny ones and non-JSON', () => {
    const html = [
      '<html><head><script type="application/json" id="small">{"a":1}</script>',
      '<script type="text/javascript">var x = {"not": "json block"}</script>',
      `<script type="application/json" nonce="n" data-content-len="90" data-sjs>${JSON.stringify({ require: [{ list: Array.from({ length: 10 }, (_, i) => ({ i })) }] })}</script>`,
      `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({ __DEFAULT_SCOPE__: { 'webapp.app-context': { language: 'en', pad: 'x'.repeat(40) } } })}</script>`,
      '<script type="application/json">   not json but long enough to pass the length check, surely, yes it is   </script>',
      '</head></html>'
    ].join('\n')
    const blocks = extractScriptJson(html)
    expect(blocks).toHaveLength(2)
    expect(blocks[0].startsWith('{"require"')).toBe(true)
    expect(blocks[1]).toContain('webapp.app-context')
    expect(extractScriptJson(html, { max: 1 })).toHaveLength(1)
    expect(extractScriptJson('', {})).toEqual([])
    expect(extractScriptJson(undefined as unknown as string)).toEqual([])
  })
})

describe('parseJsonChunks', () => {
  it('parses plain JSON and strips XSSI prefixes', () => {
    expect(parseJsonChunks('{"a":1}')).toEqual([{ a: 1 }])
    expect(parseJsonChunks('for (;;);{"a":1}')).toEqual([{ a: 1 }])
    expect(parseJsonChunks(")]}'\n[1,2]")).toEqual([[1, 2]])
    expect(parseJsonChunks('﻿{"a":1}')).toEqual([{ a: 1 }])
  })
  it('splits newline-separated documents and skips the broken ones', () => {
    const text = '{"a":1}\nfor (;;);{"b":2}\n{not json\n\n[3]'
    expect(parseJsonChunks(text)).toEqual([{ a: 1 }, { b: 2 }, [3]])
  })
  it('never throws', () => {
    expect(parseJsonChunks('')).toEqual([])
    expect(parseJsonChunks('<html>')).toEqual([])
    expect(parseJsonChunks('{"truncated":')).toEqual([])
    expect(parseJsonChunks(undefined as unknown as string)).toEqual([])
  })
})
