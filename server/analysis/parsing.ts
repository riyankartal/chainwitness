import { formatUnits } from 'viem'
import { getUsdc } from '../../src/onchain-facts'
import type { TransferKind } from '../../shared/types'
import { eq } from '../lib/address'

/** Transfer shape used by every analysis module (decoupled from the database row). */
export interface AnalysisTx {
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

// Ethereum mainnet stablecoins used only to apply a unit-based (not price-based) size threshold.
// arc-studio-allow-onchain-literal
const OTHER_STABLECOINS: Record<string, string> = {
  '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT',
  '0x6b175474e89094c44da98b954eedeac495271d0f': 'DAI',
}

function stablecoinMap(): Record<string, string> {
  const usdc = getUsdc(1)?.address
  return { ...OTHER_STABLECOINS, ...(usdc ? { [usdc.toLowerCase()]: 'USDC' } : {}) }
}

const STABLES = stablecoinMap()

export function isStablecoin(tx: AnalysisTx): boolean {
  return tx.kind === 'ERC20' && !!tx.tokenAddress && tx.tokenAddress.toLowerCase() in STABLES
}

/** Native ETH movement: a top-level value transfer or an internal (contract-executed) one. */
export const isNativeLike = (tx: Pick<AnalysisTx, 'kind'>): boolean => tx.kind === 'NATIVE' || tx.kind === 'INTERNAL'

/** Identifier for the asset moved (native or token contract), used to group like with like. */
export function assetId(tx: AnalysisTx): string {
  return isNativeLike(tx) ? 'native' : `${tx.kind}:${(tx.tokenAddress ?? '').toLowerCase()}`
}

export function assetSymbol(tx: AnalysisTx): string {
  if (isNativeLike(tx)) return 'ETH'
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
  if (tx.kind === 'INTERNAL') return `${trim(formatUnits(tx.value, 18))} ETH (internal)`
  if (tx.kind === 'NATIVE') return `${trim(formatUnits(tx.value, 18))} ETH`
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
