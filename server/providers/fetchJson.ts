import { env } from '../env'
import { HttpError } from '../errors'

const MAX_BYTES = 8_000_000

// Global limit on simultaneous provider requests (polite to public indexers, shared by every job).
let active = 0
const waiting: (() => void)[] = []
async function acquire(): Promise<void> {
  if (active < env.providerConcurrency) {
    active++
    return
  }
  await new Promise<void>((resolve) => waiting.push(resolve))
}
function release(): void {
  const next = waiting.shift()
  if (next) next()
  else active--
}

/**
 * Safe external fetch: fixed hosts only (callers pass URLs built from server config),
 * timeout, bounded body size, limited retries on 429/5xx, and no credential leakage in errors.
 */
export interface FetchBudget {
  /** Attempts including retries (default 4). */
  attempts?: number
  /** Per-attempt timeout (default 20s). */
  timeoutMs?: number
}

export async function fetchJson(url: string, label: string, init?: RequestInit, budget: FetchBudget = {}): Promise<unknown> {
  await acquire()
  try {
    return await fetchJsonUnlimited(url, label, init, budget)
  } finally {
    release()
  }
}

async function fetchJsonUnlimited(url: string, label: string, init: RequestInit | undefined, budget: FetchBudget): Promise<unknown> {
  const attempts = budget.attempts ?? 4
  const timeoutMs = budget.timeoutMs ?? 20_000
  let lastStatus = 0
  for (let attempt = 0; attempt < attempts; attempt++) {
    let res: Response
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json', ...init?.headers } })
    } catch {
      if (attempt === attempts - 1) throw new HttpError(502, `${label} is unreachable`, 'PROVIDER_UNREACHABLE')
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
      continue
    }
    lastStatus = res.status
    if (res.status === 429 || res.status >= 500) {
      if (attempt === attempts - 1) break
      const wait = Math.min(5000, (Number(res.headers.get('retry-after')) || 1) * 1000 * (attempt + 1))
      await new Promise((r) => setTimeout(r, wait))
      continue
    }
    if (res.status === 404) throw new HttpError(404, `${label}: not found`, 'PROVIDER_NOT_FOUND')
    if (res.status === 403 && res.headers.get('cf-mitigated') === 'challenge') {
      // Not retried and not worked around: the operator has chosen to challenge automated clients.
      throw new HttpError(502, `${label} refused this server request with a Cloudflare bot challenge (HTTP 403, cf-mitigated: challenge). It does not serve automated clients without an API key; use an API key, another provider, or your own instance.`, 'PROVIDER_BLOCKED')
    }
    if (!res.ok) throw new HttpError(502, `${label} returned HTTP ${res.status}`, 'PROVIDER_ERROR')
    const text = await res.text()
    if (text.length > MAX_BYTES) throw new HttpError(502, `${label} response too large`, 'PROVIDER_ERROR')
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new HttpError(502, `${label} returned invalid JSON`, 'PROVIDER_ERROR')
    }
  }
  throw new HttpError(lastStatus === 429 ? 429 : 502, `${label} is rate limited or unavailable (HTTP ${lastStatus})`, 'PROVIDER_ERROR')
}

/** Removes decorative provider tag objects (huge inline icons) so evidence payloads stay compact. */
export function stripMetadata(input: unknown): unknown {
  if (Array.isArray(input)) return input.map(stripMetadata)
  if (input && typeof input === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (k === 'metadata' || k === 'public_tags' || k === 'private_tags' || k === 'watchlist_names') continue
      out[k] = stripMetadata(v)
    }
    return out
  }
  return input
}
