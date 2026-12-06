/**
 * Display language for rule findings.
 *
 * The rules, thresholds and triggers are deterministic and are never touched here. Only the title and the closing
 * guidance sentence are presented in an investigative, review-oriented tone. The language stays factual: it points
 * the investigator at what to look at and never characterises an address or its owner (no accusations, no intent).
 *
 * presentFinding() is idempotent and also upgrades findings that were stored with the earlier, purely neutral wording,
 * so old analyses, the dashboard, reports and exports all read the same way. Stored rows are never modified.
 */

/** The closing sentences used before this wording was introduced, by rule. They are replaced, not appended to. */
const LEGACY_TAILS: readonly string[] = [
  ' This is a size observation only and does not indicate intent.',
  ' Repeated interaction is common for exchanges, contracts and routine payments.',
  ' A new counterparty is not suspicious by itself.',
  ' Batch payouts and automated tooling produce this pattern.',
  ' This is a potentially relevant pattern and may reflect ordinary distribution.',
  ' Unusual activity is a statistical observation, not a conclusion.',
]

const GUIDANCE: Record<string, string> = {
  HIGH_VALUE_TRANSFER: ' Review recommended: check who the counterparty is and why this amount moved. A large transfer alone says nothing about intent.',
  REPEATED_INTERACTION: ' Worth reviewing: confirm whether this relationship is expected, for example an exchange, a contract or routine payments.',
  NEW_COUNTERPARTY: ' Consider reviewing the first interaction with this address and how it fits the rest of the activity. A new counterparty is common and not a conclusion in itself.',
  RAPID_SEQUENTIAL: ' Consider examining these transactions together to see whether they form one payout or batch run.',
  FAN_OUT_AFTER_DEPOSIT: ' Consider examining these transactions: the funds moved on quickly. That can be ordinary distribution, but it is worth a closer look.',
  UNUSUAL_FREQUENCY: " Review recommended: compare this day with the address's normal activity and look at what drove the increase.",
}

export function titleFor(ruleId: string, previousTitle = ''): string {
  switch (ruleId) {
    case 'HIGH_VALUE_TRANSFER':
      if (/incoming/i.test(previousTitle)) return 'High-value incoming transfer observed — review recommended'
      if (/outgoing/i.test(previousTitle)) return 'High-value outgoing transfer observed — review recommended'
      return 'High-value self-transfer observed — worth a closer look'
    case 'REPEATED_INTERACTION':
      return 'Repeated interactions with the same counterparty — worth reviewing'
    case 'NEW_COUNTERPARTY':
      return 'New counterparty with a notable transfer — consider reviewing the first interaction'
    case 'RAPID_SEQUENTIAL':
      return 'Rapid distribution pattern found — consider examining these transactions'
    case 'FAN_OUT_AFTER_DEPOSIT':
      return 'Funds distributed soon after a large deposit — consider examining these transactions'
    case 'UNUSUAL_FREQUENCY':
      return 'High-frequency transfers observed on this address — review recommended'
    default:
      return previousTitle
  }
}

/** Returns the investigative title and description for a finding, whether it is new or stored with the older wording. */
export function presentFinding<T extends { ruleId: string; title: string; description: string }>(f: T): T {
  const guidance = GUIDANCE[f.ruleId]
  if (!guidance) return f
  let facts = f.description
  for (const tail of LEGACY_TAILS) if (facts.endsWith(tail)) facts = facts.slice(0, -tail.length)
  const description = facts.endsWith(guidance) ? facts : `${facts}${guidance}`
  // Titles are derived from the rule (and, for high-value transfers, the direction already in the stored title).
  return { ...f, title: titleFor(f.ruleId, f.title), description }
}
