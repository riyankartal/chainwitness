import { formatUnits } from 'viem'
import { canonicalize, sha256Hex, toCanonicalValue } from '../../shared/canonical'
import { NETWORKS } from '../../shared/networks'
import type { ReportContent, ReportTimelineEntry } from '../../shared/report'
import type { AddressOverviewDto } from '../../shared/types'
import type { InternalCollectionStatus } from '../../shared/types'
import { RULES, RULE_SET_VERSION } from '../analysis/anomaly'
import { buildFlowGraph } from '../analysis/fundflow'
import { amountText, trim, type AnalysisTx } from '../analysis/parsing'
import { prisma } from '../db'
import { env } from '../env'
import { ensureManifest } from '../evidence/manifest'
import { HttpError } from '../errors'
import { presentFinding } from '../analysis/language'
import { resolveProvider } from '../providers/registry'
import { getOwned, internalOf, loadAnalysisTxs, networkOf, pagesLimitOf, warningsOf } from '../services/investigations'
import { rpcSource } from '../providers/rpc'
import { notarization } from '../notarization/service'

const MAX_TIMELINE = 200

function internalStatement(i: InternalCollectionStatus | null, sym: string): string {
  if (!i) return 'Internal transactions (native-token transfers made by contract execution) were not collected because no analysis has been run.'
  if (i.status === 'INCLUDED') return `Internal transactions (native-token transfers made by contract execution) were included: ${i.count} internal transfer(s) of ${sym}, collected from ${i.source ?? 'the provider'}. Only value-bearing internal calls are stored.`
  if (i.status === 'PARTIAL') return `Internal transactions were only PARTIALLY included (${i.count} internal transfer(s) from ${i.source ?? 'n/a'}). ${i.reason ?? ''} Fund movements routed through contracts may be missing from the timeline and flow graph.`.trim()
  return `Internal transactions were NOT included. ${i.reason ?? ''} Fund movements routed through contracts may be missing from the timeline and flow graph.`.trim()
}

async function notarizationFor(manifestId: string): Promise<ReportContent['notarization']> {
  const base = { network: null, txHash: null, blockNumber: null, contractAddress: null, explorerUrl: null }
  const rec = await prisma.notarizationRecord.findFirst({ where: { manifestId, status: 'CONFIRMED', verifiedAt: { not: null }, txHash: { not: null } }, orderBy: { submittedAt: 'desc' } })
  if (rec?.txHash) {
    return {
      status: 'CONFIRMED',
      network: rec.network,
      txHash: rec.txHash,
      blockNumber: rec.blockNumber?.toString() ?? null,
      contractAddress: rec.contractAddress,
      explorerUrl: notarization.explorerTxUrl(rec.txHash),
      statement: `The manifest hash was recorded by transaction ${rec.txHash} on ${rec.network} and verified onchain (receipt, Notarized event and contract record) at ${rec.verifiedAt?.toISOString() ?? 'n/a'}. Confirm it yourself in the block explorer.`,
    }
  }
  const pending = await prisma.notarizationRecord.findFirst({ where: { manifestId, status: { in: ['PENDING', 'FAILED'] } }, orderBy: { submittedAt: 'desc' } })
  if (pending) {
    return {
      ...base,
      status: pending.status === 'PENDING' ? 'PENDING' : 'FAILED',
      network: pending.network,
      statement: pending.status === 'PENDING' ? 'A notarization transaction was submitted but has not been confirmed onchain. This evidence must not be treated as notarized.' : 'A notarization attempt failed. This evidence is not notarized.',
    }
  }
  return { ...base, status: 'NOT_NOTARIZED', statement: 'Not notarized. No blockchain transaction has been recorded or verified for this manifest.' }
}

export async function generateReport(investigationId: string, userId: string) {
  const inv = await getOwned(userId, investigationId)
  const network = networkOf(inv)
  const net = NETWORKS[network]
  const manifest = await ensureManifest(inv.id, userId)

  const [evidence, notes, run, txs, user] = await Promise.all([
    prisma.evidenceRecord.findMany({ where: { investigationId: inv.id }, orderBy: { seq: 'asc' } }),
    prisma.investigatorNote.findMany({ where: { investigationId: inv.id }, orderBy: { createdAt: 'asc' }, include: { author: { select: { name: true } } } }),
    prisma.analysisRun.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, include: { findings: true } }),
    loadAnalysisTxs(inv.id),
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
  ])
  const findings = run?.findings ?? []
  const overviews = (run?.overviews ?? []) as unknown as AddressOverviewDto[]
  const evidenceByHash = new Map<string, string[]>()
  for (const e of evidence) evidenceByHash.set(e.txHash, [...(evidenceByHash.get(e.txHash) ?? []), e.evidenceId])

  // Timeline: transactions referenced by evidence or findings.
  const referenced = new Set<string>([...evidence.map((e) => e.txHash), ...findings.flatMap((f) => f.txHashes)])
  const byHash = new Map<string, AnalysisTx[]>()
  for (const t of txs) if (referenced.has(t.hash)) byHash.set(t.hash, [...(byHash.get(t.hash) ?? []), t])
  const timeline: ReportTimelineEntry[] = []
  for (const [hash, list] of byHash) {
    const main = list.find((t) => t.kind === 'NATIVE') ?? (list[0])
    const internals = list.filter((t) => t.kind === 'INTERNAL' && t.success)
    const internalSum = internals.reduce((a, t) => a + t.value, 0n)
    const amount = main.kind === 'NATIVE' && internals.length > 0 ? `${amountText(main)}; ${trim(formatUnits(internalSum, 18))} ${net.nativeSymbol} moved internally (${internals.length})` : amountText(main)
    timeline.push({ at: main.timestamp.toISOString(), hash, kind: main.kind, from: main.from, to: main.to, amount, blockNumber: main.blockNumber.toString(), success: main.success, evidenceId: evidenceByHash.get(hash)?.[0] ?? null })
  }
  for (const e of evidence) {
    if (byHash.has(e.txHash)) continue
    const p = JSON.parse(e.rawPayload) as { rpc?: { transaction?: { from?: string; to?: string | null; value?: string } } }
    const t = p.rpc?.transaction
    timeline.push({ at: e.blockTimestamp.toISOString(), hash: e.txHash, kind: 'NATIVE', from: t?.from ?? '', to: t?.to ?? null, amount: t?.value ? `${trim(formatUnits(BigInt(t.value), 18))} ETH` : 'n/a', blockNumber: e.blockNumber.toString(), success: true, evidenceId: e.evidenceId })
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at) || a.hash.localeCompare(b.hash))

  const graph = buildFlowGraph({ txs, subjects: inv.subjects.map((s) => s.address), labels: new Map(), contractFlags: new Map() })
  const topFlows = [...graph.edges]
    .sort((a, b) => b.count - a.count || (BigInt(b.totalValue) > BigInt(a.totalValue) ? 1 : -1))
    .slice(0, 25)
    .map((e) => ({ internal: e.assetKind === 'INTERNAL', from: e.from, to: e.to, asset: e.asset, total: e.assetKind === 'NATIVE' || e.assetKind === 'INTERNAL' || e.assetKind === 'ERC20' ? trim(formatUnits(BigInt(e.totalValue), e.decimals)) : e.totalValue, count: e.count }))

  const internalStatus = run ? internalOf(run) : null
  const times = txs.map((t) => t.timestamp.getTime())
  const periodStart = times.length ? new Date(Math.min(...times)).toISOString() : null
  const periodEnd = times.length ? new Date(Math.max(...times)).toISOString() : null
  const providerId = run?.providerId ?? resolveProvider(network).provider.id

  const resolved = resolveProvider(network)
  const historyLine = run
    ? `Transaction history comes from an indexed data provider (${providerId}) and was collected up to ${pagesLimitOf(run) ?? env.providerMaxPages} page(s) per source for primary subjects. ${run.truncated ? 'More history exists than was collected, so this report may be incomplete.' : 'The collected history was not truncated by the page limit.'}${warningsOf(run).length ? ` Some provider pages could not be retrieved (${warningsOf(run).join('; ')}); the history is incomplete.` : ''}`
    : `No address history was collected for this investigation. ${resolved.provider.supportsAddressHistory ? 'No analysis has been run yet.' : (resolved.note ?? 'No indexed provider is available for this network.')} This report is limited to transaction-level evidence retrieved over ${net.name} JSON-RPC.`
  const limitations = [
    historyLine,
    internalStatement(internalStatus, net.nativeSymbol),
    'Token movements are limited to standard Transfer events reported by the provider (ERC-20, ERC-721, ERC-1155).',
    'No fiat valuation is applied. Size thresholds are expressed in native units or stablecoin units.',
    'Findings are produced by deterministic heuristics. They describe observable patterns, not intent, ownership, or wrongdoing, and carry no attribution of any address to a person or entity.',
    'Address labels shown are supplied by the investigator or the indexing provider and have not been independently validated.',
    `Evidence records were cross-checked against ${net.name} JSON-RPC (endpoint source: ${rpcSource(network)}). A record marked UNVERIFIED lacks an independent provider cross-check.`,
  ]

  const content: ReportContent = {
    schema: 'chainwitness.report/v1',
    title: inv.title,
    description: inv.description,
    investigationId: inv.id,
    network: { id: net.id, name: net.name, chainId: net.chainId },
    generatedAt: new Date().toISOString(),
    investigator: user?.name ?? 'Investigator',
    status: inv.status,
    summary: {
      text: `This report covers ${txs.length} collected transfer record(s) across ${inv.subjects.length} subject address(es) on ${net.name}${periodStart ? `, spanning ${periodStart.slice(0, 10)} to ${periodEnd?.slice(0, 10)}` : ''}. ${findings.length} finding(s) were produced by deterministic rule set ${run?.ruleSetVersion ?? RULE_SET_VERSION} and ${evidence.length} evidence record(s) were preserved with SHA-256 hashes. Internal transactions: ${internalStatus ? internalStatus.status.toLowerCase() : 'not collected'}. Findings are neutral observations that warrant human review.`,
      transactionsCollected: txs.length,
      evidenceRecords: evidence.length,
      findings: findings.length,
      subjects: inv.subjects.length,
      periodStart,
      periodEnd,
    },
    subjects: inv.subjects.map((s) => ({ address: s.address, label: s.label, role: s.role, overview: overviews.find((o) => o.address.toLowerCase() === s.address.toLowerCase()) ?? null })),
    methodology: {
      dataSources: [run ? `Indexed address history: ${providerId}` : 'Indexed address history: not collected', ...(internalStatus && internalStatus.status !== 'UNAVAILABLE' ? [`Internal transactions: ${internalStatus.source ?? 'n/a'}`] : []), `Transaction receipts, blocks and verification: ${net.name} JSON-RPC`],
      steps: [
        'Subject addresses were validated (EIP-55) and their indexed transaction and token-transfer history collected.',
        'Selected transactions were preserved as raw evidence: provider response plus JSON-RPC transaction, receipt and block header, canonicalized and hashed with SHA-256.',
        `Deterministic analysis rules (rule set ${run?.ruleSetVersion ?? RULE_SET_VERSION}) were applied; every finding lists its exact rule, thresholds and the transactions it references.`,
        'All evidence, findings and investigator notes were sealed into a canonical evidence manifest whose SHA-256 hash can be recomputed independently.',
      ],
      ruleSetVersion: run?.ruleSetVersion ?? RULE_SET_VERSION,
      internalTransactions: { status: internalStatus?.status ?? 'UNAVAILABLE', source: internalStatus?.source ?? null, count: internalStatus?.count ?? 0, truncated: internalStatus?.truncated ?? false, reason: internalStatus?.reason ?? null, statement: internalStatement(internalStatus, net.nativeSymbol) },
      rules: RULES,
    },
    timeline: timeline.slice(0, MAX_TIMELINE),
    fundFlow: { nodeCount: graph.nodes.length, edgeCount: graph.edges.length, truncated: graph.truncated, internalFlowCount: graph.edges.filter((e) => e.assetKind === 'INTERNAL').length, topFlows },
    findings: findings.map((stored) => presentFinding(stored)).map((f) => ({
      id: f.id,
      ruleId: f.ruleId,
      ruleVersion: f.ruleVersion,
      title: f.title,
      description: f.description,
      priority: f.priority,
      subject: f.subject,
      txHashes: f.txHashes.slice(0, 50),
      trigger: f.trigger as Record<string, unknown>,
      evidenceIds: Array.from(new Set(f.txHashes.flatMap((h) => evidenceByHash.get(h) ?? []))),
    })),
    evidence: evidence.map((e) => ({
      evidenceId: e.evidenceId,
      txHash: e.txHash,
      blockNumber: e.blockNumber.toString(),
      blockHash: e.blockHash,
      blockTimestamp: e.blockTimestamp.toISOString(),
      sourceProvider: e.sourceProvider,
      rawReference: e.rawReference,
      sha256: e.sha256,
      collectedAt: e.collectedAt.toISOString(),
      verification: e.verification,
    })),
    notes: notes.map((n) => ({ at: n.createdAt.toISOString(), author: n.author.name, body: n.body, txHash: n.txHash })),
    sources: [
      ...(run ? [`Analysis run v${run.version} (${run.startedAt.toISOString()})`] : []),
      ...Array.from(new Set(evidence.map((e) => e.rawReference))),
    ],
    limitations,
    manifest: { id: manifest.id, version: manifest.version, sha256: manifest.sha256, evidenceCount: evidence.length },
    notarization: await notarizationFor(manifest.id),
  }

  const contentJson = canonicalize(toCanonicalValue(content))
  const sha = await sha256Hex(contentJson)
  const last = await prisma.reportVersion.findFirst({ where: { investigationId: inv.id }, orderBy: { version: 'desc' }, select: { version: true } })
  const row = await prisma.reportVersion.create({
    data: { investigationId: inv.id, manifestId: manifest.id, version: (last?.version ?? 0) + 1, contentJson, sha256: sha, createdById: userId },
  })
  return row
}

export async function loadReportExport(investigationId: string, userId: string, reportId: string) {
  await getOwned(userId, investigationId)
  const rep = await prisma.reportVersion.findFirst({ where: { id: reportId, investigationId }, include: { manifest: true } })
  if (!rep) throw new HttpError(404, 'Report not found', 'NOT_FOUND')
  const evidence = await prisma.evidenceRecord.findMany({ where: { investigationId }, orderBy: { seq: 'asc' } })
  const listed = new Set((JSON.parse(rep.manifest.canonicalJson) as { evidence: { evidenceId: string }[] }).evidence.map((e) => e.evidenceId))
  return {
    format: 'chainwitness.export/v1' as const,
    exportedAt: new Date().toISOString(),
    report: JSON.parse(rep.contentJson) as ReportContent,
    reportSha256: rep.sha256,
    reportCanonicalJson: rep.contentJson,
    manifest: { version: rep.manifest.version, sha256: rep.manifest.sha256, canonicalJson: rep.manifest.canonicalJson },
    evidence: evidence.filter((e) => listed.has(e.evidenceId)).map((e) => ({ evidenceId: e.evidenceId, sha256: e.sha256, rawPayload: e.rawPayload })),
  }
}
