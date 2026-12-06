import { requireChain } from '../src/onchain-facts'

/**
 * Supported EVM networks (read-only: ChainWitness only reads public chain data).
 *
 * Chains present in Arc Studio's onchain registry take their chain ID, native symbol, explorer and
 * public RPC from it. The five others (Soneium, Ink, Robinhood Chain, Linea, Monad) are not in the
 * registry; their values below were checked against the chain's own docs and a live eth_chainId call.
 */
export type NetworkId =
  | 'ethereum'
  | 'arc'
  | 'base'
  | 'arbitrum'
  | 'optimism'
  | 'polygon'
  | 'bsc'
  | 'soneium'
  | 'ink'
  | 'robinhood'
  | 'linea'
  | 'monad'

/** Plan needed on a hosted indexer: 'free' works with a free key, 'paid' needs a paid plan, null means unsupported. */
export type IndexerPlan = 'free' | 'paid' | null

export interface NetworkInfo {
  id: NetworkId
  name: string
  chainId: number
  nativeSymbol: string
  nativeDecimals: number
  explorerBase: string
  /** Key used by the sandbox RPC proxy, when available. */
  rpcProxyKey: string | null
  /** Prefix for per-network environment variables, for example BASE -> BASE_RPC_URL. */
  envPrefix: string
  /** Public JSON-RPC endpoints, tried in order. */
  rpcUrls: readonly string[]
  indexer: {
    /** Keyless, server-reachable Blockscout instance, when one exists. */
    blockscoutDirect: string | null
    /** Blockscout API (api.blockscout.com) support with a developer key. */
    blockscoutPro: IndexerPlan
    /** Etherscan V2 support with an API key. */
    etherscan: IndexerPlan
    /** Blockscout instance run for the chain that sits behind a bot challenge, so it cannot be called from a server. */
    hostedBlockscout: string | null
  }
  /**
   * Unit-based (not price-aware) size thresholds in whole native units, roughly in line with 10 ETH.
   * Echoed into every finding that uses them.
   */
  analysis: { highValueNative: number; notableNative: number }
}

function fromRegistry(chainId: number) {
  const c = requireChain(chainId)
  return { chainId, nativeSymbol: c.nativeCurrency.symbol, nativeDecimals: c.nativeCurrency.decimals, explorerBase: c.explorerBase, rpcUrls: c.rpcUrls }
}

const ETH_LIKE = { highValueNative: 10, notableNative: 1 }

export const NETWORKS: Record<NetworkId, NetworkInfo> = {
  ethereum: {
    id: 'ethereum',
    name: 'Ethereum Mainnet',
    ...fromRegistry(1),
    rpcProxyKey: 'Ethereum',
    envPrefix: 'ETHEREUM',
    indexer: { blockscoutDirect: 'https://eth.blockscout.com', blockscoutPro: 'free', etherscan: 'free', hostedBlockscout: 'https://eth.blockscout.com' },
    analysis: ETH_LIKE,
  },
  arc: {
    id: 'arc',
    name: 'Arc Mainnet',
    ...fromRegistry(5042),
    rpcProxyKey: 'Arc',
    envPrefix: 'ARC',
    // Gas token is USDC (18 decimals natively), so thresholds are in USDC.
    indexer: { blockscoutDirect: null, blockscoutPro: 'free', etherscan: 'paid', hostedBlockscout: 'https://explorer.arc.io' },
    analysis: { highValueNative: 100_000, notableNative: 10_000 },
  },
  base: {
    id: 'base',
    name: 'Base',
    ...fromRegistry(8453),
    rpcProxyKey: 'Base',
    envPrefix: 'BASE',
    indexer: { blockscoutDirect: null, blockscoutPro: 'paid', etherscan: 'paid', hostedBlockscout: 'https://base.blockscout.com' },
    analysis: ETH_LIKE,
  },
  arbitrum: {
    id: 'arbitrum',
    name: 'Arbitrum One',
    ...fromRegistry(42161),
    rpcProxyKey: 'Arbitrum',
    envPrefix: 'ARBITRUM',
    indexer: { blockscoutDirect: null, blockscoutPro: 'free', etherscan: 'free', hostedBlockscout: 'https://arbitrum.blockscout.com' },
    analysis: ETH_LIKE,
  },
  optimism: {
    id: 'optimism',
    name: 'OP Mainnet',
    ...fromRegistry(10),
    rpcProxyKey: 'Optimism',
    envPrefix: 'OPTIMISM',
    indexer: { blockscoutDirect: 'https://explorer.optimism.io', blockscoutPro: 'free', etherscan: 'paid', hostedBlockscout: 'https://explorer.optimism.io' },
    analysis: ETH_LIKE,
  },
  polygon: {
    id: 'polygon',
    name: 'Polygon PoS',
    ...fromRegistry(137),
    rpcProxyKey: 'Polygon',
    envPrefix: 'POLYGON',
    indexer: { blockscoutDirect: null, blockscoutPro: 'paid', etherscan: 'free', hostedBlockscout: 'https://polygon.blockscout.com' },
    analysis: { highValueNative: 100_000, notableNative: 10_000 },
  },
  bsc: {
    id: 'bsc',
    name: 'BNB Smart Chain',
    ...fromRegistry(56),
    rpcProxyKey: null,
    envPrefix: 'BSC',
    indexer: { blockscoutDirect: null, blockscoutPro: 'free', etherscan: 'paid', hostedBlockscout: null },
    analysis: { highValueNative: 50, notableNative: 5 },
  },
  soneium: {
    id: 'soneium',
    name: 'Soneium',
    chainId: 1868,
    nativeSymbol: 'ETH',
    nativeDecimals: 18,
    explorerBase: 'https://soneium.blockscout.com',
    rpcProxyKey: null,
    envPrefix: 'SONEIUM',
    rpcUrls: ['https://rpc.soneium.org'],
    indexer: { blockscoutDirect: 'https://soneium.blockscout.com', blockscoutPro: 'free', etherscan: null, hostedBlockscout: 'https://soneium.blockscout.com' },
    analysis: ETH_LIKE,
  },
  ink: {
    id: 'ink',
    name: 'Ink',
    chainId: 57073,
    nativeSymbol: 'ETH',
    nativeDecimals: 18,
    explorerBase: 'https://explorer.inkonchain.com',
    rpcProxyKey: null,
    envPrefix: 'INK',
    rpcUrls: ['https://rpc-gel.inkonchain.com'],
    indexer: { blockscoutDirect: 'https://explorer.inkonchain.com', blockscoutPro: 'free', etherscan: null, hostedBlockscout: 'https://explorer.inkonchain.com' },
    analysis: ETH_LIKE,
  },
  robinhood: {
    id: 'robinhood',
    name: 'Robinhood Chain',
    chainId: 4663,
    nativeSymbol: 'ETH',
    nativeDecimals: 18,
    explorerBase: 'https://robinhoodchain.blockscout.com',
    rpcProxyKey: null,
    envPrefix: 'ROBINHOOD',
    rpcUrls: ['https://rpc.mainnet.chain.robinhood.com'],
    indexer: { blockscoutDirect: null, blockscoutPro: 'free', etherscan: 'paid', hostedBlockscout: 'https://robinhoodchain.blockscout.com' },
    analysis: ETH_LIKE,
  },
  linea: {
    id: 'linea',
    name: 'Linea',
    chainId: 59144,
    nativeSymbol: 'ETH',
    nativeDecimals: 18,
    explorerBase: 'https://lineascan.build',
    rpcProxyKey: null,
    envPrefix: 'LINEA',
    rpcUrls: ['https://rpc.linea.build'],
    indexer: { blockscoutDirect: null, blockscoutPro: 'free', etherscan: 'free', hostedBlockscout: null },
    analysis: ETH_LIKE,
  },
  monad: {
    id: 'monad',
    name: 'Monad',
    chainId: 143,
    nativeSymbol: 'MON',
    nativeDecimals: 18,
    explorerBase: 'https://monadscan.com',
    rpcProxyKey: null,
    envPrefix: 'MONAD',
    rpcUrls: ['https://rpc.monad.xyz', 'https://rpc1.monad.xyz'],
    indexer: { blockscoutDirect: null, blockscoutPro: 'free', etherscan: 'free', hostedBlockscout: null },
    analysis: { highValueNative: 1_000_000, notableNative: 100_000 },
  },
}

export const NETWORK_IDS = Object.keys(NETWORKS) as NetworkId[]

export const DEFAULT_NETWORK: NetworkId = 'ethereum'

export function isNetworkId(value: string): value is NetworkId {
  return Object.prototype.hasOwnProperty.call(NETWORKS, value)
}

export function networkOf(value: string): NetworkInfo {
  return isNetworkId(value) ? NETWORKS[value] : NETWORKS[DEFAULT_NETWORK]
}

export function explorerTxUrl(network: string, hash: string): string {
  return `${networkOf(network).explorerBase}/tx/${hash}`
}

export function explorerAddressUrl(network: string, address: string): string {
  return `${networkOf(network).explorerBase}/address/${address}`
}
