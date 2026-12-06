import type { NetworkId } from '../../shared/networks'
import type { AddressOverviewDto, TransferKind } from '../../shared/types'

export interface NormalizedTransfer {
  /** Stable identity: `${hash}:${kind}:${logIndex}:${tokenId ?? ''}` */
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
  /** Trimmed provider payload preserved with the row. */
  raw: unknown
}

export interface TransferCollection {
  transfers: NormalizedTransfer[]
  /** True when more history exists than the page cap allowed us to read. */
  truncated: boolean
  /** Items the provider returned that failed validation and were not stored. */
  skipped: number
  /** Pages that failed after retries. Data collected before the failure is kept and the collection is marked truncated. */
  warnings?: string[]
  references: string[]
}

export type StreamName = 'transactions' | 'tokens' | 'internal'

/** Options shared by the address-collection calls. */
export interface CollectOpts {
  maxPages: number
  /** Bypass cached provider responses (they are still refreshed). */
  fresh?: boolean
  /** Called when a page of a stream starts loading (1-based). */
  onPage?: (stream: StreamName, page: number, maxPages: number) => void
  /** Called when a stream finishes (fewer pages than the limit, or limit reached). */
  onStreamDone?: (stream: StreamName, pages: number) => void
  /** A page failed after retries; the stream stops there and the result is flagged as incomplete. */
  onStreamError?: (stream: StreamName, page: number, message: string) => void
  stats?: { hits: number; misses: number }
}

export interface InternalItem {
  index: number
  type: string
  from: string | null
  to: string | null
  value: string
  success: boolean
  error: string | null
  gasLimit: string | null
}

export interface TxInternals {
  items: InternalItem[]
  truncated: boolean
  reference: string
}

export interface ProviderTxDetail {
  hash: string
  blockNumber: number | null
  blockHash: string | null
  from: string | null
  to: string | null
  /** Provider response with decorative metadata removed. Hashed as part of the evidence payload. */
  raw: unknown
  reference: string
}

export interface ProviderConfigState {
  configured: boolean
  message: string | null
}

export interface ChainDataProvider {
  readonly id: string
  readonly name: string
  readonly networks: readonly NetworkId[]
  configState(): ProviderConfigState
  getAddressOverview(network: NetworkId, address: string, opts?: { fresh?: boolean; stats?: { hits: number; misses: number } }): Promise<Omit<AddressOverviewDto, 'isContract'> & { isContract: boolean | null }>
  getAddressTransfers(network: NetworkId, address: string, opts: CollectOpts): Promise<TransferCollection>
  getTransaction(network: NetworkId, hash: string): Promise<ProviderTxDetail>
  /** Whether the provider can list ETH moved by contract execution. */
  readonly supportsInternal: boolean
  /** False for the JSON-RPC-only provider, which cannot list an address's transactions. */
  readonly supportsAddressHistory: boolean
  /** Internal transactions (value > 0) touching an address, as normalized INTERNAL transfers. */
  getInternalTransfers?(network: NetworkId, address: string, opts: CollectOpts): Promise<TransferCollection>
  /** All internal calls of one transaction, for evidence preservation. */
  getTransactionInternals?(network: NetworkId, hash: string): Promise<TxInternals>
}
