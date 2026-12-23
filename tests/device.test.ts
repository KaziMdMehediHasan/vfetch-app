import { describe, expect, it } from 'vitest'
import { deviceName } from '../src/renderer/src/lib/device'

describe('deviceName', () => {
  it('calls the computer what its owner does', () => {
    expect(deviceName('darwin')).toBe('Mac')
    expect(deviceName('win32')).toBe('PC')
    expect(deviceName('linux')).toBe('computer')
  })
})
