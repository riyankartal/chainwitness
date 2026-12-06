import { z } from 'zod'
import { NETWORK_IDS, NETWORKS, type NetworkId } from '../../shared/networks'
import { env } from '../env'
import { HttpError } from '../errors'
import { tryChecksum } from '../lib/address'
import { fetchJson } from './fetchJson'
import type { ChainDataProvider, CollectOpts, InternalItem, NormalizedTransfer, TransferCollection, TxInternals } from './types'

const PAGE_SIZE = 100

const envelope = z.object({ status: z.string().optional(), message: z.string().optional(), result: z.unknown() }).loose()

const txRow = z
  .object({
    blockNumber: z.string(),
    timeStamp: z.string(),
    hash: z.string(),
    from: z.string(),
    to: z.string(),
    value: z.string(),
    isError: z.string().optional(),
    txreceipt_status: z.string().optional(),
    gasUsed: z.string().optional(),
    gasPrice: z.string().optional(),
    contractAddress: z.string().optional(),
    functionName: z.string().optional(),
    methodId: z.string().optional(),
  })
  .loose()

const tokRow = z
  .object({
    blockNumber: z.string(),
    timeStamp: z.string(),
    hash: z.string(),
    from: z.string(),
    to: z.string(),
    contractAddress: z.string(),
    value: z.string().optional(),
    tokenID: z.string().optional(),
    tokenName: z.string().optional(),
    tokenSymbol: z.string().optional(),
    tokenDecimal: z.string().optional(),
    transactionIndex: z.string().optional(),
    logIndex: z.string().optional(),
  })
  .loose()

const internalRow = z
  .object({
    blockNumber: z.string(),
    timeStamp: z.string(),
    hash: z.string(),
    from: z.string(),
    to: z.string(),
    value: z.string(),
    contractAddress: z.string().optional(),
    type: z.string().optional(),
    traceId: z.string().optional(),
    isError: z.string().optional(),
    errCode: z.string().optional(),
  })
  .loose()

// Shared pacing for every Etherscan call (the key's rate limit is per key, not per request stream).
let nextSlot = 0
async function waitForSlot(): Promise<void> {
  const interval = env.etherscanMinIntervalMs
  const now = Date.now()
  const at = Math.max(now, nextSlot)
  nextSlot = at + interval
  if (at > now) await new Promise((r) => setTimeout(r, at - now))
}

type TokenAction = { action: 'tokentx' | 'tokennfttx' | 'token1155tx'; kind: 'ERC20' | 'ERC721' | 'ERC1155' }

export class EtherscanProvider implements ChainDataProvider {
  readonly id = 'etherscan'
  readonly name = 'Etherscan V2'
  readonly networks: readonly NetworkId[] = NETWORK_IDS.filter((n) => NETWORKS[n].indexer.etherscan !== null)
  readonly supportsInternal = true
  readonly supportsAddressHistory = true

  configState() {
    return env.etherscanApiKey
      ? { configured: true, message: null }
      : { configured: false, message: 'ETHERSCAN_API_KEY is not set on the server. Add a free key from etherscan.io/apis to .env.' }
  }

  private async call(network: NetworkId, params: Record<string, string>): Promise<unknown> {
    const key = env.etherscanApiKey
    if (!key) throw new HttpError(503, 'Etherscan provider is not configured (ETHERSCAN_API_KEY missing).', 'PROVIDER_NOT_CONFIGURED')
    const q = new URLSearchParams({ chainid: String(NETWORKS[network].chainId), ...params, apikey: key })
    for (let attempt = 0; ; attempt++) {
      await waitForSlot()
      const body = envelope.parse(await fetchJson(`${env.etherscanBaseUrl}?${q.toString()}`, 'Etherscan'))
      if (body.status === '0' && typeof body.result === 'string' && !/no transactions found|no records found/i.test(body.message ?? '')) {
        // The free plan allows about 3 calls per second across every chain; back off and retry instead of failing the analysis.
        if (/rate limit/i.test(body.result) && attempt < 5) {
          await new Promise((r) => setTimeout(r, 1100 + attempt * 500))
          continue
        }
        throw new HttpError(502, `Etherscan error: ${body.result.slice(0, 120)}`, 'PROVIDER_ERROR')
      }
      return body.result
    }
  }

  private ref(network: NetworkId, params: string): string {
    return `${env.etherscanBaseUrl}?chainid=${NETWORKS[network].chainId}&${params}`
  }

  async getAddressOverview(network: NetworkId, address: string, _opts?: { fresh?: boolean }) {
    const bal = await this.call(network, { module: 'account', action: 'balance', address, tag: 'latest' })
    return {
      address,
      isContract: null,
      ensName: null,
      name: null,
      balanceWei: typeof bal === 'string' && /^\d+$/.test(bal) ? bal : null,
      balanceBlock: null,
      isVerifiedContract: null,
    }
  }

  async getAddressTransfers(network: NetworkId, address: string, opts: CollectOpts): Promise<TransferCollection> {
    const transfers: NormalizedTransfer[] = []
    let skipped = 0
    let truncated = false
    const references = [this.ref(network, `module=account&action=txlist&address=${address}`)]
    const warnings: string[] = []

    for (let p = 1; p <= opts.maxPages; p++) {
      opts.onPage?.('transactions', p, opts.maxPages)
      let res: unknown
      try {
        res = await this.call(network, { module: 'account', action: 'txlist', address, startblock: '0', endblock: '99999999', page: String(p), offset: String(PAGE_SIZE), sort: 'desc' })
      } catch (e) {
        if (p === 1) throw e
        warnings.push(`transactions page ${p}: ${e instanceof Error ? e.message : 'failed'}`)
        truncated = true
        break
      }
      const rows = Array.isArray(res) ? (res as unknown[]) : []
      for (const r of rows) {
        const parsed = txRow.safeParse(r)
        const n = parsed.success ? this.normalizeTx(parsed.data) : null
        if (n) transfers.push(n)
        else skipped++
      }
      if (rows.length < PAGE_SIZE) break
      if (p === opts.maxPages) truncated = true
    }
    opts.onStreamDone?.('transactions', Math.min(opts.maxPages, Math.max(1, Math.ceil(transfers.length / PAGE_SIZE))))

    const tokenActions: TokenAction[] = [
      { action: 'tokentx', kind: 'ERC20' },
      { action: 'tokennfttx', kind: 'ERC721' },
      { action: 'token1155tx', kind: 'ERC1155' },
    ]
    for (const ta of tokenActions) {
      references.push(this.ref(network, `module=account&action=${ta.action}&address=${address}`))
      for (let p = 1; p <= opts.maxPages; p++) {
        opts.onPage?.('tokens', p, opts.maxPages)
        let res: unknown
        try {
          res = await this.call(network, { module: 'account', action: ta.action, address, startblock: '0', endblock: '99999999', page: String(p), offset: String(PAGE_SIZE), sort: 'desc' })
        } catch (e) {
          warnings.push(`${ta.action} page ${p}: ${e instanceof Error ? e.message : 'failed'}`)
          truncated = true
          break
        }
        const rows = Array.isArray(res) ? (res as unknown[]) : []
        for (const r of rows) {
          const parsed = tokRow.safeParse(r)
          const n = parsed.success ? this.normalizeToken(parsed.data, ta.kind) : null
          if (n) transfers.push(n)
          else skipped++
        }
        if (rows.length < PAGE_SIZE) break
        if (p === opts.maxPages) truncated = true
      }
    }
    opts.onStreamDone?.('tokens', 1)
    return { transfers, truncated, skipped, references, warnings }
  }

  async getInternalTransfers(network: NetworkId, address: string, opts: CollectOpts): Promise<TransferCollection> {
    const transfers: NormalizedTransfer[] = []
    let skipped = 0
    let truncated = false
    const warnings: string[] = []
    for (let p = 1; p <= opts.maxPages; p++) {
      opts.onPage?.('internal', p, opts.maxPages)
      let res: unknown
      try {
        res = await this.call(network, { module: 'account', action: 'txlistinternal', address, startblock: '0', endblock: '99999999', page: String(p), offset: String(PAGE_SIZE), sort: 'desc' })
      } catch (e) {
        if (p === 1) throw e
        warnings.push(`internal transactions page ${p}: ${e instanceof Error ? e.message : 'failed'}`)
        truncated = true
        break
      }
      const rows = Array.isArray(res) ? (res as unknown[]) : []
      for (const r of rows) {
        const parsed = internalRow.safeParse(r)
        const n = parsed.success ? this.normalizeInternal(parsed.data) : null
        if (parsed.success && /^0+$/.test(parsed.data.value)) continue
        if (n) transfers.push(n)
        else skipped++
      }
      if (rows.length < PAGE_SIZE) break
      if (p === opts.maxPages) truncated = true
    }
    opts.onStreamDone?.('internal', 1)
    return { transfers, truncated, skipped, references: [this.ref(network, `module=account&action=txlistinternal&address=${address}`)], warnings }
  }

  private normalizeInternal(t: z.infer<typeof internalRow>): NormalizedTransfer | null {
    const from = tryChecksum(t.from)
    const toRaw = t.to || t.contractAddress || null
    const to = toRaw ? tryChecksum(toRaw) : null
    const ts = Number(t.timeStamp)
    if (!from || (toRaw && !to) || !Number.isFinite(ts) || !/^\d+$/.test(t.value)) return null
    const hash = t.hash.toLowerCase()
    const trace = t.traceId ?? '0'
    const last = Number(trace.split('_').pop())
    return {
      key: `${hash}:INTERNAL:${Number.isFinite(last) ? last : 0}:${trace}`,
      hash,
      kind: 'INTERNAL',
      logIndex: Number.isFinite(last) ? last : 0,
      blockNumber: t.blockNumber,
      timestamp: new Date(ts * 1000).toISOString(),
      from,
      to,
      value: t.value,
      tokenAddress: null,
      tokenSymbol: null,
      tokenName: null,
      tokenDecimals: null,
      tokenId: null,
      success: t.isError !== '1',
      feeWei: null,
      method: t.type ?? 'call',
      raw: t,
    }
  }

  async getTransactionInternals(network: NetworkId, hash: string): Promise<TxInternals> {
    const res = await this.call(network, { module: 'account', action: 'txlistinternal', txhash: hash })
    const rows = Array.isArray(res) ? (res as unknown[]) : []
    const items: InternalItem[] = []
    rows.forEach((r, i) => {
      const p = internalRow.safeParse(r)
      if (p.success) items.push({ index: i, type: p.data.type ?? 'call', from: tryChecksum(p.data.from), to: tryChecksum(p.data.to || p.data.contractAddress || null), value: p.data.value, success: p.data.isError !== '1', error: p.data.errCode || null, gasLimit: null })
    })
    return { items: items.slice(0, 300), truncated: items.length > 300, reference: this.ref(network, `module=account&action=txlistinternal&txhash=${hash}`) }
  }

  private normalizeTx(t: z.infer<typeof txRow>): NormalizedTransfer | null {
    const from = tryChecksum(t.from)
    const toRaw = t.to || t.contractAddress || null
    const to = toRaw ? tryChecksum(toRaw) : null
    const ts = Number(t.timeStamp)
    if (!from || (toRaw && !to) || !Number.isFinite(ts) || !/^\d+$/.test(t.value)) return null
    const hash = t.hash.toLowerCase()
    const fee = t.gasUsed && t.gasPrice && /^\d+$/.test(t.gasUsed) && /^\d+$/.test(t.gasPrice) ? (BigInt(t.gasUsed) * BigInt(t.gasPrice)).toString() : null
    return {
      key: `${hash}:NATIVE:-1:`,
      hash,
      kind: 'NATIVE',
      logIndex: -1,
      blockNumber: t.blockNumber,
      timestamp: new Date(ts * 1000).toISOString(),
      from,
      to,
      value: t.value,
      tokenAddress: null,
      tokenSymbol: null,
      tokenName: null,
      tokenDecimals: null,
      tokenId: null,
      success: t.isError !== '1' && t.txreceipt_status !== '0',
      feeWei: fee,
      method: t.functionName ? (t.functionName.split('(')[0] ?? null) : null,
      raw: t,
    }
  }

  private normalizeToken(t: z.infer<typeof tokRow>, kind: TokenAction['kind']): NormalizedTransfer | null {
    const from = tryChecksum(t.from)
    const to = tryChecksum(t.to)
    const tokenAddr = tryChecksum(t.contractAddress)
    const ts = Number(t.timeStamp)
    const value = kind === 'ERC721' ? '1' : t.value
    if (!from || !to || !tokenAddr || !Number.isFinite(ts) || !value || !/^\d+$/.test(value)) return null
    const logIndex = Number(t.logIndex ?? t.transactionIndex ?? 0)
    const hash = t.hash.toLowerCase()
    const tokenId = t.tokenID ?? null
    return {
      key: `${hash}:${kind}:${logIndex}:${tokenId ?? ''}`,
      hash,
      kind,
      logIndex,
      blockNumber: t.blockNumber,
      timestamp: new Date(ts * 1000).toISOString(),
      from,
      to,
      value,
      tokenAddress: tokenAddr,
      tokenSymbol: t.tokenSymbol ?? null,
      tokenName: t.tokenName ?? null,
      tokenDecimals: kind === 'ERC20' ? Number(t.tokenDecimal ?? 0) : null,
      tokenId,
      success: true,
      feeWei: null,
      method: null,
      raw: t,
    }
  }

  async getTransaction(network: NetworkId, hash: string) {
    const res = await this.call(network, { module: 'proxy', action: 'eth_getTransactionByHash', txhash: hash })
    const parsed = z
      .object({ hash: z.string(), blockNumber: z.string().nullable(), blockHash: z.string().nullable(), from: z.string(), to: z.string().nullable() })
      .loose()
      .safeParse(res)
    if (!parsed.success) throw new HttpError(404, 'Etherscan: transaction not found', 'PROVIDER_NOT_FOUND')
    const t = parsed.data
    return {
      hash: t.hash.toLowerCase(),
      blockNumber: t.blockNumber ? Number.parseInt(t.blockNumber, 16) : null,
      blockHash: t.blockHash,
      from: tryChecksum(t.from),
      to: tryChecksum(t.to),
      raw: { transaction: t },
      reference: this.ref(network, `module=proxy&action=eth_getTransactionByHash&txhash=${hash}`),
    }
  }
}
