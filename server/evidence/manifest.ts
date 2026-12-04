import { canonicalize, sha256Hex, toCanonicalValue, type CanonicalValue } from '../../shared/canonical'
import type { VerificationResult } from '../../shared/types'
import { prisma } from '../db'
import { RULES, RULE_SET_VERSION } from '../analysis/anomaly'
import { HttpError } from '../errors'
import { internalOf } from '../services/investigations'

export const MANIFEST_SCHEMA = 'chainwitness.manifest/v1'

/** Builds the deterministic manifest body (no wall-clock "generated at" field, so identical state hashes identically). */
export async function buildManifestCore(investigationId: string): Promise<{ core: Record<string, CanonicalValue>; counts: { evidence: number; findings: number; notes: number } }> {
  const inv = await prisma.investigation.findUnique({
    where: { id: investigationId },
    include: {
      subjects: true,
      evidence: { orderBy: { seq: 'asc' } },
      notes: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
      runs: { orderBy: { version: 'desc' }, take: 1, include: { findings: true } },
    },
  })
  if (!inv) throw new HttpError(404, 'Investigation not found', 'NOT_FOUND')
  const run = inv.runs[0] ?? null
  const findings = (run?.findings ?? []).map((f) => ({
    fingerprint: f.fingerprint,
    ruleId: f.ruleId,
    ruleVersion: f.ruleVersion,
    subject: f.subject,
    txHashes: [...f.txHashes].sort(),
  }))
  findings.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint))
  // Internal transfers are committed to the manifest by count and a digest over their identity and value.
  const internalRows = await prisma.transaction.findMany({ where: { investigationId, kind: 'INTERNAL' }, orderBy: { key: 'asc' }, select: { key: true, from: true, to: true, value: true, success: true } })
  const internalDigest = await sha256Hex(canonicalize(toCanonicalValue(internalRows)))
  const internalStatus = run ? internalOf(run) : null
  const noteEntries = await Promise.all(
    inv.notes.map(async (n) => ({ id: n.id, bodySha256: await sha256Hex(n.body), txHash: n.txHash, createdAt: n.createdAt.toISOString() })),
  )
  const core: Record<string, CanonicalValue> = {
    schema: MANIFEST_SCHEMA,
    investigation: { id: inv.id, title: inv.title, network: inv.network, createdAt: inv.createdAt.toISOString() },
    subjects: toCanonicalValue(
      inv.subjects
        .map((s) => ({ address: s.address, role: s.role, label: s.label }))
        .sort((a, b) => a.address.localeCompare(b.address)),
    ),
    analysis: run
      ? { runVersion: run.version, ruleSetVersion: run.ruleSetVersion, providerId: run.providerId, rules: RULES.map((r) => ({ id: r.id, version: r.version })) }
      : { runVersion: null, ruleSetVersion: RULE_SET_VERSION, providerId: null, rules: [] },
    evidence: inv.evidence.map((e) => ({
      evidenceId: e.evidenceId,
      network: e.network,
      txHash: e.txHash,
      blockNumber: e.blockNumber.toString(),
      blockHash: e.blockHash,
      blockTimestamp: e.blockTimestamp.toISOString(),
      sourceProvider: e.sourceProvider,
      rawReference: e.rawReference,
      sha256: e.sha256,
      collectedAt: e.collectedAt.toISOString(),
      supersedes: e.supersedesId,
    })),
    findings: toCanonicalValue(findings),
    collection: toCanonicalValue({
      internalTransactions: internalStatus
        ? { status: internalStatus.status, source: internalStatus.source, truncated: internalStatus.truncated, reason: internalStatus.reason, storedCount: internalRows.length, digestSha256: internalDigest }
        : { status: 'NOT_COLLECTED', storedCount: internalRows.length, digestSha256: internalDigest },
    }),
    notes: noteEntries,
  }
  return { core, counts: { evidence: inv.evidence.length, findings: findings.length, notes: inv.notes.length } }
}

function withoutPrevious(obj: Record<string, unknown>): string {
  const { previousManifestSha256: _p, ...rest } = obj
  return canonicalize(toCanonicalValue(rest))
}

export interface ManifestSnapshot {
  id: string
  version: number
  sha256: string
  created: boolean
}

/** Returns the latest manifest if the investigation state is unchanged, otherwise creates a new immutable version. */
export async function ensureManifest(investigationId: string, userId: string): Promise<ManifestSnapshot> {
  const { core, counts } = await buildManifestCore(investigationId)
  const latest = await prisma.evidenceManifest.findFirst({ where: { investigationId }, orderBy: { version: 'desc' } })
  if (latest) {
    const prev = JSON.parse(latest.canonicalJson) as Record<string, unknown>
    if (withoutPrevious(prev) === canonicalize(core)) return { id: latest.id, version: latest.version, sha256: latest.sha256, created: false }
  }
  const full: Record<string, CanonicalValue> = { ...core, previousManifestSha256: latest?.sha256 ?? null }
  const canonicalJson = canonicalize(full)
  const sha = await sha256Hex(canonicalJson)

  let changeSummary: Record<string, string | number | boolean | string[]> = { initial: true }
  if (latest) {
    const prev = JSON.parse(latest.canonicalJson) as { evidence?: { evidenceId: string; sha256: string }[]; findings?: { fingerprint: string }[]; notes?: { id: string }[] }
    const prevEv = new Set((prev.evidence ?? []).map((e) => e.evidenceId))
    const prevFindings = new Set((prev.findings ?? []).map((f) => f.fingerprint))
    const prevNotes = new Set((prev.notes ?? []).map((n) => n.id))
    const curEv = core.evidence as { evidenceId: string }[]
    const curF = core.findings as { fingerprint: string }[]
    const curN = core.notes as { id: string }[]
    changeSummary = {
      previousVersion: latest.version,
      evidenceAdded: curEv.filter((e) => !prevEv.has(e.evidenceId)).map((e) => e.evidenceId),
      findingsAdded: curF.filter((f) => !prevFindings.has(f.fingerprint)).length,
      findingsRemoved: Array.from(prevFindings).filter((f) => !curF.some((c) => c.fingerprint === f)).length,
      notesAdded: curN.filter((n) => !prevNotes.has(n.id)).length,
    }
  }
  const version = (latest?.version ?? 0) + 1
  const row = await prisma.evidenceManifest.create({
    data: {
      investigationId,
      version,
      canonicalJson,
      sha256: sha,
      evidenceCount: counts.evidence,
      findingCount: counts.findings,
      noteCount: counts.notes,
      previousId: latest?.id ?? null,
      changeSummary: changeSummary,
      createdById: userId,
    },
  })
  return { id: row.id, version: row.version, sha256: row.sha256, created: true }
}

/** Recomputes every hash from stored bytes and compares with what the manifest recorded. */
export async function verifyManifest(investigationId: string, manifestId: string): Promise<VerificationResult> {
  const m = await prisma.evidenceManifest.findFirst({ where: { id: manifestId, investigationId } })
  if (!m) throw new HttpError(404, 'Manifest not found', 'NOT_FOUND')
  const recomputed = await sha256Hex(m.canonicalJson)
  let canonicalStable = false
  let listed: { evidenceId: string; sha256: string }[] = []
  try {
    const parsed = JSON.parse(m.canonicalJson) as { evidence?: { evidenceId: string; sha256: string }[] }
    canonicalStable = canonicalize(toCanonicalValue(parsed)) === m.canonicalJson
    listed = parsed.evidence ?? []
  } catch {
    canonicalStable = false
  }
  const records = await prisma.evidenceRecord.findMany({ where: { investigationId } })
  const byEvidenceId = new Map(records.map((r) => [r.evidenceId, r]))
  const evidence: VerificationResult['evidence'] = []
  for (const l of listed) {
    const rec = byEvidenceId.get(l.evidenceId)
    if (!rec) {
      evidence.push({ evidenceId: l.evidenceId, expected: l.sha256, recomputed: null, ok: false, reason: 'Evidence record is missing' })
      continue
    }
    const re = await sha256Hex(rec.rawPayload)
    const ok = re === l.sha256 && rec.sha256 === l.sha256
    evidence.push({ evidenceId: l.evidenceId, expected: l.sha256, recomputed: re, ok, reason: ok ? undefined : 'Stored raw payload no longer hashes to the recorded value' })
  }
  const listedIds = new Set(listed.map((l) => l.evidenceId))
  const addedSince = records.filter((r) => !listedIds.has(r.evidenceId)).map((r) => r.evidenceId)
  const manifestIntact = recomputed === m.sha256 && canonicalStable
  return {
    manifestId: m.id,
    version: m.version,
    storedSha256: m.sha256,
    recomputedSha256: recomputed,
    manifestIntact,
    evidence,
    addedSince,
    allOk: manifestIntact && evidence.every((e) => e.ok),
    verifiedAt: new Date().toISOString(),
  }
}
