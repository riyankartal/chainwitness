import { useEffect, useRef } from 'react'
import { NavLink, Outlet, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Play, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { clsx } from 'clsx'
import { NETWORKS } from '@shared/networks'
import { LockedNetwork, NetworkSelect } from '@/components/NetworkSelect'
import type { AnalysisJobDto, InvestigationDto, InvestigationStatus } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { fmtDate } from '@/lib/format'
import { AnalysisProgress } from '@/components/AnalysisProgress'
import { AddressText, Badge, Button, Notice, Select, Spinner } from '@/components/ui'

export interface WorkspaceCtx {
  inv: InvestigationDto
  /** True until the first results of the running analysis are saved. */
  analyzing: boolean
  /** True while older history keeps loading after the first results. */
  deepening: boolean
  runAnalysis: () => void
}

const TABS = [
  { to: '', label: 'Overview', end: true },
  { to: 'transactions', label: 'Transactions', end: false },
  { to: 'flow', label: 'Fund Flow', end: false },
  { to: 'evidence', label: 'Evidence', end: false },
  { to: 'report', label: 'Report', end: false },
]

export default function WorkspaceLayout() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const { data, isLoading, error } = useQuery({ queryKey: ['inv', id], queryFn: () => api<{ investigation: InvestigationDto }>(`/investigations/${id}`) })

  const jobQuery = useQuery({
    queryKey: ['analysis-job', id],
    queryFn: () => api<{ job: AnalysisJobDto | null }>(`/investigations/${id}/analysis`),
    refetchInterval: (q) => (q.state.data?.job?.status === 'RUNNING' ? 1000 : false),
  })
  const job = jobQuery.data?.job ?? null
  const running = job?.status === 'RUNNING'

  const analyze = useMutation({
    mutationFn: (fresh: boolean) => api<{ job: AnalysisJobDto }>(`/investigations/${id}/analyze`, { method: 'POST', body: { fresh } }),
    onSuccess: (r) => qc.setQueryData(['analysis-job', id], r),
    onError: (e) => toast.error(errorMessage(e)),
  })

  // Refresh the data views and announce progress whenever the job saves a new analysis or finishes.
  const seen = useRef('')
  const jobKey = job ? `${job.id}:${job.runVersion ?? '-'}:${job.status}` : ''
  useEffect(() => {
    if (!job || jobKey === seen.current) return
    const first = seen.current === ''
    seen.current = jobKey
    if (first && job.status !== 'RUNNING') return // initial page load of an already finished job
    void qc.invalidateQueries({ queryKey: ['inv', id] })
    void qc.invalidateQueries({ queryKey: ['overview', id] })
    void qc.invalidateQueries({ queryKey: ['transactions', id] })
    void qc.invalidateQueries({ queryKey: ['flow', id] })
    void qc.invalidateQueries({ queryKey: ['dashboard'] })
    if (job.status === 'FAILED') toast.error(job.error ?? 'Analysis failed')
    else if (job.status === 'DONE') toast.success(`Analysis complete: v${job.runVersion}, ${job.findingsCount ?? 0} findings`)
    else if (job.initialDone) toast.success(`First results ready (analysis v${job.runVersion}). Older history keeps loading.`)
  }, [job, jobKey, id, qc])

  const setNetwork = useMutation({
    mutationFn: (network: string) => api(`/investigations/${id}`, { method: 'PATCH', body: { network } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inv', id] })
      void qc.invalidateQueries({ queryKey: ['investigations'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const setStatus = useMutation({
    mutationFn: (status: InvestigationStatus) => api(`/investigations/${id}`, { method: 'PATCH', body: { status } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['inv', id] })
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
      void qc.invalidateQueries({ queryKey: ['investigations'] })
    },
  })

  const autoRan = useRef(false)
  const inv = data?.investigation
  useEffect(() => {
    if (!inv || autoRan.current) return
    if (params.get('collect') === '1' && !inv.lastAnalyzedAt) {
      autoRan.current = true
      analyze.mutate(false)
      const next = new URLSearchParams(params)
      next.delete('collect')
      setParams(next, { replace: true })
    }
  }, [inv, params, setParams, analyze])

  if (isLoading) return <Spinner />
  if (error || !inv) {
    return (
      <Notice tone="bad" title="Investigation unavailable">
        {errorMessage(error)}{' '}
        <button type="button" className="underline" onClick={() => void nav('/investigations')}>Back to investigations</button>
      </Notice>
    )
  }
  const net = NETWORKS[inv.network as keyof typeof NETWORKS]
  const networkEditable = inv.counts.transactions + inv.counts.evidence + inv.counts.runs === 0 && !running && !inv.lastAnalyzedAt
  const busy = analyze.isPending || running
  const ctx: WorkspaceCtx = { inv, analyzing: analyze.isPending || (running && !job?.initialDone), deepening: running && job?.stage === 'deepening', runAnalysis: () => analyze.mutate(false) }

  return (
    <>
      <header className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-balance text-xl font-semibold tracking-tight">{inv.title}</h1>
              {networkEditable ? (
                <NetworkSelect value={inv.network} onChange={(v) => setNetwork.mutate(v)} className="h-7 w-[230px] text-xs" />
              ) : (
                <>
                  <Badge tone="blue">{net?.name ?? inv.network}</Badge>
                  <LockedNetwork name={`chain ${net?.chainId ?? ''}`} reason="The network is fixed once data, evidence or a manifest exists, so one investigation never mixes chains. Start a new investigation to examine another network." />
                </>
              )}
            </div>
            {inv.description && <p className="mt-1 max-w-3xl text-pretty text-[13px] text-mute">{inv.description}</p>}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
              {inv.subjects.map((s) => (
                <span key={s.id} className="flex items-center gap-1.5">
                  <Badge tone={s.role === 'PRIMARY' ? 'cyan' : 'neutral'}>{s.role.toLowerCase()}</Badge>
                  <AddressText address={s.address} network={inv.network} label={s.label} />
                </span>
              ))}
            </div>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
            <Select value={inv.status} onChange={(e) => setStatus.mutate(e.target.value as InvestigationStatus)} className="h-8 w-[130px] text-xs" aria-label="Investigation status">
              <option value="OPEN">Open</option>
              <option value="COMPLETED">Completed</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
            {inv.lastAnalyzedAt && (
              <Button variant="ghost" disabled={busy} onClick={() => analyze.mutate(true)} title="Ignore cached provider pages and fetch everything again">
                Refresh from provider
              </Button>
            )}
            <Button variant="primary" onClick={() => analyze.mutate(false)} loading={busy} disabled={busy}>
              {inv.lastAnalyzedAt ? <RefreshCw className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {busy ? 'Analyzing' : inv.lastAnalyzedAt ? 'Re-analyze' : 'Collect and analyze'}
            </Button>
          </div>
        </div>
        {inv.lastAnalyzedAt && <p className="mt-2 text-xs text-faint">Last analyzed {fmtDate(inv.lastAnalyzedAt)}. Re-analysis preserves earlier versions and records what changed.</p>}
      </header>
      {job && <AnalysisProgress job={job} onRetry={() => analyze.mutate(false)} />}
      {job?.status === 'DONE' && job.note && <p className="mb-4 text-xs text-faint">{job.note}</p>}
      <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-line" aria-label="Investigation sections">
        {TABS.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) => clsx('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] font-medium transition-colors', isActive ? 'border-cyan text-ink' : 'border-transparent text-mute hover:text-ink')}
          >
            {t.label}
            {t.to === 'evidence' && <span className="ml-1.5 rounded bg-raised px-1 text-2xs tabular-nums text-mute">{inv.counts.evidence}</span>}
            {t.to === 'transactions' && <span className="ml-1.5 rounded bg-raised px-1 text-2xs tabular-nums text-mute">{inv.counts.transactions}</span>}
          </NavLink>
        ))}
      </nav>
      <Outlet context={ctx} />
    </>
  )
}
