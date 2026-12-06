import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArchiveRestore, X } from 'lucide-react'
import { toast } from 'sonner'
import type { EvidenceDto, FindingDto, TransferDto } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { networkOf } from '@shared/networks'
import { fmtDateUtc, kindLabel, transferAmount } from '@/lib/format'
import { PriorityBadge, VerificationBadge } from './badges'
import { AddressText, Badge, Button, HashText, Notice, Spinner } from './ui'

interface Detail {
  hash: string
  transfers: (TransferDto & { raw: unknown })[]
  evidence: EvidenceDto[]
  findings: FindingDto[]
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] items-start gap-2 border-b border-line/60 py-2 text-xs">
      <dt className="text-faint">{k}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  )
}

export function TxDetailPanel({ invId, hash, network, onClose }: { invId: string; hash: string; network: string; onClose: () => void }) {
  const sym = networkOf(network).nativeSymbol
  const qc = useQueryClient()
  const [showRaw, setShowRaw] = useState(false)
  const { data, isLoading, error } = useQuery({ queryKey: ['tx', invId, hash], queryFn: () => api<Detail>(`/investigations/${invId}/transactions/${hash}`) })
  const save = useMutation({
    mutationFn: () => api<{ evidence: EvidenceDto; created: boolean }>(`/investigations/${invId}/evidence`, { body: { txHash: hash } }),
    onSuccess: (r) => {
      toast.success(r.created ? `Saved as ${r.evidence.evidenceId}` : `Already preserved as ${r.evidence.evidenceId} (identical content)`)
      void qc.invalidateQueries({ queryKey: ['tx', invId, hash] })
      void qc.invalidateQueries({ queryKey: ['evidence', invId] })
      void qc.invalidateQueries({ queryKey: ['inv', invId] })
      void qc.invalidateQueries({ queryKey: ['transactions', invId] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const first = data?.transfers.find((t) => t.kind === 'NATIVE') ?? data?.transfers[0]

  return (
    <aside className="fixed inset-y-0 right-0 z-30 flex w-full max-w-[460px] flex-col border-l border-line-strong bg-panel shadow-2xl" aria-label="Transaction details">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 className="text-[13px] font-semibold">Transaction details</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="flex h-7 w-7 items-center justify-center rounded text-mute hover:bg-raised hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {isLoading && <Spinner />}
        {error && <Notice tone="bad">{errorMessage(error)}</Notice>}
        {data && (
          <div className="space-y-4">
            <dl>
              <Row k="Hash"><HashText hash={hash} network={network} full /></Row>
              {first && (
                <>
                  <Row k="Block">{first.blockNumber}</Row>
                  <Row k="Timestamp">{fmtDateUtc(first.timestamp)}</Row>
                  <Row k="Status">{first.success ? <Badge tone="ok">Success</Badge> : <Badge tone="bad">Failed</Badge>}</Row>
                  {first.method && <Row k="Method">{first.method}</Row>}
                  {first.feeWei && <Row k="Fee">{transferAmount({ kind: 'NATIVE', value: first.feeWei, tokenDecimals: null, tokenSymbol: null, tokenId: null }, sym)}</Row>}
                  <Row k="Source">{first.sourceProvider} (collected for <span className="font-mono">{first.collectedFor.slice(0, 8)}...</span>)</Row>
                </>
              )}
            </dl>

            <div>
              <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-widest text-faint">Movements ({data.transfers.length})</h3>
              <ul className="space-y-2">
                {data.transfers.map((t) => (
                  <li key={t.key} className="rounded-md border border-line bg-canvas p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{transferAmount(t, sym)}</span>
                      <Badge tone={t.kind === 'NATIVE' ? 'blue' : t.kind === 'INTERNAL' ? 'warn' : 'cyan'}>{kindLabel(t.kind)}{t.kind === 'INTERNAL' && t.method ? ` ${t.method}` : ''}</Badge>
                    </div>
                    <div className="mt-1.5 space-y-1 text-mute">
                      <div className="flex items-center gap-1.5"><span className="w-8 text-faint">from</span><AddressText address={t.from} network={network} /></div>
                      {t.to && <div className="flex items-center gap-1.5"><span className="w-8 text-faint">to</span><AddressText address={t.to} network={network} /></div>}
                      {t.tokenAddress && <div className="flex items-center gap-1.5"><span className="w-8 text-faint">token</span><AddressText address={t.tokenAddress} network={network} /></div>}
                    </div>
                  </li>
                ))}
                {data.transfers.length === 0 && <li className="text-xs text-mute">This hash is preserved as evidence but has no collected transfer rows.</li>}
              </ul>
            </div>

            {data.findings.length > 0 && (
              <div>
                <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-widest text-faint">Referenced by findings</h3>
                <ul className="space-y-1.5">
                  {data.findings.map((f) => (
                    <li key={f.id} className="flex items-center justify-between gap-2 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs">
                      <span className="truncate">{f.title}</span>
                      <PriorityBadge priority={f.priority} />
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <h3 className="mb-1.5 text-2xs font-medium uppercase tracking-widest text-faint">Evidence</h3>
              {data.evidence.length === 0 ? (
                <p className="text-xs text-mute">Not yet preserved. Saving collects the provider record plus JSON-RPC transaction, receipt and block header, then hashes it with SHA-256.</p>
              ) : (
                <ul className="space-y-1.5">
                  {data.evidence.map((e) => (
                    <li key={e.id} className="rounded-md border border-line bg-canvas px-2.5 py-2 text-xs">
                      <div className="flex items-center justify-between">
                        <Link to={`/investigations/${invId}/evidence?open=${e.evidenceId}`} className="font-mono font-medium text-cyan hover:underline">{e.evidenceId}</Link>
                        <VerificationBadge v={e.verification} />
                      </div>
                      <div className="mt-1 break-all font-mono text-2xs text-faint">sha256 {e.sha256}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <button type="button" className="text-xs text-cyan hover:underline" onClick={() => setShowRaw((v) => !v)}>
                {showRaw ? 'Hide' : 'Show'} stored provider payload
              </button>
              {showRaw && <pre className="mt-2 max-h-72 overflow-auto rounded-md border border-line bg-canvas p-2.5 font-mono text-2xs text-mute">{JSON.stringify(data.transfers.map((t) => t.raw), null, 2)}</pre>}
            </div>
          </div>
        )}
      </div>
      <footer className="border-t border-line p-3">
        <Button variant="primary" className="w-full" onClick={() => save.mutate()} loading={save.isPending}>
          <ArchiveRestore className="h-3.5 w-3.5" />
          {data && data.evidence.length > 0 ? 'Re-collect as evidence' : 'Save as evidence'}
        </Button>
      </footer>
    </aside>
  )
}
