import type { AddressOverviewDto, AnalysisPhase, AnalysisRunDto, FindingDto, InternalCollectionStatus, InvestigationDto, RunDiff, TransferDto } from '../../shared/types'
import { isNetworkId, NETWORKS, type NetworkId } from '../../shared/networks'
import { analyzeSubject, RULE_SET_VERSION, type FindingDraft } from '../analysis/anomaly'
import { presentFinding } from '../analysis/language'
import { toAnalysisTx, type AnalysisTx } from '../analysis/parsing'
import { computeCounterparties } from '../analysis/wallet'
import { prisma } from '../db'
import { env } from '../env'
import { HttpError } from '../errors'
import { isContractAddress } from '../providers/rpc'
import { activeProvider, resolveProvider } from '../providers/registry'
import { traceTransfers } from '../providers/trace'
import type { NormalizedTransfer, StreamName, TransferCollection } from '../providers/types'
import { eq } from '../lib/address'
import type { Prisma, Finding, AnalysisRun, Transaction } from '../generated/prisma/client'

const inFlight = new Set<string>()

export async function getOwned(userId: string, id: string) {
  const inv = await prisma.investigation.findFirst({ where: { id, ownerId: userId }, include: { subjects: { orderBy: { addedAt: 'asc' } } } })
  // Same response for "missing" and "not yours" so ids cannot be probed.
  if (!inv) throw new HttpError(404, 'Investigation not found', 'NOT_FOUND')
  return inv
}

export function networkOf(inv: { network: string }): NetworkId {
  if (!isNetworkId(inv.network)) throw new HttpError(400, 'Unsupported network', 'NETWORK_UNSUPPORTED')
  return inv.network
}

export async function toInvestigationDto(inv: Awaited<ReturnType<typeof getOwned>>): Promise<InvestigationDto> {
  const [transactions, evidence, notes, runs, latest] = await Promise.all([
    prisma.transaction.count({ where: { investigationId: inv.id } }),
    prisma.evidenceRecord.count({ where: { investigationId: inv.id } }),
    prisma.investigatorNote.count({ where: { investigationId: inv.id } }),
    prisma.analysisRun.count({ where: { investigationId: inv.id } }),
    prisma.analysisRun.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, include: { _count: { select: { findings: true } } } }),
  ])
  return {
    id: inv.id,
    title: inv.title,
    description: inv.description,
    network: inv.network,
    status: inv.status,
    seedTxHash: inv.seedTxHash,
    createdAt: inv.createdAt.toISOString(),
    updatedAt: inv.updatedAt.toISOString(),
    lastAnalyzedAt: inv.lastAnalyzedAt?.toISOString() ?? null,
    subjects: inv.subjects.map((s) => ({ id: s.id, address: s.address, label: s.label, role: s.role, addedAt: s.addedAt.toISOString() })),
    counts: { transactions, evidence, findings: latest?._count.findings ?? 0, notes, runs },
  }
}

export function toTransferDto(t: Transaction, evidenceHashes: Set<string>): TransferDto {
  return {
    key: t.key,
    hash: t.hash,
    kind: t.kind,
    logIndex: t.logIndex,
    blockNumber: t.blockNumber.toString(),
    timestamp: t.timestamp.toISOString(),
    from: t.from,
    to: t.to,
    value: t.value,
    tokenAddress: t.tokenAddress,
    tokenSymbol: t.tokenSymbol,
    tokenName: t.tokenName,
    tokenDecimals: t.tokenDecimals,
    tokenId: t.tokenId,
    success: t.success,
    feeWei: t.feeWei,
    method: t.method,
    sourceProvider: t.sourceProvider,
    collectedFor: t.collectedFor,
    hasEvidence: evidenceHashes.has(t.hash),
  }
}

export function toFindingDto(stored: Finding): FindingDto {
  const f = presentFinding(stored)
  return {
    id: f.id,
    ruleId: f.ruleId,
    ruleVersion: f.ruleVersion,
    title: f.title,
    description: f.description,
    priority: f.priority,
    subject: f.subject,
    txKeys: f.txKeys,
    txHashes: f.txHashes,
    trigger: f.trigger as Record<string, unknown>,
    fingerprint: f.fingerprint,
    createdAt: f.createdAt.toISOString(),
  }
}

const UNKNOWN_INTERNAL: InternalCollectionStatus = { status: 'UNAVAILABLE', source: null, count: 0, truncated: false, reason: 'This analysis ran before internal transaction support existed.' }

export function internalOf(r: { collection: unknown }): InternalCollectionStatus {
  const c = r.collection as { internal?: InternalCollectionStatus } | null
  return c?.internal ?? UNKNOWN_INTERNAL
}

export function toRunDto(r: AnalysisRun): AnalysisRunDto {
  return {
    id: r.id,
    version: r.version,
    ruleSetVersion: r.ruleSetVersion,
    providerId: r.providerId,
    startedAt: r.startedAt.toISOString(),
    txCount: r.txCount,
    newTxCount: r.newTxCount,
    truncated: r.truncated,
    overviews: r.overviews as unknown as AddressOverviewDto[],
    diff: r.diff as unknown as RunDiff,
    internal: internalOf(r),
    pagesLimit: pagesLimitOf(r),
    warnings: warningsOf(r),
  }
}

export async function loadAnalysisTxs(investigationId: string): Promise<AnalysisTx[]> {
  const rows = await prisma.transaction.findMany({ where: { investigationId }, orderBy: [{ timestamp: 'asc' }, { key: 'asc' }] })
  return rows.map((r) => toAnalysisTx({ ...r, kind: r.kind }))
}

export interface CollectResult {
  overview: AddressOverviewDto
  inserted: number
  fetched: number
  truncated: boolean
  skipped: number
  warnings: string[]
  internal: InternalCollectionStatus
}

const TRACE_FALLBACK_MAX_TXS = 12

function rowsOf(investigationId: string, network: NetworkId, address: string, providerId: string, list: NormalizedTransfer[]) {
  return list.map((t) => ({
    investigationId,
    key: t.key,
    hash: t.hash,
    kind: t.kind,
    logIndex: t.logIndex,
    network,
    blockNumber: BigInt(t.blockNumber),
    timestamp: new Date(t.timestamp),
    from: t.from,
    to: t.to,
    value: t.value,
    tokenAddress: t.tokenAddress,
    tokenSymbol: t.tokenSymbol,
    tokenName: t.tokenName,
    tokenDecimals: t.tokenDecimals,
    tokenId: t.tokenId,
    success: t.success,
    feeWei: t.feeWei,
    method: t.method,
    sourceProvider: providerId,
    collectedFor: address,
    raw: t.raw as Prisma.InputJsonValue,
  }))
}

/** Progress callbacks and options threaded through a collection. Every field is optional. */
export interface CollectHooks {
  fresh?: boolean
  stats?: { hits: number; misses: number }
  onPage?: (stream: StreamName, page: number, max: number) => void
  onStreamDone?: (stream: StreamName, pages: number) => void
  onPhase?: (phase: AnalysisPhase, message: string) => void
}

type ProviderInternal = { ok: true; col: TransferCollection } | { ok: false; reason: string }

async function fetchProviderInternal(opts: { network: NetworkId; address: string; maxPages: number; hooks?: CollectHooks }): Promise<ProviderInternal> {
  const provider = activeProvider(opts.network)
  if (!provider.supportsInternal || !provider.getInternalTransfers) return { ok: false, reason: `${provider.name} does not provide internal transactions` }
  try {
    const h = opts.hooks
    const col = await provider.getInternalTransfers(opts.network, opts.address, { maxPages: opts.maxPages, fresh: h?.fresh, stats: h?.stats, onPage: h?.onPage, onStreamDone: h?.onStreamDone })
    return { ok: true, col }
  } catch (e) {
    return { ok: false, reason: `${provider.name} internal transactions failed: ${e instanceof Error ? e.message : 'error'}` }
  }
}

/**
 * Stores ETH moved by contract execution. Uses the provider result when it succeeded, otherwise falls back to
 * JSON-RPC tracing of recent contract interactions. Never throws: top-level collection is unaffected by a failure here.
 */
async function finishInternal(opts: { investigationId: string; network: NetworkId; address: string; maxPages: number; result: ProviderInternal }): Promise<{ status: InternalCollectionStatus; inserted: number }> {
  const { investigationId, network, address, maxPages, result } = opts
  const provider = activeProvider(network)
  if (result.ok) {
    const col = result.col
    const res = await prisma.transaction.createMany({ skipDuplicates: true, data: rowsOf(investigationId, network, address, provider.id, col.transfers) })
    return {
      inserted: res.count,
      status: {
        status: col.truncated ? 'PARTIAL' : 'INCLUDED',
        source: provider.id,
        count: col.transfers.length,
        truncated: col.truncated,
        reason: col.truncated ? `More internal transactions exist than the ${maxPages}-page limit allowed.` : null,
      },
    }
  }
  const reason = result.reason

  // Fallback: trace recent contract interactions over JSON-RPC (RPC cannot list an address's internal transactions).
  const candidates = await prisma.transaction.findMany({
    where: { investigationId, collectedFor: address, kind: 'NATIVE', success: true, OR: [{ method: { not: null } }, { value: '0' }] },
    orderBy: { timestamp: 'desc' },
    select: { hash: true },
    take: TRACE_FALLBACK_MAX_TXS * 3,
  })
  const hashes = Array.from(new Set(candidates.map((c) => c.hash))).slice(0, TRACE_FALLBACK_MAX_TXS)
  if (hashes.length === 0) return { inserted: 0, status: { status: 'UNAVAILABLE', source: null, count: 0, truncated: false, reason: `${reason}. No contract interactions were available to trace over JSON-RPC.` } }
  const found: NormalizedTransfer[] = []
  let source: string | null = null
  let traceError: string | null = null
  // Trace a few transactions at a time; RPC latency dominates.
  for (let i = 0; i < hashes.length && !traceError; i += 4) {
    const batch = await Promise.allSettled(hashes.slice(i, i + 4).map((h) => traceTransfers(network, h)))
    for (const r of batch) {
      if (r.status === 'fulfilled') {
        source = r.value.source
        found.push(...r.value.transfers.filter((x) => eq(x.from, address) || eq(x.to, address)))
      } else if (found.length === 0 && source === null) {
        traceError = r.reason instanceof Error ? r.reason.message : 'error'
      }
    }
  }
  if (traceError && source === null) return { inserted: 0, status: { status: 'UNAVAILABLE', source: null, count: 0, truncated: false, reason: `${reason}. RPC trace fallback unavailable: ${traceError}` } }
  const res = await prisma.transaction.createMany({ skipDuplicates: true, data: rowsOf(investigationId, network, address, source ?? 'rpc-trace', found) })
  return {
    inserted: res.count,
    status: { status: 'PARTIAL', source, count: found.length, truncated: true, reason: `${reason}. Fell back to JSON-RPC tracing of the ${hashes.length} most recent contract interactions; internal transfers in other transactions are not included.` },
  }
}

/**
 * Fetches indexed history for one address and stores new transfers. Existing rows are never overwritten.
 * The overview, top-level/token history and internal transactions load concurrently.
 */
export async function collectSubject(opts: { investigationId: string; network: NetworkId; address: string; maxPages: number; hooks?: CollectHooks }): Promise<CollectResult> {
  const { investigationId, network, address, maxPages, hooks } = opts
  const provider = activeProvider(network)
  const common = { fresh: hooks?.fresh, stats: hooks?.stats, onPage: hooks?.onPage, onStreamDone: hooks?.onStreamDone }
  const [ov, col, internalResult] = await Promise.all([
    provider.getAddressOverview(network, address, { fresh: hooks?.fresh, stats: hooks?.stats }),
    provider.getAddressTransfers(network, address, { maxPages, ...common }),
    fetchProviderInternal({ network, address, maxPages, hooks }),
  ])
  const isContract = ov.isContract ?? (await isContractAddress(network, address as `0x${string}`)) ?? false
  hooks?.onPhase?.('processing', `Storing ${col.transfers.length} transfers`)
  const res = await prisma.transaction.createMany({ skipDuplicates: true, data: rowsOf(investigationId, network, address, provider.id, col.transfers) })
  const internal = await finishInternal({ investigationId, network, address, maxPages, result: internalResult })
  return { overview: { ...ov, isContract }, inserted: res.count + internal.inserted, fetched: col.transfers.length + internal.status.count, truncated: col.truncated, skipped: col.skipped, warnings: [...(col.warnings ?? []), ...(internalResult.ok ? (internalResult.col.warnings ?? []) : [])], internal: internal.status }
}

export interface AnalysisOptions {
  /** Pages per stream for primary subjects (related subjects use at most 2). */
  maxPages?: number
  hooks?: CollectHooks & { onSubject?: (index: number, count: number, address: string) => void }
}

export function warningsOf(r: { collection: unknown }): string[] {
  const c = r.collection as { warnings?: string[] } | null
  return Array.isArray(c?.warnings) ? c.warnings : []
}

export function pagesLimitOf(r: { collection: unknown }): number | null {
  const c = r.collection as { pagesLimit?: number } | null
  return typeof c?.pagesLimit === 'number' ? c.pagesLimit : null
}

/** Address history needs an indexer. Fails fast, with an actionable message, instead of producing an empty analysis. */
export function assertHistoryAvailable(network: NetworkId): void {
  const r = resolveProvider(network)
  if (!r.provider.supportsAddressHistory) {
    throw new HttpError(422, r.note ?? `Address history is unavailable on ${NETWORKS[network].name}.`, 'HISTORY_UNAVAILABLE')
  }
}

export async function runAnalysis(investigationId: string, userId: string, options: AnalysisOptions = {}): Promise<{ run: AnalysisRun; findings: Finding[] }> {
  const maxPages = options.maxPages ?? env.providerMaxPages
  const hooks = options.hooks
  const inv = await getOwned(userId, investigationId)
  const network = networkOf(inv)
  if (inFlight.has(inv.id)) throw new HttpError(409, 'An analysis is already running for this investigation.', 'ANALYSIS_RUNNING')
  inFlight.add(inv.id)
  try {
    const provider = activeProvider(network)
    assertHistoryAvailable(network)
    const overviews: AddressOverviewDto[] = []
    let inserted = 0
    let truncated = false
    const internals: InternalCollectionStatus[] = []
    const warnings: string[] = []
    for (const [i, s] of inv.subjects.entries()) {
      hooks?.onSubject?.(i, inv.subjects.length, s.address)
      hooks?.onPhase?.('fetching', `Fetching history for ${s.address}`)
      const r = await collectSubject({
        investigationId: inv.id,
        network,
        address: s.address,
        maxPages: s.role === 'PRIMARY' ? maxPages : Math.min(2, maxPages),
        hooks,
      })
      overviews.push(r.overview)
      internals.push(r.internal)
      warnings.push(...r.warnings.map((w) => `${s.address}: ${w}`))
      inserted += r.inserted
      truncated = truncated || r.truncated
    }

    hooks?.onPhase?.('processing', 'Processing transactions')
    const txs = await loadAnalysisTxs(inv.id)
    const internalRows = txs.filter((t) => t.kind === 'INTERNAL').length
    const subjects = inv.subjects.map((s) => s.address)
    hooks?.onPhase?.('rules', `Applying analysis rules to ${txs.length} transfers`)
    const drafts: FindingDraft[] = subjects.flatMap((s) => analyzeSubject(s, txs))

    hooks?.onPhase?.('flow', 'Building counterparties and fund flow')
    const cps = computeCounterparties(subjects, txs)
    await prisma.$transaction([
      prisma.counterparty.deleteMany({ where: { investigationId: inv.id } }),
      prisma.counterparty.createMany({
        data: cps.map((c) => ({
          investigationId: inv.id,
          address: c.address,
          firstSeenAt: c.firstSeenAt,
          lastSeenAt: c.lastSeenAt,
          txCount: c.txCount,
          sentCount: c.sentCount,
          receivedCount: c.receivedCount,
          nativeInWei: c.nativeInWei.toString(),
          nativeOutWei: c.nativeOutWei.toString(),
        })),
      }),
    ])

    hooks?.onPhase?.('saving', 'Saving analysis')
    const prev = await prisma.analysisRun.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, include: { findings: true } })
    const prevByFp = new Map((prev?.findings ?? []).map((f) => [f.fingerprint, f.title]))
    const curByFp = new Map(drafts.map((d) => [d.fingerprint, d.title]))
    const diff: RunDiff = {
      previousVersion: prev?.version ?? null,
      newTransactions: inserted,
      newFindings: drafts.filter((d) => !prevByFp.has(d.fingerprint)).map((d) => ({ fingerprint: d.fingerprint, title: d.title })),
      resolvedFindings: (prev?.findings ?? []).filter((f) => !curByFp.has(f.fingerprint)).map((f) => ({ fingerprint: f.fingerprint, title: f.title })),
      unchangedFindings: drafts.filter((d) => prevByFp.has(d.fingerprint)).length,
    }

    const run = await prisma.analysisRun.create({
      data: {
        investigationId: inv.id,
        version: (prev?.version ?? 0) + 1,
        ruleSetVersion: RULE_SET_VERSION,
        providerId: provider.id,
        txCount: txs.length,
        newTxCount: inserted,
        truncated,
        overviews: overviews as unknown as Prisma.InputJsonValue,
        diff: diff as unknown as Prisma.InputJsonValue,
        collection: { internal: aggregateInternal(internals, internalRows), pagesLimit: maxPages, warnings } as unknown as Prisma.InputJsonValue,
        findings: {
          create: drafts.map((d) => ({
            ruleId: d.ruleId,
            ruleVersion: d.ruleVersion,
            title: d.title,
            description: d.description,
            priority: d.priority,
            subject: d.subject,
            txKeys: d.txKeys,
            txHashes: d.txHashes,
            trigger: d.trigger as Prisma.InputJsonValue,
            fingerprint: d.fingerprint,
          })),
        },
      },
      include: { findings: true },
    })
    await prisma.investigation.update({ where: { id: inv.id }, data: { lastAnalyzedAt: new Date() } })
    return { run, findings: run.findings }
  } finally {
    inFlight.delete(inv.id)
  }
}

export function aggregateInternal(list: InternalCollectionStatus[], storedCount: number): InternalCollectionStatus {
  const sources = Array.from(new Set(list.map((l) => l.source).filter((x): x is string => !!x)))
  const reasons = Array.from(new Set(list.map((l) => l.reason).filter((x): x is string => !!x)))
  const anyUnavailable = list.some((l) => l.status === 'UNAVAILABLE')
  const allUnavailable = list.length > 0 && list.every((l) => l.status === 'UNAVAILABLE')
  const anyPartial = list.some((l) => l.status === 'PARTIAL')
  const status: InternalCollectionStatus['status'] = allUnavailable ? 'UNAVAILABLE' : anyUnavailable || anyPartial ? 'PARTIAL' : 'INCLUDED'
  return { status, source: sources.length ? sources.join(', ') : null, count: storedCount, truncated: list.some((l) => l.truncated), reason: reasons.length ? reasons.join(' ') : null }
}
