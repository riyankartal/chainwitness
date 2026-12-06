/**
 * Canonical JSON + SHA-256, shared by the server and the browser verifier.
 *
 * Canonical form: UTF-8 JSON, no whitespace, object keys sorted by UTF-16 code
 * unit order, numbers formatted by ECMAScript JSON.stringify, bigint written as
 * a decimal string. `undefined`, functions, NaN and Infinity are rejected so a
 * value can never silently change meaning between serialization and hashing.
 */
export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | bigint
  | CanonicalValue[]
  | { [key: string]: CanonicalValue | undefined }

export function canonicalize(value: CanonicalValue): string {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false'
    case 'number':
      if (!Number.isFinite(value)) throw new Error('canonicalize: non-finite number')
      return JSON.stringify(value)
    case 'string':
      return JSON.stringify(value)
    case 'bigint':
      return JSON.stringify(value.toString())
    case 'object': {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalize(v)).join(',')}]`
      const keys = Object.keys(value).sort()
      const parts: string[] = []
      for (const k of keys) {
        const v = value[k]
        if (v === undefined) continue
        parts.push(`${JSON.stringify(k)}:${canonicalize(v)}`)
      }
      return `{${parts.join(',')}}`
    }
    default:
      throw new Error('canonicalize: unsupported value')
  }
}

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Converts arbitrary parsed/provider data to a canonical-safe value (bigint -> string, undefined dropped). */
export function toCanonicalValue(input: unknown): CanonicalValue {
  if (input === null || input === undefined) return null
  if (typeof input === 'bigint') return input.toString()
  if (typeof input === 'string' || typeof input === 'boolean') return input
  if (typeof input === 'number') return Number.isFinite(input) ? input : null
  if (Array.isArray(input)) return input.map((v) => toCanonicalValue(v))
  if (typeof input === 'object') {
    const out: { [key: string]: CanonicalValue } = {}
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (v === undefined) continue
      out[k] = toCanonicalValue(v)
    }
    return out
  }
  return null
}
