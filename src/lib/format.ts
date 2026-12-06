import { formatUnits } from 'viem'
import type { TransferDto } from '@shared/types'

export const shortAddr = (a: string): string => (a.length > 12 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a)
export const shortHash = (h: string): string => (h.length > 16 ? `${h.slice(0, 10)}...${h.slice(-6)}` : h)

export function trimDecimals(n: string, max = 6): string {
  if (!n.includes('.')) return n
  const [i, f = ''] = n.split('.')
  const frac = f.slice(0, max).replace(/0+$/, '')
  return frac ? `${i}.${frac}` : (i ?? n)
}

const group = (i: string): string => i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

export function formatAmountValue(value: string, decimals: number): string {
  const t = trimDecimals(formatUnits(BigInt(value), decimals))
  const [i, f] = t.split('.')
  return f ? `${group(i ?? '0')}.${f}` : group(i ?? '0')
}

/** nativeSymbol is the network's gas token (ETH, BNB, POL, MON, USDC on Arc...). */
export function transferAmount(t: Pick<TransferDto, 'kind' | 'value' | 'tokenDecimals' | 'tokenSymbol' | 'tokenId'>, nativeSymbol = 'ETH'): string {
  if (t.kind === 'NATIVE') return `${formatAmountValue(t.value, 18)} ${nativeSymbol}`
  if (t.kind === 'INTERNAL') return `${formatAmountValue(t.value, 18)} ${nativeSymbol}`
  if (t.kind === 'ERC20') return `${formatAmountValue(t.value, t.tokenDecimals ?? 0)} ${t.tokenSymbol ?? 'tokens'}`
  return `${t.tokenSymbol ?? t.kind} ${t.tokenId ? `#${t.tokenId.length > 10 ? `${t.tokenId.slice(0, 8)}...` : t.tokenId}` : ''}${t.kind === 'ERC1155' ? ` x${t.value}` : ''}`.trim()
}

export const kindLabel = (k: TransferDto['kind']): string => (k === 'INTERNAL' ? 'internal' : k)

export const fmtDate = (iso: string): string => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' })
export const fmtDateUtc = (iso: string): string => `${iso.slice(0, 19).replace('T', ' ')} UTC`

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return `${Math.floor(s / 86400)}d ago`
}

export function downloadFile(name: string, content: string | Blob, type = 'application/json'): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
