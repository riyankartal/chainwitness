import { jsPDF } from 'jspdf'
import type { ReportContent } from '@shared/report'

const M = 16
const W = 210
const BODY = W - M * 2

const short = (s: string, a = 8, b = 6): string => (s.length > a + b + 3 ? `${s.slice(0, a)}...${s.slice(-b)}` : s)
// The built-in PDF fonts are Latin-1 only: map typographic dashes and quotes to ASCII instead of printing '?'.
const ascii = (s: string): string =>
  s
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E\n]/g, '?')

export function buildReportPdf(report: ReportContent, reportSha256: string): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = M

  const ensure = (h: number) => {
    if (y + h > 287) {
      doc.addPage()
      y = M
    }
  }
  const text = (s: string, o: { size?: number; bold?: boolean; color?: [number, number, number]; mono?: boolean; gap?: number; indent?: number } = {}) => {
    doc.setFont(o.mono ? 'courier' : 'helvetica', o.bold ? 'bold' : 'normal')
    doc.setFontSize(o.size ?? 9.5)
    doc.setTextColor(...(o.color ?? [30, 41, 59]))
    const lines = doc.splitTextToSize(ascii(s), BODY - (o.indent ?? 0)) as string[]
    const lh = (o.size ?? 9.5) * 0.46
    for (const l of lines) {
      ensure(lh)
      doc.text(l, M + (o.indent ?? 0), y)
      y += lh
    }
    y += o.gap ?? 1.5
  }
  const h2 = (s: string) => {
    ensure(14)
    y += 3
    doc.setDrawColor(34, 211, 238)
    doc.setLineWidth(0.5)
    doc.line(M, y - 3.5, M + 8, y - 3.5)
    text(s.toUpperCase(), { size: 10, bold: true, color: [15, 23, 42], gap: 2.5 })
  }

  // Cover
  doc.setFillColor(10, 15, 28)
  doc.rect(0, 0, W, 46, 'F')
  doc.setTextColor(34, 211, 238)
  doc.setFont('helvetica', 'bold')
  doc.setFontSize(9)
  doc.text('CHAINWITNESS  |  INVESTIGATION REPORT', M, 14)
  doc.setTextColor(255, 255, 255)
  doc.setFontSize(18)
  const title = doc.splitTextToSize(ascii(report.title), BODY) as string[]
  doc.text(title.slice(0, 2), M, 25)
  doc.setFontSize(8.5)
  doc.setTextColor(160, 174, 192)
  doc.text(ascii(`${report.network.name} (chain ${report.network.chainId})  |  Generated ${report.generatedAt.slice(0, 19).replace('T', ' ')} UTC  |  Investigator: ${report.investigator}`), M, 40)
  y = 56

  h2('Investigation summary')
  if (report.description) text(report.description)
  text(report.summary.text)

  h2('Subject addresses')
  for (const s of report.subjects) {
    text(`${s.address}  [${s.role.toLowerCase()}]${s.label ? `  ${s.label}` : ''}`, { mono: true, size: 8.5, gap: 0.8 })
    if (s.overview) text(`${s.overview.ensName ? `ENS ${s.overview.ensName}; ` : ''}${s.overview.isContract ? 'contract or delegated code' : 'externally owned account'}`, { size: 8.5, color: [100, 116, 139], indent: 4, gap: 1.5 })
  }

  h2('Investigation methodology')
  report.methodology.dataSources.forEach((d) => text(`Data source: ${d}`, { gap: 0.8 }))
  report.methodology.steps.forEach((d, i) => text(`${i + 1}. ${d}`, { gap: 0.8 }))
  text(`Internal transactions [${report.methodology.internalTransactions.status}]: ${report.methodology.internalTransactions.statement}`, { bold: true, size: 9, gap: 1.5 })
  text(`Rule set ${report.methodology.ruleSetVersion}:`, { bold: true, gap: 0.8 })
  report.methodology.rules.forEach((r) => text(`${r.id} v${r.version}: ${r.summary}`, { size: 8.5, indent: 3, gap: 0.8 }))

  h2('Transaction timeline')
  if (report.timeline.length === 0) text('No transactions are referenced by findings or evidence.')
  report.timeline.forEach((t) => {
    text(`${t.at.slice(0, 19).replace('T', ' ')}  ${t.amount}  ${t.success ? '' : '[FAILED] '}${t.evidenceId ? `[${t.evidenceId}]` : ''}`, { size: 8.5, bold: true, gap: 0.3 })
    text(`${t.hash}`, { mono: true, size: 7, color: [100, 116, 139], gap: 0.3 })
    text(`${short(t.from, 8, 6)} -> ${t.to ? short(t.to, 8, 6) : 'contract creation'}  (block ${t.blockNumber})`, { mono: true, size: 7.5, color: [100, 116, 139], gap: 1.8 })
  })

  h2('Fund flow')
  text(`${report.fundFlow.nodeCount} wallets and ${report.fundFlow.edgeCount} aggregated flows${report.fundFlow.truncated ? ' (graph limited to the most active wallets)' : ''}. Largest flows by transfer count:`)
  const addrs = Array.from(new Set(report.fundFlow.topFlows.slice(0, 12).flatMap((f) => [f.from, f.to]))).slice(0, 12)
  if (addrs.length > 1) {
    ensure(78)
    const cx = W / 2
    const cy = y + 36
    const r = 28
    const pos = new Map(addrs.map((a, i) => [a, [cx + r * Math.cos((2 * Math.PI * i) / addrs.length - Math.PI / 2), cy + r * Math.sin((2 * Math.PI * i) / addrs.length - Math.PI / 2)] as [number, number]]))
    const subjects = new Set(report.subjects.map((s) => s.address))
    doc.setLineWidth(0.25)
    doc.setDrawColor(59, 130, 246)
    for (const f of report.fundFlow.topFlows.slice(0, 12)) {
      const a = pos.get(f.from)
      const b = pos.get(f.to)
      if (a && b) doc.line(a[0], a[1], b[0], b[1])
    }
    for (const [a, [px, py]] of pos) {
      doc.setFillColor(...(subjects.has(a) ? ([34, 211, 238] as [number, number, number]) : ([148, 163, 184] as [number, number, number])))
      doc.circle(px, py, 1.6, 'F')
      doc.setFontSize(6.5)
      doc.setTextColor(51, 65, 85)
      doc.setFont('courier', 'normal')
      doc.text(short(a, 6, 4), px, py + (py > cy ? 5 : -3), { align: 'center' })
    }
    y = cy + r + 10
  }
  report.fundFlow.topFlows.forEach((f) => text(`${short(f.from, 8, 6)} -> ${short(f.to, 8, 6)}   ${f.total} ${f.asset}${f.internal ? ' (internal)' : ''}   (${f.count}x)`, { mono: true, size: 7.5, gap: 0.6 }))

  h2('Findings and supporting evidence')
  if (report.findings.length === 0) text('No rule produced a finding for the collected history.')
  report.findings.forEach((f) => {
    text(`${f.title}  [review priority: ${f.priority.toLowerCase()}]`, { bold: true, gap: 0.6 })
    text(f.description, { size: 9, gap: 0.6 })
    text(`Rule ${f.ruleId} v${f.ruleVersion}. Condition: ${typeof f.trigger.condition === 'string' ? f.trigger.condition : ''}`, { size: 8, color: [71, 85, 105], gap: 0.4 })
    text(`Thresholds: ${JSON.stringify(f.trigger.thresholds)}`, { mono: true, size: 6.5, color: [100, 116, 139], gap: 0.4 })
    text(`Observed: ${JSON.stringify(f.trigger.observed)}`, { mono: true, size: 6.5, color: [100, 116, 139], gap: 0.4 })
    text(`Referenced transactions: ${f.txHashes.slice(0, 4).map((h) => short(h, 10, 6)).join(', ')}${f.txHashes.length > 4 ? ` (+${f.txHashes.length - 4} more)` : ''}${f.evidenceIds.length ? `. Evidence: ${f.evidenceIds.join(', ')}` : '. No evidence record saved for these transactions.'}`, { size: 8, color: [71, 85, 105], gap: 3 })
  })

  h2('Evidence records')
  report.evidence.forEach((e) => {
    text(`${e.evidenceId}  block ${e.blockNumber}  ${e.blockTimestamp.slice(0, 19).replace('T', ' ')} UTC  [${e.verification}]`, { bold: true, size: 8.5, gap: 0.3 })
    text(`tx ${e.txHash}`, { mono: true, size: 6.8, gap: 0.3 })
    text(`block ${e.blockHash}`, { mono: true, size: 6.8, gap: 0.3 })
    text(`sha256 ${e.sha256}`, { mono: true, size: 6.8, gap: 0.3 })
    text(`source ${e.sourceProvider}; collected ${e.collectedAt.slice(0, 19).replace('T', ' ')} UTC`, { size: 7.5, color: [100, 116, 139], gap: 2 })
  })
  if (report.evidence.length === 0) text('No evidence records have been preserved.')

  if (report.notes.length) {
    h2('Investigator notes')
    report.notes.forEach((n) => text(`${n.at.slice(0, 16).replace('T', ' ')} - ${n.author}: ${n.body}`, { size: 9 }))
  }

  h2('Source references')
  report.sources.forEach((s) => text(s, { mono: true, size: 6.8, gap: 0.6 }))

  h2('Limitations and confidence notes')
  report.limitations.forEach((l) => text(`- ${l}`, { size: 9, gap: 1 }))

  h2('Integrity and notarization')
  text(`Evidence manifest v${report.manifest.version} (${report.manifest.evidenceCount} evidence records)`, { bold: true, gap: 0.6 })
  text(`SHA-256: ${report.manifest.sha256}`, { mono: true, size: 7.2, gap: 1.5 })
  text(`Report content SHA-256: ${reportSha256}`, { mono: true, size: 7.2, gap: 1.5 })
  text(`Blockchain notarization: ${report.notarization.status.replace('_', ' ').toLowerCase()}. ${report.notarization.statement}`, { size: 9 })
  if (report.notarization.status === 'CONFIRMED' && report.notarization.txHash) {
    text(`Notarization transaction: ${report.notarization.txHash}`, { mono: true, size: 7, gap: 0.6 })
    if (report.notarization.blockNumber) text(`Block ${report.notarization.blockNumber} on ${report.notarization.network ?? 'Arc Testnet'}`, { size: 8, gap: 0.6 })
    if (report.notarization.explorerUrl) text(`Explorer: ${report.notarization.explorerUrl}`, { mono: true, size: 7, gap: 1.5 })
  }
  text('Verify independently: export the JSON report and re-hash it in ChainWitness (Reports > Verify an export) or with any SHA-256 tool over the canonical JSON.', { size: 8, color: [100, 116, 139] })

  const pages = doc.getNumberOfPages()
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(120, 135, 160)
    doc.text(`ChainWitness | manifest ${report.manifest.sha256.slice(0, 16)}... | page ${i} of ${pages}`, M, 292)
  }
  return doc
}
