import type { AddressOverviewDto, Priority, TransferKind } from './types'

export interface ReportTimelineEntry {
  at: string
  hash: string
  kind: TransferKind
  from: string
  to: string | null
  amount: string
  blockNumber: string
  success: boolean
  evidenceId: string | null
}

export interface ReportFinding {
  id: string
  ruleId: string
  ruleVersion: string
  title: string
  description: string
  priority: Priority
  subject: string
  txHashes: string[]
  trigger: Record<string, unknown>
  evidenceIds: string[]
}

export interface ReportEvidenceSummary {
  evidenceId: string
  txHash: string
  blockNumber: string
  blockHash: string
  blockTimestamp: string
  sourceProvider: string
  rawReference: string
  sha256: string
  collectedAt: string
  verification: string
}

export interface ReportContent {
  schema: 'chainwitness.report/v1'
  title: string
  description: string
  investigationId: string
  network: { id: string; name: string; chainId: number }
  generatedAt: string
  investigator: string
  status: string
  summary: {
    text: string
    transactionsCollected: number
    evidenceRecords: number
    findings: number
    subjects: number
    periodStart: string | null
    periodEnd: string | null
  }
  subjects: { address: string; label: string | null; role: string; overview: AddressOverviewDto | null }[]
  methodology: {
    dataSources: string[]
    steps: string[]
    ruleSetVersion: string
    internalTransactions: { status: 'INCLUDED' | 'PARTIAL' | 'UNAVAILABLE'; source: string | null; count: number; truncated: boolean; reason: string | null; statement: string }
    rules: { id: string; version: string; name: string; summary: string }[]
  }
  timeline: ReportTimelineEntry[]
  fundFlow: {
    nodeCount: number
    edgeCount: number
    truncated: boolean
    internalFlowCount: number
    topFlows: { from: string; to: string; asset: string; total: string; count: number; internal: boolean }[]
  }
  findings: ReportFinding[]
  evidence: ReportEvidenceSummary[]
  notes: { at: string; author: string; body: string; txHash: string | null }[]
  sources: string[]
  limitations: string[]
  manifest: { id: string; version: number; sha256: string; evidenceCount: number }
  notarization: {
    status: 'NOT_NOTARIZED' | 'PENDING' | 'CONFIRMED' | 'FAILED'
    network: string | null
    txHash: string | null
    blockNumber: string | null
    contractAddress: string | null
    explorerUrl: string | null
    statement: string
  }
}

/** Shape of the JSON export. Self-contained so it can be verified offline. */
export interface ReportExport {
  format: 'chainwitness.export/v1'
  exportedAt: string
  report: ReportContent
  reportSha256: string
  reportCanonicalJson: string
  manifest: { version: number; sha256: string; canonicalJson: string }
  evidence: { evidenceId: string; sha256: string; rawPayload: string }[]
}
