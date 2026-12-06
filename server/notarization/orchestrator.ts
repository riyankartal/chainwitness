import { sha256Hex } from '../../shared/canonical'
import type { NotarizationDto, NotarizationVerifyResult } from '../../shared/types'
import { buildAddressExplorerUrl } from '../../src/onchain-facts'
import { isSuccessfulTransactionState, isTerminalTransactionState } from '../../src/onchain-wait'
import { prisma } from '../db'
import { NOTARY_CHAIN_ID } from '../env'
import { HttpError } from '../errors'
import { verifyManifest } from '../evidence/manifest'
import type { Prisma } from '../generated/prisma/client'
import { notarization } from './service'

type Row = Prisma.NotarizationRecordGetPayload<{ include: { manifest: { select: { version: true } } } }>
type Details = { circleTransactionId?: string; circleState?: string | null; error?: string | null; caseId?: string; notaryTxHash?: string | null }

const inFlight = new Set<string>()
const NETWORK_LABEL = 'ARC-TESTNET'

export function toNotarizationDto(r: Row): NotarizationDto {
  const d = r.details as Details
  return {
    id: r.id,
    manifestId: r.manifestId,
    manifestVersion: r.manifest.version,
    manifestSha256: r.manifestSha256,
    status: r.status,
    network: r.network,
    contractAddress: r.contractAddress,
    txHash: r.txHash,
    blockNumber: r.blockNumber?.toString() ?? null,
    submittedAt: r.submittedAt.toISOString(),
    // Only a record that passed onchain confirmation carries verifiedAt.
    verifiedAt: r.status === 'CONFIRMED' ? (r.verifiedAt?.toISOString() ?? null) : null,
    explorerTxUrl: r.txHash && r.status === 'CONFIRMED' ? notarization.explorerTxUrl(r.txHash) : null,
    circleState: d.circleState ?? null,
    error: d.error ?? null,
  }
}

const include = { manifest: { select: { version: true } } } as const

async function loadManifest(investigationId: string, manifestId: string) {
  const m = await prisma.evidenceManifest.findFirst({ where: { id: manifestId, investigationId } })
  if (!m) throw new HttpError(404, 'Manifest not found', 'NOT_FOUND')
  return m
}

/** Submits the manifest hash to the contract. Idempotent: an in-flight or confirmed record is returned instead. */
export async function startNotarization(investigationId: string, manifestId: string): Promise<NotarizationDto> {
  if (!notarization.enabled) throw new HttpError(503, notarization.info().message, 'NOTARIZATION_NOT_CONFIGURED')
  const manifest = await loadManifest(investigationId, manifestId)
  if (inFlight.has(manifest.id)) throw new HttpError(409, 'A notarization for this manifest is already being submitted.', 'IN_PROGRESS')
  inFlight.add(manifest.id)
  try {
    const existing = await prisma.notarizationRecord.findFirst({ where: { manifestId: manifest.id, status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { submittedAt: 'desc' }, include })
    if (existing) return toNotarizationDto(existing.status === 'PENDING' ? await refreshRecord(existing.id) : existing)

    // Never notarize a manifest whose stored bytes no longer hash to its recorded value.
    const integrity = await verifyManifest(investigationId, manifest.id)
    if (!integrity.manifestIntact) throw new HttpError(409, 'The manifest failed its integrity check, so it will not be notarized.', 'MANIFEST_MODIFIED')

    const onchain = await notarization.readRecord(manifest.sha256)
    if (onchain.exists) {
      throw new HttpError(409, 'This manifest hash is already recorded onchain by another submission, so it cannot be notarized again from ChainWitness.', 'ALREADY_NOTARIZED_ONCHAIN', { submitter: onchain.submitter, timestamp: onchain.timestamp?.toString() })
    }

    const caseId = investigationId
    const { circleTransactionId } = await notarization.submit({ manifestSha256: manifest.sha256, caseId })
    const info = notarization.info()
    const row = await prisma.notarizationRecord.create({
      data: {
        manifestId: manifest.id,
        manifestSha256: manifest.sha256,
        network: NETWORK_LABEL,
        contractAddress: info.contractAddress,
        status: 'PENDING',
        details: { circleTransactionId, circleState: 'INITIATED', caseId } satisfies Details,
      },
      include,
    })
    return toNotarizationDto(row)
  } finally {
    inFlight.delete(manifest.id)
  }
}

/** Advances a PENDING record. It becomes CONFIRMED only after the receipt, event and contract record are verified. */
export async function refreshRecord(recordId: string): Promise<Row> {
  const r = await prisma.notarizationRecord.findUniqueOrThrow({ where: { id: recordId }, include })
  if (r.status !== 'PENDING') return r
  const d = r.details as Details
  if (!d.circleTransactionId) return r

  const fail = async (error: string, extra: Partial<Details> = {}) => {
    await prisma.notarizationRecord.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'FAILED', details: { ...d, ...extra, error } satisfies Details } })
    return prisma.notarizationRecord.findUniqueOrThrow({ where: { id: r.id }, include })
  }
  const keep = async (extra: Partial<Details>) => {
    await prisma.notarizationRecord.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { details: { ...d, ...extra } satisfies Details } })
    return prisma.notarizationRecord.findUniqueOrThrow({ where: { id: r.id }, include })
  }

  const tx = await notarization.circleStatus(d.circleTransactionId)
  if (!isTerminalTransactionState(tx.state)) return keep({ circleState: tx.state ?? null })
  if (!isSuccessfulTransactionState(tx.state)) return fail(`Transaction ended in state ${tx.state}${tx.errorReason ? ` (${tx.errorReason})` : ''}.`, { circleState: tx.state })
  if (!tx.txHash) return keep({ circleState: tx.state ?? null })

  const res = await notarization.confirmOnchain(tx.txHash, r.manifestSha256)
  if (!res.confirmed) {
    // Keep waiting for transient RPC lag, but only for a bounded time; never promote to CONFIRMED on a failed check.
    const tooOld = Date.now() - r.submittedAt.getTime() > 10 * 60_000
    if (!res.retryable || tooOld) return fail(res.reason, { circleState: tx.state ?? null, notaryTxHash: tx.txHash })
    await prisma.notarizationRecord.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { txHash: tx.txHash, details: { ...d, circleState: tx.state ?? null, error: res.reason } satisfies Details } })
    return prisma.notarizationRecord.findUniqueOrThrow({ where: { id: r.id }, include })
  }
  await prisma.notarizationRecord.updateMany({
    where: { id: r.id, status: 'PENDING' },
    data: { status: 'CONFIRMED', txHash: tx.txHash, blockNumber: res.blockNumber, verifiedAt: new Date(), details: { ...d, circleState: tx.state ?? null, error: null } satisfies Details },
  })
  return prisma.notarizationRecord.findUniqueOrThrow({ where: { id: r.id }, include })
}

export async function getRecord(investigationId: string, recordId: string): Promise<NotarizationDto> {
  const r = await prisma.notarizationRecord.findFirst({ where: { id: recordId, manifest: { investigationId } }, include })
  if (!r) throw new HttpError(404, 'Notarization record not found', 'NOT_FOUND')
  return toNotarizationDto(r.status === 'PENDING' ? await refreshRecord(r.id) : r)
}

export async function listRecords(investigationId: string): Promise<NotarizationDto[]> {
  const rows = await prisma.notarizationRecord.findMany({ where: { manifest: { investigationId } }, orderBy: { submittedAt: 'desc' }, include })
  const out: NotarizationDto[] = []
  for (const r of rows) out.push(toNotarizationDto(r.status === 'PENDING' && notarization.enabled ? await refreshRecord(r.id).catch(() => r) : r))
  return out
}

/** Re-reads the contract and checks it against the manifest recomputed from stored bytes. */
export async function verifyOnchain(investigationId: string, manifestId: string): Promise<NotarizationVerifyResult> {
  if (!notarization.enabled) throw new HttpError(503, notarization.info().message, 'NOTARIZATION_NOT_CONFIGURED')
  const manifest = await loadManifest(investigationId, manifestId)
  const integrity = await verifyManifest(investigationId, manifest.id)
  const recomputed = await sha256Hex(manifest.canonicalJson)
  const rec = await notarization.readRecord(recomputed)
  const local = await prisma.notarizationRecord.findFirst({ where: { manifestId: manifest.id, status: 'CONFIRMED' }, orderBy: { submittedAt: 'desc' } })
  const info = notarization.info()
  const submittedByNotary = rec.exists ? rec.submitter?.toLowerCase() === info.notaryAddress?.toLowerCase() : null
  const caseOk = rec.exists ? rec.caseId === investigationId : null
  const matchesLocalRecord = local ? rec.exists && caseOk === true && submittedByNotary === true : null
  const conclusion: NotarizationVerifyResult['conclusion'] = !integrity.manifestIntact
    ? 'MANIFEST_MODIFIED'
    : !rec.exists
      ? 'NOT_FOUND_ONCHAIN'
      : submittedByNotary && caseOk
        ? 'VERIFIED'
        : 'MISMATCH'
  return {
    manifestId: manifest.id,
    manifestSha256: recomputed,
    manifestIntact: integrity.manifestIntact,
    onchain: { exists: rec.exists, submitter: rec.submitter, timestamp: rec.timestamp ? new Date(Number(rec.timestamp) * 1000).toISOString() : null, caseId: rec.caseId },
    matchesLocalRecord,
    submittedByNotary,
    explorerContractUrl: info.contractAddress ? buildAddressExplorerUrl(NOTARY_CHAIN_ID, info.contractAddress) : null,
    verifiedAt: new Date().toISOString(),
    conclusion,
  }
}
