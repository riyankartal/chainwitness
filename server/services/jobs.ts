import { randomUUID } from 'node:crypto'
import type { AnalysisJobDto, AnalysisPhase, AnalysisProgress } from '../../shared/types'
import { env } from '../env'
import { HttpError } from '../errors'
import type { StreamName } from '../providers/types'
import { assertHistoryAvailable, getOwned, networkOf, runAnalysis, type AnalysisOptions } from './investigations'

/**
 * In-process background analysis jobs. The API responds immediately and the client polls for progress.
 * Jobs are lost on a server restart (the saved analysis runs are not); an interrupted job simply has to be started again.
 */
interface Job {
  id: string
  investigationId: string
  ownerId: string
  status: AnalysisJobDto['status']
  stage: AnalysisJobDto['stage']
  initialDone: boolean
  fresh: boolean
  pagesInitial: number
  pagesDeep: number | null
  progress: AnalysisProgress
  startedAt: Date
  firstResultsAt: Date | null
  finishedAt: Date | null
  runVersion: number | null
  findingsCount: number | null
  newTransactions: number | null
  error: string | null
  note: string | null
}

const jobs = new Map<string, Job>()
const latestByInvestigation = new Map<string, string>()

const STREAM_LABEL: Record<StreamName, string> = { transactions: 'transactions', tokens: 'token transfers', internal: 'internal transactions' }
const PHASE_PERCENT: Partial<Record<AnalysisPhase, number>> = { overview: 3, processing: 78, rules: 85, flow: 92, saving: 96, done: 100 }

function emptyProgress(): AnalysisProgress {
  return { phase: 'queued', message: 'Queued', percent: 0, streams: {}, subject: null, cache: { hits: 0, misses: 0 } }
}

function toDto(j: Job): AnalysisJobDto {
  return {
    id: j.id,
    investigationId: j.investigationId,
    status: j.status,
    stage: j.stage,
    initialDone: j.initialDone,
    fresh: j.fresh,
    pagesInitial: j.pagesInitial,
    pagesDeep: j.pagesDeep,
    progress: { ...j.progress, streams: { ...j.progress.streams }, cache: { ...j.progress.cache } },
    startedAt: j.startedAt.toISOString(),
    firstResultsAt: j.firstResultsAt?.toISOString() ?? null,
    finishedAt: j.finishedAt?.toISOString() ?? null,
    runVersion: j.runVersion,
    findingsCount: j.findingsCount,
    newTransactions: j.newTransactions,
    error: j.error,
    note: j.note,
  }
}

/** Builds the callbacks a collection reports to, writing straight into the job's progress. */
function hooksFor(job: Job, prefix: string): NonNullable<AnalysisOptions['hooks']> {
  const p = job.progress
  const fetchingMessage = () => {
    const parts = (Object.keys(p.streams) as StreamName[]).map((k) => {
      const s = p.streams[k]
      return s ? (s.done ? `${STREAM_LABEL[k]} done` : `${STREAM_LABEL[k]} ${s.page}/${s.max}`) : ''
    })
    return `${prefix}Fetching page ${Math.max(...Object.values(p.streams).map((s) => s?.page ?? 0), 1)}/${Math.max(...Object.values(p.streams).map((s) => s?.max ?? 0), 1)}: ${parts.filter(Boolean).join(', ')}`
  }
  const fetchingPercent = () => {
    const list = Object.values(p.streams).filter((s): s is NonNullable<typeof s> => !!s)
    if (list.length === 0) return 5
    const done = list.reduce((a, s) => a + (s.done ? s.max : s.page - 1), 0)
    const total = list.reduce((a, s) => a + s.max, 0)
    return Math.round(5 + (done / Math.max(1, total)) * 70)
  }
  return {
    stats: p.cache,
    fresh: job.fresh && job.stage === 'initial',
    onSubject: (index, count, address) => {
      p.subject = { index, count, address }
      p.streams = {}
    },
    onPhase: (phase, message) => {
      p.phase = phase
      p.message = `${prefix}${message}`
      p.percent = PHASE_PERCENT[phase] ?? p.percent
    },
    onPage: (stream, page, max) => {
      p.phase = 'fetching'
      p.streams[stream] = { page, max, done: false }
      p.message = fetchingMessage()
      p.percent = fetchingPercent()
    },
    onStreamDone: (stream, pages) => {
      p.streams[stream] = { page: pages, max: p.streams[stream]?.max ?? pages, done: true }
      p.message = fetchingMessage()
      p.percent = fetchingPercent()
    },
  }
}

async function execute(job: Job): Promise<void> {
  const p = job.progress
  try {
    p.phase = 'overview'
    p.message = 'Looking up address overview'
    p.percent = 3
    const first = await runAnalysis(job.investigationId, job.ownerId, { maxPages: job.pagesInitial, hooks: hooksFor(job, '') })
    job.initialDone = true
    job.firstResultsAt = new Date()
    job.runVersion = first.run.version
    job.findingsCount = first.findings.length
    job.newTransactions = first.run.newTxCount

    // Deepen in the background: only when something was cut off and a larger page budget is configured.
    const deepPages = env.providerBackgroundMaxPages
    if (first.run.truncated && deepPages > job.pagesInitial) {
      job.stage = 'deepening'
      job.pagesDeep = deepPages
      p.streams = {}
      p.subject = null
      p.phase = 'deepening'
      p.message = `Loading older history in the background (up to ${deepPages} pages per source)`
      p.percent = 5
      try {
        const deep = await runAnalysis(job.investigationId, job.ownerId, { maxPages: deepPages, hooks: hooksFor(job, 'Deepening: ') })
        job.runVersion = deep.run.version
        job.findingsCount = deep.findings.length
        job.newTransactions = (job.newTransactions ?? 0) + deep.run.newTxCount
        job.note = deep.run.truncated
          ? `History loaded to ${deepPages} pages per source. Older activity may still exist; raise PROVIDER_BACKGROUND_MAX_PAGES to go further.`
          : 'Full history loaded.'
      } catch (e) {
        job.note = `Deeper history could not be loaded: ${e instanceof Error ? e.message : 'error'}. The first results above are unaffected.`
      }
    }
    job.stage = 'finished'
    job.status = 'DONE'
    p.phase = 'done'
    p.message = 'Analysis complete'
    p.percent = 100
  } catch (e) {
    job.status = 'FAILED'
    job.stage = 'finished'
    job.error = e instanceof HttpError || e instanceof Error ? e.message : 'Analysis failed'
    p.phase = 'failed'
    p.message = job.error
  } finally {
    job.finishedAt = new Date()
    if (jobs.size > 60) {
      for (const [id, j] of jobs) {
        if (j.finishedAt && jobs.size > 40) jobs.delete(id)
      }
    }
  }
}

export async function startAnalysisJob(userId: string, investigationId: string, opts: { fresh?: boolean } = {}): Promise<AnalysisJobDto> {
  const inv = await getOwned(userId, investigationId)
  assertHistoryAvailable(networkOf(inv))
  const existing = latestJob(inv.id)
  if (existing && existing.status === 'RUNNING') return toDto(existing)
  const job: Job = {
    id: randomUUID(),
    investigationId: inv.id,
    ownerId: userId,
    status: 'RUNNING',
    stage: 'initial',
    initialDone: false,
    fresh: opts.fresh === true,
    pagesInitial: env.providerMaxPages,
    pagesDeep: null,
    progress: emptyProgress(),
    startedAt: new Date(),
    firstResultsAt: null,
    finishedAt: null,
    runVersion: null,
    findingsCount: null,
    newTransactions: null,
    error: null,
    note: null,
  }
  jobs.set(job.id, job)
  latestByInvestigation.set(inv.id, job.id)
  void execute(job)
  return toDto(job)
}

function latestJob(investigationId: string): Job | null {
  const id = latestByInvestigation.get(investigationId)
  return id ? (jobs.get(id) ?? null) : null
}

export async function getLatestJob(userId: string, investigationId: string): Promise<AnalysisJobDto | null> {
  const inv = await getOwned(userId, investigationId)
  const j = latestJob(inv.id)
  return j ? toDto(j) : null
}
