import { app, session, type Session } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { toNetscape } from './netscape'

export const BROWSER_PARTITION = 'persist:vfetch-browser'

export function browserSession(): Session {
  return session.fromPartition(BROWSER_PARTITION)
}

export const cookiesFilePath = (): string => path.join(app.getPath('userData'), 'cookies.txt')

/** Export the built-in browser session cookies as a Netscape cookies.txt file for yt-dlp. */
export async function exportBuiltinCookies(): Promise<string> {
  const cookies = await browserSession().cookies.get({})
  const file = cookiesFilePath()
  fs.writeFileSync(file, toNetscape(cookies, 'Exported by VFetch from the built-in browser'), 'utf8')
  return file
}

export async function clearBuiltinSession(): Promise<void> {
  const ses = browserSession()
  await ses.clearStorageData()
  await ses.clearCache()
  fs.rmSync(cookiesFilePath(), { force: true })
}
