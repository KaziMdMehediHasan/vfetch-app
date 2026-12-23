import { describe, expect, it } from 'vitest'
import { pickEffects } from '../src/renderer/src/lib/effects'

describe('pickEffects', () => {
  it('honours explicit choices regardless of hardware', () => {
    expect(pickEffects('full', { cores: 2, memoryGB: 2, reducedMotion: true })).toBe('full')
    expect(pickEffects('lite', { cores: 20, memoryGB: 8 })).toBe('lite')
  })
  it('goes lite automatically on small machines or reduced motion', () => {
    expect(pickEffects('auto', { cores: 4, memoryGB: 8 })).toBe('lite')
    expect(pickEffects('auto', { cores: 8, memoryGB: 4 })).toBe('lite')
    expect(pickEffects('auto', { cores: 8, memoryGB: 8, reducedMotion: true })).toBe('lite')
  })
  it('stays full on capable machines and when capabilities are unknown', () => {
    expect(pickEffects('auto', { cores: 8, memoryGB: 8 })).toBe('full')
    expect(pickEffects('auto', { cores: 20 })).toBe('full')
    expect(pickEffects('auto', {})).toBe('full')
  })
})
