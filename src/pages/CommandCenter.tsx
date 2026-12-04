import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Activity, ArrowRight, Plus, Search } from 'lucide-react'
import type { DashboardDto } from '@shared/types'
import { api } from '@/lib/api'
import { fmtDate, shortAddr, timeAgo } from '@/lib/format'
import { Button, Card, CardHeader, Empty, HashText, Input, PageHeader, Spinner, Stat } from '@/components/ui'
import { PriorityBadge, StatusBadge, VerificationBadge } from '@/components/badges'

const ADDR = /^0x[0-9a-fA-F]{40}$/
const HASH = /^0x[0-9a-fA-F]{64}$/

export default function CommandCenter() {
  const nav = useNavigate()
  const [q, setQ] = useState('')
  const { data, isLoading, error } = useQuery({ queryKey: ['dashboard'], queryFn: () => api<DashboardDto>('/dashboard') })

  function search(e: FormEvent) {
    e.preventDefault()
    const v = q.trim()
    if (ADDR.test(v)) void nav(`/investigations/new?address=${v}`)
    else if (HASH.test(v)) void nav(`/investigations/new?tx=${v}`)
    else void nav(`/investigations/new?q=${encodeURIComponent(v)}`)
  }

  return (
    <>
      <PageHeader
        title="Command Center"
        subtitle="Your open cases, latest rule findings and most recently preserved evidence."
        actions={
          <Link to="/investigations/new">
            <Button variant="primary">
              <Plus className="h-3.5 w-3.5" />
              New investigation
            </Button>
          </Link>
        }
      />
      <form onSubmit={search} className="mb-5 flex gap-2">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Start an investigation: paste a wallet address (0x...) or a transaction hash" className="pl-9 font-mono" aria-label="Quick investigation search" />
        </div>
        <Button type="submit" disabled={!q.trim()}>
          Investigate
          <ArrowRight className="h-3.5 w-3.5" />
        </Button>
      </form>

      {isLoading && <Spinner />}
      {error && <Card><Empty title="Could not load the dashboard">{error.message}</Empty></Card>}
      {data && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Total investigations" value={data.totals.investigations} />
            <Stat label="Open cases" value={data.totals.open} />
            <Stat label="Completed" value={data.totals.completed} />
            <Stat label="Evidence records" value={data.totals.evidence} />
          </div>

          <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
            <Card>
              <CardHeader title="Recent investigations" actions={<Link to="/investigations" className="text-xs text-cyan hover:underline">View all</Link>} />
              {data.recentInvestigations.length === 0 ? (
                <Empty title="No investigations yet">Create one from a wallet address or transaction hash. Real indexed history is retrieved from the configured provider.</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {data.recentInvestigations.map((i) => (
                    <li key={i.id}>
                      <Link to={`/investigations/${i.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-raised/60">
                        <div className="min-w-0">
                          <div className="truncate text-[13px] font-medium text-ink">{i.title}</div>
                          <div className="mt-0.5 truncate font-mono text-xs text-mute">{i.subjects.map((s) => shortAddr(s.address)).join(', ')}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 text-xs text-mute">
                          <span className="hidden tabular-nums sm:inline">{i.counts.transactions} transfers</span>
                          <span className="hidden tabular-nums sm:inline">{i.counts.evidence} evidence</span>
                          <StatusBadge status={i.status} />
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <CardHeader title="Recent activity" />
              {data.activity.length === 0 ? (
                <Empty title="No activity yet" icon={<Activity className="h-5 w-5" />} />
              ) : (
                <ul className="divide-y divide-line">
                  {data.activity.map((a) => (
                    <li key={`${a.at}-${a.text}`}>
                      <Link to={`/investigations/${a.investigationId}`} className="block px-4 py-2.5 hover:bg-raised/60">
                        <div className="text-xs text-ink/90">{a.text}</div>
                        <div className="mt-0.5 text-2xs text-faint">{timeAgo(a.at)}</div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader title="Latest findings" hint="Neutral rule observations that warrant human review." />
              {data.latestFindings.length === 0 ? (
                <Empty title="No findings yet">Findings appear after an investigation has been analyzed.</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {data.latestFindings.map((f) => (
                    <li key={f.id}>
                      <Link to={`/investigations/${f.investigationId}`} className="block px-4 py-2.5 hover:bg-raised/60">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium">{f.title}</span>
                          <PriorityBadge priority={f.priority} />
                        </div>
                        <div className="mt-0.5 truncate text-xs text-mute">{f.investigationTitle} · rule {f.ruleId} v{f.ruleVersion}</div>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card>
              <CardHeader title="Recent evidence records" actions={<Link to="/evidence" className="text-xs text-cyan hover:underline">Evidence Vault</Link>} />
              {data.recentEvidence.length === 0 ? (
                <Empty title="No evidence preserved yet">Open a transaction in an investigation and save it as evidence.</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {data.recentEvidence.map((e) => (
                    <li key={e.id} className="px-4 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-medium text-cyan">{e.evidenceId}</span>
                        <VerificationBadge v={e.verification} />
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2 text-xs text-mute">
                        <HashText hash={e.txHash} network={e.network} />
                        <span className="shrink-0">{fmtDate(e.collectedAt)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  )
}
