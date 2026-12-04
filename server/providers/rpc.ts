import { createPublicClient, http, type PublicClient } from 'viem'
import { mainnet } from 'viem/chains'
import { NETWORKS, type NetworkId } from '../../shared/networks'
import { toCanonicalValue, type CanonicalValue } from '../../shared/canonical'
import { resolveRpc } from '../env'
import { HttpError } from '../errors'

const clients = new Map<NetworkId, PublicClient>()
const chainIdChecked = new Map<NetworkId, number>()

export function rpcClient(network: NetworkId): PublicClient {
  const existing = clients.get(network)
  if (existing) return existing
  const { url } = resolveRpc(network)
  const client = createPublicClient({ chain: mainnet, transport: http(url, { timeout: 15_000, retryCount: 1 }) })
  clients.set(network, client)
  return client
}

export function rpcSource(network: NetworkId): string {
  return resolveRpc(network).source
}

/** Ensures the configured endpoint serves the expected chain, so evidence can never be pulled from the wrong network. */
export async function assertRpcChain(network: NetworkId): Promise<void> {
  const last = chainIdChecked.get(network)
  if (last && Date.now() - last < 300_000) return
  try {
    const id = await rpcClient(network).getChainId()
    if (id !== NETWORKS[network].chainId) {
      throw new HttpError(503, `RPC endpoint reports chain ${id}, expected ${NETWORKS[network].chainId}. Check ETH_RPC_URL.`, 'RPC_WRONG_CHAIN')
    }
    chainIdChecked.set(network, Date.now())
  } catch (e) {
    if (e instanceof HttpError) throw e
    throw new HttpError(503, 'RPC endpoint is unreachable. Set ETH_RPC_URL to a working Ethereum JSON-RPC endpoint.', 'RPC_UNREACHABLE')
  }
}

export interface RpcEvidence {
  transaction: CanonicalValue
  receipt: CanonicalValue
  blockHeader: CanonicalValue
  blockHash: string
  blockNumber: bigint
  blockTimestamp: Date
  txFrom: string
  txTo: string | null
  receiptStatus: string
}

export async function fetchRpcEvidence(network: NetworkId, hash: `0x${string}`): Promise<RpcEvidence> {
  await assertRpcChain(network)
  const c = rpcClient(network)
  let tx, receipt
  try {
    ;[tx, receipt] = await Promise.all([c.getTransaction({ hash }), c.getTransactionReceipt({ hash })])
  } catch (e) {
    const name = e instanceof Error ? e.name : ''
    if (/NotFound/.test(name)) throw new HttpError(404, 'Transaction not found on the network (or not yet mined).', 'TX_NOT_FOUND')
    throw new HttpError(503, 'RPC request failed while retrieving the transaction.', 'RPC_ERROR')
  }
  const block = await c.getBlock({ blockHash: receipt.blockHash, includeTransactions: false }).catch(() => {
    throw new HttpError(503, 'RPC request failed while retrieving the block.', 'RPC_ERROR')
  })
  const { transactions: _omit, ...header } = block
  return {
    transaction: toCanonicalValue(tx),
    receipt: toCanonicalValue(receipt),
    blockHeader: toCanonicalValue({ ...header, transactionCount: block.transactions.length }),
    blockHash: block.hash,
    blockNumber: block.number,
    blockTimestamp: new Date(Number(block.timestamp) * 1000),
    txFrom: tx.from,
    txTo: tx.to,
    receiptStatus: receipt.status,
  }
}

export async function isContractAddress(network: NetworkId, address: `0x${string}`): Promise<boolean | null> {
  try {
    const code = await rpcClient(network).getCode({ address })
    return !!code && code !== '0x'
  } catch {
    return null
  }
}
