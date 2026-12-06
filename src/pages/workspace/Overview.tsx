import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight, History, Info } from 'lucide-react'
import type { AddressOverviewDto, AnalysisRunDto, CounterpartyDto, FindingDto, InternalCollectionStatus } from '@shared/types'
import { api } from '@/lib/api'
import { networkOf } from '@shared/networks'
import { useCapabilities } from '@/components/NetworkSelect'
import { fmtDate, formatAmountValue, shortHash } from '@/lib/format'
import { AddressText, Badge, Card, CardHeader, Empty, Notice, Spinner, Stat, Table, Td, Th } from '@/components/ui'
import { PriorityBadge } from '@/components/badges'
import type { WorkspaceCtx } from './WorkspaceLayout'

interface OverviewData {
  latestRun: AnalysisRunDto | null
  findings: FindingDto[]
  counterparties: CounterpartyDto[]
  runs: AnalysisRunDto[]
  maxPages: number
}

function FindingCard({ f, invId }: { f: FindingDto; invId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-medium text-ink">{f.title}</span>
            <PriorityBadge priority={f.priority} />
          </div>
          <p className="mt-1 max-w-3xl text-pretty text-xs text-mute">{f.description}</p>
        </div>
        <Badge tone="blue" className="font-mono normal-case tracking-normal">{f.ruleId} v{f.ruleVersion}</Badge>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-faint">{f.txHashes.length} transaction{f.txHashes.length === 1 ? '' : 's'}:</span>
        {f.txHashes.slice(0, 3).map((h) => (
          <Link key={h} to={`/investigations/${invId}/transactions?tx=${h}`} className="font-mono text-cyan hover:underline">{shortHash(h)}</Link>
        ))}
        {f.txHashes.length > 3 && <Link to={`/investigations/${invId}/transactions?q=${f.txHashes[0]}`} className="text-mute">+{f.txHashes.length - 3} more</Link>}
        <button type="button" onClick={() => setOpen((v) => !v)} className="ml-auto inline-flex items-center gap-1 text-mute hover:text-ink">
          {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          Triggering rule
        </button>
      </div>
      {open && (
        <div className="mt-2 rounded-md border border-line bg-canvas p-3 text-xs">
          <p className="text-mute">Condition: <span className="text-ink">{typeof f.trigger.condition === 'string' ? f.trigger.condition : ''}</span></p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <div>
              <div className="mb-1 text-2xs uppercase tracking-widest text-faint">Thresholds</div>
              <pre className="overflow-auto whitespace-pre-wrap break-all font-mono text-2xs text-mute">{JSON.stringify(f.trigger.thresholds, null, 2)}</pre>
            </div>
            <div>
              <div className="mb-1 text-2xs uppercase tracking-widest text-faint">Observed</div>
              <pre className="overflow-auto whitespace-pre-wrap break-all font-mono text-2xs text-mute">{JSON.stringify(f.trigger.observed, null, 2)}</pre>
            </div>
          </div>
          <p className="mt-2 text-2xs text-faint">Subject {f.subject} · fingerprint {f.fingerprint}</p>
        </div>
      )}
    </li>
  )
}

function InternalNotice({ s, sym }: { s: InternalCollectionStatus; sym: string }) {
  if (s.status === 'INCLUDED') {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-panel px-3 py-2 text-xs text-mute">
        <Badge tone="ok">Internal transactions included</Badge>
        {s.count} internal {sym} transfer{s.count === 1 ? '' : 's'} from {s.source}. They are shown as dashed amber flows and marked "internal" in the Transactions tab.
      </div>
    )
  }
  return (
    <Notice tone="warn" title={s.status === 'PARTIAL' ? 'Internal transactions only partly included' : 'Internal transactions not included'}>
      {s.reason ?? 'Internal transactions could not be collected.'} Fund movements routed through contracts may be missing. Top-level transfers and token transfers are unaffected.
    </Notice>
  )
}

function SubjectCard({ o, network, label }: { o: AddressOverviewDto; network: string; label: string | null }) {
  const sym = networkOf(network).nativeSymbol
  return (
    <div className="rounded-lg border border-line bg-panel p-4">
      <div className="flex items-center justify-between gap-2">
        <AddressText address={o.address} network={network} label={label} />
        <div className="flex gap-1.5">
          {o.isContract && <Badge tone="warn">Contract / delegated code</Badge>}
          {o.isVerifiedContract && <Badge tone="ok">Verified source</Badge>}
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
        <div>
          <dt className="text-faint">ENS / name</dt>
          <dd className="mt-0.5 text-ink">{o.ensName ?? o.name ?? 'None reported'}</dd>
        </div>
        <div>
          <dt className="text-faint">{sym} balance{o.balanceBlock ? ` (block ${o.balanceBlock})` : ''}</dt>
          <dd className="mt-0.5 tabular-nums text-ink">{o.balanceWei !== null ? `${formatAmountValue(o.balanceWei, 18)} ${sym}` : 'Unavailable'}</dd>
        </div>
      </dl>
    </div>
  )
}

export default function Overview() {
  const { inv, analyzing, runAnalysis } = useOutletContext<WorkspaceCtx>()
  const sym = networkOf(inv.network).nativeSymbol
  const cap = useCapabilities().get(inv.network)
  const { data, isLoading } = useQuery({ queryKey: ['overview', inv.id, inv.counts.runs], queryFn: () => api<OverviewData>(`/investigations/${inv.id}/overview`) })

  if (isLoading) return <Spinner />
  if (!data?.latestRun && cap && !cap.addressHistory.available) {
    return (
      <div className="space-y-4">
        <Notice tone="warn" title={`Address history is not available on ${networkOf(inv.network).name}`}>
          {cap.addressHistory.note}
        </Notice>
        <Card>
          <Empty title="Transaction-level investigation">
            Without an indexed provider only transaction-level work is possible on this network. Open the Evidence tab and paste a transaction hash to preserve hashed evidence (JSON-RPC transaction, receipt and block header), then seal a manifest and generate a report.
            {inv.seedTxHash ? ' The seed transaction for this investigation is listed in the Evidence tab flow.' : ''}
            <div className="mt-3">
              <Link to="evidence" className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500">Open Evidence</Link>
            </div>
          </Empty>
        </Card>
      </div>
    )
  }
  if (!data?.latestRun) {
    return (
      <Card>
        <Empty title={analyzing ? 'Collecting history' : 'No analysis yet'}>
          {analyzing ? 'Retrieving indexed transactions and token transfers from the provider. Progress is shown above.' : 'Run the first analysis to retrieve real indexed transaction history for the subjects and apply the deterministic rules.'}
          {!analyzing && (
            <div className="mt-3">
              <button type="button" onClick={runAnalysis} className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500">Collect and analyze</button>
            </div>
          )}
        </Empty>
      </Card>
    )
  }
  const run = data.latestRun
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Transfers collected" value={run.txCount} hint={`${run.newTxCount} new in v${run.version}`} />
        <Stat label="Findings" value={data.findings.length} hint={`Rule set ${run.ruleSetVersion}`} />
        <Stat label="Counterparties" value={data.counterparties.length} />
        <Stat label="Evidence records" value={inv.counts.evidence} />
      </div>
      <InternalNotice s={run.internal} sym={sym} />
      {run.warnings.length > 0 && (
        <Notice tone="warn" title="Some provider pages could not be retrieved">
          The history below is incomplete: {run.warnings.join('; ')}. Re-analyze later to fill the gaps; reports state this limitation.
        </Notice>
      )}
      {run.truncated && (
        <Notice tone="warn" title="History may be incomplete">
          The provider holds more history than the page limit allowed ({data.maxPages} pages per source). Findings reflect only the collected window. Results are labeled accordingly in reports.
        </Notice>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {inv.subjects.map((s) => {
          const o = run.overviews.find((x) => x.address.toLowerCase() === s.address.toLowerCase())
          return o ? <SubjectCard key={s.id} o={o} network={inv.network} label={s.label} /> : null
        })}
      </div>

      <Card>
        <CardHeader title="Findings" hint="Deterministic rule observations. They describe patterns, not intent. No address is labeled malicious by these rules." />
        {data.findings.length === 0 ? (
          <Empty title="No rule triggered" icon={<Info className="h-5 w-5" />}>The collected history did not cross any rule threshold. That is not evidence that nothing noteworthy occurred.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.findings.map((f) => <FindingCard key={f.id} f={f} invId={inv.id} />)}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Counterparties" hint="Addresses that transacted directly with a subject." />
        {data.counterparties.length === 0 ? (
          <Empty title="No counterparties" />
        ) : (
          <Table>
            <thead>
              <tr><Th>Address</Th><Th className="text-right">Transactions</Th><Th className="text-right">Sent / received</Th><Th className="text-right">{sym} in</Th><Th className="text-right">{sym} out</Th><Th>First seen</Th></tr>
            </thead>
            <tbody>
              {data.counterparties.slice(0, 25).map((c) => (
                <tr key={c.address}>
                  <Td><AddressText address={c.address} network={inv.network} /></Td>
                  <Td className="text-right tabular-nums">{c.txCount}</Td>
                  <Td className="text-right tabular-nums">{c.sentCount} / {c.receivedCount}</Td>
                  <Td className="text-right tabular-nums">{formatAmountValue(c.nativeInWei, 18)}</Td>
                  <Td className="text-right tabular-nums">{formatAmountValue(c.nativeOutWei, 18)}</Td>
                  <Td className="whitespace-nowrap text-mute">{fmtDate(c.firstSeenAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader title="Analysis history" hint="Earlier analysis runs are never overwritten. Each run records what changed." />
        <ul className="divide-y divide-line">
          {data.runs.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs">
              <span className="flex items-center gap-2 text-ink"><History className="h-3.5 w-3.5 text-faint" />Version {r.version} · {fmtDate(r.startedAt)}</span>
              <span className="text-mute">
                {r.txCount} transfers (+{r.diff.newTransactions}) · {r.diff.newFindings.length} new, {r.diff.resolvedFindings.length} no longer triggered, {r.diff.unchangedFindings} unchanged findings
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
