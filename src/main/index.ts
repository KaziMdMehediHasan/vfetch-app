import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import * as binaries from './binaries'
import * as browser from './browser'
import { clearBuiltinSession } from './cookies'
import { Downloader } from './downloader'
import { getSettings, saveSettings } from './settings'
import { fetchInfo } from './ytdlp'
import { probeFile } from './convert'
import { detectHardwareEncoders, resetHardwareEncoderCache } from './hwenc'
import { installMacMenu } from './mac-menu'
import * as whisper from './whisper'
import * as updates from './updates'
import * as trends from './trends/service'
import { captureState, refreshCapture } from './trends/capture'
import { registerThumbProtocol, registerThumbScheme, thumbCacheStats } from './trends/thumbs'
import type { AppInfo, ConvertRequest, DownloadOptions, DownloadRequest, EngineName, Job, SavePatch, Settings, TranscribeRequest, TranscribeStatus, TrendsQuery, WhisperModel } from '@shared/types'

const isWin = process.platform === 'win32'
const isMac = process.platform === 'darwin'

// No default menu: the window is frameless and building the menu is startup work for nothing
// (electronjs.org/docs/latest/tutorial/performance). macOS needs one for its shortcuts; it is
// installed once the app is ready (mac-menu.ts).
if (!isMac) Menu.setApplicationMenu(null)

/** Startup milestones (ms since process start) for the About read-out and perf runs. */
const startup = { ready: 0, shown: 0, loaded: 0 }
const sinceStart = (): number => Math.round(process.uptime() * 1000)

// Google Identity Services prefers the FedCM browser API when the page exposes it. Electron has no
// UI for FedCM prompts, so "Continue with Google" would silently do nothing. Without FedCM the
// library falls back to its popup flow, which the Browser tab supports.
app.commandLine.appendSwitch('disable-features', 'FedCm,FedCmIdpSigninStatus,FedCmButtonMode')
// Tabs on the same site share one renderer process instead of one each; cuts memory with several
// tabs of the same site open while keeping cross-site isolation intact.
app.commandLine.appendSwitch('process-per-site')

let mainWindow: BrowserWindow | null = null
/** Section a new window should start on, when the macOS menu opened it */
let openOn: string | null = null
const downloader = new Downloader()

// A second copy for testing next to an installed VFetch: point it at its own data folder.
if (process.env.VFETCH_USER_DATA) app.setPath('userData', process.env.VFETCH_USER_DATA)

// vfetch://thumb/<id> serves the Trends thumbnail cache; schemes must be declared before ready.
registerThumbScheme()

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

function send(channel: string, ...args: unknown[]): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, ...args)
}

function createWindow(): void {
  const s = getSettings()
  const effect = isWin && s.windowEffect !== 'none' ? s.windowEffect : undefined

  mainWindow = new BrowserWindow({
    title: 'VFetch',
    // macOS: a little wider, so the sidebar opens with its labels (it does from 1200 px)
    width: isMac ? 1200 : 1140,
    height: 800,
    minWidth: 900,
    minHeight: 640,
    show: false,
    frame: isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'hidden',
    // 16 px tall buttons centred on the logo row (10 px padding + half of 44 px)
    trafficLightPosition: isMac ? { x: 16, y: 24 } : undefined,
    // Opaque at creation even when Mica/Acrylic is wanted: creating the window with a background
    // material held the first frame back by ~1.8 s on Windows 11; applying it right after show()
    // costs nothing visible. The renderer already paints transparent under `data-effect`.
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#15171c' : '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true
    }
  })

  mainWindow.once('ready-to-show', () => {
    startup.shown = sinceStart()
    mainWindow?.show()
    if (effect) mainWindow?.setBackgroundMaterial(effect)
  })
  mainWindow.webContents.once('did-finish-load', () => {
    startup.loaded = sinceStart()
  })
  mainWindow.on('maximize', () => send('window:maximized', true))
  mainWindow.on('unmaximize', () => send('window:maximized', false))
  // Full screen hides the traffic lights, so the title bar gives their room back.
  mainWindow.on('enter-full-screen', () => send('window:fullscreen', true))
  mainWindow.on('leave-full-screen', () => send('window:fullscreen', false))
  mainWindow.on('closed', () => {
    mainWindow = null
  })
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  browser.attachBrowser(mainWindow, {
    onCapture: (s) => send('capture:new', s),
    onState: (s) => send('browser:state', s)
  })
}

function registerIpc(): void {
  ipcMain.handle(
    'app:info',
    (): AppInfo => ({ version: app.getVersion(), platform: process.platform, userData: app.getPath('userData'), startup })
  )
  ipcMain.handle('app:metrics', () =>
    app.getAppMetrics().map((m) => ({
      type: m.type,
      name: m.name,
      cpu: m.cpu.percentCPUUsage,
      memMB: m.memory.workingSetSize / 1024
    }))
  )

  ipcMain.handle('settings:get', () => getSettings())
  ipcMain.handle('settings:save', (_e, patch: Partial<Settings>) => {
    const next = saveSettings(patch)
    // Mica/Acrylic tint, native dialogs and the browser tabs' scrollbars follow the app theme.
    nativeTheme.themeSource = next.theme
    // The "capture while browsing" switches attach or detach the open tabs at once.
    if (patch.trendsCapture) refreshCapture()
    return next
  })

  ipcMain.handle('binaries:status', () => binaries.getStatus())
  ipcMain.handle('binaries:ensure', async () => {
    try {
      return await binaries.ensureAll((p) => send('binaries:progress', p))
    } catch (e) {
      const offline = e instanceof binaries.OfflineError
      send('binaries:progress', { stage: offline ? 'Waiting for internet' : 'Failed', percent: 0, error: (e as Error).message, offline })
      throw e
    }
  })
  ipcMain.handle('binaries:check-updates', async () => {
    const summary = await updates.checkEngines()
    saveSettings({ enginesCheckedAt: Date.now() })
    return summary
  })
  ipcMain.handle('binaries:install-updates', async (_e, names: EngineName[]) => {
    const summary = await updates.installEngines(names, jobsRunning)
    send('binaries:status', await binaries.getStatus())
    return summary
  })
  ipcMain.handle('app:relaunch', () => {
    downloader.shutdown()
    app.relaunch()
    app.exit(0)
  })

  ipcMain.handle('media:info', (_e, url: string, opts?: Partial<DownloadOptions>) => fetchInfo(url, opts))

  ipcMain.handle('jobs:add', (_e, req: DownloadRequest) => downloader.add(req))
  ipcMain.handle('jobs:add-many', (_e, reqs: DownloadRequest[]) => reqs.map((r) => downloader.add(r)))
  // The UI never shows yt-dlp's raw log, so it stays out of the IPC payload (up to 200 lines per
  // job, re-serialised on every progress tick otherwise).
  const publicJobs = (jobs: Job[]): Job[] => jobs.map((j) => ({ ...j, log: [] }))
  ipcMain.handle('jobs:list', () => publicJobs(downloader.jobs))
  ipcMain.handle('convert:probe', (_e, files: string[]) => Promise.all(files.map((f) => probeFile(f))))
  ipcMain.handle('convert:add', (_e, reqs: ConvertRequest[]) => reqs.map((r) => downloader.addConvert(r)))
  ipcMain.handle('transcribe:add', (_e, reqs: TranscribeRequest[]) => reqs.map((r) => downloader.addTranscribe(r)))
  const transcribeStatus = async (): Promise<TranscribeStatus> => ({ engine: !!(await whisper.whisperCliPath()), models: whisper.installedModels() })
  ipcMain.handle('transcribe:status', () => transcribeStatus())
  // Fetch the engine and a model ahead of time so transcription works with no network later.
  ipcMain.handle('transcribe:prepare', async (_e, model: WhisperModel) => {
    const report = (stage: string, percent: number): void => send('transcribe:prepare-progress', { stage, percent })
    try {
      await whisper.ensureWhisper(report)
      await whisper.ensureModel(model, report)
      send('transcribe:prepare-progress', { stage: 'Ready', percent: 100, done: true })
    } catch (e) {
      send('transcribe:prepare-progress', { stage: 'Failed', percent: 0, error: (e as Error).message })
      throw e
    }
    return transcribeStatus()
  })
  ipcMain.handle('convert:hw', async (_e, refresh?: boolean) => {
    const ff = await binaries.ffmpegPath()
    if (!ff) return null
    if (refresh) resetHardwareEncoderCache()
    return detectHardwareEncoders(ff)
  })
  ipcMain.handle('dialog:choose-files', async () => {
    if (!mainWindow) return []
    const r = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Video & audio', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'wmv', 'flv', 'm4v', 'ts', 'mts', '3gp', 'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
    return r.canceled ? [] : r.filePaths
  })
  ipcMain.handle('jobs:pause', (_e, id: string) => downloader.pause(id))
  ipcMain.handle('jobs:resume', (_e, id: string) => downloader.resume(id))
  ipcMain.handle('jobs:cancel', (_e, id: string) => downloader.cancel(id))
  ipcMain.handle('jobs:remove', (_e, id: string) => downloader.remove(id))
  ipcMain.handle('jobs:clear-finished', () => downloader.clearFinished())
  ipcMain.handle('jobs:pause-all', () => downloader.pauseAll())
  ipcMain.handle('jobs:resume-all', () => downloader.resumeAll())

  ipcMain.handle('shell:open-path', (_e, p: string) => shell.openPath(p))
  ipcMain.handle('shell:show-in-folder', (_e, p: string) => shell.showItemInFolder(p))
  ipcMain.handle('shell:open-external', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) return shell.openExternal(url)
    return Promise.resolve()
  })
  ipcMain.handle('dialog:choose-dir', async () => {
    if (!mainWindow) return null
    const r = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: getSettings().outputDir
    })
    return r.canceled ? null : r.filePaths[0]
  })
  ipcMain.handle('clipboard:read', () => clipboard.readText())

  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:toggle-maximize', () => {
    if (!mainWindow) return
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
  })
  ipcMain.handle('window:close', () => mainWindow?.close())
  ipcMain.handle('window:is-maximized', () => mainWindow?.isMaximized() ?? false)
  ipcMain.handle('app:opened-on', () => {
    const tab = openOn
    openOn = null
    return tab
  })
  ipcMain.handle('window:is-fullscreen', () => mainWindow?.isFullScreen() ?? false)

  ipcMain.handle('browser:state', () => browser.getBrowserState())
  ipcMain.handle('browser:new-tab', (_e, url?: string) => browser.newTab(url))
  ipcMain.handle('browser:close-tab', (_e, id: string) => browser.closeTab(id))
  ipcMain.handle('browser:activate', (_e, id: string) => browser.activate(id))
  ipcMain.handle('browser:navigate', (_e, id: string | null, url: string) => browser.navigate(id, url))
  ipcMain.handle('browser:cmd', (_e, id: string | null, cmd: 'back' | 'forward' | 'reload' | 'stop') =>
    browser.command(id, cmd)
  )
  ipcMain.on('browser:bounds', (_e, rect: browser.Rect, visible: boolean) => browser.setBrowserBounds(rect, visible))
  ipcMain.handle('browser:snapshot', () => browser.snapshot())
  ipcMain.handle('captures:list', () => browser.getCaptures())
  ipcMain.handle('captures:clear', () => browser.clearCaptures())
  ipcMain.handle('session:clear', () => clearBuiltinSession())

  // Trends: ranked videos, the swipe file and the YouTube refresh (see main/trends/service.ts)
  ipcMain.handle('trends:query', (_e, q: TrendsQuery) => trends.query(q))
  ipcMain.handle('trends:item', (_e, id: string) => trends.item(id))
  ipcMain.handle('trends:status', () => trends.status())
  ipcMain.handle('trends:refresh', () => trends.refreshYoutube(true))
  ipcMain.handle('trends:save', (_e, id: string, patch: SavePatch) => trends.save(id, patch))
  ipcMain.handle('trends:unsave', (_e, id: string) => trends.unsave(id))
  ipcMain.handle('trends:collections', () => trends.collections())
  ipcMain.handle('trends:collection-upsert', (_e, id: string | null, name: string) => trends.upsertCollection(id, name))
  ipcMain.handle('trends:collection-delete', (_e, id: string) => trends.deleteCollection(id))
  ipcMain.handle('trends:test-key', (_e, key: string) => trends.testKey(key))
  ipcMain.handle('trends:clear', () => trends.clearUnsaved())
  ipcMain.handle('trends:export', (_e, collectionId?: string) => trends.exportCollection(collectionId))
  ipcMain.handle('trends:capture-state', () => ({ ...captureState(), thumbs: thumbCacheStats() }))

  downloader.on('update', (jobs: Job[]) => send('jobs:update', publicJobs(jobs)))
}

app.setAppUserModelId('io.vfetch.app')

function applyCsp(): void {
  // In development Vite injects inline scripts for HMR, so the policy is only enforced for packaged builds.
  if (!app.isPackaged) return
  const csp =
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http: vfetch:; " +
    "font-src 'self' data:; connect-src 'self'; media-src 'self' https: http:; object-src 'none'"
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } })
  })
}

/**
 * The app was called Prism before it became VFetch, which moved its data folder. On the first run
 * of VFetch, bring over the old settings, the downloaded engines (yt-dlp, ffmpeg, Deno, whisper) and
 * the capture browser's session so nothing has to be set up or downloaded again.
 */
function migrateFromPrism(): void {
  const here = app.getPath('userData')
  const old = path.join(path.dirname(here), 'Prism')
  try {
    if (fs.existsSync(path.join(here, 'settings.json')) || !fs.existsSync(path.join(old, 'settings.json'))) return
    fs.mkdirSync(here, { recursive: true })
    fs.copyFileSync(path.join(old, 'settings.json'), path.join(here, 'settings.json'))
    for (const [from, to] of [
      ['bin', 'bin'],
      [path.join('Partitions', 'prism-browser'), path.join('Partitions', 'vfetch-browser')]
    ]) {
      const src = path.join(old, from)
      if (fs.existsSync(src)) fs.cpSync(src, path.join(here, to), { recursive: true, force: false, errorOnExist: false })
    }
  } catch (e) {
    console.warn('Prism → VFetch migration skipped:', (e as Error).message)
  }
}

const jobsRunning = (): boolean => downloader.jobs.some((j) => j.status === 'starting' || j.status === 'downloading' || j.status === 'processing')

/**
 * Background upkeep after the window is up: fetch Deno if it is missing (first-time provisioning,
 * not an update), and once a week look for newer builds of yt-dlp, Deno, ffmpeg and whisper.cpp.
 * Nothing is installed here: when something is available the renderer shows a prompt, and the
 * user decides. Offline or API failures are silent and tried again next week.
 */
function keepEnginesFresh(): void {
  void (async () => {
    // On a first launch the setup screen may still be fetching these same files.
    await binaries.setupSettled()
    if (!(await binaries.getStatus()).ready) return
    try {
      await binaries.ensureDeno(() => {})
    } catch {
      /* offline; the Setup screen or the next launch will try again */
    }
    const summary = await updates.runWeekly(getSettings().enginesCheckedAt)
    if (!summary) return
    saveSettings({ enginesCheckedAt: Date.now() })
    send('binaries:status', await binaries.getStatus())
    if (Object.values(summary).some((r) => r.state === 'available')) send('binaries:updates-available', summary)
  })()
}

app.whenReady().then(() => {
  startup.ready = sinceStart()
  migrateFromPrism()
  nativeTheme.themeSource = getSettings().theme
  applyCsp()
  registerIpc()
  if (isMac)
    installMacMenu((tab) => {
      // The app stays open with no window on macOS; a section from the menu brings one back.
      if (mainWindow) {
        mainWindow.show()
        send('app:go-to', tab)
      } else {
        openOn = tab
        createWindow()
      }
    }, !app.isPackaged)
  createWindow()
  trends.initTrends({ send, window: () => mainWindow })
  registerThumbProtocol(trends.thumbSource)
  // Upkeep waits until the window has been up a while: it spawns processes and talks to GitHub,
  // none of which should compete with first paint.
  setTimeout(keepEnginesFresh, 20_000)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (!isMac) app.quit()
})

app.on('before-quit', () => {
  downloader.shutdown()
  trends.shutdownTrends()
})
