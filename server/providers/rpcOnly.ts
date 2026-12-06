import type { NetworkId } from '../../shared/networks'
import { NETWORKS } from '../../shared/networks'
import { HttpError } from '../errors'
import { tryChecksum } from '../lib/address'
import { fetchRpcEvidence, isContractAddress, rpcClient } from './rpc'
import type { ChainDataProvider, CollectOpts, TransferCollection } from './types'

/**
 * Used when a network has no indexed provider available. JSON-RPC cannot list an address's transactions,
 * so address history is reported as unavailable instead of being faked. Transaction-level work still
 * runs on JSON-RPC alone: investigations seeded by a transaction hash, evidence, manifests and reports.
 */
export class RpcOnlyProvider implements ChainDataProvider {
  readonly id = 'json-rpc'
  readonly name: string
  readonly networks: readonly NetworkId[]
  readonly supportsInternal = false
  readonly supportsAddressHistory = false

  constructor(
    private readonly network: NetworkId,
    private readonly hint: string,
  ) {
    this.networks = [network]
    this.name = `JSON-RPC only (${NETWORKS[network].name})`
  }

  configState() {
    return { configured: true, message: this.hint }
  }

  async getAddressOverview(network: NetworkId, address: string) {
    const c = rpcClient(network)
    const [balance, isContract] = await Promise.all([
      c.getBalance({ address: address as `0x${string}` }).catch(() => null),
      isContractAddress(network, address as `0x${string}`),
    ])
    return { address, isContract, ensName: null, name: null, balanceWei: balance === null ? null : balance.toString(), balanceBlock: null, isVerifiedContract: null }
  }

  getAddressTransfers(_network: NetworkId, _address: string, _opts: CollectOpts): Promise<TransferCollection> {
    return Promise.reject(new HttpError(422, `Address history is unavailable on ${NETWORKS[this.network].name}: ${this.hint}`, 'HISTORY_UNAVAILABLE'))
  }

  async getTransaction(network: NetworkId, hash: string) {
    const r = await fetchRpcEvidence(network, hash as `0x${string}`)
    return {
      hash: hash.toLowerCase(),
      blockNumber: Number(r.blockNumber),
      blockHash: r.blockHash,
      from: tryChecksum(r.txFrom),
      to: tryChecksum(r.txTo),
      raw: null,
      reference: `json-rpc:${NETWORKS[network].name} eth_getTransactionByHash`,
    }
  }
}
