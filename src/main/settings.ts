import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { Settings } from '@shared/types'

const file = (): string => path.join(app.getPath('userData'), 'settings.json')

export const defaultSettings = (): Settings => ({
  outputDir: path.join(app.getPath('downloads'), 'VFetch'),
  maxConcurrent: 2,
  cookieSource: 'none',
  defaultQuality: 'best',
  defaultContainer: 'mp4',
  embedThumbnail: true,
  embedMetadata: true,
  subtitles: false,
  subtitleLangs: 'en.*',
  theme: 'system',
  navMode: 'auto',
  windowEffect: 'none',
  effects: 'auto',
  tabSleepMinutes: 10,
  gpuEncoding: true,
  transcribeModel: 'base',
  enginesCheckedAt: 0,
  proxy: '',
  speedLimit: '',
  filenameTemplate: '%(title).180B [%(id)s].%(ext)s',
  trendsYoutubeKey: '',
  trendsRegion: 'US',
  trendsCapture: ['youtube', 'tiktok', 'instagram', 'facebook', 'x'],
  trendsSweep: [],
  trendsSweepHour: 10,
  trendsWatchSweep: false,
  trendsSeedChannels: ''
})

let cache: Settings | null = null

export function getSettings(): Settings {
  if (cache) return cache
  const defaults = defaultSettings()
  try {
    const raw = JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<Settings>
    cache = { ...defaults, ...raw }
  } catch {
    cache = defaults
  }
  return cache
}

export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch }
  cache = next
  fs.mkdirSync(path.dirname(file()), { recursive: true })
  fs.writeFileSync(file(), JSON.stringify(next, null, 2))
  return next
}
