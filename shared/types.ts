// DTOs exchanged between the API and the web app.

export type TransferKind = 'NATIVE' | 'ERC20' | 'ERC721' | 'ERC1155' | 'INTERNAL'

/** Whether ETH moved by contract execution (internal transactions) was included in a collection. */
export interface InternalCollectionStatus {
  status: 'INCLUDED' | 'PARTIAL' | 'UNAVAILABLE'
  /** Where the data came from: a provider id or 'rpc-trace'. */
  source: string | null
  count: number
  truncated: boolean
  reason: string | null
}
export type InvestigationStatus = 'OPEN' | 'COMPLETED' | 'ARCHIVED'
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH'
export type Verification = 'VERIFIED_VIA_RPC' | 'UNVERIFIED' | 'MISMATCH'

export interface UserDto {
  id: string
  email: string
  name: string
}

export interface SubjectDto {
  id: string
  address: string
  label: string | null
  role: 'PRIMARY' | 'RELATED'
  addedAt: string
}

export interface InvestigationDto {
  id: string
  title: string
  description: string
  network: string
  status: InvestigationStatus
  seedTxHash: string | null
  createdAt: string
  updatedAt: string
  lastAnalyzedAt: string | null
  subjects: SubjectDto[]
  counts: { transactions: number; evidence: number; findings: number; notes: number; runs: number }
}

export interface TransferDto {
  key: string
  hash: string
  kind: TransferKind
  logIndex: number
  blockNumber: string
  timestamp: string
  from: string
  to: string | null
  value: string
  tokenAddress: string | null
  tokenSymbol: string | null
  tokenName: string | null
  tokenDecimals: number | null
  tokenId: string | null
  success: boolean
  feeWei: string | null
  method: string | null
  sourceProvider: string
  collectedFor: string
  hasEvidence: boolean
}

export interface CounterpartyDto {
  address: string
  label: string | null
  firstSeenAt: string
  lastSeenAt: string
  txCount: number
  sentCount: number
  receivedCount: number
  nativeInWei: string
  nativeOutWei: string
}

export interface AddressOverviewDto {
  address: string
  isContract: boolean
  ensName: string | null
  name: string | null
  balanceWei: string | null
  balanceBlock: number | null
  isVerifiedContract: boolean | null
}

export interface FindingDto {
  id: string
  ruleId: string
  ruleVersion: string
  title: string
  description: string
  priority: Priority
  subject: string
  txKeys: string[]
  txHashes: string[]
  trigger: Record<string, unknown>
  fingerprint: string
  createdAt: string
}

export interface RunDiff {
  previousVersion: number | null
  newTransactions: number
  newFindings: { fingerprint: string; title: string }[]
  resolvedFindings: { fingerprint: string; title: string }[]
  unchangedFindings: number
}

export interface AnalysisRunDto {
  id: string
  version: number
  ruleSetVersion: string
  providerId: string
  startedAt: string
  txCount: number
  newTxCount: number
  truncated: boolean
  overviews: AddressOverviewDto[]
  diff: RunDiff
  internal: InternalCollectionStatus
  /** Pages per stream this run was allowed to read. */
  pagesLimit: number | null
  /** Provider pages that failed after retries; the history may be incomplete. */
  warnings: string[]
}

export interface EvidenceDto {
  id: string
  evidenceId: string
  network: string
  txHash: string
  blockNumber: string
  blockHash: string
  blockTimestamp: string
  sourceProvider: string
  rawReference: string
  sha256: string
  verification: Verification
  integrityChecks: { check: string; ok: boolean; detail: string }[]
  collectedAt: string
  supersedesId: string | null
}

export interface EvidenceDetailDto extends EvidenceDto {
  rawPayload: string
}

export interface NoteDto {
  id: string
  body: string
  txHash: string | null
  createdAt: string
  authorName: string
}

export interface ManifestDto {
  id: string
  version: number
  sha256: string
  evidenceCount: number
  findingCount: number
  noteCount: number
  previousId: string | null
  changeSummary: Record<string, unknown>
  createdAt: string
}

export interface ReportVersionDto {
  id: string
  version: number
  manifestId: string
  manifestSha256: string
  manifestVersion: number
  sha256: string
  createdAt: string
}

export interface NotarizationDto {
  id: string
  manifestId: string
  manifestVersion: number
  manifestSha256: string
  /** CONFIRMED only after the transaction was verified onchain (receipt, event and contract record). */
  status: 'PENDING' | 'CONFIRMED' | 'FAILED'
  network: string
  contractAddress: string | null
  txHash: string | null
  blockNumber: string | null
  submittedAt: string
  verifiedAt: string | null
  explorerTxUrl: string | null
  circleState: string | null
  error: string | null
}

export interface NotarizationVerifyResult {
  manifestId: string
  manifestSha256: string
  manifestIntact: boolean
  onchain: { exists: boolean; submitter: string | null; timestamp: string | null; caseId: string | null }
  matchesLocalRecord: boolean | null
  submittedByNotary: boolean | null
  explorerContractUrl: string | null
  verifiedAt: string
  conclusion: 'VERIFIED' | 'NOT_FOUND_ONCHAIN' | 'MANIFEST_MODIFIED' | 'MISMATCH'
}

export interface NotaryInfo {
  enabled: boolean
  message: string
  network: string | null
  contractAddress: string | null
  contractUrl: string | null
  notaryAddress: string | null
  notaryUrl: string | null
}

export interface VerificationResult {
  manifestId: string
  version: number
  storedSha256: string
  recomputedSha256: string
  manifestIntact: boolean
  evidence: { evidenceId: string; expected: string; recomputed: string | null; ok: boolean; reason?: string }[]
  addedSince: string[]
  allOk: boolean
  verifiedAt: string
}

export interface FlowNodeDto {
  address: string
  label: string | null
  isSubject: boolean
  isContract: boolean | null
  txCount: number
  expandable: boolean
}

export interface FlowEdgeDto {
  id: string
  from: string
  to: string
  asset: string
  assetKind: TransferKind
  tokenAddress: string | null
  decimals: number
  totalValue: string
  count: number
  firstAt: string
  lastAt: string
  txKeys: string[]
}

export interface FlowGraphDto {
  nodes: FlowNodeDto[]
  edges: FlowEdgeDto[]
  truncated: boolean
}

/** What ChainWitness can do on one network with the current server configuration. */
export interface NetworkCapabilityDto {
  id: string
  name: string
  chainId: number
  nativeSymbol: string
  explorerBase: string
  provider: { id: string; name: string; source: string }
  /** False when no indexed provider is configured: address history cannot be listed, transaction evidence still works. */
  addressHistory: { available: boolean; note: string | null }
  internalTransactions: { available: boolean; note: string }
  rpc: { source: string }
}

export interface SystemStatus {
  database: boolean
  notarization: NotaryInfo
  networks: NetworkCapabilityDto[]
}

export interface DashboardDto {
  totals: { investigations: number; open: number; completed: number; evidence: number }
  recentInvestigations: InvestigationDto[]
  latestFindings: (FindingDto & { investigationId: string; investigationTitle: string })[]
  recentEvidence: (EvidenceDto & { investigationId: string; investigationTitle: string })[]
  activity: { at: string; kind: string; text: string; investigationId: string }[]
}

export interface ApiError {
  error: string
  code?: string
  details?: unknown
}

export type AnalysisPhase = 'queued' | 'overview' | 'fetching' | 'processing' | 'rules' | 'flow' | 'saving' | 'deepening' | 'done' | 'failed'

export interface StreamProgress {
  page: number
  max: number
  done: boolean
}

export interface AnalysisProgress {
  phase: AnalysisPhase
  /** Human-readable status, e.g. "Fetching page 2/6..." */
  message: string
  /** 0-100, an estimate for the whole job. */
  percent: number
  streams: Partial<Record<'transactions' | 'tokens' | 'internal', StreamProgress>>
  subject: { index: number; count: number; address: string } | null
  cache: { hits: number; misses: number }
}

export interface AnalysisJobDto {
  id: string
  investigationId: string
  status: 'RUNNING' | 'DONE' | 'FAILED'
  /** initial: collecting the first pages. deepening: first results are ready, more history loads in the background. */
  stage: 'initial' | 'deepening' | 'finished'
  /** True once the first analysis run has been saved and can be viewed. */
  initialDone: boolean
  fresh: boolean
  pagesInitial: number
  pagesDeep: number | null
  progress: AnalysisProgress
  startedAt: string
  firstResultsAt: string | null
  finishedAt: string | null
  runVersion: number | null
  findingsCount: number | null
  newTransactions: number | null
  error: string | null
  note: string | null
}
