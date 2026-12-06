import type { FlowEdgeDto, FlowGraphDto, FlowNodeDto } from '../../shared/types'
import { assetId, assetSymbol, isNativeLike, ZERO_ADDRESS, type AnalysisTx } from './parsing'

const MAX_NODES = 80

export interface FlowInput {
  txs: AnalysisTx[]
  subjects: string[]
  labels: Map<string, string | null>
  contractFlags: Map<string, boolean | null>
}

/** Builds an address-level graph: wallets are nodes, aggregated directional transfers per asset are edges. */
export function buildFlowGraph({ txs, subjects, labels, contractFlags }: FlowInput): FlowGraphDto {
  const subjectSet = new Set(subjects.map((s) => s.toLowerCase()))
  const casing = new Map<string, string>()
  const counts = new Map<string, number>()
  const ok = txs.filter((t) => t.success && t.to && t.value > 0n)
  for (const t of ok) {
    for (const a of [t.from, t.to as string]) {
      const k = a.toLowerCase()
      casing.set(k, a)
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
  }
  const ranked = Array.from(counts.keys())
    .filter((k) => k !== ZERO_ADDRESS || subjectSet.has(k))
    .sort((a, b) => Number(subjectSet.has(b)) - Number(subjectSet.has(a)) || (counts.get(b) ?? 0) - (counts.get(a) ?? 0))
  const keep = new Set(ranked.slice(0, MAX_NODES))
  const truncated = ranked.length > MAX_NODES

  const edges = new Map<string, FlowEdgeDto & { _bi: bigint; _keys: Set<string> }>()
  for (const t of ok) {
    const f = t.from.toLowerCase()
    const to = (t.to as string).toLowerCase()
    if (!keep.has(f) || !keep.has(to) || f === to) continue
    const id = `${f}>${to}>${assetId(t)}${t.kind === 'INTERNAL' ? ':internal' : ''}`
    let e = edges.get(id)
    if (!e) {
      e = {
        id,
        from: t.from,
        to: t.to as string,
        asset: assetSymbol(t),
        assetKind: t.kind,
        tokenAddress: t.tokenAddress,
        decimals: isNativeLike(t) ? 18 : (t.tokenDecimals ?? 0),
        totalValue: '0',
        count: 0,
        firstAt: t.timestamp.toISOString(),
        lastAt: t.timestamp.toISOString(),
        txKeys: [],
        _bi: 0n,
        _keys: new Set(),
      }
      edges.set(id, e)
    }
    e._bi += t.value
    e.count++
    e._keys.add(t.key)
    const iso = t.timestamp.toISOString()
    if (iso < e.firstAt) e.firstAt = iso
    if (iso > e.lastAt) e.lastAt = iso
  }
  const edgeList: FlowEdgeDto[] = Array.from(edges.values()).map(({ _bi, _keys, ...e }) => ({
    ...e,
    totalValue: _bi.toString(),
    txKeys: Array.from(_keys).slice(0, 500),
  }))

  const nodes: FlowNodeDto[] = Array.from(keep).map((k) => {
    const address = casing.get(k) ?? k
    return {
      address,
      label: labels.get(k) ?? null,
      isSubject: subjectSet.has(k),
      isContract: contractFlags.get(k) ?? null,
      txCount: counts.get(k) ?? 0,
      expandable: !subjectSet.has(k) && k !== ZERO_ADDRESS,
    }
  })
  return { nodes, edges: edgeList, truncated }
}
