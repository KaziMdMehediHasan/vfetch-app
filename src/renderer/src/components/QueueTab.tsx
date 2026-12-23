import { PLATFORMS } from '@shared/platforms'
import type { JSX } from 'react'
import { memo, useMemo, useState } from 'react'
import { AlertCircle, Check, FileText, Film, FolderOpen, ListVideo, Pause, Play, ScrollText, Trash2, X } from 'lucide-react'
import { Button, Chip, Empty, Glass, Progress, Segmented, Spinner } from './ui'
import { fmtBytes, fmtClock, fmtDuration, fmtEta, fmtSpeed, hostOf } from '../lib/format'
import { useApp } from '../store'
import type { Job } from '@shared/types'

type Filter = 'all' | 'active' | 'done' | 'failed'

const isActive = (j: Job): boolean => ['queued', 'starting', 'downloading', 'processing', 'paused'].includes(j.status)
const isDone = (j: Job): boolean => j.status === 'completed'
const isFailed = (j: Job): boolean => j.status === 'error' || j.status === 'cancelled'

export function QueueTab({ jobs }: { jobs: Job[] }): JSX.Element {
  const { goTo } = useApp()
  const [filter, setFilter] = useState<Filter>('all')

  const downloading = jobs.filter((j) => j.status === 'downloading' || j.status === 'processing' || j.status === 'starting')
  const waiting = jobs.filter((j) => j.status === 'queued')
  const paused = jobs.filter((j) => j.status === 'paused')
  const speed = downloading.reduce((s, j) => s + (j.speed || 0), 0)
  const counts = {
    all: jobs.length,
    active: jobs.filter(isActive).length,
    done: jobs.filter(isDone).length,
    failed: jobs.filter(isFailed).length
  }
  const shown = useMemo(
    () =>
      filter === 'all' ? jobs : filter === 'active' ? jobs.filter(isActive) : filter === 'done' ? jobs.filter(isDone) : jobs.filter(isFailed),
    [jobs, filter]
  )

  const count = (label: string, n: number): JSX.Element => (
    <>
      {label} <span className="seg__count">{n}</span>
    </>
  )

  return (
    <>
      <div className="pagehead fade-up">
        <div>
          <h1 className="pagehead__title">Queue</h1>
          <p className="pagehead__sub">
            {downloading.length} downloading · {waiting.length} waiting · {fmtSpeed(speed) === '—' ? '0.0 MB/s' : fmtSpeed(speed)} total
          </p>
        </div>
        <div className="pagehead__actions">
          {downloading.length + waiting.length > 0 && (
            <Button onClick={() => void window.api.pauseAll()}>
              <Pause size={15} /> Pause all
            </Button>
          )}
          {paused.length > 0 && (
            <Button onClick={() => void window.api.resumeAll()}>
              <Play size={15} /> Resume all
            </Button>
          )}
          {counts.done + counts.failed > 0 && (
            <Button variant="ghost" onClick={() => void window.api.clearFinished()}>
              Clear finished
            </Button>
          )}
        </div>
      </div>

      <div className="filters fade-up">
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: count('All', counts.all) },
            { value: 'active', label: count('Active', counts.active) },
            { value: 'done', label: count('Done', counts.done) },
            { value: 'failed', label: count('Failed', counts.failed) }
          ]}
        />
      </div>

      {shown.length === 0 ? (
        <Glass className="fade-up">
          <Empty
            icon={<ListVideo size={28} />}
            title={jobs.length === 0 ? 'Nothing in the queue' : 'Nothing here'}
            sub={
              jobs.length === 0
                ? 'Analyze a link on the Download tab, or capture a stream from the built-in browser.'
                : 'No downloads match this filter.'
            }
            action={
              jobs.length === 0 ? (
                <Button variant="primary" onClick={() => goTo('download')} style={{ marginTop: 8 }}>
                  Go to Download
                </Button>
              ) : undefined
            }
          />
        </Glass>
      ) : (
        <Glass className="list fade-up">
          {shown.map((j) => (
            <JobRow key={j.id} job={j} />
          ))}
        </Glass>
      )}
    </>
  )
}

/** Rows only re-render when something they show changes; every progress tick ships fresh job objects. */
const JobRow = memo(JobRowInner, (a, b) => sameJob(a.job, b.job))

function sameJob(a: Job, b: Job): boolean {
  return (
    a.id === b.id &&
    a.status === b.status &&
    a.phase === b.phase &&
    a.progress === b.progress &&
    a.speed === b.speed &&
    a.eta === b.eta &&
    a.downloaded === b.downloaded &&
    a.total === b.total &&
    a.filepath === b.filepath &&
    a.error === b.error &&
    a.hw === b.hw &&
    a.title === b.title &&
    a.thumbnail === b.thumbnail &&
    a.duration === b.duration
  )
}

function JobRowInner({ job }: { job: Job }): JSX.Element {
  const api = window.api
  const running = ['starting', 'downloading', 'processing'].includes(job.status)
  const audio = job.options.container === 'mp3' || job.options.container === 'm4a'
  const quality = audio ? null : job.options.quality === 'best' ? 'Best' : `${job.options.quality}p`
  const size = job.total ? fmtBytes(job.total) : null

  return (
    <div className="job">
      <div className="job__thumb">
        {job.thumbnail ? <img src={job.thumbnail} alt="" /> : <Film size={22} />}
        {job.duration ? (
          <Chip tone="solid" className="job__dur">
            {fmtDuration(job.duration)}
          </Chip>
        ) : null}
      </div>

      <div className="job__body">
        <p className="job__title" title={job.title}>
          {job.title}
        </p>
        <div className="job__meta">
          {job.kind === 'transcribe' ? (
            <>
              <span>Transcript · {job.transcribe?.model} model</span>
              {job.duration ? <span>{fmtDuration(job.duration)}</span> : null}
            </>
          ) : job.kind === 'convert' ? (
            <>
              <span>Convert · {convertLabel(job)}</span>
              {job.hw && <span>{job.hw}</span>}
              {job.duration ? <span>{fmtDuration(job.duration)}</span> : null}
              {size && <span>{size}</span>}
            </>
          ) : (
            <>
              <span>{hostOf(job.url)}</span>
              <span>{job.options.container.toUpperCase()}</span>
              {quality && <span>{quality}</span>}
              {size && <span>{size}</span>}
            </>
          )}
          {job.options.playlist && (
            <span title={job.options.playlist.title}>
              {job.options.playlist.index}/{job.options.playlist.count} · {job.options.playlist.title}
            </span>
          )}
          {job.options.clip && (
            <span>
              Clip {fmtClock(job.options.clip.start)}–{fmtClock(job.options.clip.end)}
            </span>
          )}
        </div>
      </div>

      <div className="job__state">
        {job.status === 'completed' && (
          <div className="job__status">
            <span className="state-ico state-ico--ok">
              <Check size={14} strokeWidth={3} />
            </span>
            {job.kind === 'transcribe' ? job.phase : job.kind === 'convert' ? 'Converted' : `Saved to ${job.options.playlist ? 'playlist folder' : 'Downloads'}`}
          </div>
        )}
        {(job.status === 'error' || job.status === 'cancelled') && (
          <div className="job__status">
            <AlertCircle size={20} color="var(--red)" />
            <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {job.status === 'cancelled' ? 'Cancelled' : shortError(job.error)}
            </span>
          </div>
        )}
        {job.status === 'downloading' && (
          <>
            <div className="job__status job__status--muted">
              {job.kind && job.kind !== 'download' ? job.phase : 'Downloading'} <span className="pct">{job.progress.toFixed(0)}%</span>
            </div>
            <Progress value={job.progress} />
            <div className="job__stats">
              <span>{job.kind === 'convert' ? 'ffmpeg' : job.kind === 'transcribe' ? 'whisper.cpp' : fmtSpeed(job.speed)}</span>
              <span>{fmtEta(job.eta)} left</span>
            </div>
          </>
        )}
        {(job.status === 'paused' || job.status === 'queued') && (
          <>
            <div className="job__status job__status--muted">
              {job.status === 'paused' ? 'Paused' : 'Waiting'}
              {job.progress > 0 && <span className="pct">{job.progress.toFixed(0)}%</span>}
            </div>
            <Progress value={job.progress} state="paused" />
          </>
        )}
        {(job.status === 'processing' || job.status === 'starting') && (
          <>
            <div className="job__status job__status--muted">
              <Spinner /> {job.phase}
            </div>
            <Progress value={job.progress} state="indeterminate" />
          </>
        )}
      </div>

      <div className="job__actions">
        {running || job.status === 'queued' ? (
          <Button size="sm" icon variant="ghost" title="Pause" onClick={() => void api.pauseJob(job.id)}>
            <Pause size={15} />
          </Button>
        ) : null}
        {job.status === 'paused' && (
          <Button size="sm" icon variant="ghost" title="Resume" onClick={() => void api.resumeJob(job.id)}>
            <Play size={15} />
          </Button>
        )}
        {(job.status === 'error' || job.status === 'cancelled') && (
          <Button size="sm" title="Retry" onClick={() => void api.resumeJob(job.id)}>
            Retry
          </Button>
        )}
        {job.status === 'completed' && job.filepath && job.kind !== 'transcribe' && (
          <Button
            size="sm"
            title="Write a word-by-word transcript (.md and .srt) next to this file"
            onClick={() =>
              void api.addTranscribes([
                { input: job.filepath!, title: job.title, thumbnail: job.thumbnail, duration: job.duration, source: job.kind === 'convert' ? undefined : job.url }
              ])
            }
          >
            <ScrollText size={15} /> Transcribe
          </Button>
        )}
        {job.status === 'completed' && job.filepath && job.kind === 'transcribe' && (
          <Button size="sm" title="Open the transcript" onClick={() => void api.openPath(job.filepath!)}>
            <FileText size={15} /> Open
          </Button>
        )}
        {job.status === 'completed' && job.filepath && (
          <Button size="sm" icon variant="ghost" title="Show in folder" onClick={() => void api.showInFolder(job.filepath!)}>
            <FolderOpen size={16} />
          </Button>
        )}
        {running || job.status === 'queued' || job.status === 'paused' ? (
          <Button size="sm" icon variant="ghost" title="Cancel" onClick={() => void api.cancelJob(job.id)}>
            <X size={16} />
          </Button>
        ) : job.status === 'completed' ? null : (
          <Button size="sm" icon variant="ghost" title="Remove" onClick={() => void api.removeJob(job.id)}>
            <X size={16} />
          </Button>
        )}
        {job.status === 'completed' && (
          <Button size="sm" icon variant="ghost" title="Remove from list" onClick={() => void api.removeJob(job.id)}>
            <Trash2 size={15} />
          </Button>
        )}
      </div>
    </div>
  )
}

function convertLabel(job: Job): string {
  const c = job.convert
  if (!c) return ''
  if (c.preset === 'size') return `${c.targetMB ?? 25} MB target`
  if (c.preset === 'platform') return `for ${PLATFORMS[c.platform ?? 'youtube'].label}`
  if (c.preset === 'compat') return 'H.264'
  if (c.preset === 'compress') return 'HEVC'
  return (c.audioFormat ?? 'mp3').toUpperCase()
}

/** First sentence of a yt-dlp error, trimmed for the row; the full text stays in the title. */
function shortError(e?: string): string {
  if (!e) return 'Failed'
  if (/sign in|login|cookies|private|members/i.test(e)) return 'Sign-in required by site'
  if (/geo|not available in your country/i.test(e)) return 'Not available in your region'
  if (/unavailable|removed|does not exist/i.test(e)) return 'Video unavailable'
  const s = e.split(/[.!\n]/)[0].trim()
  return s.length > 60 ? s.slice(0, 57) + '…' : s
}
