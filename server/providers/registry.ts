import type { NetworkId } from '../../shared/networks'
import { env } from '../env'
import { HttpError } from '../errors'
import { BlockscoutProvider } from './blockscout'
import { EtherscanProvider } from './etherscan'
import type { ChainDataProvider } from './types'

/**
 * Provider adapter registry. To add a network or indexer: implement ChainDataProvider,
 * register it here, and add the network to shared/networks.ts. The investigation engine
 * only ever talks to this interface.
 */
const providers: Record<string, ChainDataProvider> = {
  blockscout: new BlockscoutProvider(),
  etherscan: new EtherscanProvider(),
}

export function activeProvider(network: NetworkId): ChainDataProvider {
  const p = providers[env.dataProvider]
  if (!p) {
    throw new HttpError(503, `Unknown DATA_PROVIDER "${env.dataProvider}". Use one of: ${Object.keys(providers).join(', ')}.`, 'PROVIDER_NOT_CONFIGURED')
  }
  if (!p.networks.includes(network)) throw new HttpError(400, `${p.name} does not support ${network}`, 'NETWORK_UNSUPPORTED')
  const state = p.configState()
  if (!state.configured) throw new HttpError(503, state.message ?? `${p.name} is not configured`, 'PROVIDER_NOT_CONFIGURED')
  return p
}

export function describeProvider() {
  const p = providers[env.dataProvider]
  if (!p) {
    return { id: env.dataProvider, name: env.dataProvider, configured: false, message: `Unknown DATA_PROVIDER "${env.dataProvider}".` }
  }
  const s = p.configState()
  return { id: p.id, name: p.name, configured: s.configured, message: s.message }
}
