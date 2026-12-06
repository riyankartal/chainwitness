import { z } from 'zod'
import { NETWORK_IDS, type NetworkId } from '../../shared/networks'
import type { CounterpartyDto, FlowGraphDto } from '../../shared/types'
import { buildFlowGraph } from '../analysis/fundflow'
import { short } from '../analysis/parsing'
import { prisma } from '../db'
import { HttpError } from '../errors'
import { readJson, route } from '../http'
import { parseAddress, parseTxHash } from '../lib/address'
import { activeProvider } from '../providers/registry'
import { toEvidenceDto } from '../evidence/service'
import { startAnalysisJob, getLatestJob } from '../services/jobs'
import { collectSubject, getOwned, loadAnalysisTxs, networkOf, pagesLimitOf, toFindingDto, toInvestigationDto, toRunDto, toTransferDto } from '../services/investigations'
import { env } from '../env'

const addressField = z.string().trim().transform((v, ctx) => {
  const a = parseAddress(v)
  if (!a) {
    ctx.addIssue({ code: 'custom', message: 'Not a valid Ethereum address (EIP-55 checksum must match for mixed-case input)' })
    return z.NEVER
  }
  return a
})
const hashField = z.string().trim().transform((v, ctx) => {
  const h = parseTxHash(v)
  if (!h) {
    ctx.addIssue({ code: 'custom', message: 'Not a valid transaction hash (expected 0x + 64 hex characters)' })
    return z.NEVER
  }
  return h
})

const createSchema = z
  .object({
    title: z.string().trim().max(140).optional(),
    description: z.string().trim().max(4000).default(''),
    network: z.enum(NETWORK_IDS as [NetworkId, ...NetworkId[]]).default('ethereum'),
    address: addressField.optional(),
    txHash: hashField.optional(),
  })
  .refine((v) => v.address || v.txHash, { message: 'Provide a wallet address or a transaction hash' })

route('GET', '/api/investigations', {}, async (ctx) => {
  const rows = await prisma.investigation.findMany({ where: { ownerId: ctx.user.id }, orderBy: { updatedAt: 'desc' }, include: { subjects: true } })
  return { investigations: await Promise.all(rows.map((r) => toInvestigationDto(r))) }
})

route('POST', '/api/investigations', { bucket: 'write' }, async (ctx) => {
  const body = await readJson(ctx.req, createSchema)
  const provider = activeProvider(body.network)
  const subjects = new Map<string, string>()
  if (body.address) subjects.set(body.address.toLowerCase(), body.address)
  if (body.txHash) {
    let detail
    try {
      detail = await provider.getTransaction(body.network, body.txHash)
    } catch (e) {
      if (e instanceof HttpError && e.code === 'PROVIDER_NOT_FOUND') throw new HttpError(422, 'Transaction not found on this network', 'TX_NOT_FOUND')
      throw e
    }
    if (!body.address) {
      for (const a of [detail.from, detail.to]) if (a) subjects.set(a.toLowerCase(), a)
    }
  }
  if (subjects.size === 0) throw new HttpError(422, 'No subject address could be derived', 'NO_SUBJECT')
  const first = Array.from(subjects.values())[0]
  const inv = await prisma.investigation.create({
    data: {
      ownerId: ctx.user.id,
      title: body.title || `Investigation ${short(first)}`,
      description: body.description,
      network: body.network,
      seedTxHash: body.txHash ?? null,
      subjects: { create: Array.from(subjects.values()).map((address) => ({ address, role: 'PRIMARY' as const })) },
    },
    include: { subjects: true },
  })
  return { investigation: await toInvestigationDto(inv) }
})

const patchSchema = z.object({ network: z.enum(NETWORK_IDS as [NetworkId, ...NetworkId[]]).optional(), status: z.enum(['OPEN', 'COMPLETED', 'ARCHIVED']).optional(), title: z.string().trim().min(1).max(140).optional(), description: z.string().trim().max(4000).optional() })

route('PATCH', '/api/investigations/:id', { bucket: 'write' }, async (ctx) => {
  const current = await getOwned(ctx.user.id, ctx.params.id)
  const body = await readJson(ctx.req, patchSchema)
  if (body.network && body.network !== current.network) {
    // Collected data, evidence and manifests are bound to a network; switching would silently mix chains.
    const [transfers, evidence, runs, manifests] = await Promise.all([
      prisma.transaction.count({ where: { investigationId: current.id } }),
      prisma.evidenceRecord.count({ where: { investigationId: current.id } }),
      prisma.analysisRun.count({ where: { investigationId: current.id } }),
      prisma.evidenceManifest.count({ where: { investigationId: current.id } }),
    ])
    if (transfers + evidence + runs + manifests > 0) {
      throw new HttpError(409, 'The network can only be changed before any data, evidence or manifest has been collected. Start a new investigation to examine another network.', 'NETWORK_LOCKED')
    }
  }
  await prisma.investigation.update({ where: { id: ctx.params.id }, data: body })
  return { investigation: await toInvestigationDto(await getOwned(ctx.user.id, ctx.params.id)) }
})

route('GET', '/api/investigations/:id', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  return { investigation: await toInvestigationDto(inv) }
})

// Starts a background analysis and returns immediately; poll GET /analysis for progress.
route('POST', '/api/investigations/:id/analyze', { bucket: 'heavy' }, async (ctx) => {
  const body = z.object({ fresh: z.boolean().optional() }).safeParse(await ctx.req.json().catch(() => ({})))
  return { job: await startAnalysisJob(ctx.user.id, ctx.params.id as string, { fresh: body.success ? body.data.fresh : false }) }
})

route('GET', '/api/investigations/:id/analysis', {}, async (ctx) => ({ job: await getLatestJob(ctx.user.id, ctx.params.id as string) }))

route('GET', '/api/investigations/:id/overview', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const [run, cps, runs] = await Promise.all([
    prisma.analysisRun.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, include: { findings: true } }),
    prisma.counterparty.findMany({ where: { investigationId: inv.id }, orderBy: { txCount: 'desc' }, take: 50 }),
    prisma.analysisRun.findMany({ where: { investigationId: inv.id }, orderBy: { version: 'desc' } }),
  ])
  const counterparties: CounterpartyDto[] = cps.map((c) => ({
    address: c.address,
    label: c.label,
    firstSeenAt: c.firstSeenAt.toISOString(),
    lastSeenAt: c.lastSeenAt.toISOString(),
    txCount: c.txCount,
    sentCount: c.sentCount,
    receivedCount: c.receivedCount,
    nativeInWei: c.nativeInWei,
    nativeOutWei: c.nativeOutWei,
  }))
  return {
    investigation: await toInvestigationDto(inv),
    latestRun: run ? toRunDto(run) : null,
    findings: (run?.findings ?? []).map(toFindingDto),
    counterparties,
    runs: runs.map(toRunDto),
    maxPages: (run ? pagesLimitOf(run) : null) ?? env.providerMaxPages,
  }
})

route('GET', '/api/investigations/:id/transactions', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const q = ctx.url.searchParams
  const kind = q.get('kind')
  const search = (q.get('q') ?? '').trim().toLowerCase().slice(0, 80)
  const direction = q.get('direction')
  const subject = q.get('subject')
  const page = Math.max(0, Number(q.get('page') ?? '0') || 0)
  const pageSize = 50
  const subjectAddr = subject ? parseAddress(subject) : null
  const where = {
    investigationId: inv.id,
    ...(kind && ['NATIVE', 'ERC20', 'ERC721', 'ERC1155', 'INTERNAL'].includes(kind) ? { kind: kind as 'NATIVE' | 'ERC20' | 'ERC721' | 'ERC1155' | 'INTERNAL' } : {}),
    ...(search ? { OR: [{ hash: { contains: search } }, { from: { equals: search, mode: 'insensitive' as const } }, { to: { equals: search, mode: 'insensitive' as const } }, { tokenSymbol: { contains: search, mode: 'insensitive' as const } }] } : {}),
    ...(subjectAddr && direction === 'IN' ? { to: { equals: subjectAddr, mode: 'insensitive' as const } } : {}),
    ...(subjectAddr && direction === 'OUT' ? { from: { equals: subjectAddr, mode: 'insensitive' as const } } : {}),
  }
  const [total, rows, ev] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({ where, orderBy: [{ timestamp: 'desc' }, { key: 'asc' }], skip: page * pageSize, take: pageSize }),
    prisma.evidenceRecord.findMany({ where: { investigationId: inv.id }, select: { txHash: true } }),
  ])
  const hashes = new Set(ev.map((e) => e.txHash))
  return { total, page, pageSize, transfers: rows.map((r) => toTransferDto(r, hashes)) }
})

route('GET', '/api/investigations/:id/transactions/:hash', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const hash = parseTxHash(ctx.params.hash)
  if (!hash) throw new HttpError(400, 'Invalid transaction hash', 'VALIDATION')
  const [rows, evidence, findings] = await Promise.all([
    prisma.transaction.findMany({ where: { investigationId: inv.id, hash }, orderBy: [{ logIndex: 'asc' }] }),
    prisma.evidenceRecord.findMany({ where: { investigationId: inv.id, txHash: hash }, orderBy: { seq: 'asc' } }),
    prisma.finding.findMany({ where: { txHashes: { has: hash }, run: { investigationId: inv.id } }, orderBy: { createdAt: 'desc' } }),
  ])
  if (rows.length === 0 && evidence.length === 0) throw new HttpError(404, 'Transaction not in this investigation', 'NOT_FOUND')
  const latestRunId = (await prisma.analysisRun.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, select: { id: true } }))?.id
  const hashes = new Set(evidence.map((e) => e.txHash))
  return {
    hash,
    transfers: rows.map((r) => ({ ...toTransferDto(r, hashes), raw: r.raw })),
    evidence: evidence.map(toEvidenceDto),
    findings: findings.filter((f) => f.runId === latestRunId).map(toFindingDto),
  }
})

route('GET', '/api/investigations/:id/flow', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const txs = await loadAnalysisTxs(inv.id)
  const run = await prisma.analysisRun.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' } })
  const overviews = (run?.overviews ?? []) as unknown as { address: string; isContract: boolean; ensName: string | null; name: string | null }[]
  const labels = new Map<string, string | null>()
  const flags = new Map<string, boolean | null>()
  for (const s of inv.subjects) labels.set(s.address.toLowerCase(), s.label)
  for (const o of overviews) {
    flags.set(o.address.toLowerCase(), o.isContract)
    if (!labels.get(o.address.toLowerCase())) labels.set(o.address.toLowerCase(), o.ensName ?? o.name)
  }
  const graph: FlowGraphDto = buildFlowGraph({ txs, subjects: inv.subjects.map((s) => s.address), labels, contractFlags: flags })
  return graph
})

const subjectSchema = z.object({ address: addressField, label: z.string().trim().max(80).optional() })

/** Adds a related subject (graph node "add to investigation" / "expand") and collects its recent history. */
route('POST', '/api/investigations/:id/subjects', { bucket: 'heavy' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const network = networkOf(inv)
  const body = await readJson(ctx.req, subjectSchema)
  const existing = inv.subjects.find((s) => s.address.toLowerCase() === body.address.toLowerCase())
  if (!existing) {
    if (inv.subjects.length >= 25) throw new HttpError(422, 'Subject limit (25) reached for this investigation', 'LIMIT')
    await prisma.investigationSubject.create({ data: { investigationId: inv.id, address: body.address, label: body.label ?? null, role: 'RELATED' } })
  }
  const result = await collectSubject({ investigationId: inv.id, network, address: body.address, maxPages: 1 })
  await prisma.investigation.update({ where: { id: inv.id }, data: { updatedAt: new Date() } })
  return { added: !existing, inserted: result.inserted, fetched: result.fetched, truncated: result.truncated, isContract: result.overview.isContract }
})

const noteSchema = z.object({ body: z.string().trim().min(1).max(8000), txHash: hashField.optional() })

route('GET', '/api/investigations/:id/notes', {}, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const notes = await prisma.investigatorNote.findMany({ where: { investigationId: inv.id }, orderBy: { createdAt: 'desc' }, include: { author: { select: { name: true } } } })
  return { notes: notes.map((n) => ({ id: n.id, body: n.body, txHash: n.txHash, createdAt: n.createdAt.toISOString(), authorName: n.author.name })) }
})

route('POST', '/api/investigations/:id/notes', { bucket: 'write' }, async (ctx) => {
  const inv = await getOwned(ctx.user.id, ctx.params.id)
  const body = await readJson(ctx.req, noteSchema)
  const n = await prisma.investigatorNote.create({ data: { investigationId: inv.id, authorId: ctx.user.id, body: body.body, txHash: body.txHash ?? null }, include: { author: { select: { name: true } } } })
  return { note: { id: n.id, body: n.body, txHash: n.txHash, createdAt: n.createdAt.toISOString(), authorName: n.author.name } }
})
