import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type {
  AppInfo,
  BinaryStatus,
  BrowserRect,
  CaptureState,
  Collection,
  RankedItem,
  SavePatch,
  SavedItem,
  Snapshot,
  TrendsQuery,
  TrendsStatus,
  BrowserState,
  CapturedStream,
  ConvertRequest,
  DownloadOptions,
  DownloadRequest,
  EngineName,
  HwInfo,
  Job,
  MediaInfo,
  ProbeInfo,
  ProcessMetric,
  Settings,
  SetupProgress,
  TranscribeRequest,
  TranscribeStatus,
  UpdateSummary,
  WhisperModel
} from '../shared/types'

type Unsub = () => void

function on<T extends unknown[]>(channel: string, cb: (...args: T) => void): Unsub {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as T))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  platform: process.platform as string,

  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:info'),
  /** CPU (% of a core since the last call) and working set per Electron process. */
  appMetrics: (): Promise<ProcessMetric[]> => ipcRenderer.invoke('app:metrics'),
  getSettings: (): Promise<Settings> => ipcRenderer.invoke('settings:get'),
  saveSettings: (patch: Partial<Settings>): Promise<Settings> => ipcRenderer.invoke('settings:save', patch),

  getBinaryStatus: (): Promise<BinaryStatus> => ipcRenderer.invoke('binaries:status'),
  ensureBinaries: (): Promise<BinaryStatus> => ipcRenderer.invoke('binaries:ensure'),
  /** Look for newer builds of yt-dlp, Deno, ffmpeg and whisper.cpp; installs nothing. */
  checkUpdates: (): Promise<UpdateSummary> => ipcRenderer.invoke('binaries:check-updates'),
  /** Install the named engines (bundled copies only; refused while jobs run). */
  installUpdates: (names: EngineName[]): Promise<Partial<UpdateSummary>> => ipcRenderer.invoke('binaries:install-updates', names),
  /** The weekly check found something; the summary lists what is available. */
  onUpdatesAvailable: (cb: (s: UpdateSummary) => void): Unsub => on<[UpdateSummary]>('binaries:updates-available', cb),
  relaunch: (): Promise<void> => ipcRenderer.invoke('app:relaunch'),
  onSetupProgress: (cb: (p: SetupProgress) => void): Unsub => on<[SetupProgress]>('binaries:progress', cb),
  /** Fired after background upkeep (daily yt-dlp update, Deno fetch) changes what is installed. */
  onBinariesStatus: (cb: (s: BinaryStatus) => void): Unsub => on<[BinaryStatus]>('binaries:status', cb),

  fetchInfo: (url: string, opts?: Partial<DownloadOptions>): Promise<MediaInfo> =>
    ipcRenderer.invoke('media:info', url, opts),

  addJob: (req: DownloadRequest): Promise<Job> => ipcRenderer.invoke('jobs:add', req),
  addJobs: (reqs: DownloadRequest[]): Promise<Job[]> => ipcRenderer.invoke('jobs:add-many', reqs),
  listJobs: (): Promise<Job[]> => ipcRenderer.invoke('jobs:list'),

  // Local file conversion
  /** Absolute paths for files dropped onto the window (File.path is not available to the renderer). */
  pathsForFiles: (files: File[]): string[] => files.map((f) => webUtils.getPathForFile(f)),
  chooseFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:choose-files'),
  probeFiles: (paths: string[]): Promise<ProbeInfo[]> => ipcRenderer.invoke('convert:probe', paths),
  addConverts: (reqs: ConvertRequest[]): Promise<Job[]> => ipcRenderer.invoke('convert:add', reqs),
  /** Word-by-word transcripts (.md + .srt next to the file) through whisper.cpp, run as queue jobs. */
  addTranscribes: (reqs: TranscribeRequest[]): Promise<Job[]> => ipcRenderer.invoke('transcribe:add', reqs),
  /** Whether whisper.cpp and which models are already on this PC. */
  transcribeStatus: (): Promise<TranscribeStatus> => ipcRenderer.invoke('transcribe:status'),
  /** Download the engine and a model now, so transcription works offline later. */
  prepareTranscribe: (model: WhisperModel): Promise<TranscribeStatus> => ipcRenderer.invoke('transcribe:prepare', model),
  onTranscribePrepare: (cb: (p: SetupProgress) => void): Unsub => on<[SetupProgress]>('transcribe:prepare-progress', cb),
  /** Which GPU encoders work on this machine (null when ffmpeg is missing). */
  hardwareEncoders: (refresh?: boolean): Promise<HwInfo | null> => ipcRenderer.invoke('convert:hw', refresh),
  pauseJob: (id: string): Promise<void> => ipcRenderer.invoke('jobs:pause', id),
  resumeJob: (id: string): Promise<void> => ipcRenderer.invoke('jobs:resume', id),
  cancelJob: (id: string): Promise<void> => ipcRenderer.invoke('jobs:cancel', id),
  removeJob: (id: string): Promise<void> => ipcRenderer.invoke('jobs:remove', id),
  clearFinished: (): Promise<void> => ipcRenderer.invoke('jobs:clear-finished'),
  pauseAll: (): Promise<void> => ipcRenderer.invoke('jobs:pause-all'),
  resumeAll: (): Promise<void> => ipcRenderer.invoke('jobs:resume-all'),
  onJobsUpdate: (cb: (jobs: Job[]) => void): Unsub => on<[Job[]]>('jobs:update', cb),

  openPath: (p: string): Promise<string> => ipcRenderer.invoke('shell:open-path', p),
  showInFolder: (p: string): Promise<void> => ipcRenderer.invoke('shell:show-in-folder', p),
  openExternal: (url: string): Promise<void> => ipcRenderer.invoke('shell:open-external', url),
  chooseDirectory: (): Promise<string | null> => ipcRenderer.invoke('dialog:choose-dir'),
  readClipboard: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),

  windowMinimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
  windowToggleMaximize: (): Promise<void> => ipcRenderer.invoke('window:toggle-maximize'),
  windowClose: (): Promise<void> => ipcRenderer.invoke('window:close'),
  windowIsMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:is-maximized'),
  onWindowMaximized: (cb: (max: boolean) => void): Unsub => on<[boolean]>('window:maximized', cb),
  windowIsFullscreen: (): Promise<boolean> => ipcRenderer.invoke('window:is-fullscreen'),
  onWindowFullscreen: (cb: (full: boolean) => void): Unsub => on<[boolean]>('window:fullscreen', cb),
  /** The section the macOS menu asked for when it opened this window, once */
  openedOn: (): Promise<string | null> => ipcRenderer.invoke('app:opened-on'),
  /** A section picked from the macOS menu bar */
  onGoTo: (cb: (tab: string) => void): Unsub => on<[string]>('app:go-to', cb),

  // In-app browser (native views embedded in the main window)
  browserState: (): Promise<BrowserState> => ipcRenderer.invoke('browser:state'),
  browserNewTab: (url?: string): Promise<string> => ipcRenderer.invoke('browser:new-tab', url),
  browserCloseTab: (id: string): Promise<void> => ipcRenderer.invoke('browser:close-tab', id),
  browserActivate: (id: string): Promise<void> => ipcRenderer.invoke('browser:activate', id),
  browserNavigate: (id: string | null, url: string): Promise<void> => ipcRenderer.invoke('browser:navigate', id, url),
  browserCmd: (id: string | null, cmd: 'back' | 'forward' | 'reload' | 'stop'): Promise<void> =>
    ipcRenderer.invoke('browser:cmd', id, cmd),
  browserSetBounds: (rect: BrowserRect, visible: boolean): void => ipcRenderer.send('browser:bounds', rect, visible),
  browserSnapshot: (): Promise<string | null> => ipcRenderer.invoke('browser:snapshot'),
  onBrowserState: (cb: (s: BrowserState) => void): Unsub => on<[BrowserState]>('browser:state', cb),

  listCaptures: (): Promise<CapturedStream[]> => ipcRenderer.invoke('captures:list'),
  clearCaptures: (): Promise<void> => ipcRenderer.invoke('captures:clear'),
  clearBrowserSession: (): Promise<void> => ipcRenderer.invoke('session:clear'),
  onCapture: (cb: (s: CapturedStream) => void): Unsub => on<[CapturedStream]>('capture:new', cb),

  // Trends: viral-video discovery and the swipe file
  trendsQuery: (q: TrendsQuery): Promise<RankedItem[]> => ipcRenderer.invoke('trends:query', q),
  trendsItem: (id: string): Promise<{ item: RankedItem; snapshots: Snapshot[] } | null> => ipcRenderer.invoke('trends:item', id),
  trendsStatus: (): Promise<TrendsStatus> => ipcRenderer.invoke('trends:status'),
  /** Fetch the YouTube charts and tracked channels now (needs the API key from Settings). */
  trendsRefresh: (): Promise<TrendsStatus> => ipcRenderer.invoke('trends:refresh'),
  trendsSave: (id: string, patch: SavePatch): Promise<SavedItem | null> => ipcRenderer.invoke('trends:save', id, patch),
  trendsUnsave: (id: string): Promise<void> => ipcRenderer.invoke('trends:unsave', id),
  trendsCollections: (): Promise<Collection[]> => ipcRenderer.invoke('trends:collections'),
  trendsCollectionUpsert: (id: string | null, name: string): Promise<Collection | null> => ipcRenderer.invoke('trends:collection-upsert', id, name),
  trendsCollectionDelete: (id: string): Promise<void> => ipcRenderer.invoke('trends:collection-delete', id),
  trendsTestKey: (key: string): Promise<{ ok: boolean; message: string }> => ipcRenderer.invoke('trends:test-key', key),
  /** Forget every unsaved video and reading; the swipe file stays. */
  trendsClear: (): Promise<void> => ipcRenderer.invoke('trends:clear'),
  /** Write a collection (or everything saved) as Markdown; resolves to the path or null when cancelled. */
  trendsExport: (collectionId?: string): Promise<string | null> => ipcRenderer.invoke('trends:export', collectionId),
  /** Which Browser tabs the passive capture is attached to, and the thumbnail cache size */
  trendsCaptureState: (): Promise<CaptureState> => ipcRenderer.invoke('trends:capture-state'),
  onTrendsStatus: (cb: (s: TrendsStatus) => void): Unsub => on<[TrendsStatus]>('trends:status', cb)
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
