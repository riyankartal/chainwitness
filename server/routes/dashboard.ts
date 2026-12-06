import type { DashboardDto } from '../../shared/types'
import { prisma } from '../db'
import { toEvidenceDto } from '../evidence/service'
import { route } from '../http'
import { getOwned, toFindingDto, toInvestigationDto } from '../services/investigations'

route('GET', '/api/dashboard', {}, async (ctx) => {
  const ownerId = ctx.user.id
  // Only the latest analysis run of each investigation contributes findings (older runs are history).
  const latestRuns = await prisma.analysisRun.findMany({
    where: { investigation: { ownerId } },
    distinct: ['investigationId'],
    orderBy: [{ investigationId: 'asc' }, { version: 'desc' }],
    select: { id: true },
  })
  const latestRunIds = latestRuns.map((r) => r.id)
  const [total, open, completed, evidenceCount, recent, findings, evidence, notes, runs] = await Promise.all([
    prisma.investigation.count({ where: { ownerId } }),
    prisma.investigation.count({ where: { ownerId, status: 'OPEN' } }),
    prisma.investigation.count({ where: { ownerId, status: 'COMPLETED' } }),
    prisma.evidenceRecord.count({ where: { investigation: { ownerId } } }),
    prisma.investigation.findMany({ where: { ownerId }, orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true } }),
    prisma.finding.findMany({ where: { runId: { in: latestRunIds } }, orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }], take: 8, include: { run: { select: { investigationId: true, investigation: { select: { title: true } } } } } }),
    prisma.evidenceRecord.findMany({ where: { investigation: { ownerId } }, orderBy: { collectedAt: 'desc' }, take: 6, include: { investigation: { select: { title: true } } } }),
    prisma.investigatorNote.findMany({ where: { investigation: { ownerId } }, orderBy: { createdAt: 'desc' }, take: 5, include: { investigation: { select: { title: true } } } }),
    prisma.analysisRun.findMany({ where: { investigation: { ownerId } }, orderBy: { startedAt: 'desc' }, take: 5, include: { investigation: { select: { title: true } } } }),
  ])
  const recentInvestigations = await Promise.all(recent.map(async (r) => toInvestigationDto(await getOwned(ownerId, r.id))))
  const activity: DashboardDto['activity'] = [
    ...runs.map((r) => ({ at: r.startedAt.toISOString(), kind: 'analysis', text: `Analysis v${r.version} completed on "${r.investigation.title}" (${r.txCount} transfers)`, investigationId: r.investigationId })),
    ...evidence.map((e) => ({ at: e.collectedAt.toISOString(), kind: 'evidence', text: `${e.evidenceId} collected in "${e.investigation.title}"`, investigationId: e.investigationId })),
    ...notes.map((n) => ({ at: n.createdAt.toISOString(), kind: 'note', text: `Note added to "${n.investigation.title}"`, investigationId: n.investigationId })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8)
  const dto: DashboardDto = {
    totals: { investigations: total, open, completed, evidence: evidenceCount },
    recentInvestigations,
    latestFindings: findings.map((f) => ({ ...toFindingDto(f), investigationId: f.run.investigationId, investigationTitle: f.run.investigation.title })),
    recentEvidence: evidence.map((e) => ({ ...toEvidenceDto(e), investigationId: e.investigationId, investigationTitle: e.investigation.title })),
    activity,
  }
  return dto
})
