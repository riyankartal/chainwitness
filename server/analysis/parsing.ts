import { formatUnits } from 'viem'
import { getUsdc } from '../../src/onchain-facts'
import { networkOf } from '../../shared/networks'
import type { TransferKind } from '../../shared/types'
import { eq } from '../lib/address'

/** Transfer shape used by every analysis module (decoupled from the database row). */
export interface AnalysisTx {
  /** Network id the transfer was collected on (selects native symbol, stablecoins and size thresholds). */
  network: string
  key: string
  hash: string
  kind: TransferKind
  logIndex: number
  timestamp: Date
  blockNumber: bigint
  from: string
  to: string | null
  value: bigint
  tokenAddress: string | null
  tokenSymbol: string | null
  tokenDecimals: number | null
  success: boolean
}

export const ZERO_ADDRESS = `0x${'0'.repeat(40)}`

// Stablecoins used only to apply a unit-based (not price-based) size threshold. USDC comes from the onchain
// registry for every network that has it; USDT and DAI are only recognised on Ethereum mainnet.
// arc-studio-allow-onchain-literal
const ETHEREUM_OTHER_STABLECOINS: Record<string, string> = {
  '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT',
  '0x6b175474e89094c44da98b954eedeac495271d0f': 'DAI',
}

const stableCache = new Map<string, Record<string, string>>()

function stablecoinMap(network: string): Record<string, string> {
  const hit = stableCache.get(network)
  if (hit) return hit
  const chainId = networkOf(network).chainId
  const usdc = getUsdc(chainId)?.address
  const map = { ...(chainId === 1 ? ETHEREUM_OTHER_STABLECOINS : {}), ...(usdc ? { [usdc.toLowerCase()]: 'USDC' } : {}) }
  stableCache.set(network, map)
  return map
}

export function isStablecoin(tx: AnalysisTx): boolean {
  return tx.kind === 'ERC20' && !!tx.tokenAddress && tx.tokenAddress.toLowerCase() in stablecoinMap(tx.network)
}

/** Symbol of the network's gas token (ETH, BNB, POL, MON, USDC on Arc...). */
export const nativeSymbolOf = (network: string): string => networkOf(network).nativeSymbol

/** Native gas-token movement: a top-level value transfer or an internal (contract-executed) one. */
export const isNativeLike = (tx: Pick<AnalysisTx, 'kind'>): boolean => tx.kind === 'NATIVE' || tx.kind === 'INTERNAL'

/** Identifier for the asset moved (native or token contract), used to group like with like. */
export function assetId(tx: AnalysisTx): string {
  return isNativeLike(tx) ? 'native' : `${tx.kind}:${(tx.tokenAddress ?? '').toLowerCase()}`
}

export function assetSymbol(tx: AnalysisTx): string {
  if (isNativeLike(tx)) return nativeSymbolOf(tx.network)
  if (tx.kind === 'ERC20') return tx.tokenSymbol ?? 'ERC-20'
  return tx.tokenSymbol ?? tx.kind
}

export function trim(n: string): string {
  if (!n.includes('.')) return n
  const [i, f = ''] = n.split('.')
  const frac = f.slice(0, 6).replace(/0+$/, '')
  return frac ? `${i}.${frac}` : (i ?? n)
}

export function amountText(tx: AnalysisTx): string {
  if (tx.kind === 'INTERNAL') return `${trim(formatUnits(tx.value, 18))} ${nativeSymbolOf(tx.network)} (internal)`
  if (tx.kind === 'NATIVE') return `${trim(formatUnits(tx.value, 18))} ${nativeSymbolOf(tx.network)}`
  if (tx.kind === 'ERC20') return `${trim(formatUnits(tx.value, tx.tokenDecimals ?? 0))} ${assetSymbol(tx)}`
  return `${tx.value.toString()} x ${assetSymbol(tx)}`
}

export type Direction = 'IN' | 'OUT' | 'SELF'

export function directionFor(tx: AnalysisTx, subject: string): Direction | null {
  const fromMe = eq(tx.from, subject)
  const toMe = eq(tx.to, subject)
  if (fromMe && toMe) return 'SELF'
  if (fromMe) return 'OUT'
  if (toMe) return 'IN'
  return null
}

export function counterpartyOf(tx: AnalysisTx, subject: string): string | null {
  if (eq(tx.from, subject)) return tx.to
  if (eq(tx.to, subject)) return tx.from
  return null
}

export const short = (a: string): string => `${a.slice(0, 6)}...${a.slice(-4)}`

export function toAnalysisTx(r: {
  network: string
  key: string
  hash: string
  kind: TransferKind
  logIndex: number
  timestamp: Date
  blockNumber: bigint
  from: string
  to: string | null
  value: string
  tokenAddress: string | null
  tokenSymbol: string | null
  tokenDecimals: number | null
  success: boolean
}): AnalysisTx {
  return { ...r, value: BigInt(r.value) }
}
