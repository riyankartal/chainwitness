import { NETWORKS, type NetworkId, type NetworkInfo } from '../../shared/networks'
import type { NetworkCapabilityDto } from '../../shared/types'
import { env, networkEnv, resolveRpc } from '../env'
import { BlockscoutProvider } from './blockscout'
import { EtherscanProvider } from './etherscan'
import { RpcOnlyProvider } from './rpcOnly'
import type { ChainDataProvider } from './types'

/**
 * Provider adapter registry. Each network resolves to one provider, in this order:
 *   1. <NETWORK>_BLOCKSCOUT_URL (a Blockscout instance you point at),
 *   2. the chain's keyless public Blockscout instance, when one is reachable from a server,
 *   3. Blockscout API (api.blockscout.com) with BLOCKSCOUT_API_KEY,
 *   4. Etherscan V2 with ETHERSCAN_API_KEY,
 *   5. JSON-RPC only, which cannot list address history (reported as unavailable, never faked).
 * DATA_PROVIDER=etherscan tries step 4 first. To add a network or indexer, implement ChainDataProvider and register it here.
 * The investigation engine only ever talks to the ChainDataProvider interface.
 */
export type ProviderSource = 'blockscout-custom' | 'blockscout-public' | 'blockscout-api' | 'etherscan' | 'json-rpc'

export interface ResolvedProvider {
  provider: ChainDataProvider
  source: ProviderSource
  /** Why this provider was chosen, or why history is unavailable. Safe to show users. */
  note: string | null
}

const etherscan = new EtherscanProvider()
const cache = new Map<string, ResolvedProvider>()

function missingIndexerHint(net: NetworkInfo): string {
  const options: string[] = [`set ${net.envPrefix}_BLOCKSCOUT_URL to a Blockscout instance for this chain`]
  if (net.indexer.blockscoutPro === 'free') options.push('add BLOCKSCOUT_API_KEY (free key from dev.blockscout.com)')
  if (net.indexer.etherscan === 'free') options.push('add ETHERSCAN_API_KEY (free key from etherscan.io/apis)')
  if (net.indexer.blockscoutPro === 'paid' || net.indexer.etherscan === 'paid') {
    options.push('use a BLOCKSCOUT_API_KEY or ETHERSCAN_API_KEY on a plan that includes this chain')
  }
  return `No indexed provider is available for ${net.name}. To enable address history, ${options.join(', or ')}. Transaction-level evidence still works over JSON-RPC.`
}

function build(network: NetworkId): ResolvedProvider {
  const net = NETWORKS[network]
  const custom = networkEnv(network, 'BLOCKSCOUT_URL')
  const blockscoutKey = env.blockscoutApiKey
  const etherscanKey = env.etherscanApiKey

  const viaEtherscan = (): ResolvedProvider | null =>
    net.indexer.etherscan !== null && etherscanKey ? { provider: etherscan, source: 'etherscan', note: net.indexer.etherscan === 'paid' ? 'This chain needs an Etherscan plan that includes it.' : null } : null
  const viaPro = (): ResolvedProvider | null =>
    net.indexer.blockscoutPro !== null && blockscoutKey
      ? {
          provider: new BlockscoutProvider({ network, apiRoot: `https://api.blockscout.com/${net.chainId}/api/v2`, apiKey: blockscoutKey, label: `Blockscout API (${net.name})` }),
          source: 'blockscout-api',
          note: net.indexer.blockscoutPro === 'paid' ? 'This chain needs a Blockscout API plan that includes it.' : null,
        }
      : null

  if (custom) {
    return { provider: new BlockscoutProvider({ network, apiRoot: `${custom.replace(/\/+$/, '')}/api/v2`, apiKey: undefined, label: `Blockscout (${net.name})` }), source: 'blockscout-custom', note: null }
  }
  if (env.dataProvider === 'etherscan') {
    const e = viaEtherscan()
    if (e) return e
  }
  if (net.indexer.blockscoutDirect) {
    return { provider: new BlockscoutProvider({ network, apiRoot: `${net.indexer.blockscoutDirect}/api/v2`, apiKey: undefined, label: `Blockscout (${net.name})` }), source: 'blockscout-public', note: null }
  }
  const order: (ResolvedProvider | null)[] =
    net.indexer.blockscoutPro === 'free' ? [viaPro(), viaEtherscan()] : net.indexer.etherscan === 'free' ? [viaEtherscan(), viaPro()] : [viaPro(), viaEtherscan()]
  const picked = order.find((x) => x !== null)
  if (picked) return picked
  const hint = missingIndexerHint(net)
  return { provider: new RpcOnlyProvider(network, hint), source: 'json-rpc', note: hint }
}

export function resolveProvider(network: NetworkId): ResolvedProvider {
  const key = `${network}|${env.dataProvider}|${networkEnv(network, 'BLOCKSCOUT_URL') ?? ''}|${env.blockscoutApiKey ? 'b' : ''}|${env.etherscanApiKey ? 'e' : ''}`
  const hit = cache.get(key)
  if (hit) return hit
  const r = build(network)
  cache.set(key, r)
  return r
}

export function activeProvider(network: NetworkId): ChainDataProvider {
  return resolveProvider(network).provider
}

export function describeNetwork(network: NetworkId): NetworkCapabilityDto {
  const net = NETWORKS[network]
  const r = resolveProvider(network)
  const history = r.provider.supportsAddressHistory
  return {
    id: net.id,
    name: net.name,
    chainId: net.chainId,
    nativeSymbol: net.nativeSymbol,
    explorerBase: net.explorerBase,
    provider: { id: r.provider.id, name: r.provider.name, source: r.source },
    addressHistory: { available: history, note: r.note },
    internalTransactions: r.provider.supportsInternal
      ? { available: true, note: `Collected from ${r.provider.name}. A JSON-RPC trace is used as a limited fallback when the provider call fails.` }
      : {
          available: false,
          note: history
            ? `${r.provider.name} does not list internal transactions for ${net.name}; analyses will note that they are not included.`
            : 'Not available without an indexed provider. Internal transactions are only listed by an indexer; public JSON-RPC endpoints do not expose traces.',
        },
    rpc: { source: resolveRpc(network).source },
  }
}
