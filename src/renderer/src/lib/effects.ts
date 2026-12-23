import type { Effects } from '@shared/types'

export type EffectsLevel = 'full' | 'lite'

export interface DeviceCaps {
  /** navigator.hardwareConcurrency */
  cores?: number
  /** navigator.deviceMemory, in GB (Chromium caps the reported value at 8) */
  memoryGB?: number
  reducedMotion?: boolean
}

/**
 * Pick the rendering level. 'auto' goes lite on small machines (4 cores or less, 4 GB or less)
 * and whenever the OS asks for reduced motion; otherwise the user's explicit choice wins.
 */
export function pickEffects(setting: Effects, caps: DeviceCaps): EffectsLevel {
  if (setting === 'full') return 'full'
  if (setting === 'lite') return 'lite'
  if (caps.reducedMotion) return 'lite'
  if (caps.cores !== undefined && caps.cores <= 4) return 'lite'
  if (caps.memoryGB !== undefined && caps.memoryGB <= 4) return 'lite'
  return 'full'
}

export function readDeviceCaps(): DeviceCaps {
  const nav = navigator as Navigator & { deviceMemory?: number }
  return {
    cores: nav.hardwareConcurrency,
    memoryGB: nav.deviceMemory,
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
}
