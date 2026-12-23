/** How the interface names the computer it runs on. */
export function deviceName(platform: string): 'Mac' | 'PC' | 'computer' {
  return platform === 'darwin' ? 'Mac' : platform === 'win32' ? 'PC' : 'computer'
}
