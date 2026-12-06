import { useState } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Download, FileJson, FilePlus2, FileText, ShieldCheck, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import type { ReportExport } from '@shared/report'
import type { ManifestDto, NotarizationDto, ReportVersionDto } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { downloadFile, fmtDate } from '@/lib/format'
import { buildReportPdf } from '@/lib/pdf'
import { verifyExport, type VerifyCheck } from '@/lib/verify'
import { useNotarizations } from '@/components/Notarization'
import { ReportView } from '@/components/ReportView'
import { Button, Card, CardHeader, Empty, Notice, Spinner } from '@/components/ui'
import type { WorkspaceCtx } from './WorkspaceLayout'

export function VerifyPanel({ initial }: { initial?: ReportExport | null }) {
  const [checks, setChecks] = useState<VerifyCheck[] | null>(null)
  const [name, setName] = useState<string | null>(null)
  const run = async (data: unknown, label: string) => {
    setName(label)
    setChecks(await verifyExport(data))
  }
  const onFile = async (f: File | undefined) => {
    if (!f) return
    try {
      await run(JSON.parse(await f.text()) as unknown, f.name)
    } catch {
      setName(f.name)
      setChecks([{ label: 'File format', ok: false, detail: 'The file is not valid JSON.' }])
    }
  }
  const allOk = checks?.every((c) => c.ok)
  return (
    <Card>
      <CardHeader title="Verify an export" hint="Recomputes every SHA-256 locally in your browser from the file alone. Nothing is sent to the server." />
      <div className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong bg-raised px-3 text-xs font-medium text-ink hover:bg-line">
            <ShieldCheck className="h-3.5 w-3.5" />
            Choose JSON export
            <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          {initial && <Button size="sm" variant="ghost" onClick={() => void run(initial, 'selected report version')}>Verify the selected version</Button>}
        </div>
        {checks && (
          <div className={`rounded-md border p-3 ${allOk ? 'border-ok/40 bg-ok/5' : 'border-bad/40 bg-bad/5'}`}>
            <p className={`mb-2 flex items-center gap-1.5 text-xs font-semibold ${allOk ? 'text-ok' : 'text-bad'}`}>
              {allOk ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              {allOk ? 'All recomputed hashes match' : 'Verification failed'} ({name})
            </p>
            <ul className="space-y-1">
              {checks.map((c) => (
                <li key={c.label} className="flex items-start gap-1.5 text-xs">
                  {c.ok ? <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0 text-ok" /> : <XCircle className="mt-0.5 h-3 w-3 shrink-0 text-bad" />}
                  <div className="min-w-0"><span className="text-ink">{c.label}</span><div className="break-all font-mono text-2xs text-faint">{c.detail}</div></div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  )
}

export default function Report() {
  const { inv } = useOutletContext<WorkspaceCtx>()
  const qc = useQueryClient()
  const [selected, setSelected] = useState<string | null>(null)
  const list = useQuery({ queryKey: ['reports', inv.id], queryFn: () => api<{ reports: ReportVersionDto[] }>(`/investigations/${inv.id}/reports`) })
  const activeId = selected ?? list.data?.reports[0]?.id ?? null
  const detail = useQuery({ queryKey: ['report', inv.id, activeId], enabled: !!activeId, queryFn: () => api<ReportExport>(`/investigations/${inv.id}/reports/${activeId}`) })

  const nota = useNotarizations(inv.id)
  const [step, setStep] = useState<string | null>(null)

  /** Seals the manifest, notarizes it (when enabled) and waits for onchain confirmation, then generates the report. */
  const seal = useMutation({
    mutationFn: async (notarize: boolean) => {
      setStep('Sealing the evidence manifest')
      const m = await api<{ manifest: ManifestDto }>(`/investigations/${inv.id}/manifests`, { method: 'POST', body: {} })
      let outcome: NotarizationDto | null = null
      if (notarize) {
        try {
          setStep('Submitting the manifest hash to Arc Testnet')
          let n = (await api<{ notarization: NotarizationDto }>(`/investigations/${inv.id}/manifests/${m.manifest.id}/notarize`, { method: 'POST', body: {} })).notarization
          const deadline = Date.now() + 120_000
          while (n.status === 'PENDING' && Date.now() < deadline) {
            setStep('Waiting for onchain confirmation')
            await new Promise((r) => setTimeout(r, 2500))
            n = (await api<{ notarization: NotarizationDto }>(`/investigations/${inv.id}/notarizations/${n.id}`)).notarization
          }
          outcome = n
        } catch (e) {
          toast.error(`Notarization did not complete: ${errorMessage(e)}`)
        }
      }
      setStep('Generating the report')
      const rep = await api<{ report: ReportVersionDto }>(`/investigations/${inv.id}/reports`, { method: 'POST', body: {} })
      return { report: rep.report, outcome }
    },
    onSuccess: ({ report, outcome }) => {
      if (outcome?.status === 'CONFIRMED') toast.success(`Notarized onchain and report v${report.version} generated`)
      else if (outcome?.status === 'PENDING') toast.warning(`Report v${report.version} generated. The notarization is still pending, so it is not marked notarized.`)
      else if (outcome?.status === 'FAILED') toast.error(`Report v${report.version} generated, but notarization failed: ${outcome.error ?? 'unknown error'}`)
      else toast.success(`Report v${report.version} generated (manifest v${report.manifestVersion})`)
      setSelected(report.id)
      void qc.invalidateQueries({ queryKey: ['reports', inv.id] })
      void qc.invalidateQueries({ queryKey: ['manifests', inv.id] })
      void qc.invalidateQueries({ queryKey: ['notarizations', inv.id] })
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setStep(null),
  })
  const canNotarize = nota.data?.info.enabled === true

  const slug = inv.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'investigation'
  const exp = detail.data

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-xs text-mute">Each report version is pinned to an evidence manifest and stored immutably. Generating a report seals the current evidence, findings and notes into a new manifest if anything changed.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" loading={seal.isPending} onClick={() => seal.mutate(canNotarize)}><FilePlus2 className="h-3.5 w-3.5" />{canNotarize ? 'Seal, notarize and generate' : 'Generate report'}</Button>
          {canNotarize && <Button loading={seal.isPending} onClick={() => seal.mutate(false)}>Generate without notarizing</Button>}
          {exp && (
            <>
              <Button onClick={() => downloadFile(`chainwitness-${slug}-v${list.data?.reports.find((r) => r.id === activeId)?.version ?? 1}.json`, JSON.stringify(exp, null, 2))}><FileJson className="h-3.5 w-3.5" />Export JSON</Button>
              <Button onClick={() => buildReportPdf(exp.report, exp.reportSha256).save(`chainwitness-${slug}.pdf`)}><FileText className="h-3.5 w-3.5" />Export PDF</Button>
            </>
          )}
        </div>
      </div>
      {step && <Notice tone="blue" title="In progress">{step}. A manifest is shown as notarized only after the transaction is confirmed onchain.</Notice>}
      {inv.counts.evidence === 0 && <Notice tone="warn" title="No evidence preserved yet">A report can be generated, but it will contain findings without supporting evidence records. Save relevant transactions as evidence first.</Notice>}
      {list.isLoading && <Spinner />}
      {list.data && list.data.reports.length === 0 && (
        <Card><Empty title="No report generated yet" icon={<Download className="h-5 w-5" />}>Generate the first version to preview it here and export it as PDF or JSON.</Empty></Card>
      )}
      {list.data && list.data.reports.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-[240px_1fr]">
          <Card className="self-start">
            <CardHeader title="Versions" />
            <ul className="divide-y divide-line">
              {list.data.reports.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setSelected(r.id)} className={`w-full px-4 py-2.5 text-left text-xs hover:bg-raised/60 ${r.id === activeId ? 'bg-accent/10' : ''}`}>
                    <div className="font-medium text-ink">Report v{r.version}</div>
                    <div className="text-faint">{fmtDate(r.createdAt)} · manifest v{r.manifestVersion}</div>
                  </button>
                </li>
              ))}
            </ul>
          </Card>
          <div className="min-w-0 space-y-4">
            {detail.isLoading && <Spinner />}
            {detail.error && <Notice tone="bad">{errorMessage(detail.error)}</Notice>}
            {exp && <ReportView report={exp.report} reportSha256={exp.reportSha256} />}
            <VerifyPanel initial={exp} />
          </div>
        </div>
      )}
      {list.data?.reports.length === 0 && <VerifyPanel />}
    </div>
  )
}
