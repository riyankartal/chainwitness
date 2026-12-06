import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Archive, FileText, Network } from 'lucide-react'
import type { EvidenceDto, InvestigationDto, ReportVersionDto } from '@shared/types'
import { api } from '@/lib/api'
import { fmtDate, fmtDateUtc, shortAddr } from '@/lib/format'
import { VerificationBadge } from '@/components/badges'
import { Card, Empty, HashText, PageHeader, Spinner, Table, Td, Th } from '@/components/ui'
import { VerifyPanel } from './workspace/Report'

export function FlowPicker() {
  const { data, isLoading } = useQuery({ queryKey: ['investigations'], queryFn: () => api<{ investigations: InvestigationDto[] }>('/investigations') })
  return (
    <>
      <PageHeader title="Fund Flow" subtitle="Choose an investigation to explore how funds moved between its wallets." />
      <Card>
        {isLoading && <Spinner />}
        {data?.investigations.length === 0 && <Empty title="No investigations yet" icon={<Network className="h-5 w-5" />}>Create an investigation first, then return here to visualize its transfers.</Empty>}
        <ul className="divide-y divide-line">
          {data?.investigations.map((i) => (
            <li key={i.id}>
              <Link to={`/investigations/${i.id}/flow`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-raised/60">
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium">{i.title}</div>
                  <div className="truncate font-mono text-xs text-mute">{i.subjects.map((s) => shortAddr(s.address)).join(', ')}</div>
                </div>
                <span className="shrink-0 text-xs tabular-nums text-mute">{i.counts.transactions} transfers</span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}

type VaultRow = EvidenceDto & { investigationId: string; investigationTitle: string }

export function EvidenceVault() {
  const nav = useNavigate()
  const { data, isLoading } = useQuery({ queryKey: ['evidence-all'], queryFn: () => api<{ evidence: VaultRow[] }>('/evidence') })
  return (
    <>
      <PageHeader title="Evidence Vault" subtitle="Every preserved raw evidence record across your investigations. Records are append-only and hashed with SHA-256." />
      <Card>
        {isLoading && <Spinner />}
        {data?.evidence.length === 0 && <Empty title="The vault is empty" icon={<Archive className="h-5 w-5" />}>Open a transaction inside an investigation and choose Save as evidence.</Empty>}
        {data && data.evidence.length > 0 && (
          <Table>
            <thead>
              <tr><Th>ID</Th><Th>Investigation</Th><Th>Transaction</Th><Th className="text-right">Block</Th><Th>Collected</Th><Th>SHA-256</Th><Th>Status</Th></tr>
            </thead>
            <tbody>
              {data.evidence.map((e) => (
                <tr key={e.id} onClick={() => void nav(`/investigations/${e.investigationId}/evidence?open=${e.evidenceId}`)} className="cursor-pointer hover:bg-raised/60">
                  <Td className="font-mono font-medium text-cyan">{e.evidenceId}</Td>
                  <Td className="max-w-[200px] truncate">{e.investigationTitle}</Td>
                  <Td><HashText hash={e.txHash} network={e.network} /></Td>
                  <Td className="text-right tabular-nums">{e.blockNumber}</Td>
                  <Td className="whitespace-nowrap text-mute">{fmtDateUtc(e.collectedAt)}</Td>
                  <Td className="font-mono text-mute">{e.sha256.slice(0, 12)}...</Td>
                  <Td><VerificationBadge v={e.verification} /></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  )
}

type ReportRow = ReportVersionDto & { investigationId: string; investigationTitle: string }

export function ReportsPage() {
  const { data, isLoading } = useQuery({ queryKey: ['reports-all'], queryFn: () => api<{ reports: ReportRow[] }>('/reports') })
  return (
    <>
      <PageHeader title="Reports" subtitle="Versioned investigation reports. Each is pinned to an evidence manifest hash and can be exported as PDF or JSON from its investigation." />
      <div className="space-y-5">
        <Card>
          {isLoading && <Spinner />}
          {data?.reports.length === 0 && <Empty title="No reports yet" icon={<FileText className="h-5 w-5" />}>Generate a report from the Report tab of an investigation.</Empty>}
          {data && data.reports.length > 0 && (
            <Table>
              <thead>
                <tr><Th>Investigation</Th><Th>Version</Th><Th>Generated</Th><Th>Manifest</Th><Th>Report hash</Th></tr>
              </thead>
              <tbody>
                {data.reports.map((r) => (
                  <tr key={r.id} className="hover:bg-raised/60">
                    <Td><Link to={`/investigations/${r.investigationId}/report`} className="font-medium text-ink hover:text-cyan">{r.investigationTitle}</Link></Td>
                    <Td className="tabular-nums">v{r.version}</Td>
                    <Td className="whitespace-nowrap text-mute">{fmtDate(r.createdAt)}</Td>
                    <Td className="font-mono text-mute">v{r.manifestVersion} · {r.manifestSha256.slice(0, 12)}...</Td>
                    <Td className="font-mono text-mute">{r.sha256.slice(0, 12)}...</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
        <VerifyPanel />
      </div>
    </>
  )
}
