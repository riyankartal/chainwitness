import type { ReactNode } from 'react'
import { ExternalLink } from 'lucide-react'
import type { ReportContent } from '@shared/report'
import { fmtDateUtc, shortAddr, shortHash } from '@/lib/format'
import { PriorityBadge } from './badges'
import { Badge, CopyButton } from './ui'

function Section({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line px-5 py-4 first:border-t-0">
      <h3 className="mb-2.5 flex items-center gap-2 text-[13px] font-semibold tracking-tight text-ink">
        <span className="font-mono text-2xs text-cyan">{String(n).padStart(2, '0')}</span>
        {title}
      </h3>
      <div className="space-y-2 text-xs text-mute">{children}</div>
    </section>
  )
}

export function ReportView({ report, reportSha256 }: { report: ReportContent; reportSha256: string }) {
  const n = report.notarization
  return (
    <article className="rounded-lg border border-line bg-panel">
      <header className="border-b border-line px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold tracking-tight text-ink">{report.title}</h2>
          <Badge tone="blue">{report.network.name}</Badge>
        </div>
        <p className="mt-1 text-xs text-mute">Generated {fmtDateUtc(report.generatedAt)} by {report.investigator}</p>
      </header>

      <Section n={1} title="Investigation summary">
        {report.description && <p className="text-ink/90">{report.description}</p>}
        <p className="text-pretty text-ink/90">{report.summary.text}</p>
      </Section>
      <Section n={2} title="Subject addresses">
        <ul className="space-y-1.5">
          {report.subjects.map((s) => (
            <li key={s.address} className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-ink">{s.address}</span>
              <Badge>{s.role.toLowerCase()}</Badge>
              {s.overview?.ensName && <span>{s.overview.ensName}</span>}
              {s.overview?.isContract && <Badge tone="warn">contract / delegated code</Badge>}
            </li>
          ))}
        </ul>
      </Section>
      <Section n={3} title="Investigation methodology">
        <ul className="list-disc space-y-1 pl-4">{report.methodology.dataSources.map((d) => <li key={d}>Data source: {d}</li>)}</ul>
        <ol className="list-decimal space-y-1 pl-4">{report.methodology.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        <div className="flex flex-wrap items-start gap-2 rounded-md border border-line bg-canvas p-2.5">
          <Badge tone={report.methodology.internalTransactions.status === 'INCLUDED' ? 'ok' : 'warn'}>Internal transactions: {report.methodology.internalTransactions.status.toLowerCase()}</Badge>
          <span className="min-w-0 flex-1">{report.methodology.internalTransactions.statement}</span>
        </div>
        <div className="rounded-md border border-line bg-canvas p-2.5">
          <div className="mb-1 text-2xs uppercase tracking-widest text-faint">Rule set {report.methodology.ruleSetVersion}</div>
          <ul className="space-y-1">{report.methodology.rules.map((r) => <li key={r.id}><span className="font-mono text-ink">{r.id}</span> v{r.version}: {r.summary}</li>)}</ul>
        </div>
      </Section>
      <Section n={4} title="Transaction timeline">
        {report.timeline.length === 0 ? <p>No transactions are referenced by findings or evidence yet.</p> : (
          <ol className="space-y-1.5 border-l border-line-strong pl-3">
            {report.timeline.map((t) => (
              <li key={t.hash} className="relative">
                <span className="absolute -left-[17px] top-1.5 h-1.5 w-1.5 rounded-full bg-cyan" />
                <div className="flex flex-wrap items-center gap-x-2"><span className="tabular-nums text-ink">{fmtDateUtc(t.at)}</span><span className="text-ink">{t.amount}</span>{!t.success && <Badge tone="bad">failed</Badge>}{t.evidenceId && <Badge tone="ok">{t.evidenceId}</Badge>}</div>
                <div className="font-mono text-2xs">{shortHash(t.hash)} · {shortAddr(t.from)} to {t.to ? shortAddr(t.to) : 'contract creation'} · block {t.blockNumber}</div>
              </li>
            ))}
          </ol>
        )}
      </Section>
      <Section n={5} title="Fund flow">
        <p>{report.fundFlow.nodeCount} wallets and {report.fundFlow.edgeCount} aggregated flows ({report.fundFlow.internalFlowCount} internal). Largest flows:</p>
        <ul className="space-y-0.5 font-mono text-2xs">
          {report.fundFlow.topFlows.slice(0, 12).map((f) => <li key={`${f.from}${f.to}${f.asset}${f.internal}`}>{shortAddr(f.from)} to {shortAddr(f.to)} · {f.total} {f.asset}{f.internal ? ' (internal)' : ''} · {f.count}x</li>)}
        </ul>
        <p className="text-faint">The interactive graph is available in the Fund Flow tab. The PDF includes a static diagram.</p>
      </Section>
      <Section n={6} title="Findings and supporting evidence">
        {report.findings.length === 0 ? <p>No rule produced a finding.</p> : (
          <ul className="space-y-3">
            {report.findings.map((f) => (
              <li key={f.id} className="rounded-md border border-line bg-canvas p-3">
                <div className="flex flex-wrap items-center gap-2"><span className="text-[13px] font-medium text-ink">{f.title}</span><PriorityBadge priority={f.priority} /><Badge tone="blue" className="font-mono normal-case tracking-normal">{f.ruleId} v{f.ruleVersion}</Badge></div>
                <p className="mt-1">{f.description}</p>
                <p className="mt-1 text-faint">Transactions: {f.txHashes.slice(0, 3).map(shortHash).join(', ')}{f.txHashes.length > 3 ? ` +${f.txHashes.length - 3}` : ''} · Evidence: {f.evidenceIds.length ? f.evidenceIds.join(', ') : 'none saved'}</p>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section n={7} title="Evidence records and source references">
        {report.evidence.length === 0 ? <p>No evidence records preserved.</p> : (
          <ul className="space-y-1.5">
            {report.evidence.map((e) => (
              <li key={e.evidenceId} className="rounded-md border border-line bg-canvas p-2.5">
                <span className="font-mono font-medium text-cyan">{e.evidenceId}</span> · block {e.blockNumber} · {e.verification.replace(/_/g, ' ').toLowerCase()}
                <div className="mt-0.5 break-all font-mono text-2xs">tx {e.txHash}</div>
                <div className="break-all font-mono text-2xs">sha256 {e.sha256}</div>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {report.notes.length > 0 && (
        <Section n={8} title="Investigator notes">
          {report.notes.map((x) => <p key={x.at + x.body}><span className="text-faint">{fmtDateUtc(x.at)} · {x.author}:</span> <span className="text-ink/90">{x.body}</span></p>)}
        </Section>
      )}
      <Section n={9} title="Limitations and confidence notes">
        <ul className="list-disc space-y-1 pl-4">{report.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
      </Section>
      <Section n={10} title="Integrity and notarization">
        <div className="rounded-md border border-line bg-canvas p-3">
          <div className="text-2xs uppercase tracking-widest text-faint">Evidence manifest hash (v{report.manifest.version})</div>
          <div className="mt-1 flex items-center gap-1 break-all font-mono text-ink">{report.manifest.sha256}<CopyButton text={report.manifest.sha256} /></div>
          <div className="mt-2 text-2xs uppercase tracking-widest text-faint">Report content hash</div>
          <div className="mt-1 flex items-center gap-1 break-all font-mono text-ink">{reportSha256}<CopyButton text={reportSha256} /></div>
        </div>
        <p className="flex flex-wrap items-center gap-2">
          Blockchain notarization:
          <Badge tone={n.status === 'CONFIRMED' ? 'ok' : n.status === 'NOT_NOTARIZED' ? 'neutral' : 'warn'}>{n.status.replace('_', ' ').toLowerCase()}</Badge>
        </p>
        <p>{n.statement}</p>
        {n.status === 'CONFIRMED' && n.txHash && (
          <div className="rounded-md border border-ok/40 bg-ok/5 p-3">
            <div className="text-2xs uppercase tracking-widest text-faint">{n.network ?? 'Onchain'} transaction</div>
            <div className="mt-1 flex items-center gap-1 break-all font-mono text-ink">{n.txHash}<CopyButton text={n.txHash} /></div>
            {n.blockNumber && <div className="mt-1 text-mute">Block {n.blockNumber}</div>}
            {n.explorerUrl && <a href={n.explorerUrl} target="_blank" rel="noopener noreferrer" className="mt-1.5 inline-flex items-center gap-1 font-medium text-cyan hover:underline">View in the block explorer <ExternalLink className="h-3 w-3" /></a>}
          </div>
        )}
      </Section>
    </article>
  )
}
