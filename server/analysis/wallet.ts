import { counterpartyOf, isNativeLike, ZERO_ADDRESS, type AnalysisTx } from './parsing'

export interface CounterpartyStat {
  address: string
  firstSeenAt: Date
  lastSeenAt: Date
  txCount: number
  sentCount: number
  receivedCount: number
  nativeInWei: bigint
  nativeOutWei: bigint
}

/** Aggregates every address that transacted directly with any subject. */
export function computeCounterparties(subjects: string[], txs: AnalysisTx[]): CounterpartyStat[] {
  const subjectSet = new Set(subjects.map((s) => s.toLowerCase()))
  const map = new Map<string, CounterpartyStat>()
  const seenHash = new Map<string, Set<string>>()
  for (const t of txs) {
    for (const subject of subjects) {
      const cp = counterpartyOf(t, subject)
      if (!cp) continue
      const k = cp.toLowerCase()
      if (subjectSet.has(k) && k === subject.toLowerCase()) continue
      if (k === ZERO_ADDRESS) continue
      const outgoing = t.from.toLowerCase() === subject.toLowerCase()
      let s = map.get(k)
      if (!s) {
        s = { address: cp, firstSeenAt: t.timestamp, lastSeenAt: t.timestamp, txCount: 0, sentCount: 0, receivedCount: 0, nativeInWei: 0n, nativeOutWei: 0n }
        map.set(k, s)
      }
      const hs = seenHash.get(k) ?? new Set<string>()
      seenHash.set(k, hs)
      if (!hs.has(t.hash)) {
        hs.add(t.hash)
        s.txCount++
      }
      if (t.timestamp < s.firstSeenAt) s.firstSeenAt = t.timestamp
      if (t.timestamp > s.lastSeenAt) s.lastSeenAt = t.timestamp
      if (outgoing) {
        s.sentCount++
        if (isNativeLike(t) && t.success) s.nativeOutWei += t.value
      } else {
        s.receivedCount++
        if (isNativeLike(t) && t.success) s.nativeInWei += t.value
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => b.txCount - a.txCount)
}
