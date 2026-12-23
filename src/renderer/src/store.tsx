import { createContext, useContext } from 'react'
import type { Settings } from '@shared/types'

export type ToastKind = 'ok' | 'err' | 'info'

export interface AppContextValue {
  settings: Settings
  updateSettings: (patch: Partial<Settings>) => Promise<void>
  toast: (message: string, kind?: ToastKind) => void
  goTo: (tab: Tab) => void
  /** Switch to the Browser tab and open the URL in a new browser tab (or an empty one). */
  openInBrowser: (url?: string) => void
  /** Switch to the Download tab and analyze this URL right away (with request headers if needed). */
  downloadUrl: (url: string, headers?: Record<string, string>) => void
}

export type Tab = 'download' | 'browser' | 'trends' | 'convert' | 'transcribe' | 'queue' | 'capture' | 'settings'

export const AppContext = createContext<AppContextValue | null>(null)

export function useApp(): AppContextValue {
  const v = useContext(AppContext)
  if (!v) throw new Error('AppContext missing')
  return v
}
