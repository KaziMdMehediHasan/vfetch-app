import type { JSX } from 'react'
import { useEffect, useState, type ReactNode } from 'react'
import { Check, Download, Eye, EyeOff, Folder, Info, RefreshCw, Settings as SettingsIcon, Shield, Sparkles, Trash2, TrendingUp } from 'lucide-react'
import { Button, Glass, Segmented, Select, Spinner, Switch, Toggle } from './ui'
import { PLATFORMS as TREND_PLATFORMS, PLATFORM_LABEL } from './trends/shared'
import { deviceName } from '../lib/device'
import { useApp } from '../store'
import type { AppInfo, BinaryStatus, Container, CookieSource, Effects, EngineName, HwInfo, NavMode, Quality, SetupProgress, Theme, TranscribeStatus, TrendPlatform, UpdateSummary, WhisperModel, WindowEffect } from '@shared/types'

const MODEL_MB: Record<WhisperModel, number> = { tiny: 75, base: 142, small: 466 }

const VENDOR: Record<string, string> = { nvenc: 'NVIDIA NVENC', qsv: 'Intel Quick Sync', amf: 'AMD AMF', mf: 'Media Foundation' }
const MODEL_LABEL: Record<WhisperModel, string> = { tiny: 'Fastest', base: 'Balanced', small: 'Accurate' }
const ENGINE_LABEL: Record<keyof UpdateSummary, string> = { ytdlp: 'yt-dlp', ffmpeg: 'ffmpeg', deno: 'Deno', whisper: 'whisper.cpp' }

/** One line for the toast after a check: what is available, or that everything is current. */
function summarizeUpdate(s: Partial<UpdateSummary>): string {
  const keys = Object.keys(s) as EngineName[]
  const pick = (state: string): EngineName[] => keys.filter((k) => s[k]?.state === state)
  const parts: string[] = []
  const available = pick('available')
  const errors = pick('error')
  if (available.length) parts.push(`Updates available: ${available.map((k) => `${ENGINE_LABEL[k]} ${s[k]?.latest ?? ''}`.trim()).join(', ')}`)
  if (errors.length) parts.push(`Could not check ${errors.map((k) => `${ENGINE_LABEL[k]}${s[k]?.message ? ` (${s[k]?.message})` : ''}`).join(', ')}`)
  return parts.length ? parts.join(' · ') : 'Everything is up to date'
}

const DEVICE = deviceName(window.api.platform)
const IS_MAC = window.api.platform === 'darwin'

const COOKIE_OPTIONS: { value: CookieSource; label: string }[] = [
  { value: 'none', label: "Don't use cookies" },
  { value: 'builtin', label: 'Built-in capture browser' },
  { value: 'firefox', label: 'Firefox' },
  { value: 'edge', label: 'Microsoft Edge' },
  { value: 'chrome', label: 'Google Chrome' },
  { value: 'brave', label: 'Brave' },
  { value: 'vivaldi', label: 'Vivaldi' },
  { value: 'opera', label: 'Opera' },
  { value: 'chromium', label: 'Chromium' },
  { value: 'safari', label: IS_MAC ? 'Safari' : 'Safari (macOS)' }
]

const REGIONS: { value: string; label: string }[] = [
  ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['IN', 'India'], ['BD', 'Bangladesh'],
  ['PK', 'Pakistan'], ['ID', 'Indonesia'], ['PH', 'Philippines'], ['SG', 'Singapore'], ['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'],
  ['DE', 'Germany'], ['FR', 'France'], ['NL', 'Netherlands'], ['ES', 'Spain'], ['IT', 'Italy'], ['SE', 'Sweden'], ['PL', 'Poland'], ['TR', 'Türkiye'],
  ['BR', 'Brazil'], ['MX', 'Mexico'], ['AR', 'Argentina'], ['JP', 'Japan'], ['KR', 'South Korea'], ['NG', 'Nigeria'], ['ZA', 'South Africa'], ['EG', 'Egypt']
].map(([value, label]) => ({ value, label }))

// Defined at module scope (see Setting below): the Trends card keeps its own draft state for the
// key and the channel list so typing never round-trips through settings.json.
function TrendsSettings(): JSX.Element {
  const { settings, updateSettings, toast } = useApp()
  const [key, setKey] = useState(settings.trendsYoutubeKey)
  const [show, setShow] = useState(false)
  const [testing, setTesting] = useState(false)
  const [seeds, setSeeds] = useState(settings.trendsSeedChannels)
  const saveKey = async (): Promise<void> => {
    const k = key.trim()
    if (k === settings.trendsYoutubeKey) return
    await updateSettings({ trendsYoutubeKey: k })
  }
  const testKey = async (): Promise<void> => {
    const k = key.trim()
    if (!k) return
    setTesting(true)
    try {
      const r = await window.api.trendsTestKey(k)
      toast(r.message, r.ok ? 'ok' : 'err')
      if (r.ok) {
        await updateSettings({ trendsYoutubeKey: k })
        void window.api.trendsRefresh()
      }
    } finally {
      setTesting(false)
    }
  }
  const clearTrends = async (): Promise<void> => {
    await window.api.trendsClear()
    toast('Unsaved trend videos cleared', 'ok')
  }
  const toggleCapture = (p: TrendPlatform, on: boolean): void => {
    const cur = settings.trendsCapture
    const next = on ? [...new Set([...cur, p])] : cur.filter((x) => x !== p)
    void updateSettings({ trendsCapture: next })
  }
  return (
    <Glass className="card fade-up">
      <div className="card__head">
        <div>
          <h3 className="card__title">
            <TrendingUp size={16} /> Trends
          </h3>
          <p className="card__sub">
            Where the Trends tab gets its videos. YouTube is read through the official Data API with your own free key; the other platforms are read
            from the pages you browse yourself in the Browser tab. Everything stays on this {DEVICE}.
          </p>
        </div>
      </div>
      <Setting
        label="YouTube API key"
        hint="Free from Google Cloud: create a project, enable “YouTube Data API v3”, then Credentials → Create → API key. 10,000 units a day; a full refresh uses about 300."
      >
        <div className="inputwrap" style={{ width: 300 }}>
          <input
            className="input input--sm input--mono"
            style={{ width: '100%', paddingRight: 36 }}
            type={show ? 'text' : 'password'}
            placeholder="AIza…"
            spellCheck={false}
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            onBlur={() => void saveKey()}
          />
          <button type="button" className="field-btn" title={show ? 'Hide' : 'Show'} onClick={() => setShow((s) => !s)}>
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <Button size="sm" disabled={!key.trim() || testing} onClick={() => void testKey()}>
          {testing ? <Spinner /> : <Check size={14} />} Test
        </Button>
      </Setting>
      <Setting label="Region" hint="Which country's most-popular charts to read.">
        <Select<string> minWidth={190} value={settings.trendsRegion} onChange={(trendsRegion) => void updateSettings({ trendsRegion })} options={REGIONS} />
      </Setting>
      <Setting
        label="Tracked channels"
        hint="Their recent Shorts are fetched on every refresh and give each channel its baseline for the outlier multiplier. Leave empty for the built-in list (Notion, Figma, Canva, Shopify, HubSpot, Veritasium and 28 more)."
      >
        <textarea
          className="input input--sm input--mono trends__ta"
          style={{ width: 300, minHeight: 96 }}
          spellCheck={false}
          placeholder={'saas: @Notion\nmarketing: @HubSpot\nscitech: @veritasium'}
          value={seeds}
          onChange={(e) => setSeeds(e.target.value)}
          onBlur={() => seeds !== settings.trendsSeedChannels && void updateSettings({ trendsSeedChannels: seeds })}
        />
      </Setting>
      <Setting
        label="Capture while browsing"
        hint={`While a Browser tab is on one of these sites, the videos the page itself loads (feed, explore, search, profiles) are added to Trends with their counts. Nothing is requested that you did not open, and nothing leaves this ${DEVICE}; the sites may still count the browsing against your account.`}
      >
        <div className="trends__caps">
          {TREND_PLATFORMS.map((p) => (
            <Toggle key={p} label={PLATFORM_LABEL[p]} on={settings.trendsCapture.includes(p)} onChange={(on) => toggleCapture(p, on)} />
          ))}
        </div>
      </Setting>
      <Setting label="Trend data" hint="Forget every video and reading that is not in your swipe file.">
        <Button size="sm" danger onClick={() => void clearTrends()}>
          <Trash2 size={14} /> Clear
        </Button>
      </Setting>
    </Glass>
  )
}

// Defined at module scope on purpose: a component created inside the render function would be a
// new type on every settings change, remounting every control (and killing their animations).
function Setting({ label, hint, children }: { label: string; hint?: string; children: ReactNode }): JSX.Element {
  return (
    <div className="setting">
      <div className="setting__text">
        <div className="setting__label">{label}</div>
        {hint && <div className="setting__hint">{hint}</div>}
      </div>
      <div className="setting__ctl">{children}</div>
    </div>
  )
}

export function SettingsTab({
  binaries,
  onBinariesChange,
  active
}: {
  binaries: BinaryStatus | null
  onBinariesChange: (s: BinaryStatus) => void
  active: boolean
}): JSX.Element {
  const { settings, updateSettings, toast } = useApp()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [hwInfo, setHwInfo] = useState<HwInfo | null | undefined>(undefined)
  // Transcription engine/model readiness and the "Download now" progress
  const [whisper, setWhisper] = useState<TranscribeStatus | null>(null)
  const [whisperPrep, setWhisperPrep] = useState<SetupProgress | null>(null)
  // Re-read on every visit: a queue transcription may have fetched the engine in the meantime.
  useEffect(() => {
    if (active) void window.api.transcribeStatus().then(setWhisper)
  }, [active])
  useEffect(() => window.api.onTranscribePrepare((p) => setWhisperPrep(p.done ? null : p.error ? { ...p, stage: p.error } : p)), [])
  const prepareWhisper = async (): Promise<void> => {
    try {
      setWhisper(await window.api.prepareTranscribe(settings.transcribeModel))
    } catch {
      /* the progress event already carries the error text */
    }
  }
  useEffect(() => {
    if (active && !IS_MAC && hwInfo === undefined) void window.api.hardwareEncoders().then(setHwInfo)
  }, [active, hwInfo])
  const recheckHw = async (): Promise<void> => {
    setHwInfo(undefined)
    setHwInfo(await window.api.hardwareEncoders(true))
  }
  const [updating, setUpdating] = useState(false)
  const [proxy, setProxy] = useState(settings.proxy)
  const [limit, setLimit] = useState(settings.speedLimit)
  const [langs, setLangs] = useState(settings.subtitleLangs)
  const [tpl, setTpl] = useState(settings.filenameTemplate)
  const isWin = window.api.platform === 'win32'

  useEffect(() => {
    void window.api.getAppInfo().then(setInfo)
  }, [])

  const chooseDir = async (): Promise<void> => {
    const dir = await window.api.chooseDirectory()
    if (dir) await updateSettings({ outputDir: dir })
  }

  // Checking only looks; each component that has a newer build gets its own Update button.
  const [pending, setPending] = useState<UpdateSummary | null>(null)
  const [installing, setInstalling] = useState<EngineName | null>(null)
  const checkUpdates = async (): Promise<void> => {
    setUpdating(true)
    try {
      const s = await window.api.checkUpdates()
      setPending(s)
      const failed = Object.values(s).some((r) => r.state === 'error')
      toast(summarizeUpdate(s), failed ? 'err' : 'ok')
      await updateSettings({}) // pulls the new "last check" time
    } catch (e) {
      toast((e as Error).message, 'err')
    } finally {
      setUpdating(false)
    }
  }
  const installOne = async (name: EngineName): Promise<void> => {
    setInstalling(name)
    try {
      const r = (await window.api.installUpdates([name]))[name]
      if (r?.state === 'updated') {
        toast(`${ENGINE_LABEL[name]} updated to ${r.version}`, 'ok')
        setPending((p) => (p ? { ...p, [name]: { state: 'current', version: r.version } } : p))
      } else if (r?.state === 'postponed') toast('Finish or cancel the running jobs first, then update', 'err')
      else toast(`${ENGINE_LABEL[name]} could not be updated${r?.message ? `: ${r.message}` : ''}`, 'err')
      onBinariesChange(await window.api.getBinaryStatus())
    } finally {
      setInstalling(null)
    }
  }
  const updateBtn = (name: EngineName): JSX.Element | null => {
    const r = pending?.[name]
    if (!r || r.state !== 'available') return null
    return (
      <Button size="sm" disabled={installing !== null} title={`Install ${ENGINE_LABEL[name]} ${r.latest}`} onClick={() => void installOne(name)}>
        {installing === name ? <Spinner /> : <Download size={14} />} Update to {r.latest}
      </Button>
    )
  }

  const clearSession = async (): Promise<void> => {
    await window.api.clearBrowserSession()
    toast('Capture browser data cleared', 'ok')
  }

  return (
    <>
      <Glass className="card fade-up">
        <div className="card__head">
          <div>
            <h3 className="card__title">
              <Download size={16} /> Downloads
            </h3>
            <p className="card__sub">Where files go and how they are saved by default.</p>
          </div>
        </div>
        <Setting label="Save to" hint={settings.outputDir}>
          <Button size="sm" onClick={() => void chooseDir()}>
            <Folder size={14} /> Change
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void window.api.openPath(settings.outputDir)}>
            Open
          </Button>
        </Setting>
        <Setting label="Simultaneous downloads">
          <Segmented<'1' | '2' | '3' | '4'>
            small
            value={String(settings.maxConcurrent) as '1' | '2' | '3' | '4'}
            onChange={(v) => void updateSettings({ maxConcurrent: Number(v) })}
            options={[
              { value: '1', label: '1' },
              { value: '2', label: '2' },
              { value: '3', label: '3' },
              { value: '4', label: '4' }
            ]}
          />
        </Setting>
        <Setting label="Default format">
          <Segmented<Container>
            small
            value={settings.defaultContainer}
            onChange={(defaultContainer) => void updateSettings({ defaultContainer })}
            options={[
              { value: 'mp4', label: 'MP4' },
              { value: 'mkv', label: 'MKV' },
              { value: 'webm', label: 'WebM' },
              { value: 'mp3', label: 'MP3' },
              { value: 'm4a', label: 'M4A' }
            ]}
          />
        </Setting>
        <Setting label="Default quality">
          <Select<Quality>
            value={settings.defaultQuality}
            onChange={(defaultQuality) => void updateSettings({ defaultQuality })}
            options={[
              { value: 'best', label: 'Best available' },
              { value: '2160', label: '4K (2160p)' },
              { value: '1440', label: '1440p' },
              { value: '1080', label: '1080p' },
              { value: '720', label: '720p' },
              { value: '480', label: '480p' },
              { value: '360', label: '360p' }
            ]}
          />
        </Setting>
        <Setting label="Embed thumbnail" hint="Store the cover image inside the file.">
          <Switch on={settings.embedThumbnail} onChange={(embedThumbnail) => void updateSettings({ embedThumbnail })} />
        </Setting>
        <Setting label="Embed metadata" hint="Title, uploader, description and upload date.">
          <Switch on={settings.embedMetadata} onChange={(embedMetadata) => void updateSettings({ embedMetadata })} />
        </Setting>
        <Setting label="Subtitles by default" hint="Languages, comma separated. Use en.* for all English variants.">
          <input
            className="input input--sm"
            style={{ width: 150 }}
            value={langs}
            onChange={(e) => setLangs(e.target.value)}
            onBlur={() => void updateSettings({ subtitleLangs: langs })}
          />
          <Switch on={settings.subtitles} onChange={(subtitles) => void updateSettings({ subtitles })} />
        </Setting>
        <Setting label="Filename template" hint="yt-dlp output template.">
          <input
            className="input input--sm"
            style={{ width: 260, fontFamily: 'var(--mono)', fontSize: 12 }}
            value={tpl}
            onChange={(e) => setTpl(e.target.value)}
            onBlur={() => void updateSettings({ filenameTemplate: tpl || '%(title).180B [%(id)s].%(ext)s' })}
          />
        </Setting>
      </Glass>

      <Glass className="card fade-up">
        <div className="card__head">
          <div>
            <h3 className="card__title">
              <Shield size={16} /> Access &amp; network
            </h3>
            <p className="card__sub">Private, age-restricted or login-only videos need your cookies.</p>
          </div>
        </div>
        <Setting
          label="Cookies"
          hint={
            IS_MAC
              ? 'Built-in browser: log in once on the Browser tab and VFetch reuses that session. Chrome-based browsers make macOS ask for your login password; Safari needs Full Disk Access for VFetch in System Settings → Privacy & Security.'
              : 'Built-in browser: log in once on the Capture tab and VFetch reuses that session. Chrome on Windows cannot be read directly; use Firefox or the built-in browser.'
          }
        >
          <Select<CookieSource>
            minWidth={220}
            value={settings.cookieSource}
            onChange={(cookieSource) => void updateSettings({ cookieSource })}
            options={COOKIE_OPTIONS}
          />
        </Setting>
        <Setting label="Capture browser data" hint="Sign out of every site and forget cookies.">
          <Button size="sm" danger onClick={() => void clearSession()}>
            <Trash2 size={14} /> Clear
          </Button>
        </Setting>
        <Setting label="Proxy" hint="http://, https:// or socks5://host:port">
          <input
            className="input input--sm"
            style={{ width: 240 }}
            placeholder="none"
            value={proxy}
            onChange={(e) => setProxy(e.target.value)}
            onBlur={() => void updateSettings({ proxy })}
          />
        </Setting>
        <Setting label="Speed limit" hint="For example 5M or 500K. Leave empty for unlimited.">
          <input
            className="input input--sm"
            style={{ width: 120 }}
            placeholder="unlimited"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            onBlur={() => void updateSettings({ speedLimit: limit })}
          />
        </Setting>
      </Glass>

      <Glass className="card fade-up">
        <div className="card__head">
          <div>
            <h3 className="card__title">
              <Sparkles size={16} /> Appearance
            </h3>
          </div>
        </div>
        <Setting label="Theme" hint="Light is frosted white: same springs, same meaning, re-weighted for daylight.">
          <Segmented<Theme>
            small
            value={settings.theme}
            onChange={(theme) => void updateSettings({ theme })}
            options={[
              { value: 'system', label: 'System' },
              { value: 'dark', label: 'Dark' },
              { value: 'light', label: 'Light' }
            ]}
          />
        </Setting>
        <Setting label="Sidebar" hint="Auto shows the labels on windows at least 1,200 px wide and keeps icons only on narrower ones. The chevron at the bottom of the sidebar pins it either way.">
          <Segmented<NavMode>
            small
            value={settings.navMode}
            onChange={(navMode) => void updateSettings({ navMode })}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'open', label: 'Open' },
              { value: 'closed', label: 'Icons' }
            ]}
          />
        </Setting>
        {isWin && (
          <Setting label="Window translucency" hint="Windows 11 only. Lets the desktop show through the glass. Takes effect after restart.">
            <Segmented<WindowEffect>
              small
              value={settings.windowEffect}
              onChange={(windowEffect) => void updateSettings({ windowEffect })}
              options={[
                { value: 'none', label: 'Off' },
                { value: 'mica', label: 'Mica' },
                { value: 'acrylic', label: 'Acrylic' }
              ]}
            />
          </Setting>
        )}
        <Setting
          label="Visual effects"
          hint="Auto uses the lighter mode on machines with 4 cores or 4 GB of memory or less, or when the OS asks for reduced motion."
        >
          <Segmented<Effects>
            small
            value={settings.effects}
            onChange={(effects) => void updateSettings({ effects })}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'full', label: 'Full' },
              { value: 'lite', label: 'Lite' }
            ]}
          />
        </Setting>
        {/* Not on a Mac: Apple's encoder measured slower and twice the size of the CPU path */}
        {!IS_MAC && (
          <Setting
            label="GPU encoding for conversions"
            hint={
              hwInfo === undefined
                ? 'Checking which hardware encoders work on this machine…'
                : hwInfo === null
                  ? 'ffmpeg is not installed yet.'
                  : hwInfo.h264 || hwInfo.hevc
                    ? `Working here: ${[hwInfo.h264 && `H.264 on ${VENDOR[hwInfo.h264]}`, hwInfo.hevc && `HEVC on ${VENDOR[hwInfo.hevc]}`].filter(Boolean).join(', ')}. Several times faster than the CPU; falls back automatically if a run fails.`
                    : 'No working hardware encoder was found; conversions use the CPU.'
            }
          >
            <Button size="sm" variant="ghost" title="Re-test the encoders" onClick={() => void recheckHw()}>
              <RefreshCw size={14} />
            </Button>
            <Switch on={settings.gpuEncoding} onChange={(gpuEncoding) => void updateSettings({ gpuEncoding })} />
          </Setting>
        )}
        <Setting
          label="Transcription model"
          hint={
            whisperPrep
              ? `${whisperPrep.stage}${whisperPrep.percent > 0 && !whisperPrep.done && !whisperPrep.error ? ` · ${whisperPrep.percent.toFixed(0)}%` : ''}`
              : whisper && whisper.engine && whisper.models.includes(settings.transcribeModel)
                ? `whisper.cpp and the ${MODEL_LABEL[settings.transcribeModel]} model are on this ${DEVICE}, so transcription works offline. Accurate gives the cleanest word-by-word text; Balanced is several times quicker.`
                : `Transcripts are made on this ${DEVICE} by whisper.cpp, offline. ${IS_MAC ? 'The' : 'The engine (20 MB) and the'} ${MODEL_LABEL[settings.transcribeModel]} model (${MODEL_MB[settings.transcribeModel]} MB) ${IS_MAC ? 'downloads on first use, or fetch it' : 'download on first use, or fetch them'} now so it works without a connection later.`
          }
        >
          {!(whisper && whisper.engine && whisper.models.includes(settings.transcribeModel)) && (
            <Button size="sm" variant="ghost" disabled={!!whisperPrep && !whisperPrep.done && !whisperPrep.error} title="Download the engine and model now" onClick={() => void prepareWhisper()}>
              {whisperPrep && !whisperPrep.done && !whisperPrep.error ? <Spinner /> : <Download size={14} />} Download now
            </Button>
          )}
          <Segmented<WhisperModel>
            small
            value={settings.transcribeModel}
            onChange={(transcribeModel) => void updateSettings({ transcribeModel })}
            options={[
              { value: 'tiny', label: 'Fastest' },
              { value: 'base', label: 'Balanced' },
              { value: 'small', label: 'Accurate' }
            ]}
          />
        </Setting>
        <Setting
          label="Sleep inactive browser tabs"
          hint="Background tabs release their memory after this long and reload when you return to them. Tabs playing audio stay awake."
        >
          <Select<'1' | '5' | '10' | '30' | '60' | '0'>
            value={String(settings.tabSleepMinutes) as '1' | '5' | '10' | '30' | '60' | '0'}
            onChange={(v) => void updateSettings({ tabSleepMinutes: Number(v) })}
            options={[
              { value: '1', label: 'After 1 minute' },
              { value: '5', label: 'After 5 minutes' },
              { value: '10', label: 'After 10 minutes' },
              { value: '30', label: 'After 30 minutes' },
              { value: '60', label: 'After 1 hour' },
              { value: '0', label: 'Never' }
            ]}
          />
        </Setting>
      </Glass>

      <TrendsSettings />

      <Glass className="card fade-up">
        <div className="card__head">
          <div>
            <h3 className="card__title">
              <SettingsIcon size={16} /> Components
            </h3>
            <p className="card__sub">
              Open-source engines VFetch relies on. New builds are looked for once a week and offered before anything is installed;
              copies installed by the system are left alone.
              {settings.enginesCheckedAt ? ` Last check ${new Date(settings.enginesCheckedAt).toLocaleString()}.` : ''}
            </p>
          </div>
          <Button size="sm" onClick={() => void checkUpdates()} disabled={updating || !binaries}>
            {updating ? <Spinner /> : <RefreshCw size={14} />} Check for updates
          </Button>
        </div>
        <Setting label="yt-dlp" hint={binaries?.ytdlp?.path}>
          {updateBtn('ytdlp')}
          <span className="kv">
            {binaries?.ytdlp ? <Check size={14} color="var(--ok)" /> : <Info size={14} color="var(--warn)" />}
            <span className="kv__v">{binaries?.ytdlp?.version ?? 'missing'}</span>
          </span>
        </Setting>
        <Setting label="ffmpeg" hint={binaries?.ffmpeg?.path}>
          {updateBtn('ffmpeg')}
          <span className="kv">
            {binaries?.ffmpeg ? <Check size={14} color="var(--ok)" /> : <Info size={14} color="var(--warn)" />}
            <span className="kv__v">{binaries?.ffmpeg?.version ?? 'missing'}</span>
          </span>
        </Setting>
        <Setting label="JavaScript runtime" hint={binaries?.jsRuntime ? `${binaries.jsRuntime.name} · ${binaries.jsRuntime.path}` : 'Needed for YouTube'}>
          {updateBtn('deno')}
          <span className="kv">
            {binaries?.jsRuntime ? <Check size={14} color="var(--ok)" /> : <Info size={14} color="var(--warn)" />}
            <span className="kv__v">{binaries?.jsRuntime?.version ?? 'missing'}</span>
          </span>
        </Setting>
        <Setting label="whisper.cpp" hint={binaries?.whisper ? `${binaries.whisper.path} · transcription engine` : 'Fetched by the first transcription, or from Transcription model → Download now'}>
          {updateBtn('whisper')}
          <span className="kv">
            {binaries?.whisper ? <Check size={14} color="var(--ok)" /> : <Info size={14} color="var(--text-3)" />}
            <span className="kv__v">{binaries?.whisper?.version ?? 'not yet'}</span>
          </span>
        </Setting>
        <Setting label="About" hint={info ? `VFetch ${info.version} · Download videos, record streams, transcribe, and convert. · Data in ${info.userData}` : ''}>
          <Button size="sm" variant="ghost" onClick={() => info && void window.api.openPath(info.userData)}>
            Open data folder
          </Button>
        </Setting>
      </Glass>
    </>
  )
}
