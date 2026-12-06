import { z } from 'zod'
import type { NetworkId } from '../../shared/networks'
import { env } from '../env'
import { HttpError } from '../errors'
import { tryChecksum } from '../lib/address'
import { cachedJson } from './cache'
import { fetchJson, stripMetadata, type FetchBudget } from './fetchJson'
import type { ChainDataProvider, CollectOpts, InternalItem, StreamName, NormalizedTransfer, TransferCollection, TxInternals } from './types'

const addrObj = z.object({ hash: z.string() }).loose()

const txItem = z
  .object({
    hash: z.string(),
    block_number: z.number().nullable(),
    timestamp: z.string().nullable(),
    from: addrObj,
    to: addrObj.nullable(),
    created_contract: addrObj.nullable().optional(),
    value: z.string(),
    status: z.string().nullable().optional(),
    result: z.string().nullable().optional(),
    fee: z.object({ value: z.string().nullable().optional() }).loose().nullable().optional(),
    method: z.string().nullable().optional(),
    position: z.number().nullable().optional(),
  })
  .loose()

const tokenItem = z
  .object({
    transaction_hash: z.string(),
    block_number: z.number().nullable(),
    block_hash: z.string().nullable().optional(),
    timestamp: z.string().nullable(),
    log_index: z.union([z.number(), z.string()]).nullable().optional(),
    from: addrObj,
    to: addrObj.nullable(),
    method: z.string().nullable().optional(),
    token: z
      .object({
        address_hash: z.string().optional(),
        address: z.string().optional(),
        decimals: z.union([z.string(), z.number()]).nullable().optional(),
        name: z.string().nullable().optional(),
        symbol: z.string().nullable().optional(),
        type: z.string().nullable().optional(),
      })
      .loose(),
    total: z
      .object({
        value: z.string().nullable().optional(),
        decimals: z.union([z.string(), z.number()]).nullable().optional(),
        token_id: z.union([z.string(), z.number()]).nullable().optional(),
      })
      .loose()
      .nullable()
      .optional(),
  })
  .loose()

const addrOrStr = z.union([z.string(), addrObj])
const hashOf = (v: z.infer<typeof addrOrStr> | null | undefined): string | null => (v === null || v === undefined ? null : typeof v === 'string' ? v : v.hash)

const internalItem = z
  .object({
    transaction_hash: z.string(),
    block_number: z.number().nullable(),
    timestamp: z.string().nullable(),
    index: z.number(),
    type: z.string().nullable().optional(),
    from: addrOrStr,
    to: addrOrStr.nullable().optional(),
    created_contract: addrOrStr.nullable().optional(),
    value: z.string(),
    success: z.boolean().nullable().optional(),
    error: z.string().nullable().optional(),
    gas_limit: z.string().nullable().optional(),
  })
  .loose()

// Internal transactions are secondary: a tighter budget keeps a slow endpoint from delaying the first results.
const INTERNAL_BUDGET: FetchBudget = { attempts: 2, timeoutMs: 8_000 }

const pageSchema = z
  .object({ items: z.array(z.unknown()), next_page_params: z.record(z.string(), z.unknown()).nullable().optional() })
  .transform((p) => ({ items: p.items, next: p.next_page_params ?? null }))

const overviewSchema = z
  .object({
    coin_balance: z.string().nullable().optional(),
    block_number_balance_updated_at: z.number().nullable().optional(),
    is_contract: z.boolean().nullable().optional(),
    is_verified: z.boolean().nullable().optional(),
    ens_domain_name: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
  })
  .loose()

const num = (v: string | number | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isInteger(n) ? n : null
}

function toQuery(next: Record<string, unknown> | null, extra: Record<string, string>): string {
  const q = new URLSearchParams(extra)
  if (next) {
    for (const [k, v] of Object.entries(next)) {
      if (v === null || v === undefined) continue
      if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') q.set(k, String(v))
    }
  }
  const s = q.toString()
  return s ? `?${s}` : ''
}

export interface BlockscoutOptions {
  network: NetworkId
  /** REST root up to and including /api/v2, with no trailing slash. */
  apiRoot: string
  /** Sent as the apikey query parameter (never recorded in evidence references or cache keys). */
  apiKey?: string
  /** Human label for where the data comes from. */
  label: string
}

export class BlockscoutProvider implements ChainDataProvider {
  readonly id = 'blockscout'
  readonly name: string
  readonly networks: readonly NetworkId[]
  readonly supportsInternal = true
  readonly supportsAddressHistory = true
  private readonly apiRoot: string
  private readonly apiKey: string | undefined

  constructor(opts: BlockscoutOptions) {
    this.networks = [opts.network]
    this.apiRoot = opts.apiRoot.replace(/\/+$/, '')
    this.apiKey = opts.apiKey
    this.name = opts.label
  }

  configState() {
    return { configured: true, message: null }
  }

  private url(path: string, query = ''): string {
    const sep = query.includes('?') ? '&' : '?'
    return `${this.apiRoot}${path}${query}${this.apiKey ? `${sep}apikey=${encodeURIComponent(this.apiKey)}` : ''}`
  }

  /** URL safe to record in evidence references (never includes an API key). */
  private publicRef(path: string): string {
    return `${this.apiRoot}${path}`
  }

  /** One provider page, served from cache when allowed. Newest pages use the short TTL, cursor pages the long one. */
  private page(path: string, next: Record<string, unknown> | null, extra: Record<string, string>, opts: { fresh?: boolean; stats?: { hits: number; misses: number } }, budget?: FetchBudget): Promise<unknown> {
    const url = this.url(path, toQuery(next, extra))
    return cachedJson(url, next ? env.cacheTtlSeconds : env.cacheHeadTtlSeconds, async () => stripMetadata(await fetchJson(url, 'Blockscout', undefined, budget)), budget ? { ...opts, negativeTtlSeconds: 600 } : opts)
  }

  async getAddressOverview(_network: NetworkId, address: string, opts: { fresh?: boolean; stats?: { hits: number; misses: number } } = {}) {
    let body: unknown
    try {
      body = await this.page(`/addresses/${address}`, null, {}, opts)
    } catch (e) {
      if (e instanceof HttpError && e.code === 'PROVIDER_NOT_FOUND') {
        return { address, isContract: false, ensName: null, name: null, balanceWei: '0', balanceBlock: null, isVerifiedContract: null }
      }
      throw e
    }
    const o = overviewSchema.parse(body)
    return {
      address,
      isContract: o.is_contract ?? null,
      ensName: o.ens_domain_name ?? null,
      name: o.name ?? null,
      balanceWei: o.coin_balance ?? null,
      balanceBlock: o.block_number_balance_updated_at ?? null,
      isVerifiedContract: o.is_contract ? (o.is_verified ?? null) : null,
    }
  }

  /**
   * Pages one cursor-paginated stream, calling `take` for every raw item. A page failure after the first page keeps what was
   * collected and ends the stream as truncated (reported through `warnings`). `strictFirstPage` rethrows a first-page failure.
   */
  private async stream(name: StreamName, path: string, extra: Record<string, string>, opts: CollectOpts, warnings: string[], strictFirstPage: boolean, take: (item: unknown) => void): Promise<boolean> {
    let next: Record<string, unknown> | null = null
    for (let i = 0; i < opts.maxPages; i++) {
      opts.onPage?.(name, i + 1, opts.maxPages)
      let p: ReturnType<typeof pageSchema.parse>
      try {
        p = pageSchema.parse(await this.page(path, next, extra, opts, name === 'internal' ? INTERNAL_BUDGET : undefined))
      } catch (e) {
        if (i === 0 && strictFirstPage) throw e
        const msg = `${name} page ${i + 1} failed: ${e instanceof Error ? e.message : 'error'}`
        warnings.push(msg)
        opts.onStreamError?.(name, i + 1, msg)
        opts.onStreamDone?.(name, i)
        return true
      }
      for (const it of p.items) take(it)
      next = p.next
      if (!next) {
        opts.onStreamDone?.(name, i + 1)
        return false
      }
    }
    opts.onStreamDone?.(name, opts.maxPages)
    return true
  }

  async getAddressTransfers(_network: NetworkId, address: string, opts: CollectOpts): Promise<TransferCollection> {
    const transfers: NormalizedTransfer[] = []
    let skipped = 0
    const warnings: string[] = []
    const references = [this.publicRef(`/addresses/${address}/transactions`), this.publicRef(`/addresses/${address}/token-transfers`)]

    // Native transactions and token transfers are independent cursor chains, so they load concurrently.
    const [nativeTruncated, tokenTruncated] = await Promise.all([
      this.stream('transactions', `/addresses/${address}/transactions`, {}, opts, warnings, true, (it) => {
        const parsed = txItem.safeParse(it)
        const n = parsed.success ? this.normalizeTx(parsed.data) : null
        if (n) transfers.push(n)
        else skipped++
      }),
      this.stream('tokens', `/addresses/${address}/token-transfers`, { type: 'ERC-20,ERC-721,ERC-1155' }, opts, warnings, false, (it) => {
        const parsed = tokenItem.safeParse(it)
        const n = parsed.success ? this.normalizeToken(parsed.data) : null
        if (n) transfers.push(n)
        else skipped++
      }),
    ])
    return { transfers, truncated: nativeTruncated || tokenTruncated, skipped, references, warnings }
  }

  /** ETH moved by contract execution (value > 0) that touches the address. Zero-value internal calls are not fund movements and are skipped. */
  async getInternalTransfers(_network: NetworkId, address: string, opts: CollectOpts): Promise<TransferCollection> {
    const transfers: NormalizedTransfer[] = []
    let skipped = 0
    const warnings: string[] = []
    const truncated = await this.stream('internal', `/addresses/${address}/internal-transactions`, {}, opts, warnings, true, (it) => {
      const parsed = internalItem.safeParse(it)
      if (!parsed.success) {
        skipped++
        return
      }
      if (/^0+$/.test(parsed.data.value)) return
      const n = this.normalizeInternal(parsed.data)
      if (n) transfers.push(n)
      else skipped++
    })
    return { transfers, truncated, skipped, references: [this.publicRef(`/addresses/${address}/internal-transactions`)], warnings }
  }

  private normalizeInternal(t: z.infer<typeof internalItem>): NormalizedTransfer | null {
    if (t.block_number === null || !t.timestamp) return null
    const from = tryChecksum(hashOf(t.from))
    const toRaw = hashOf(t.to) ?? hashOf(t.created_contract)
    const to = toRaw ? tryChecksum(toRaw) : null
    if (!from || (toRaw && !to) || !/^0x[0-9a-fA-F]{64}$/.test(t.transaction_hash) || !/^\d+$/.test(t.value)) return null
    const ts = new Date(t.timestamp)
    if (Number.isNaN(ts.getTime())) return null
    const hash = t.transaction_hash.toLowerCase()
    const success = t.success !== false && !t.error
    return {
      key: `${hash}:INTERNAL:${t.index}:`,
      hash,
      kind: 'INTERNAL',
      logIndex: t.index,
      blockNumber: String(t.block_number),
      timestamp: ts.toISOString(),
      from,
      to,
      value: t.value,
      tokenAddress: null,
      tokenSymbol: null,
      tokenName: null,
      tokenDecimals: null,
      tokenId: null,
      success,
      feeWei: null,
      method: t.type ?? 'call',
      raw: { transaction_hash: t.transaction_hash, block_number: t.block_number, timestamp: t.timestamp, index: t.index, type: t.type ?? null, from: hashOf(t.from), to: toRaw, value: t.value, success: t.success ?? null, error: t.error ?? null, gas_limit: t.gas_limit ?? null },
    }
  }

  async getTransactionInternals(_network: NetworkId, hash: string): Promise<TxInternals> {
    const body = await fetchJson(this.url(`/transactions/${hash}/internal-transactions`), 'Blockscout')
    const p = z.object({ items: z.array(z.unknown()) }).loose().parse(body)
    const items: InternalItem[] = []
    for (const it of p.items) {
      const r = internalItem.safeParse(it)
      if (!r.success) continue
      items.push({ index: r.data.index, type: r.data.type ?? 'call', from: hashOf(r.data.from), to: hashOf(r.data.to) ?? hashOf(r.data.created_contract), value: r.data.value, success: r.data.success !== false && !r.data.error, error: r.data.error ?? null, gasLimit: r.data.gas_limit ?? null })
    }
    return { items: items.slice(0, 300), truncated: items.length > 300, reference: this.publicRef(`/transactions/${hash}/internal-transactions`) }
  }

  private normalizeTx(t: z.infer<typeof txItem>): NormalizedTransfer | null {
    if (t.block_number === null || !t.timestamp) return null // pending
    const from = tryChecksum(t.from.hash)
    const toRaw = t.to?.hash ?? t.created_contract?.hash ?? null
    const to = toRaw ? tryChecksum(toRaw) : null
    if (!from || (toRaw && !to)) return null
    if (!/^0x[0-9a-fA-F]{64}$/.test(t.hash) || !/^\d+$/.test(t.value)) return null
    const ts = new Date(t.timestamp)
    if (Number.isNaN(ts.getTime())) return null
    return {
      key: `${t.hash.toLowerCase()}:NATIVE:-1:`,
      hash: t.hash.toLowerCase(),
      kind: 'NATIVE',
      logIndex: -1,
      blockNumber: String(t.block_number),
      timestamp: ts.toISOString(),
      from,
      to,
      value: t.value,
      tokenAddress: null,
      tokenSymbol: null,
      tokenName: null,
      tokenDecimals: null,
      tokenId: null,
      success: (t.status ?? t.result) === 'ok' || t.result === 'success',
      feeWei: t.fee?.value ?? null,
      method: t.method ?? null,
      raw: stripMetadata({
        hash: t.hash,
        block_number: t.block_number,
        timestamp: t.timestamp,
        from: t.from.hash,
        to: toRaw,
        value: t.value,
        status: t.status ?? null,
        result: t.result ?? null,
        method: t.method ?? null,
        fee: t.fee ?? null,
        nonce: t['nonce'] ?? null,
        gas_used: t['gas_used'] ?? null,
        gas_price: t['gas_price'] ?? null,
        type: t['type'] ?? null,
        position: t.position ?? null,
      }),
    }
  }

  private normalizeToken(t: z.infer<typeof tokenItem>): NormalizedTransfer | null {
    if (t.block_number === null || !t.timestamp) return null
    const from = tryChecksum(t.from.hash)
    const to = t.to ? tryChecksum(t.to.hash) : null
    const tokenAddr = tryChecksum(t.token.address_hash ?? t.token.address ?? null)
    if (!from || (t.to && !to) || !tokenAddr) return null
    if (!/^0x[0-9a-fA-F]{64}$/.test(t.transaction_hash)) return null
    const typ = (t.token.type ?? '').toUpperCase()
    const kind = typ.includes('1155') ? 'ERC1155' : typ.includes('721') ? 'ERC721' : 'ERC20'
    const value = t.total?.value ?? (kind === 'ERC721' ? '1' : null)
    if (value === null || value === undefined || !/^\d+$/.test(value)) return null
    const ts = new Date(t.timestamp)
    if (Number.isNaN(ts.getTime())) return null
    const logIndex = num(t.log_index) ?? 0
    const tokenId = t.total?.token_id !== null && t.total?.token_id !== undefined ? String(t.total.token_id) : null
    const decimals = kind === 'ERC20' ? (num(t.total?.decimals) ?? num(t.token.decimals) ?? 0) : null
    const hash = t.transaction_hash.toLowerCase()
    return {
      key: `${hash}:${kind}:${logIndex}:${tokenId ?? ''}`,
      hash,
      kind,
      logIndex,
      blockNumber: String(t.block_number),
      timestamp: ts.toISOString(),
      from,
      to,
      value,
      tokenAddress: tokenAddr,
      tokenSymbol: t.token.symbol ?? null,
      tokenName: t.token.name ?? null,
      tokenDecimals: decimals,
      tokenId,
      success: true,
      feeWei: null,
      method: t.method ?? null,
      raw: stripMetadata({
        transaction_hash: t.transaction_hash,
        block_number: t.block_number,
        block_hash: t.block_hash ?? null,
        timestamp: t.timestamp,
        log_index: logIndex,
        from: t.from.hash,
        to: t.to?.hash ?? null,
        token: { address: tokenAddr, name: t.token.name ?? null, symbol: t.token.symbol ?? null, type: t.token.type ?? null, decimals: t.token.decimals ?? null },
        total: t.total ?? null,
      }),
    }
  }

  async getTransaction(_network: NetworkId, hash: string) {
    const body = await fetchJson(this.url(`/transactions/${hash}`), 'Blockscout')
    const t = txItem.parse(body)
    let tokenTransfers: unknown = []
    try {
      const tt = await fetchJson(this.url(`/transactions/${hash}/token-transfers`), 'Blockscout')
      const parsed = z.object({ items: z.array(z.unknown()) }).loose().safeParse(tt)
      tokenTransfers = parsed.success ? stripMetadata(parsed.data.items) : []
    } catch {
      tokenTransfers = []
    }
    return {
      hash: t.hash.toLowerCase(),
      blockNumber: t.block_number,
      blockHash: typeof t['block_hash'] === 'string' ? t['block_hash'] : null,
      from: tryChecksum(t.from.hash),
      to: tryChecksum(t.to?.hash ?? t.created_contract?.hash ?? null),
      raw: { transaction: stripMetadata(body), tokenTransfers, strippedKeys: ['metadata', 'public_tags', 'private_tags', 'watchlist_names'] },
      reference: this.publicRef(`/transactions/${hash}`),
    }
  }
}
