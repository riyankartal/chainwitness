import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, FileCheck2, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { ManifestDto, VerificationResult } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { downloadFile, fmtDate } from '@/lib/format'
import { NotarizationStatus, useNotarizations } from '@/components/Notarization'
import { Badge, Button, Card, CardHeader, CopyButton, Empty, Spinner } from '@/components/ui'

export function ManifestPanel({ invId }: { invId: string }) {
  const qc = useQueryClient()
  const [results, setResults] = useState<Record<string, VerificationResult>>({})
  const list = useQuery({ queryKey: ['manifests', invId], queryFn: () => api<{ manifests: ManifestDto[] }>(`/investigations/${invId}/manifests`) })
  const nota = useNotarizations(invId)

  const create = useMutation({
    mutationFn: () => api<{ manifest: ManifestDto; created: boolean }>(`/investigations/${invId}/manifests`, { method: 'POST', body: {} }),
    onSuccess: (r) => {
      toast.success(r.created ? `Manifest v${r.manifest.version} sealed` : `No changes since manifest v${r.manifest.version}. Reusing it.`)
      void qc.invalidateQueries({ queryKey: ['manifests', invId] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const verify = useMutation({
    mutationFn: (mid: string) => api<{ result: VerificationResult }>(`/investigations/${invId}/manifests/${mid}/verify`, { method: 'POST', body: {} }),
    onSuccess: (r) => setResults((p) => ({ ...p, [r.result.manifestId]: r.result })),
    onError: (e) => toast.error(errorMessage(e)),
  })
  async function exportManifest(m: ManifestDto) {
    const r = await api<{ canonicalJson: string }>(`/investigations/${invId}/manifests/${m.id}`)
    downloadFile(`evidence-manifest-v${m.version}.json`, r.canonicalJson)
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Evidence manifests"
          hint="A manifest is the canonical JSON of every evidence record, finding and note, hashed with SHA-256. Versions are append-only."
          actions={<Button variant="primary" size="sm" loading={create.isPending} onClick={() => create.mutate()}><FileCheck2 className="h-3.5 w-3.5" />Generate manifest</Button>}
        />
        {list.isLoading && <Spinner />}
        {list.data && list.data.manifests.length === 0 && <Empty title="No manifest yet">Generate one after saving evidence. Generating again with unchanged content reuses the latest version.</Empty>}
        <ul className="divide-y divide-line">
          {list.data?.manifests.map((m) => {
            const r = results[m.id]
            return (
              <li key={m.id} className="px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2"><span className="text-[13px] font-semibold text-ink">Version {m.version}</span><span className="text-faint">{fmtDate(m.createdAt)}</span></div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => verify.mutate(m.id)} loading={verify.isPending && verify.variables === m.id}>Verify hash</Button>
                    <Button size="sm" variant="ghost" onClick={() => void exportManifest(m)}>Download canonical JSON</Button>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-1 break-all rounded-md border border-line bg-canvas px-2.5 py-1.5 font-mono text-xs text-ink">SHA-256 {m.sha256}<CopyButton text={m.sha256} label="Copy manifest hash" /></div>
                <p className="mt-1.5 text-mute">{m.evidenceCount} evidence · {m.findingCount} findings · {m.noteCount} notes{m.previousId ? '' : ' · first version'}</p>
                {nota.data && <NotarizationStatus invId={invId} manifestId={m.id} records={nota.data.records} info={nota.data.info} />}
                {r && (
                  <div className={`mt-2 rounded-md border p-2.5 ${r.allOk ? 'border-ok/40 bg-ok/5' : 'border-bad/40 bg-bad/5'}`}>
                    <div className={`flex items-center gap-1.5 font-medium ${r.allOk ? 'text-ok' : 'text-bad'}`}>
                      {r.allOk ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                      {r.allOk ? 'Recomputed hashes match the original manifest' : 'Verification failed'}
                    </div>
                    <p className="mt-1 break-all font-mono text-2xs text-mute">stored {r.storedSha256}<br />recomputed {r.recomputedSha256}</p>
                    <ul className="mt-1.5 space-y-0.5">
                      {r.evidence.map((e) => (
                        <li key={e.evidenceId} className="flex items-center gap-1.5 text-mute">
                          {e.ok ? <CheckCircle2 className="h-3 w-3 text-ok" /> : <XCircle className="h-3 w-3 text-bad" />}
                          <span className="font-mono">{e.evidenceId}</span>{e.reason && <span className="text-bad">{e.reason}</span>}
                        </li>
                      ))}
                    </ul>
                    {r.addedSince.length > 0 && <p className="mt-1.5 text-mute">Added after this manifest: {r.addedSince.join(', ')}</p>}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </Card>
      <Card>
        <CardHeader title="Blockchain notarization" actions={<Badge tone={nota.data?.info.enabled ? 'ok' : 'neutral'}>{nota.data?.info.enabled ? 'enabled' : 'not configured'}</Badge>} />
        <div className="space-y-1.5 p-4 text-xs text-mute">
          <p>{nota.data?.info.message ?? 'Loading'}</p>
          {nota.data?.info.contractUrl && <p>Registry contract on {nota.data.info.network}: <a className="font-mono text-cyan hover:underline" href={nota.data.info.contractUrl} target="_blank" rel="noopener noreferrer">{nota.data.info.contractAddress}</a></p>}
          {nota.data?.info.notaryUrl && <p>Submitting wallet: <a className="font-mono text-cyan hover:underline" href={nota.data.info.notaryUrl} target="_blank" rel="noopener noreferrer">{nota.data.info.notaryAddress}</a></p>}
          <p className="text-faint">Anyone can record a hash first, so a record proves a manifest existed by that time. It does not prove who owns the evidence.</p>
        </div>
      </Card>
    </div>
  )
}
