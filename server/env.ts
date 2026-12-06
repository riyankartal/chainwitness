import { requireChain } from '../src/onchain-facts'
import { NETWORKS, type NetworkId } from '../shared/networks'

// All credentials are read here, server-side only. Nothing in this file is ever sent to the browser.
const read = (name: string): string | undefined => {
  const v = process.env[name]
  return v && v.trim().length > 0 ? v.trim() : undefined
}

function clampInt(v: string | undefined, def: number, min: number, max: number): number {
  const n = v === undefined ? def : Number.parseInt(v, 10)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

/** Browser origins allowed to call the API cross-origin (the deployed frontend). Extend with CORS_ALLOWED_ORIGINS (comma-separated). */
const DEFAULT_CORS_ORIGINS = ['https://chimerical-bombolone-dbaa45.netlify.app']

export const env = {
  port: Number(read('PORT_API') ?? read('PORT') ?? '3001'),
  /** Loopback in development; all interfaces on a hosting platform that provides PORT. */
  host: read('HOST') ?? (read('PORT') ? '0.0.0.0' : '127.0.0.1'),
  corsOrigins: Array.from(new Set([...DEFAULT_CORS_ORIGINS, ...(read('CORS_ALLOWED_ORIGINS') ?? '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean)])),
  databaseUrl: read('DATABASE_URL'),
  dataProvider: (read('DATA_PROVIDER') ?? 'blockscout').toLowerCase(),
  blockscoutApiKey: read('BLOCKSCOUT_API_KEY'),
  etherscanApiKey: read('ETHERSCAN_API_KEY'),
  /** Minimum gap between Etherscan calls. The free plan allows about 3 per second. */
  etherscanMinIntervalMs: Math.max(100, Math.min(2000, Number(read('ETHERSCAN_MIN_INTERVAL_MS') ?? '380'))),
  etherscanBaseUrl: read('ETHERSCAN_BASE_URL') ?? 'https://api.etherscan.io/v2/api',
  /** Pages per stream fetched before the first results are shown. */
  providerMaxPages: clampInt(read('PROVIDER_MAX_PAGES'), 6, 1, 40),
  /** Total pages per stream the background job may reach after the first results (0 or <= initial disables deepening). */
  providerBackgroundMaxPages: clampInt(read('PROVIDER_BACKGROUND_MAX_PAGES'), 20, 0, 100),
  /** Simultaneous requests to the data provider. */
  providerConcurrency: clampInt(read('PROVIDER_CONCURRENCY'), 4, 1, 16),
  cacheEnabled: (read('CACHE_ENABLED') ?? 'true').toLowerCase() !== 'false',
  /** Lifetime of cached older history pages (immutable cursors). */
  cacheTtlSeconds: clampInt(read('CACHE_TTL_SECONDS'), 3600, 0, 604800),
  /** Lifetime of cached newest pages and balances, kept short so new activity appears quickly. */
  cacheHeadTtlSeconds: clampInt(read('CACHE_HEAD_TTL_SECONDS'), 60, 0, 3600),
  sessionDays: 30,
  circleApiKey: read('CIRCLE_API_KEY'),
  circleEntitySecret: read('CIRCLE_ENTITY_SECRET') ?? read('ENTITY_SECRET'),
  notaryWalletId: read('NOTARY_WALLET_ID'),
  notaryWalletAddress: read('NOTARY_WALLET_ADDRESS'),
  notaryContract: read('NOTARY_CONTRACT_ADDRESS'),
}

export interface ResolvedRpc {
  url: string
  /** Safe-to-store label. The URL itself may embed a credential and is never persisted or returned. */
  source: 'configured' | 'sandbox-proxy' | 'public-fallback'
}

/** Per-network override, for example networkEnv('base', 'RPC_URL') reads BASE_RPC_URL. Ethereum also honours its legacy names. */
export function networkEnv(network: NetworkId, suffix: 'RPC_URL' | 'TRACE_RPC_URL' | 'BLOCKSCOUT_URL'): string | undefined {
  const info = NETWORKS[network]
  const v = read(`${info.envPrefix}_${suffix}`)
  if (v) return v
  if (network === 'ethereum') {
    if (suffix === 'RPC_URL') return read('ETH_RPC_URL')
    if (suffix === 'TRACE_RPC_URL') return read('ETH_TRACE_RPC_URL')
    if (suffix === 'BLOCKSCOUT_URL') return read('BLOCKSCOUT_BASE_URL')
  }
  return undefined
}

export function resolveRpc(network: NetworkId): ResolvedRpc {
  const info = NETWORKS[network]
  const configured = networkEnv(network, 'RPC_URL')
  if (configured) return { url: configured, source: 'configured' }
  const proxyBase = read('RPC_PROXY_BASE_URL')
  const proxyToken = read('RPC_PROXY_TOKEN')
  const proxyChains = (read('RPC_PROXY_CHAINS') ?? '').split(',')
  if (info.rpcProxyKey && proxyBase && proxyToken && proxyChains.includes(info.rpcProxyKey)) {
    return {
      url: `${proxyBase}/api/rpc/${info.rpcProxyKey}?_rpc_token=${encodeURIComponent(proxyToken)}`,
      source: 'sandbox-proxy',
    }
  }
  const pub = info.rpcUrls[0]
  if (!pub) throw new Error(`No RPC endpoint known for ${info.name}`)
  return { url: pub, source: 'public-fallback' }
}

export const NOTARY_CHAIN_ID = 5042002 // Arc Testnet

/** Arc Testnet JSON-RPC: sandbox proxy when provisioned, otherwise the public endpoint from the registry. */
export function resolveNotaryRpc(): ResolvedRpc {
  const configured = read('NOTARY_RPC_URL')
  if (configured) return { url: configured, source: 'configured' }
  const proxyBase = read('RPC_PROXY_BASE_URL')
  const proxyToken = read('RPC_PROXY_TOKEN')
  const chains = (read('RPC_PROXY_CHAINS') ?? '').split(',')
  if (proxyBase && proxyToken && chains.includes('Arc_Testnet')) {
    return { url: `${proxyBase}/api/rpc/Arc_Testnet?_rpc_token=${encodeURIComponent(proxyToken)}`, source: 'sandbox-proxy' }
  }
  return { url: requireChain(NOTARY_CHAIN_ID).rpcUrls[0], source: 'public-fallback' }
}
