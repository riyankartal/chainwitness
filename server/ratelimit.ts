import { HttpError } from './errors'

export type RateBucket = 'auth' | 'read' | 'write' | 'heavy'

// Sliding-window limits per key. In-memory: swap for a shared store when running multiple instances.
const LIMITS: Record<RateBucket, { max: number; windowMs: number }> = {
  auth: { max: 12, windowMs: 60_000 },
  read: { max: 400, windowMs: 60_000 },
  write: { max: 120, windowMs: 60_000 },
  heavy: { max: 20, windowMs: 60_000 },
}

const hits = new Map<string, number[]>()

export function checkRate(bucket: RateBucket, key: string): void {
  const { max, windowMs } = LIMITS[bucket]
  const now = Date.now()
  const k = `${bucket}:${key}`
  const recent = (hits.get(k) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= max) {
    const retryAfter = Math.max(1, Math.ceil((windowMs - (now - (recent[0] ?? now))) / 1000))
    throw new HttpError(429, 'Rate limit exceeded. Please slow down.', 'RATE_LIMITED', { retryAfter })
  }
  recent.push(now)
  hits.set(k, recent)
  if (hits.size > 5000) {
    for (const [hk, ts] of hits) {
      if (ts.every((t) => now - t >= 60_000)) hits.delete(hk)
    }
  }
}
