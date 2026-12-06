import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, Loader2, ShieldCheck, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { NotarizationDto, NotarizationVerifyResult, NotaryInfo } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { fmtDateUtc } from '@/lib/format'
import { Badge, Button, CopyButton, Notice } from './ui'

export interface NotarizationsData {
  info: NotaryInfo
  records: NotarizationDto[]
}

/** Polls while any record is still PENDING so the UI flips to "notarized" only when the server confirms it onchain. */
export function useNotarizations(invId: string) {
  return useQuery({
    queryKey: ['notarizations', invId],
    queryFn: () => api<NotarizationsData>(`/investigations/${invId}/notarizations`),
    refetchInterval: (q) => (q.state.data?.records.some((r) => r.status === 'PENDING') ? 2500 : false),
  })
}

export const latestFor = (records: NotarizationDto[], manifestId: string): NotarizationDto | undefined =>
  records.filter((r) => r.manifestId === manifestId).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0]

export function ConfirmedDetails({ n, info }: { n: NotarizationDto; info?: NotaryInfo }) {
  return (
    <dl className="mt-2 space-y-1.5 text-xs">
      <div className="grid grid-cols-[96px_1fr] gap-2"><dt className="text-faint">Network</dt><dd className="text-ink">{info?.network ?? 'Arc Testnet'}</dd></div>
      <div className="grid grid-cols-[96px_1fr] items-center gap-2"><dt className="text-faint">Transaction</dt><dd className="min-w-0"><span className="inline-flex max-w-full items-center gap-1 font-mono text-xs"><span className="truncate" title={n.txHash ?? ''}>{n.txHash}</span>{n.txHash && <CopyButton text={n.txHash} label="Copy transaction hash" />}</span></dd></div>
      <div className="grid grid-cols-[96px_1fr] gap-2"><dt className="text-faint">Block</dt><dd className="tabular-nums text-ink">{n.blockNumber}</dd></div>
      <div className="grid grid-cols-[96px_1fr] gap-2"><dt className="text-faint">Verified</dt><dd className="text-ink">{n.verifiedAt ? fmtDateUtc(n.verifiedAt) : 'n/a'}</dd></div>
      {n.explorerTxUrl && (
        <div>
          <a href={n.explorerTxUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-cyan hover:underline">
            View transaction in the explorer <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      )}
    </dl>
  )
}

export function NotarizationStatus({ invId, manifestId, records, info }: { invId: string; manifestId: string; records: NotarizationDto[]; info: NotaryInfo }) {
  const qc = useQueryClient()
  const [result, setResult] = useState<NotarizationVerifyResult | null>(null)
  const latest = latestFor(records, manifestId)

  const start = useMutation({
    mutationFn: () => api<{ notarization: NotarizationDto }>(`/investigations/${invId}/manifests/${manifestId}/notarize`, { method: 'POST', body: {} }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['notarizations', invId] }),
    onError: (e) => toast.error(errorMessage(e)),
  })
  const verify = useMutation({
    mutationFn: () => api<{ result: NotarizationVerifyResult }>(`/investigations/${invId}/manifests/${manifestId}/notarization/verify`, { method: 'POST', body: {} }),
    onSuccess: (r) => setResult(r.result),
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (!info.enabled) return <p className="mt-2 text-xs text-mute">{info.message}</p>

  return (
    <div className="mt-2 rounded-md border border-line bg-canvas p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-2xs font-medium uppercase tracking-widest text-faint">Blockchain notarization</span>
          {latest?.status === 'CONFIRMED' && <Badge tone="ok">Notarized (confirmed onchain)</Badge>}
          {latest?.status === 'PENDING' && <Badge tone="warn">Pending, not notarized yet</Badge>}
          {latest?.status === 'FAILED' && <Badge tone="bad">Failed, not notarized</Badge>}
          {!latest && <Badge>Not notarized</Badge>}
        </div>
        <div className="flex flex-wrap gap-2">
          {latest?.status !== 'CONFIRMED' && latest?.status !== 'PENDING' && (
            <Button size="sm" variant="primary" loading={start.isPending} onClick={() => start.mutate()}>
              <ShieldCheck className="h-3.5 w-3.5" />
              {latest?.status === 'FAILED' ? 'Retry notarization' : `Notarize on ${info.network}`}
            </Button>
          )}
          <Button size="sm" loading={verify.isPending} onClick={() => verify.mutate()}>Verify onchain</Button>
        </div>
      </div>
      {latest?.status === 'PENDING' && (
        <p className="mt-2 flex items-center gap-2 text-mute"><Loader2 className="h-3.5 w-3.5 animate-spin text-cyan" />Transaction {latest.circleState?.toLowerCase() ?? 'submitted'}. Waiting for onchain confirmation. Nothing is marked notarized until the contract record is verified.</p>
      )}
      {latest?.status === 'FAILED' && <div className="mt-2"><Notice tone="bad">{latest.error ?? 'The notarization transaction did not complete.'}</Notice></div>}
      {latest?.status === 'CONFIRMED' && <ConfirmedDetails n={latest} info={info} />}
      {result && (
        <div className={`mt-3 rounded-md border p-2.5 ${result.conclusion === 'VERIFIED' ? 'border-ok/40 bg-ok/5' : 'border-warn/40 bg-warn/5'}`}>
          <p className={`flex items-center gap-1.5 font-medium ${result.conclusion === 'VERIFIED' ? 'text-ok' : 'text-warn'}`}>
            {result.conclusion === 'VERIFIED' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
            {{ VERIFIED: 'The contract record matches this manifest', NOT_FOUND_ONCHAIN: 'No record for this manifest hash exists onchain', MANIFEST_MODIFIED: 'The stored manifest no longer matches its hash', MISMATCH: 'An onchain record exists but was not submitted by this app for this case' }[result.conclusion]}
          </p>
          <p className="mt-1 break-all font-mono text-2xs text-mute">hash {result.manifestSha256}</p>
          {result.onchain.exists && <p className="mt-0.5 break-all text-2xs text-mute">submitter {result.onchain.submitter} · recorded {result.onchain.timestamp ? fmtDateUtc(result.onchain.timestamp) : 'n/a'}</p>}
        </div>
      )}
    </div>
  )
}
