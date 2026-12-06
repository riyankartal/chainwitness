import { z } from 'zod'
import { NETWORKS, type NetworkId } from '../../shared/networks'
import { networkEnv } from '../env'
import { HttpError } from '../errors'
import { tryChecksum } from '../lib/address'
import { rpcClient } from './rpc'
import type { InternalItem, NormalizedTransfer } from './types'

/**
 * JSON-RPC trace fallback for internal transactions. RPC can trace a KNOWN transaction but cannot list the
 * internal transactions of an address, so callers apply it only to transactions already collected.
 * The sandbox RPC proxy does not permit trace methods, so it is deliberately skipped here.
 */
interface TraceEndpoint {
  url: string
  source: 'trace-configured' | 'configured' | 'public-fallback'
}

function endpoints(network: NetworkId): TraceEndpoint[] {
  const out: TraceEndpoint[] = []
  const trace = networkEnv(network, 'TRACE_RPC_URL')
  const configured = networkEnv(network, 'RPC_URL')
  if (trace) out.push({ url: trace, source: 'trace-configured' })
  if (configured) out.push({ url: configured, source: 'configured' })
  for (const url of NETWORKS[network].rpcUrls) out.push({ url, source: 'public-fallback' })
  return out
}

async function rpcCall(url: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(25_000),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const body = (await res.json()) as { result?: unknown; error?: { message?: string } }
  if (body.error) throw new Error(body.error.message ?? 'rpc error')
  return body.result
}

const hexToBig = (h: string | undefined | null): bigint => {
  if (!h || h === '0x') return 0n
  try {
    return BigInt(h)
  } catch {
    return 0n
  }
}

interface FlatCall {
  index: number
  type: string
  from: string | null
  to: string | null
  value: bigint
  success: boolean
  error: string | null
}

// ---- debug_traceTransaction with callTracer (nested calls) ----
interface CallNode {
  type?: string
  from?: string
  to?: string
  value?: string
  error?: string
  calls?: CallNode[]
}
const callNode: z.ZodType<CallNode> = z.lazy(() =>
  z
    .object({ type: z.string().optional(), from: z.string().optional(), to: z.string().optional(), value: z.string().optional(), error: z.string().optional(), calls: z.array(callNode).optional() })
    .loose(),
)

function flattenCallTracer(root: CallNode): FlatCall[] {
  const out: FlatCall[] = []
  let i = 0
  const walk = (n: CallNode, parentFailed: boolean) => {
    const failed = parentFailed || !!n.error
    out.push({ index: i++, type: (n.type ?? 'CALL').toLowerCase(), from: n.from ?? null, to: n.to ?? null, value: hexToBig(n.value), success: !failed, error: n.error ?? null })
    for (const c of n.calls ?? []) walk(c, failed)
  }
  walk(root, false)
  return out
}

// ---- trace_transaction (Parity/OpenEthereum/Erigon/Nethermind/reth flat traces) ----
const parityTrace = z
  .object({
    action: z.object({ from: z.string().optional(), to: z.string().optional(), value: z.string().optional(), address: z.string().optional(), refundAddress: z.string().optional(), balance: z.string().optional() }).loose(),
    type: z.string(),
    error: z.string().optional(),
    traceAddress: z.array(z.number()),
    result: z.object({ address: z.string().optional() }).loose().nullable().optional(),
  })
  .loose()

function flattenParity(list: z.infer<typeof parityTrace>[]): FlatCall[] {
  const failedPrefixes = list.filter((t) => t.error).map((t) => t.traceAddress.join(','))
  return list.map((t, index) => {
    const addr = t.traceAddress.join(',')
    const ancestorFailed = failedPrefixes.some((p) => p === '' || addr === p || addr.startsWith(`${p},`))
    const suicide = t.type === 'suicide'
    return {
      index,
      type: t.type,
      from: suicide ? (t.action.address ?? null) : (t.action.from ?? null),
      to: suicide ? (t.action.refundAddress ?? null) : (t.action.to ?? t.result?.address ?? null),
      value: hexToBig(suicide ? t.action.balance : t.action.value),
      success: !ancestorFailed,
      error: t.error ?? null,
    }
  })
}

export interface TraceOutcome {
  calls: FlatCall[]
  source: string
}

export async function traceCalls(network: NetworkId, hash: string): Promise<TraceOutcome> {
  const reasons: string[] = []
  for (const ep of endpoints(network)) {
    try {
      const parity = await rpcCall(ep.url, 'trace_transaction', [hash]).catch(() => null)
      if (Array.isArray(parity)) {
        const parsed = z.array(parityTrace).safeParse(parity)
        if (parsed.success) return { calls: flattenParity(parsed.data), source: `rpc-trace:trace_transaction (${ep.source})` }
      }
      const dbg = await rpcCall(ep.url, 'debug_traceTransaction', [hash, { tracer: 'callTracer', tracerConfig: { onlyTopCall: false } }])
      const parsed = callNode.safeParse(dbg)
      if (parsed.success) return { calls: flattenCallTracer(parsed.data), source: `rpc-trace:debug_traceTransaction (${ep.source})` }
      reasons.push(`${ep.source}: unexpected trace format`)
    } catch (e) {
      reasons.push(`${ep.source}: ${e instanceof Error ? e.message : 'failed'}`)
    }
  }
  throw new HttpError(501, `No configured RPC endpoint supports transaction tracing (${reasons.join('; ')}). Set ${NETWORKS[network].envPrefix}_TRACE_RPC_URL to a trace-capable endpoint.`, 'TRACE_UNSUPPORTED')
}

/** Evidence-friendly list of a transaction's internal calls that moved value or created contracts (root call excluded). */
export async function traceInternals(network: NetworkId, hash: string): Promise<{ items: InternalItem[]; source: string }> {
  const t = await traceCalls(network, hash)
  const items = t.calls
    .filter((c) => c.index > 0 && (c.value > 0n || c.type === 'create' || c.type === 'create2' || c.type === 'suicide' || c.type === 'selfdestruct'))
    .map((c) => ({ index: c.index, type: c.type, from: tryChecksum(c.from), to: tryChecksum(c.to), value: c.value.toString(), success: c.success, error: c.error, gasLimit: null }))
  return { items: items.slice(0, 300), source: t.source }
}

/** Normalized INTERNAL transfers (value > 0) of one transaction, for the address-collection fallback. */
export async function traceTransfers(network: NetworkId, hash: string): Promise<{ transfers: NormalizedTransfer[]; source: string }> {
  const t = await traceCalls(network, hash)
  const c = rpcClient(network)
  const receipt = await c.getTransactionReceipt({ hash: hash as `0x${string}` })
  const block = await c.getBlock({ blockNumber: receipt.blockNumber })
  const transfers: NormalizedTransfer[] = []
  for (const call of t.calls) {
    if (call.index === 0 || call.value === 0n) continue
    const from = tryChecksum(call.from)
    const to = tryChecksum(call.to)
    if (!from) continue
    transfers.push({
      key: `${hash}:INTERNAL:${call.index}:`,
      hash,
      kind: 'INTERNAL',
      logIndex: call.index,
      blockNumber: receipt.blockNumber.toString(),
      timestamp: new Date(Number(block.timestamp) * 1000).toISOString(),
      from,
      to,
      value: call.value.toString(),
      tokenAddress: null,
      tokenSymbol: null,
      tokenName: null,
      tokenDecimals: null,
      tokenId: null,
      success: call.success,
      feeWei: null,
      method: call.type,
      raw: { source: t.source, index: call.index, type: call.type, from: call.from, to: call.to, value: call.value.toString(), error: call.error },
    })
  }
  return { transfers, source: t.source }
}
