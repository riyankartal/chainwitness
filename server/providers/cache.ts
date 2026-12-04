import { prisma } from '../db'
import { env } from '../env'

/**
 * Two-level cache (memory + PostgreSQL) for provider responses used to build ADDRESS HISTORY.
 * Evidence collection never reads from it: evidence always comes from a live provider/RPC call.
 *
 * - Newest pages and balances use a short TTL so new activity shows up quickly.
 * - Older pages are addressed by cursor and are append-only upstream, so they use a long TTL.
 */
export interface CacheStats {
  hits: number
  misses: number
}

export interface CacheOpts {
  /** Skip reading the cache (the fresh response is still written back). */
  fresh?: boolean
  stats?: CacheStats
  /** Remember a failed load for this long so repeated runs do not wait on a struggling endpoint again. */
  negativeTtlSeconds?: number
}

interface Entry {
  body: unknown
  expiresAt: number
}

const MAX_MEMORY_ENTRIES = 600
const memory = new Map<string, Entry>()
const inflight = new Map<string, Promise<unknown>>()
const failures = new Map<string, { until: number; error: Error }>()

/** Cache key without credentials. */
export function cacheKey(url: string): string {
  const u = new URL(url)
  u.searchParams.delete('apikey')
  u.searchParams.sort()
  return u.toString()
}

function remember(key: string, body: unknown, expiresAt: number): void {
  if (memory.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memory.keys().next().value
    if (oldest !== undefined) memory.delete(oldest)
  }
  memory.set(key, { body, expiresAt })
}

export async function cachedJson(url: string, ttlSeconds: number, loader: () => Promise<unknown>, opts: CacheOpts = {}): Promise<unknown> {
  if (!env.cacheEnabled || ttlSeconds <= 0) {
    if (opts.stats) opts.stats.misses++
    return loader()
  }
  const key = cacheKey(url)
  const now = Date.now()
  if (!opts.fresh) {
    const m = memory.get(key)
    if (m && m.expiresAt > now) {
      if (opts.stats) opts.stats.hits++
      return m.body
    }
    try {
      const row = await prisma.providerCache.findUnique({ where: { key } })
      if (row && row.expiresAt.getTime() > now) {
        remember(key, row.body, row.expiresAt.getTime())
        if (opts.stats) opts.stats.hits++
        return row.body
      }
    } catch {
      // A broken cache must never break analysis.
    }
  }
  const failed = failures.get(key)
  if (failed && failed.until > now && !opts.fresh) {
    if (opts.stats) opts.stats.hits++
    throw failed.error
  }
  const existing = inflight.get(key)
  if (existing && !opts.fresh) {
    if (opts.stats) opts.stats.hits++
    return existing
  }
  if (opts.stats) opts.stats.misses++
  const p = (async () => {
    let body: unknown
    try {
      body = await loader()
    } catch (e) {
      if (opts.negativeTtlSeconds && e instanceof Error) {
        failures.set(key, { until: Date.now() + opts.negativeTtlSeconds * 1000, error: new Error(`${e.message} (recent failure remembered for ${Math.round(opts.negativeTtlSeconds / 60)} min; use Refresh from provider to retry now)`) })
      }
      throw e
    }
    failures.delete(key)
    const expiresAt = now + ttlSeconds * 1000
    remember(key, body, expiresAt)
    prisma.providerCache
      .upsert({
        where: { key },
        create: { key, body: body as object, expiresAt: new Date(expiresAt) },
        update: { body: body as object, fetchedAt: new Date(), expiresAt: new Date(expiresAt) },
      })
      .catch(() => undefined)
    return body
  })().finally(() => inflight.delete(key))
  inflight.set(key, p)
  return p
}

export async function pruneCache(): Promise<void> {
  await prisma.providerCache.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => undefined)
}
