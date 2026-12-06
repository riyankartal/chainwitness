import { createHash } from 'node:crypto'
import { presentFinding } from './language'
import { networkOf } from '../../shared/networks'
import type { Priority } from '../../shared/types'
import {
  amountText,
  assetId,
  assetSymbol,
  counterpartyOf,
  directionFor,
  isNativeLike,
  nativeSymbolOf,
  isStablecoin,
  short,
  ZERO_ADDRESS,
  type AnalysisTx,
} from './parsing'

function pushTo<T>(m: Map<string, T[]>, k: string, v: T): void {
  const list = m.get(k)
  if (list) list.push(v)
  else m.set(k, [v])
}

export const RULE_SET_VERSION = '2026.3'

/** Every threshold is explicit, versioned and echoed into each finding's trigger. */
export const THRESHOLDS = {
  highValueStableUnits: 100_000n,
  repeatedMinTransfers: 5,
  newCounterpartyWindowDays: 7,
  newCounterpartyMinHistory: 10,
  newCounterpartyMinStableUnits: 10_000n,
  rapidMinTransfers: 5,
  rapidWindowMinutes: 10,
  fanOutWindowHours: 24,
  fanOutMinTransfers: 3,
  fanOutMinRecipients: 3,
  fanOutMinShareBps: 5000,
  frequencyMinActiveDays: 7,
  frequencyMinDailyTxs: 10,
  frequencySigma: 3,
} as const

/** Native-unit size thresholds are per network (see shared/networks.ts), scaled to roughly 10 ETH and 1 ETH. */
const nativeWei = (units: number): bigint => BigInt(units) * 10n ** 18n
export const highValueNativeWei = (network: string): bigint => nativeWei(networkOf(network).analysis.highValueNative)
export const notableNativeWei = (network: string): bigint => nativeWei(networkOf(network).analysis.notableNative)

export interface FindingDraft {
  ruleId: string
  ruleVersion: string
  title: string
  description: string
  priority: Priority
  subject: string
  txKeys: string[]
  txHashes: string[]
  trigger: Record<string, unknown>
  fingerprint: string
}

export interface RuleMeta {
  id: string
  version: string
  name: string
  summary: string
}

export const RULES: RuleMeta[] = [
  { id: 'HIGH_VALUE_TRANSFER', version: '1.0', name: 'High-value transfer', summary: `Single native or internal gas-token transfer at or above the network's high-value threshold (10 ETH on Ethereum and ETH-gas chains; scaled for other gas tokens, and shown in each finding), or a recognised stablecoin transfer of at least 100,000 units.` },
  { id: 'REPEATED_INTERACTION', version: '1.0', name: 'Repeated interaction', summary: `At least 5 successful transfers between the subject and the same counterparty.` },
  { id: 'NEW_COUNTERPARTY', version: '1.0', name: 'New counterparty', summary: `Counterparty first seen in the last 7 days of the collected history (with at least 10 earlier transfers on record) and involved in a transfer of at least the network's notable-size threshold (1 ETH on ETH-gas chains) or 10,000+ stablecoin units.` },
  { id: 'RAPID_SEQUENTIAL', version: '1.0', name: 'Rapid sequential transfers', summary: `At least 5 outgoing transfers (distinct transactions) within 10 minutes.` },
  { id: 'FAN_OUT_AFTER_DEPOSIT', version: '1.0', name: 'Multiple outgoing transfers after a large deposit', summary: `After a high-value incoming transfer, at least 3 outgoing transfers of the same asset to at least 3 distinct recipients within 24 hours, totalling 50%+ of the deposit.` },
  { id: 'UNUSUAL_FREQUENCY', version: '1.0', name: 'Unusual transaction frequency', summary: `A UTC day with at least 10 transactions that exceeds the subject's mean daily count by more than 3 standard deviations (requires 7+ active days).` },
]

const ruleVersion = (id: string): string => RULES.find((r) => r.id === id)?.version ?? '1.0'

const fp = (...parts: string[]): string => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 24)

function isHighValue(tx: AnalysisTx): boolean {
  if (!tx.success) return false
  if (isNativeLike(tx)) return tx.value >= highValueNativeWei(tx.network)
  if (isStablecoin(tx)) return tx.value >= THRESHOLDS.highValueStableUnits * 10n ** BigInt(tx.tokenDecimals ?? 0)
  return false
}

function isNotableValue(tx: AnalysisTx): boolean {
  if (isNativeLike(tx)) return tx.value >= notableNativeWei(tx.network)
  if (isStablecoin(tx)) return tx.value >= THRESHOLDS.newCounterpartyMinStableUnits * 10n ** BigInt(tx.tokenDecimals ?? 0)
  return false
}

const uniq = <T>(a: T[]): T[] => Array.from(new Set(a))
const iso = (d: Date): string => d.toISOString()
const MAX_KEYS = 200

function draft(
  base: Omit<FindingDraft, 'ruleVersion' | 'txHashes' | 'txKeys'> & { txs: AnalysisTx[] },
): FindingDraft {
  const { txs, ...raw } = base
  const rest = presentFinding(raw) // wording only: title and guidance sentence; rules and triggers are untouched
  const keys = uniq(txs.map((t) => t.key)).slice(0, MAX_KEYS)
  const hashes = uniq(txs.map((t) => t.hash)).slice(0, MAX_KEYS)
  return { ...rest, ruleVersion: ruleVersion(rest.ruleId), txKeys: keys, txHashes: hashes }
}

export function analyzeSubject(subject: string, all: AnalysisTx[]): FindingDraft[] {
  const txs = all
    .filter((t) => directionFor(t, subject) !== null)
    .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime() || a.key.localeCompare(b.key))
  const out: FindingDraft[] = []
  out.push(...highValue(subject, txs))
  out.push(...repeated(subject, txs))
  out.push(...newCounterparties(subject, txs))
  out.push(...rapid(subject, txs))
  out.push(...fanOut(subject, txs))
  out.push(...frequency(subject, txs))
  return out
}

function highValue(subject: string, txs: AnalysisTx[]): FindingDraft[] {
  const hits = txs.filter(isHighValue).sort((a, b) => (a.value < b.value ? 1 : a.value > b.value ? -1 : 0)).slice(0, 25)
  return hits.map((t) => {
    const dir = directionFor(t, subject)
    const incoming = dir === 'IN'
    const cp = counterpartyOf(t, subject)
    return draft({
      ruleId: 'HIGH_VALUE_TRANSFER',
      title: incoming ? 'High-value incoming transfer' : dir === 'OUT' ? 'High-value outgoing transfer' : 'High-value self-transfer',
      description: `${amountText(t)} ${incoming ? 'received from' : 'sent to'} ${cp ? short(cp) : 'an unknown address'} on ${iso(t.timestamp)}.`,
      priority: isNativeLike(t) && t.value >= highValueNativeWei(t.network) * 10n ? 'MEDIUM' : 'LOW',
      subject,
      txs: [t],
      trigger: {
        rule: 'HIGH_VALUE_TRANSFER',
        condition: 'transfer value >= threshold',
        thresholds: { nativeWei: highValueNativeWei(t.network).toString(), nativeSymbol: nativeSymbolOf(t.network), stablecoinUnits: THRESHOLDS.highValueStableUnits.toString() },
        observed: { value: t.value.toString(), asset: assetSymbol(t), direction: dir, counterparty: cp },
      },
      fingerprint: fp('HIGH_VALUE_TRANSFER', subject.toLowerCase(), t.key),
    })
  })
}

function repeated(subject: string, txs: AnalysisTx[]): FindingDraft[] {
  const byCp = new Map<string, AnalysisTx[]>()
  for (const t of txs) {
    if (!t.success) continue
    const cp = counterpartyOf(t, subject)
    if (!cp || cp.toLowerCase() === subject.toLowerCase() || cp.toLowerCase() === ZERO_ADDRESS) continue
    const k = cp.toLowerCase()
    pushTo(byCp, k, t)
  }
  const out: FindingDraft[] = []
  for (const [cpLower, list] of byCp) {
    const hashes = uniq(list.map((t) => t.hash))
    if (hashes.length < THRESHOLDS.repeatedMinTransfers) continue
    const first = list[0]
    const last = list[list.length - 1]
    if (!first || !last) continue
    const cp = counterpartyOf(first, subject) ?? cpLower
    const inN = list.filter((t) => directionFor(t, subject) === 'IN').length
    const outN = list.filter((t) => directionFor(t, subject) === 'OUT').length
    out.push(
      draft({
        ruleId: 'REPEATED_INTERACTION',
        title: 'Repeated interaction',
        description: `${hashes.length} transactions between the subject and ${short(cp)} between ${iso(first.timestamp)} and ${iso(last.timestamp)} (${inN} incoming, ${outN} outgoing).`,
        priority: 'LOW',
        subject,
        txs: list,
        trigger: {
          rule: 'REPEATED_INTERACTION',
          condition: 'distinct transactions with one counterparty >= threshold',
          thresholds: { minTransfers: THRESHOLDS.repeatedMinTransfers },
          observed: { counterparty: cp, transactions: hashes.length, incoming: inN, outgoing: outN, firstAt: iso(first.timestamp), lastAt: iso(last.timestamp) },
        },
        fingerprint: fp('REPEATED_INTERACTION', subject.toLowerCase(), cpLower),
      }),
    )
  }
  return out.sort((a, b) => b.txKeys.length - a.txKeys.length).slice(0, 15)
}

function newCounterparties(subject: string, txs: AnalysisTx[]): FindingDraft[] {
  const ok = txs.filter((t) => t.success)
  const latest = ok[ok.length - 1]
  if (!latest) return []
  const windowStart = latest.timestamp.getTime() - THRESHOLDS.newCounterpartyWindowDays * 86_400_000
  const older = ok.filter((t) => t.timestamp.getTime() < windowStart)
  if (older.length < THRESHOLDS.newCounterpartyMinHistory) return []
  const firstSeen = new Map<string, number>()
  const rows = new Map<string, AnalysisTx[]>()
  for (const t of ok) {
    const cp = counterpartyOf(t, subject)
    if (!cp || cp.toLowerCase() === subject.toLowerCase() || cp.toLowerCase() === ZERO_ADDRESS) continue
    const k = cp.toLowerCase()
    if (!firstSeen.has(k)) firstSeen.set(k, t.timestamp.getTime())
    pushTo(rows, k, t)
  }
  const out: FindingDraft[] = []
  for (const [k, first] of firstSeen) {
    if (first < windowStart) continue
    const list = rows.get(k) ?? []
    if (!list.some(isNotableValue)) continue
    const cp = counterpartyOf(list[0], subject) ?? k
    out.push(
      draft({
        ruleId: 'NEW_COUNTERPARTY',
        title: 'New counterparty with notable value',
        description: `${short(cp)} first appears on ${iso(new Date(first))}, within the last ${THRESHOLDS.newCounterpartyWindowDays} days of collected history, in a transfer of notable size.`,
        priority: 'LOW',
        subject,
        txs: list,
        trigger: {
          rule: 'NEW_COUNTERPARTY',
          condition: 'first interaction within window AND transfer value >= notable threshold AND sufficient earlier history',
          thresholds: { windowDays: THRESHOLDS.newCounterpartyWindowDays, minHistory: THRESHOLDS.newCounterpartyMinHistory, nativeWei: notableNativeWei(list[0].network).toString(), stablecoinUnits: THRESHOLDS.newCounterpartyMinStableUnits.toString() },
          observed: { counterparty: cp, firstSeenAt: iso(new Date(first)), earlierTransfers: older.length, transfers: list.length },
        },
        fingerprint: fp('NEW_COUNTERPARTY', subject.toLowerCase(), k),
      }),
    )
  }
  return out.slice(0, 10)
}

function rapid(subject: string, txs: AnalysisTx[]): FindingDraft[] {
  // One entry per outgoing transaction hash (first transfer wins) to avoid double counting multi-log txs.
  const seen = new Set<string>()
  const outs = txs.filter((t) => {
    if (!t.success || directionFor(t, subject) !== 'OUT') return false
    if (seen.has(t.hash)) return false
    seen.add(t.hash)
    return true
  })
  const winMs = THRESHOLDS.rapidWindowMinutes * 60_000
  const clusters: AnalysisTx[][] = []
  let i = 0
  while (i < outs.length) {
    let j = i
    while (j + 1 < outs.length && (outs[j + 1]).timestamp.getTime() - (outs[i]).timestamp.getTime() <= winMs) j++
    if (j - i + 1 >= THRESHOLDS.rapidMinTransfers) {
      clusters.push(outs.slice(i, j + 1))
      i = j + 1
    } else i++
  }
  return clusters.slice(0, 10).map((c) => {
    const first = c[0]
    const last = c[c.length - 1]
    const recipients = uniq(c.map((t) => (t.to ?? '').toLowerCase()))
    return draft({
      ruleId: 'RAPID_SEQUENTIAL',
      title: 'Rapid sequential transfers',
      description: `${c.length} outgoing transactions to ${recipients.length} recipient(s) within ${Math.max(1, Math.round((last.timestamp.getTime() - first.timestamp.getTime()) / 60_000))} minute(s), starting ${iso(first.timestamp)}.`,
      priority: 'MEDIUM',
      subject,
      txs: c,
      trigger: {
        rule: 'RAPID_SEQUENTIAL',
        condition: 'outgoing transactions within window >= threshold',
        thresholds: { minTransfers: THRESHOLDS.rapidMinTransfers, windowMinutes: THRESHOLDS.rapidWindowMinutes },
        observed: { transactions: c.length, distinctRecipients: recipients.length, startedAt: iso(first.timestamp), endedAt: iso(last.timestamp) },
      },
      fingerprint: fp('RAPID_SEQUENTIAL', subject.toLowerCase(), first.key),
    })
  })
}

function fanOut(subject: string, txs: AnalysisTx[]): FindingDraft[] {
  const out: FindingDraft[] = []
  const deposits = txs.filter((t) => isHighValue(t) && directionFor(t, subject) === 'IN').slice(0, 50)
  for (const dep of deposits) {
    const end = dep.timestamp.getTime() + THRESHOLDS.fanOutWindowHours * 3_600_000
    const outs = txs.filter(
      (t) =>
        t.success &&
        directionFor(t, subject) === 'OUT' &&
        assetId(t) === assetId(dep) &&
        t.timestamp.getTime() >= dep.timestamp.getTime() &&
        t.timestamp.getTime() <= end &&
        t.key !== dep.key,
    )
    const recipients = uniq(outs.map((t) => (t.to ?? '').toLowerCase()).filter(Boolean))
    const total = outs.reduce((s, t) => s + t.value, 0n)
    const shareBps = dep.value > 0n ? Number((total * 10_000n) / dep.value) : 0
    if (outs.length < THRESHOLDS.fanOutMinTransfers || recipients.length < THRESHOLDS.fanOutMinRecipients || shareBps < THRESHOLDS.fanOutMinShareBps) continue
    out.push(
      draft({
        ruleId: 'FAN_OUT_AFTER_DEPOSIT',
        title: 'Multiple outgoing transfers after a large deposit',
        description: `After ${amountText(dep)} was received on ${iso(dep.timestamp)}, ${outs.length} outgoing transfers of the same asset to ${recipients.length} distinct addresses followed within ${THRESHOLDS.fanOutWindowHours}h (about ${(shareBps / 100).toFixed(1)}% of the deposit).`,
        priority: 'MEDIUM',
        subject,
        txs: [dep, ...outs],
        trigger: {
          rule: 'FAN_OUT_AFTER_DEPOSIT',
          condition: 'high-value deposit AND outgoing transfers (same asset) within window >= count, recipients >= count, share >= minimum',
          thresholds: { windowHours: THRESHOLDS.fanOutWindowHours, minTransfers: THRESHOLDS.fanOutMinTransfers, minRecipients: THRESHOLDS.fanOutMinRecipients, minShareBps: THRESHOLDS.fanOutMinShareBps },
          observed: { depositKey: dep.key, depositValue: dep.value.toString(), outgoingTransfers: outs.length, distinctRecipients: recipients.length, outgoingTotal: total.toString(), shareBps },
        },
        fingerprint: fp('FAN_OUT_AFTER_DEPOSIT', subject.toLowerCase(), dep.key),
      }),
    )
  }
  return out.slice(0, 10)
}

function frequency(subject: string, txs: AnalysisTx[]): FindingDraft[] {
  const byDay = new Map<string, AnalysisTx[]>()
  const seen = new Set<string>()
  for (const t of txs) {
    const id = `${t.hash}`
    if (seen.has(id)) continue
    seen.add(id)
    const day = iso(t.timestamp).slice(0, 10)
    pushTo(byDay, day, t)
  }
  const counts = Array.from(byDay.values()).map((l) => l.length)
  if (counts.length < THRESHOLDS.frequencyMinActiveDays) return []
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length
  const std = Math.sqrt(counts.reduce((a, b) => a + (b - mean) ** 2, 0) / counts.length)
  const out: FindingDraft[] = []
  for (const [day, list] of byDay) {
    if (list.length < THRESHOLDS.frequencyMinDailyTxs || list.length <= mean + THRESHOLDS.frequencySigma * std) continue
    out.push(
      draft({
        ruleId: 'UNUSUAL_FREQUENCY',
        title: 'Unusual transaction frequency',
        description: `${list.length} transactions on ${day} (UTC) versus a mean of ${mean.toFixed(1)} per active day across ${counts.length} active days.`,
        priority: 'LOW',
        subject,
        txs: list,
        trigger: {
          rule: 'UNUSUAL_FREQUENCY',
          condition: 'daily transaction count > mean + sigma * stddev AND count >= minimum',
          thresholds: { minActiveDays: THRESHOLDS.frequencyMinActiveDays, minDailyTxs: THRESHOLDS.frequencyMinDailyTxs, sigma: THRESHOLDS.frequencySigma },
          observed: { day, count: list.length, meanPerActiveDay: Number(mean.toFixed(3)), stdDev: Number(std.toFixed(3)), activeDays: counts.length },
        },
        fingerprint: fp('UNUSUAL_FREQUENCY', subject.toLowerCase(), day),
      }),
    )
  }
  return out.sort((a, b) => b.txKeys.length - a.txKeys.length).slice(0, 5)
}
