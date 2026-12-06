import { useState } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import type { TransferDto } from '@shared/types'
import { api } from '@/lib/api'
import { networkOf } from '@shared/networks'
import { fmtDate, kindLabel, shortAddr, shortHash, transferAmount } from '@/lib/format'
import { Badge, Button, Card, Empty, Input, Select, Spinner, Table, Td, Th } from '@/components/ui'
import { TxDetailPanel } from '@/components/TxDetailPanel'
import type { WorkspaceCtx } from './WorkspaceLayout'

interface Page {
  total: number
  page: number
  pageSize: number
  transfers: TransferDto[]
}

export default function Transactions() {
  const { inv } = useOutletContext<WorkspaceCtx>()
  const sym = networkOf(inv.network).nativeSymbol
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState(params.get('q') ?? '')
  const [kind, setKind] = useState('')
  const [subject, setSubject] = useState('')
  const [direction, setDirection] = useState('')
  const [page, setPage] = useState(0)
  const qApplied = params.get('q') ?? ''
  const tx = params.get('tx')

  const qs = new URLSearchParams({ page: String(page) })
  if (qApplied) qs.set('q', qApplied)
  if (kind) qs.set('kind', kind)
  if (subject && direction) {
    qs.set('subject', subject)
    qs.set('direction', direction)
  }
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['transactions', inv.id, qs.toString(), inv.counts.transactions, inv.counts.evidence],
    queryFn: () => api<Page>(`/investigations/${inv.id}/transactions?${qs.toString()}`),
    placeholderData: keepPreviousData,
  })

  function applySearch(e: React.FormEvent) {
    e.preventDefault()
    const next = new URLSearchParams(params)
    if (q.trim()) next.set('q', q.trim())
    else next.delete('q')
    setPage(0)
    setParams(next, { replace: true })
  }
  const openTx = (h: string | null) => {
    const next = new URLSearchParams(params)
    if (h) next.set('tx', h)
    else next.delete('tx')
    setParams(next, { replace: true })
  }
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <>
      <Card>
        <form onSubmit={applySearch} className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by hash, exact address or token symbol" className="h-8 pl-9 font-mono text-xs" aria-label="Filter transactions" />
          </div>
          <Select value={kind} onChange={(e) => { setKind(e.target.value); setPage(0) }} className="h-8 w-[130px] text-xs" aria-label="Transfer type">
            <option value="">All types</option>
            <option value="NATIVE">Native {sym} (top-level)</option>
            <option value="INTERNAL">Internal {sym} (contract-executed)</option>
            <option value="ERC20">ERC-20</option>
            <option value="ERC721">ERC-721</option>
            <option value="ERC1155">ERC-1155</option>
          </Select>
          <Select value={subject} onChange={(e) => { setSubject(e.target.value); setPage(0) }} className="h-8 w-[150px] text-xs" aria-label="Subject">
            <option value="">Any subject</option>
            {inv.subjects.map((s) => <option key={s.id} value={s.address}>{shortAddr(s.address)}</option>)}
          </Select>
          <Select value={direction} onChange={(e) => { setDirection(e.target.value); setPage(0) }} className="h-8 w-[120px] text-xs" disabled={!subject} aria-label="Direction">
            <option value="">In and out</option>
            <option value="IN">Incoming</option>
            <option value="OUT">Outgoing</option>
          </Select>
          <Button type="submit" size="sm">Apply</Button>
          {(qApplied || kind || subject) && (
            <Button type="button" size="sm" variant="ghost" onClick={() => { setQ(''); setKind(''); setSubject(''); setDirection(''); setPage(0); const n = new URLSearchParams(params); n.delete('q'); setParams(n, { replace: true }) }}>Clear</Button>
          )}
        </form>
        {isLoading && <Spinner />}
        {data && data.transfers.length === 0 && (
          <Empty title={inv.counts.transactions === 0 ? 'No transfers collected yet' : 'No transfers match these filters'}>
            {inv.counts.transactions === 0 ? 'Run the analysis from the header to retrieve indexed history.' : 'Try clearing a filter.'}
          </Empty>
        )}
        {data && data.transfers.length > 0 && (
          <Table>
            <thead>
              <tr><Th>Time</Th><Th>Hash</Th><Th>Type</Th><Th>From</Th><Th>To</Th><Th className="text-right">Amount</Th><Th className="text-right">Block</Th><Th>Evidence</Th></tr>
            </thead>
            <tbody className={isFetching ? 'opacity-60' : ''}>
              {data.transfers.map((t) => {
                const mine = (a: string | null) => !!a && inv.subjects.some((s) => s.address.toLowerCase() === a.toLowerCase())
                return (
                  <tr key={t.key} onClick={() => openTx(t.hash)} className={`cursor-pointer hover:bg-raised/60 ${tx === t.hash ? 'bg-accent/10' : ''}`}>
                    <Td className="whitespace-nowrap text-mute">{fmtDate(t.timestamp)}</Td>
                    <Td className="font-mono">{shortHash(t.hash)}{!t.success && <Badge tone="bad" className="ml-1.5">failed</Badge>}</Td>
                    <Td><Badge tone={t.kind === 'NATIVE' ? 'blue' : t.kind === 'INTERNAL' ? 'warn' : 'cyan'}>{kindLabel(t.kind)}</Badge></Td>
                    <Td className={`font-mono ${mine(t.from) ? 'text-cyan' : ''}`}>{shortAddr(t.from)}</Td>
                    <Td className={`font-mono ${mine(t.to) ? 'text-cyan' : ''}`}>{t.to ? shortAddr(t.to) : 'contract creation'}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{transferAmount(t, sym)}</Td>
                    <Td className="text-right tabular-nums text-mute">{t.blockNumber}</Td>
                    <Td>{t.hasEvidence ? <Badge tone="ok">saved</Badge> : <span className="text-faint">-</span>}</Td>
                  </tr>
                )
              })}
            </tbody>
          </Table>
        )}
        {data && data.total > data.pageSize && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-2.5 text-xs text-mute">
            <span className="tabular-nums">{data.total} transfers · page {page + 1} of {pages}</span>
            <div className="flex gap-2">
              <Button size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</Button>
              <Button size="sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
            </div>
          </div>
        )}
      </Card>
      {tx && <TxDetailPanel invId={inv.id} hash={tx} network={inv.network} onClose={() => openTx(null)} />}
    </>
  )
}
