import { canonicalize, sha256Hex, toCanonicalValue } from '../../shared/canonical'
import { NETWORKS, type NetworkId } from '../../shared/networks'
import type { EvidenceDetailDto, EvidenceDto } from '../../shared/types'
import { prisma } from '../db'
import { HttpError } from '../errors'
import { eq } from '../lib/address'
import { activeProvider } from '../providers/registry'
import { fetchRpcEvidence, rpcSource } from '../providers/rpc'
import { traceInternals } from '../providers/trace'
import type { InternalItem, ProviderTxDetail } from '../providers/types'
import type { EvidenceRecord } from '../generated/prisma/client'

export const EVIDENCE_SCHEMA = 'chainwitness.evidence.raw/v1'

type Check = { check: string; ok: boolean; detail: string }

export function toEvidenceDto(e: EvidenceRecord): EvidenceDto {
  return {
    id: e.id,
    evidenceId: e.evidenceId,
    network: e.network,
    txHash: e.txHash,
    blockNumber: e.blockNumber.toString(),
    blockHash: e.blockHash,
    blockTimestamp: e.blockTimestamp.toISOString(),
    sourceProvider: e.sourceProvider,
    rawReference: e.rawReference,
    sha256: e.sha256,
    verification: e.verification,
    integrityChecks: e.integrityChecks as Check[],
    collectedAt: e.collectedAt.toISOString(),
    supersedesId: e.supersedesId,
  }
}

export function toEvidenceDetail(e: EvidenceRecord): EvidenceDetailDto {
  return { ...toEvidenceDto(e), rawPayload: e.rawPayload }
}

/**
 * Collects raw evidence for one transaction: indexed provider view + JSON-RPC transaction, receipt and block header.
 * The payload is canonicalized and SHA-256 hashed. Existing evidence is never modified; a changed re-collection
 * becomes a new record that points at the one it supersedes.
 */
export async function collectEvidence(opts: { investigationId: string; network: NetworkId; txHash: string; userId: string }): Promise<{ record: EvidenceRecord; created: boolean }> {
  const { investigationId, network, txHash, userId } = opts
  const provider = activeProvider(network)
  const rpc = await fetchRpcEvidence(network, txHash as `0x${string}`)

  let detail: ProviderTxDetail | null = null
  let providerNote: string | null = null
  try {
    // With no indexed provider the JSON-RPC data below is the only source; do not store it twice.
    if (provider.id === 'json-rpc') throw new HttpError(200, `No indexed provider is configured for ${NETWORKS[network].name}; this evidence comes directly from JSON-RPC and has no independent cross-check`, 'RPC_ONLY')
    detail = await provider.getTransaction(network, txHash)
  } catch (e) {
    if (e instanceof HttpError && e.code === 'RPC_ONLY') {
      providerNote = e.message
    } else
    if (e instanceof HttpError && e.code === 'PROVIDER_NOT_FOUND') {
      providerNote = `${provider.name} has no record of this transaction`
    } else {
      providerNote = `${provider.name} unavailable: ${e instanceof Error ? e.message : 'error'}`
    }
  }

  // Internal transactions of this transaction: provider first, JSON-RPC trace as a fallback, otherwise an explicit "unavailable" note.
  let internal: { status: 'INCLUDED' | 'UNAVAILABLE'; source: string | null; reference: string | null; items: InternalItem[] | null; truncated: boolean; reason: string | null }
  try {
    if (!provider.supportsInternal || !provider.getTransactionInternals) throw new Error(`${provider.name} does not provide internal transactions`)
    const r = await provider.getTransactionInternals(network, txHash)
    internal = { status: 'INCLUDED', source: provider.id, reference: r.reference, items: r.items, truncated: r.truncated, reason: null }
  } catch (e) {
    const why = e instanceof Error ? e.message : 'error'
    try {
      const r = await traceInternals(network, txHash)
      internal = { status: 'INCLUDED', source: r.source, reference: null, items: r.items, truncated: false, reason: `Provider unavailable (${why}); recovered from a JSON-RPC trace.` }
    } catch (e2) {
      internal = { status: 'UNAVAILABLE', source: null, reference: null, items: null, truncated: false, reason: `${why}. ${e2 instanceof Error ? e2.message : 'Trace fallback failed.'}` }
    }
  }

  const checks: Check[] = []
  checks.push({ check: 'rpc.block-hash-present', ok: !!rpc.blockHash, detail: `Block ${rpc.blockHash}` })
  checks.push({ check: 'rpc.receipt-success', ok: rpc.receiptStatus === 'success', detail: `Receipt status: ${rpc.receiptStatus}` })
  if (detail) {
    checks.push({ check: 'provider.block-number-matches-rpc', ok: detail.blockNumber !== null && BigInt(detail.blockNumber) === rpc.blockNumber, detail: `provider ${detail.blockNumber ?? 'n/a'} vs rpc ${rpc.blockNumber.toString()}` })
    checks.push({ check: 'provider.sender-matches-rpc', ok: eq(detail.from, rpc.txFrom), detail: `provider ${detail.from ?? 'n/a'} vs rpc ${rpc.txFrom}` })
    if (rpc.txTo) checks.push({ check: 'provider.recipient-matches-rpc', ok: eq(detail.to, rpc.txTo), detail: `provider ${detail.to ?? 'n/a'} vs rpc ${rpc.txTo}` })
    if (detail.blockHash) checks.push({ check: 'provider.block-hash-matches-rpc', ok: eq(detail.blockHash, rpc.blockHash), detail: `provider ${detail.blockHash} vs rpc ${rpc.blockHash}` })
  } else {
    checks.push({ check: 'provider.cross-check', ok: false, detail: providerNote ?? 'No provider data' })
  }
  checks.push({
    check: 'internal.transactions',
    ok: internal.status === 'INCLUDED',
    detail: internal.status === 'INCLUDED' ? `${internal.items?.length ?? 0} internal call(s) preserved from ${internal.source}` : `Internal transactions not preserved: ${internal.reason}`,
  })
  // Only provider cross-check failures count as a mismatch; a failed on-chain transaction is still valid evidence.
  const crossChecks = checks.filter((c) => c.check.startsWith('provider.') && c.check !== 'provider.cross-check')
  const verification = !detail ? 'UNVERIFIED' : crossChecks.every((c) => c.ok) ? 'VERIFIED_VIA_RPC' : 'MISMATCH'

  const rawReference = [detail?.reference ?? null, `json-rpc:${NETWORKS[network].name} eth_getTransactionByHash,eth_getTransactionReceipt,eth_getBlockByHash`].filter(Boolean).join(' | ')
  const payload = {
    schema: EVIDENCE_SCHEMA,
    network,
    chainId: NETWORKS[network].chainId,
    txHash,
    provider: detail ? { id: provider.id, reference: detail.reference, response: detail.raw } : null,
    internalTransactions: internal,
    rpc: { endpointSource: rpcSource(network), transaction: rpc.transaction, receipt: rpc.receipt, blockHeader: rpc.blockHeader },
  }
  const rawPayload = canonicalize(toCanonicalValue(payload))
  const sha256 = await sha256Hex(rawPayload)

  const existing = await prisma.evidenceRecord.findMany({ where: { investigationId, txHash }, orderBy: { seq: 'desc' } })
  const same = existing.find((e) => e.sha256 === sha256)
  if (same) return { record: same, created: false }

  for (let attempt = 0; attempt < 4; attempt++) {
    const last = await prisma.evidenceRecord.findFirst({ where: { investigationId }, orderBy: { seq: 'desc' }, select: { seq: true } })
    const seq = (last?.seq ?? 0) + 1
    try {
      const record = await prisma.evidenceRecord.create({
        data: {
          investigationId,
          seq,
          evidenceId: `EV-${String(seq).padStart(4, '0')}`,
          network,
          txHash,
          blockNumber: rpc.blockNumber,
          blockHash: rpc.blockHash,
          blockTimestamp: rpc.blockTimestamp,
          sourceProvider: detail ? provider.id : provider.id === 'json-rpc' ? 'json-rpc' : `json-rpc (${provider.id}: ${providerNote ?? 'n/a'})`.slice(0, 200),
          rawReference,
          rawPayload,
          sha256,
          verification,
          integrityChecks: checks,
          collectedById: userId,
          supersedesId: existing[0]?.id ?? null,
        },
      })
      return { record, created: true }
    } catch (e) {
      const code = (e as { code?: string }).code
      if (code !== 'P2002') throw e
    }
  }
  throw new HttpError(409, 'Could not allocate an evidence ID. Please retry.', 'CONFLICT')
}
