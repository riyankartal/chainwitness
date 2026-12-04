import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'
import type { AnalysisJobDto, StreamProgress } from '@shared/types'
import { Button, Notice } from './ui'

const STREAMS: { key: 'transactions' | 'tokens' | 'internal'; label: string }[] = [
  { key: 'transactions', label: 'Transactions' },
  { key: 'tokens', label: 'Token transfers' },
  { key: 'internal', label: 'Internal transactions' },
]

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [active])
  return now
}

function StreamBar({ label, s }: { label: string; s: StreamProgress | undefined }) {
  if (!s) return null
  const pct = s.done ? 100 : Math.round(((s.page - 1) / Math.max(1, s.max)) * 100)
  return (
    <div className="min-w-[150px] flex-1">
      <div className="mb-1 flex items-center justify-between text-2xs text-mute">
        <span>{label}</span>
        <span className="tabular-nums">{s.done ? `done (${s.page} page${s.page === 1 ? '' : 's'})` : `page ${s.page}/${s.max}`}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-raised">
        <div className={`h-full rounded-full transition-[width] duration-500 ${s.done ? 'bg-ok' : 'bg-cyan'}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

/** Live status of the background analysis job: phase, per-source page progress, elapsed time and cache use. */
export function AnalysisProgress({ job, onRetry }: { job: AnalysisJobDto; onRetry: () => void }) {
  const running = job.status === 'RUNNING'
  const now = useNow(running)
  const end = job.finishedAt ? new Date(job.finishedAt).getTime() : now
  const elapsed = Math.max(0, Math.round((end - new Date(job.startedAt).getTime()) / 1000))
  const p = job.progress

  if (job.status === 'FAILED') {
    return (
      <div className="mb-4">
        <Notice tone="bad" title="Analysis failed">
          {job.error ?? 'The analysis could not be completed.'} Nothing was marked as collected from this attempt that was not stored; earlier results are unchanged.
          <div className="mt-2"><Button onClick={onRetry}>Try again</Button></div>
        </Notice>
      </div>
    )
  }
  if (!running) return null

  const deepening = job.stage === 'deepening'
  return (
    <div className="mb-4 rounded-lg border border-line bg-panel p-3.5" role="status" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan" aria-hidden />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-ink">{p.message}</div>
            {deepening && (
              <div className="flex items-center gap-1 text-2xs text-ok">
                <CheckCircle2 className="h-3 w-3" aria-hidden />
                First results (analysis v{job.runVersion}) are ready and can be explored while older history loads.
              </div>
            )}
          </div>
        </div>
        <div className="shrink-0 text-2xs tabular-nums text-faint">
          {elapsed}s elapsed · {p.percent}%
        </div>
      </div>
      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-raised" aria-hidden>
        <div className="h-full rounded-full bg-gradient-to-r from-accent to-cyan transition-[width] duration-500" style={{ width: `${p.percent}%` }} />
      </div>
      {p.phase === 'fetching' || deepening ? (
        <div className="mt-3 flex flex-wrap gap-3">
          {STREAMS.map((s) => (
            <StreamBar key={s.key} label={s.label} s={p.streams[s.key]} />
          ))}
        </div>
      ) : null}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-2xs text-faint">
        <span>
          {p.subject && p.subject.count > 1 ? `Address ${p.subject.index + 1} of ${p.subject.count}. ` : ''}
          {job.fresh ? 'Refreshing from the provider (cache bypassed).' : `Cache: ${p.cache.hits} hit${p.cache.hits === 1 ? '' : 's'}, ${p.cache.misses} provider request${p.cache.misses === 1 ? '' : 's'}.`}
        </span>
        <span>Runs in the background. You can leave this page.</span>
      </div>
    </div>
  )
}
