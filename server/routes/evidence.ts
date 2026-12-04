import { z } from 'zod'
import type { ManifestDto, ReportVersionDto } from '../../shared/types'
import { prisma } from '../db'
import { HttpError } from '../errors'
import { collectEvidence, toEvidenceDetail, toEvidenceDto } from '../evidence/service'
import { ensureManifest, verifyManifest } from '../evidence/manifest'
import { readJson, route } from '../http'
import { parseTxHash } from '../lib/address'
import { getRecord, listRecords, startNotarization, verifyOnchain } from '../notarization/orchestrator'
import { notarization } from '../notarization/service'
import { generateReport, loadReportExport } from '../reports/builder'
import { getOwned, networkOf } from '../services/investigations'

const evidenceSchema = z.object({
  txHash: z.string().trim().transform((v, ctx) => {
    const h = parseTxHash(v)
    if (!h) {
      ctx.addIssue({ code: 'custom', message: 'Not a valid transaction hash' })
      return z.NEVER
    }
    return h
  }),
})

route('GET', '/api/investigations/:id/evidence', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const rows = await prisma.evidenceRecord.findMany({ where: { investigationId: inv.id }, orderBy: { seq: 'desc' } })
  return { evidence: rows.map(toEvidenceDto) }
})

route('POST', '/api/investigations/:id/evidence', { bucket: 'heavy' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const body = await readJson(ctx.req, evidenceSchema)
  const { record, created } = await collectEvidence({ investigationId: inv.id, network: networkOf(inv), txHash: body.txHash, userId: ctx.user.id })
  return { evidence: toEvidenceDto(record), created }
})

route('GET', '/api/investigations/:id/evidence/:evidenceId', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const row = await prisma.evidenceRecord.findFirst({ where: { investigationId: inv.id, evidenceId: ctx.params.evidenceId }, orderBy: { seq: 'desc' } })
  if (!row) throw new HttpError(404, 'Evidence not found', 'NOT_FOUND')
  return { evidence: toEvidenceDetail(row) }
})

// ---- manifests ----
const manifestDto = (m: { id: string; version: number; sha256: string; evidenceCount: number; findingCount: number; noteCount: number; previousId: string | null; changeSummary: unknown; createdAt: Date }): ManifestDto => ({
  id: m.id,
  version: m.version,
  sha256: m.sha256,
  evidenceCount: m.evidenceCount,
  findingCount: m.findingCount,
  noteCount: m.noteCount,
  previousId: m.previousId,
  changeSummary: m.changeSummary as Record<string, unknown>,
  createdAt: m.createdAt.toISOString(),
})

route('GET', '/api/investigations/:id/manifests', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const rows = await prisma.evidenceManifest.findMany({ where: { investigationId: inv.id }, orderBy: { version: 'desc' } })
  return { manifests: rows.map(manifestDto) }
})

route('POST', '/api/investigations/:id/manifests', { bucket: 'write' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const snap = await ensureManifest(inv.id, ctx.user.id)
  const row = await prisma.evidenceManifest.findUniqueOrThrow({ where: { id: snap.id } })
  return { manifest: manifestDto(row), created: snap.created, canonicalJson: row.canonicalJson }
})

route('GET', '/api/investigations/:id/manifests/:mid', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const row = await prisma.evidenceManifest.findFirst({ where: { id: ctx.params.mid, investigationId: inv.id } })
  if (!row) throw new HttpError(404, 'Manifest not found', 'NOT_FOUND')
  return { manifest: manifestDto(row), canonicalJson: row.canonicalJson }
})

route('POST', '/api/investigations/:id/manifests/:mid/verify', { bucket: 'write' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  return { result: await verifyManifest(inv.id, ctx.params.mid) }
})

// ---- notarization (Arc Testnet, ChainWitnessNotary contract) ----
route('GET', '/api/investigations/:id/notarizations', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id as string)
  return { info: notarization.info(), records: await listRecords(inv.id) }
})

route('POST', '/api/investigations/:id/manifests/:mid/notarize', { bucket: 'heavy' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id as string)
  return { notarization: await startNotarization(inv.id, ctx.params.mid as string) }
})

route('GET', '/api/investigations/:id/notarizations/:nid', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id as string)
  return { notarization: await getRecord(inv.id, ctx.params.nid as string) }
})

route('POST', '/api/investigations/:id/manifests/:mid/notarization/verify', { bucket: 'write' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id as string)
  return { result: await verifyOnchain(inv.id, ctx.params.mid as string) }
})

// ---- reports ----
const reportDto = (r: { id: string; version: number; manifestId: string; sha256: string; createdAt: Date; manifest: { sha256: string; version: number } }): ReportVersionDto => ({
  id: r.id,
  version: r.version,
  manifestId: r.manifestId,
  manifestSha256: r.manifest.sha256,
  manifestVersion: r.manifest.version,
  sha256: r.sha256,
  createdAt: r.createdAt.toISOString(),
})

route('GET', '/api/investigations/:id/reports', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const rows = await prisma.reportVersion.findMany({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, include: { manifest: { select: { sha256: true, version: true } } } })
  return { reports: rows.map(reportDto) }
})

route('POST', '/api/investigations/:id/reports', { bucket: 'heavy' }, async (ctx) => {
  const row = await generateReport(ctx.params.id, ctx.user.id)
  const full = await prisma.reportVersion.findUniqueOrThrow({ where: { id: row.id }, include: { manifest: { select: { sha256: true, version: true } } } })
  return { report: reportDto(full) }
})

route('GET', '/api/investigations/:id/reports/:rid', {}, async (ctx) => {
  return await loadReportExport(ctx.params.id, ctx.user.id, ctx.params.rid)
})

// ---- global lists ----
route('GET', '/api/evidence', {}, async (ctx) => {
  const rows = await prisma.evidenceRecord.findMany({ where: { investigation: { ownerId: ctx.user.id } }, orderBy: { collectedAt: 'desc' }, take: 300, include: { investigation: { select: { title: true } } } })
  return { evidence: rows.map((e) => ({ ...toEvidenceDto(e), investigationId: e.investigationId, investigationTitle: e.investigation.title })) }
})

route('GET', '/api/reports', {}, async (ctx) => {
  const rows = await prisma.reportVersion.findMany({ where: { investigation: { ownerId: ctx.user.id } }, orderBy: { createdAt: 'desc' }, take: 200, include: { manifest: { select: { sha256: true, version: true } }, investigation: { select: { title: true } } } })
  return { reports: rows.map((r) => ({ ...reportDto(r), investigationId: r.investigationId, investigationTitle: r.investigation.title })) }
})
