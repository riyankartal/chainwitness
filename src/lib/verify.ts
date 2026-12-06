import { canonicalize, sha256Hex, toCanonicalValue } from '@shared/canonical'
import type { ReportExport } from '@shared/report'

export interface VerifyCheck {
  label: string
  ok: boolean
  detail: string
}

/** Independent, offline verification of a ChainWitness JSON export. Uses only the file contents and SHA-256. */
export async function verifyExport(input: unknown): Promise<VerifyCheck[]> {
  const checks: VerifyCheck[] = []
  const x = input as Partial<ReportExport> | null
  if (!x || x.format !== 'chainwitness.export/v1' || !x.report || !x.manifest || !Array.isArray(x.evidence) || !x.reportCanonicalJson || !x.reportSha256) {
    return [{ label: 'File format', ok: false, detail: 'Not a ChainWitness export (expected format chainwitness.export/v1).' }]
  }
  checks.push({ label: 'File format', ok: true, detail: 'chainwitness.export/v1' })

  const reportHash = await sha256Hex(x.reportCanonicalJson)
  checks.push({ label: 'Report hash', ok: reportHash === x.reportSha256, detail: `recomputed ${reportHash}` })

  const reRendered = canonicalize(toCanonicalValue(x.report))
  checks.push({ label: 'Report content matches its canonical form', ok: reRendered === x.reportCanonicalJson, detail: 'The displayed report equals the hashed bytes.' })

  const manifestHash = await sha256Hex(x.manifest.canonicalJson)
  checks.push({ label: 'Evidence manifest hash', ok: manifestHash === x.manifest.sha256, detail: `recomputed ${manifestHash}` })
  checks.push({ label: 'Report references this manifest', ok: x.report.manifest.sha256 === x.manifest.sha256, detail: `report cites ${x.report.manifest.sha256}` })

  let listed: { evidenceId: string; sha256: string }[] = []
  try {
    listed = (JSON.parse(x.manifest.canonicalJson) as { evidence: { evidenceId: string; sha256: string }[] }).evidence
  } catch {
    checks.push({ label: 'Manifest parses', ok: false, detail: 'Manifest JSON is invalid.' })
  }
  const byId = new Map(x.evidence.map((e) => [e.evidenceId, e]))
  for (const l of listed) {
    const e = byId.get(l.evidenceId)
    if (!e) {
      checks.push({ label: `Evidence ${l.evidenceId}`, ok: false, detail: 'Raw payload missing from export.' })
      continue
    }
    const h = await sha256Hex(e.rawPayload)
    checks.push({ label: `Evidence ${l.evidenceId}`, ok: h === l.sha256 && e.sha256 === l.sha256, detail: `recomputed ${h}` })
  }
  checks.push({ label: 'Blockchain notarization', ok: true, detail: x.report.notarization.status === 'CONFIRMED' ? 'Report claims a verified notarization. Check the transaction independently.' : 'Not notarized (no onchain claim is made).' })
  return checks
}
