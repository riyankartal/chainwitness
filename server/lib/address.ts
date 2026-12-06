import { getAddress, isAddress } from 'viem'

export const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/

/** Strict validation: all-lowercase / all-uppercase accepted, mixed case must carry a valid EIP-55 checksum. */
export function parseAddress(input: string): string | null {
  const v = input.trim()
  if (!isAddress(v)) return null
  return getAddress(v)
}

export function tryChecksum(input: string | null | undefined): string | null {
  if (!input) return null
  try {
    return getAddress(input)
  } catch {
    return null
  }
}

export function parseTxHash(input: string): string | null {
  const v = input.trim()
  return TX_HASH_RE.test(v) ? v.toLowerCase() : null
}

export const eq = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase()
