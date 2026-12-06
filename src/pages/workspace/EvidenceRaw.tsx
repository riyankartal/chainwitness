import { useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CheckCircle2, ShieldAlert, X, XCircle } from 'lucide-react'
import { sha256Hex } from '@shared/canonical'
import { networkOf } from '@shared/networks'
import type { EvidenceDetailDto, EvidenceDto } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { fmtDateUtc, shortHash } from '@/lib/format'
import { VerificationBadge } from '@/components/badges'
import { Button, Card, Empty, HashText, Input, Notice, Spinner, Table, Td, Th } from '@/components/ui'
import type { WorkspaceCtx } from './WorkspaceLayout'

export function EvidenceDetail({ invId, evidenceId, onClose }: { invId: string; evidenceId: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({ queryKey: ['evidence-detail', invId, evidenceId], queryFn: () => api<{ evidence: EvidenceDetailDto }>(`/investigations/${invId}/evidence/${evidenceId}`) })
  const [local, setLocal] = useState<{ hash: string; ok: boolean } | null>(null)
  const e = data?.evidence

  async function recompute() {
    if (!e) return
    const hash = await sha256Hex(e.rawPayload)
    setLocal({ hash, ok: hash === e.sha256 })
  }

  return (
    <aside className="fixed inset-y-0 right-0 z-30 flex w-full max-w-[560px] flex-col border-l border-line-strong bg-panel shadow-2xl" aria-label="Evidence details">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="font-mono text-[13px] font-semibold text-cyan">{evidenceId}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-7 w-7 items-center justify-center rounded text-mute hover:bg-raised hover:text-ink"><X className="h-4 w-4" /></button>
      </header>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {isLoading && <Spinner />}
        {error && <Notice tone="bad">{errorMessage(error)}</Notice>}
        {e && (
          <>
            <dl className="text-xs">
              {([
                ['Network', e.network],
                ['Transaction', <HashText key="h" hash={e.txHash} network={e.network} full />],
                ['Block number', e.blockNumber],
                ['Block hash', <HashText key="b" hash={e.blockHash} link={false} full />],
                ['Block time', fmtDateUtc(e.blockTimestamp)],
                ['Source provider', e.sourceProvider],
                ['Raw reference', <span key="r" className="break-all font-mono text-2xs text-mute">{e.rawReference}</span>],
                ['Collected', fmtDateUtc(e.collectedAt)],
                ['Verification', <VerificationBadge key="v" v={e.verification} />],
              ] as [string, React.ReactNode][]).map(([k, v]) => (
                <div key={k} className="grid grid-cols-[110px_1fr] gap-2 border-b border-line/60 py-2">
                  <dt className="text-faint">{k}</dt>
                  <dd className="min-w-0 break-words text-ink">{v}</dd>
                </div>
              ))}
            </dl>
            <div>
              <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-widest text-faint">SHA-256 of canonical raw payload</h3>
              <div className="break-all rounded-md border border-line bg-canvas p-2.5 font-mono text-xs text-ink">{e.sha256}</div>
              <div className="mt-2 flex items-center gap-3">
                <Button size="sm" onClick={() => void recompute()}>Recompute in browser</Button>
                {local && (
                  <span className={`flex items-center gap-1.5 text-xs ${local.ok ? 'text-ok' : 'text-bad'}`}>
                    {local.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    {local.ok ? 'Matches the recorded hash' : `Does not match (${shortHash(local.hash)})`}
                  </span>
                )}
              </div>
            </div>
            <div>
              <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-widest text-faint">Integrity checks</h3>
              <ul className="space-y-1">
                {e.integrityChecks.map((c) => (
                  <li key={c.check} className="flex items-start gap-2 text-xs">
                    {c.ok ? <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ok" /> : <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warn" />}
                    <div className="min-w-0"><span className="font-mono text-ink">{c.check}</span><div className="break-all text-mute">{c.detail}</div></div>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-widest text-faint">Raw evidence payload (immutable)</h3>
              <pre className="max-h-96 overflow-auto rounded-md border border-line bg-canvas p-2.5 font-mono text-2xs text-mute">{JSON.stringify(JSON.parse(e.rawPayload), null, 2)}</pre>
            </div>
          </>
        )}
      </div>
    </aside>
  )
}

function RawEvidenceRows({ invId, rows, onOpen, openId }: { invId: string; rows: EvidenceDto[]; onOpen: (id: string) => void; openId: string | null }) {
  if (rows.length === 0) {
    return (
      <Card>
        <Empty title="No raw evidence preserved yet">Paste a transaction hash above, or open a transaction in the Transactions tab and choose Save as evidence. The provider record plus JSON-RPC transaction, receipt and block header are stored immutably and hashed.</Empty>
      </Card>
    )
  }
  return (
    <Card>
      <Table>
        <thead>
          <tr><Th>ID</Th><Th>Transaction</Th><Th className="text-right">Block</Th><Th>Block time</Th><Th>Source</Th><Th>SHA-256</Th><Th>Status</Th></tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.id} onClick={() => onOpen(e.evidenceId)} className={`cursor-pointer hover:bg-raised/60 ${openId === e.evidenceId ? 'bg-accent/10' : ''}`}>
              <Td className="font-mono font-medium text-cyan">{e.evidenceId}{e.supersedesId && <span className="ml-1 text-2xs text-faint">(re-collected)</span>}</Td>
              <Td><HashText hash={e.txHash} network={e.network} /></Td>
              <Td className="text-right tabular-nums">{e.blockNumber}</Td>
              <Td className="whitespace-nowrap text-mute">{fmtDateUtc(e.blockTimestamp)}</Td>
              <Td className="max-w-[160px] truncate text-mute" >{e.sourceProvider}</Td>
              <Td className="font-mono text-mute" >{e.sha256.slice(0, 12)}...</Td>
              <Td><VerificationBadge v={e.verification} /></Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <span className="sr-only">{invId}</span>
    </Card>
  )
}

const HASH = /^0x[0-9a-fA-F]{64}$/

/** Collect hashed evidence for any transaction on the investigation's network. Works on JSON-RPC alone, so it is available on every network. */
function CollectByHash({ invId, network }: { invId: string; network: string }) {
  const qc = useQueryClient()
  const [hash, setHash] = useState('')
  const valid = HASH.test(hash.trim())
  const collect = useMutation({
    mutationFn: () => api<{ evidence: EvidenceDto; created: boolean }>(`/investigations/${invId}/evidence`, { body: { txHash: hash.trim() } }),
    onSuccess: (r) => {
      toast.success(r.created ? `Saved ${r.evidence.evidenceId}` : `${r.evidence.evidenceId} already preserved (identical content)`)
      setHash('')
      void qc.invalidateQueries({ queryKey: ['evidence', invId] })
      void qc.invalidateQueries({ queryKey: ['inv', invId] })
    },
  })
  return (
    <Card>
      <form
        className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) collect.mutate()
        }}
      >
        <Input value={hash} onChange={(e) => setHash(e.target.value)} placeholder={`Transaction hash on ${networkOf(network).name} (0x...)`} className="font-mono" spellCheck={false} aria-label="Transaction hash to preserve as evidence" />
        <Button type="submit" variant="primary" loading={collect.isPending} disabled={!valid}>Preserve as evidence</Button>
      </form>
      {collect.error && <div className="px-3 pb-3"><Notice tone="bad">{errorMessage(collect.error)}</Notice></div>}
    </Card>
  )
}

export function RawEvidenceTable(props: { invId: string; rows: EvidenceDto[]; onOpen: (id: string) => void; openId: string | null }) {
  const { inv } = useOutletContext<WorkspaceCtx>()
  return (
    <div className="space-y-3">
      <CollectByHash invId={props.invId} network={inv.network} />
      <RawEvidenceRows {...props} />
    </div>
  )
}
