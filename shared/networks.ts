export type NetworkId = 'ethereum'

export interface NetworkInfo {
  id: NetworkId
  name: string
  chainId: number
  nativeSymbol: string
  nativeDecimals: number
  explorerBase: string
  /** Key used by the sandbox RPC proxy, when available. */
  rpcProxyKey: string
}

export const NETWORKS: Record<NetworkId, NetworkInfo> = {
  ethereum: {
    id: 'ethereum',
    name: 'Ethereum Mainnet',
    chainId: 1,
    nativeSymbol: 'ETH',
    nativeDecimals: 18,
    explorerBase: 'https://etherscan.io',
    rpcProxyKey: 'Ethereum',
  },
}

export const NETWORK_IDS = Object.keys(NETWORKS) as NetworkId[]

export function isNetworkId(value: string): value is NetworkId {
  return Object.prototype.hasOwnProperty.call(NETWORKS, value)
}

export function explorerTxUrl(network: string, hash: string): string {
  const n = isNetworkId(network) ? NETWORKS[network] : NETWORKS.ethereum
  return `${n.explorerBase}/tx/${hash}`
}

export function explorerAddressUrl(network: string, address: string): string {
  const n = isNetworkId(network) ? NETWORKS[network] : NETWORKS.ethereum
  return `${n.explorerBase}/address/${address}`
}
