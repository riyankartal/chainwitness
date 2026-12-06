import { useMemo, useState } from 'react'
import { useOutletContext, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import { Network, Plus } from 'lucide-react'
import { toast } from 'sonner'
import type { FlowEdgeDto, FlowGraphDto, FlowNodeDto } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { networkOf } from '@shared/networks'
import { fmtDate, formatAmountValue, shortAddr, shortHash } from '@/lib/format'
import { AddressText, Badge, Button, Card, Empty, Notice, Select, Spinner } from '@/components/ui'
import { TxDetailPanel } from '@/components/TxDetailPanel'
import type { WorkspaceCtx } from './WorkspaceLayout'

type AddrData = { node: FlowNodeDto }
type AddrNode = Node<AddrData, 'addr'>

function AddrNodeView({ data, selected }: NodeProps<AddrNode>) {
  const n = data.node
  return (
    <div className={`w-[190px] rounded-md border px-3 py-2 text-xs shadow-lg ${n.isSubject ? 'border-cyan bg-cyan/10' : 'border-line-strong bg-raised'} ${selected ? 'ring-2 ring-accent' : ''}`}>
      <Handle type="target" position={Position.Left} className="!h-1.5 !w-1.5 !border-0 !bg-faint" />
      <div className="flex items-center justify-between gap-1">
        <span className="truncate font-mono text-ink">{shortAddr(n.address)}</span>
        {n.isSubject && <Badge tone="cyan">subject</Badge>}
        {!n.isSubject && n.isContract && <Badge tone="warn">contract</Badge>}
      </div>
      <div className="mt-0.5 truncate text-2xs text-mute">{n.label ?? `${n.txCount} movement${n.txCount === 1 ? '' : 's'}`}</div>
      <Handle type="source" position={Position.Right} className="!h-1.5 !w-1.5 !border-0 !bg-faint" />
    </div>
  )
}
const nodeTypes = { addr: AddrNodeView }

function edgeLabel(e: FlowEdgeDto): string {
  const amt = e.assetKind === 'NATIVE' || e.assetKind === 'INTERNAL' || e.assetKind === 'ERC20' ? `${formatAmountValue(e.totalValue, e.decimals)} ${e.asset}${e.assetKind === 'INTERNAL' ? ' (internal)' : ''}` : e.asset
  return `${amt}${e.count > 1 ? ` · ${e.count}x` : ''}`
}

const edgeColor = (e: FlowEdgeDto): string => (e.assetKind === 'NATIVE' ? '#3b82f6' : e.assetKind === 'INTERNAL' ? '#fbbf24' : '#22d3ee')

function layout(g: FlowGraphDto, assetFilter: string): { nodes: AddrNode[]; edges: Edge[] } {
  const edgesIn = g.edges.filter((e) => (assetFilter === 'native' ? e.assetKind === 'NATIVE' : assetFilter === 'internal' ? e.assetKind === 'INTERNAL' : assetFilter === 'tokens' ? e.assetKind !== 'NATIVE' && e.assetKind !== 'INTERNAL' : true))
  const subj = new Set(g.nodes.filter((n) => n.isSubject).map((n) => n.address.toLowerCase()))
  const sendsToSubject = new Set<string>()
  const receivesFromSubject = new Set<string>()
  for (const e of edgesIn) {
    if (subj.has(e.to.toLowerCase())) sendsToSubject.add(e.from.toLowerCase())
    if (subj.has(e.from.toLowerCase())) receivesFromSubject.add(e.to.toLowerCase())
  }
  const col = (n: FlowNodeDto): 0 | 1 | 2 | 3 => {
    const k = n.address.toLowerCase()
    if (n.isSubject) return 1
    const a = sendsToSubject.has(k)
    const b = receivesFromSubject.has(k)
    if (a && !b) return 0
    if (b && !a) return 2
    if (a && b) return 2
    return 3
  }
  const xs = [-440, 0, 440, 880]
  const buckets: FlowNodeDto[][] = [[], [], [], []]
  for (const n of [...g.nodes].sort((a, b) => b.txCount - a.txCount)) (buckets[col(n)]).push(n)
  const nodes: AddrNode[] = []
  buckets.forEach((list, ci) => {
    const h = list.length * 74
    list.forEach((n, i) => {
      nodes.push({ id: n.address.toLowerCase(), type: 'addr', position: { x: xs[ci], y: i * 74 - h / 2 }, data: { node: n } })
    })
  })
  const max = Math.max(1, ...edgesIn.map((e) => e.count))
  const edges: Edge[] = edgesIn.map((e) => ({
    id: e.id,
    source: e.from.toLowerCase(),
    target: e.to.toLowerCase(),
    label: edgeLabel(e),
    labelStyle: { fill: '#c7d3e8', fontSize: 10 },
    labelBgStyle: { fill: '#0e1526', fillOpacity: 0.92 },
    labelBgPadding: [4, 2] as [number, number],
    markerEnd: { type: MarkerType.ArrowClosed, color: edgeColor(e) },
    style: { stroke: edgeColor(e), strokeDasharray: e.assetKind === 'INTERNAL' ? '6 4' : undefined, strokeWidth: 1 + (Math.log2(e.count + 1) / Math.log2(max + 1)) * 2.5, opacity: 0.85 },
    data: { edge: e },
  }))
  return { nodes, edges }
}

export default function Flow() {
  const { inv } = useOutletContext<WorkspaceCtx>()
  const sym = networkOf(inv.network).nativeSymbol
  const qc = useQueryClient()
  const [params, setParams] = useSearchParams()
  const [asset, setAsset] = useState('all')
  const [selNode, setSelNode] = useState<FlowNodeDto | null>(null)
  const [selEdge, setSelEdge] = useState<FlowEdgeDto | null>(null)
  const tx = params.get('tx')
  const { data, isLoading, error } = useQuery({ queryKey: ['flow', inv.id, inv.counts.transactions], queryFn: () => api<FlowGraphDto>(`/investigations/${inv.id}/flow`) })
  const laid = useMemo(() => (data ? layout(data, asset) : null), [data, asset])

  const expand = useMutation({
    mutationFn: (address: string) => api<{ added: boolean; inserted: number; fetched: number }>(`/investigations/${inv.id}/subjects`, { body: { address } }),
    onSuccess: (r) => {
      toast.success(`${r.added ? 'Added to the investigation. ' : ''}${r.inserted} new transfer${r.inserted === 1 ? '' : 's'} collected`)
      void qc.invalidateQueries({ queryKey: ['inv', inv.id] })
      void qc.invalidateQueries({ queryKey: ['flow', inv.id] })
      void qc.invalidateQueries({ queryKey: ['transactions', inv.id] })
      setSelNode(null)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  const openTx = (h: string | null) => {
    const next = new URLSearchParams(params)
    if (h) next.set('tx', h)
    else next.delete('tx')
    setParams(next, { replace: true })
  }

  if (isLoading) return <Spinner />
  if (error) return <Notice tone="bad">{errorMessage(error)}</Notice>
  if (!data || data.nodes.length === 0) {
    return (
      <Card>
        <Empty title="Nothing to visualize yet" icon={<Network className="h-5 w-5" />}>Collect transaction history first. The graph shows wallets as nodes and aggregated directional transfers as edges. Only transfers that moved value are drawn, so history made up of zero-value contract calls produces no flows.</Empty>
      </Card>
    )
  }
  const edgeHashes = selEdge ? Array.from(new Set(selEdge.txKeys.map((k) => k.split(':')[0]))) : []

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-mute">{data.nodes.length} wallets · {laid?.edges.length ?? 0} flows. Select a node or edge for details. Solid blue edges are top-level ETH, dashed amber edges are internal ETH moved by contract execution, cyan are tokens.</p>
        <Select value={asset} onChange={(e) => setAsset(e.target.value)} className="h-8 w-[150px] text-xs" aria-label="Asset filter">
          <option value="all">All assets</option>
          <option value="native">Top-level {sym} only</option>
          <option value="internal">Internal {sym} only</option>
          <option value="tokens">Tokens only</option>
        </Select>
      </div>
      {data.truncated && <Notice tone="warn">The graph shows the 80 most active wallets. Less active counterparties are omitted from this view but remain in the Transactions tab.</Notice>}
      <div className="grid gap-3 lg:grid-cols-[1fr_320px]">
        <Card className="h-[640px] overflow-hidden">
          {laid && (
            <ReactFlow
              key={asset}
              nodes={laid.nodes}
              edges={laid.edges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.15 }}
              minZoom={0.1}
              nodesConnectable={false}
              onNodeClick={(_, n) => { setSelNode((n).data.node); setSelEdge(null) }}
              onEdgeClick={(_, e) => { setSelEdge((e.data as { edge: FlowEdgeDto }).edge); setSelNode(null) }}
              onPaneClick={() => { setSelNode(null); setSelEdge(null) }}
              proOptions={{ hideAttribution: true }}
            >
              <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#1c2942" />
              <Controls showInteractive={false} />
              <MiniMap pannable zoomable nodeColor={(n) => ((n as AddrNode).data.node.isSubject ? '#22d3ee' : '#2a3a5c')} maskColor="rgba(10,15,28,0.7)" />
            </ReactFlow>
          )}
        </Card>
        <Card className="self-start">
          <header className="border-b border-line px-4 py-2.5 text-[13px] font-semibold">{selEdge ? 'Flow details' : selNode ? 'Wallet details' : 'Selection'}</header>
          <div className="space-y-3 p-4 text-xs">
            {!selNode && !selEdge && <p className="text-mute">Click a wallet or a flow. Non-subject wallets can be added to the investigation, which also loads their recent history so the graph expands.</p>}
            {selNode && (
              <>
                <AddressText address={selNode.address} network={inv.network} full />
                <div className="flex flex-wrap gap-1.5">
                  {selNode.isSubject ? <Badge tone="cyan">Investigation subject</Badge> : <Badge>Counterparty</Badge>}
                  {selNode.isContract && <Badge tone="warn">Contract</Badge>}
                </div>
                <p className="text-mute">{selNode.txCount} collected movement{selNode.txCount === 1 ? '' : 's'} touch this wallet.</p>
                {selNode.expandable && (
                  <Button variant="primary" className="w-full" loading={expand.isPending} onClick={() => expand.mutate(selNode.address)}>
                    <Plus className="h-3.5 w-3.5" />
                    Add to investigation and expand
                  </Button>
                )}
              </>
            )}
            {selEdge && (
              <>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5"><span className="w-8 text-faint">from</span><AddressText address={selEdge.from} network={inv.network} /></div>
                  <div className="flex items-center gap-1.5"><span className="w-8 text-faint">to</span><AddressText address={selEdge.to} network={inv.network} /></div>
                </div>
                <dl className="grid grid-cols-2 gap-2">
                  <div><dt className="text-faint">Total</dt><dd className="text-ink">{edgeLabel({ ...selEdge, count: 1 })}</dd></div>
                  <div><dt className="text-faint">Transfers</dt><dd className="text-ink tabular-nums">{selEdge.count}</dd></div>
                  <div><dt className="text-faint">First</dt><dd className="text-ink">{fmtDate(selEdge.firstAt)}</dd></div>
                  <div><dt className="text-faint">Last</dt><dd className="text-ink">{fmtDate(selEdge.lastAt)}</dd></div>
                </dl>
                <div>
                  <div className="mb-1 text-2xs uppercase tracking-widest text-faint">Transactions</div>
                  <ul className="max-h-48 space-y-1 overflow-y-auto">
                    {edgeHashes.slice(0, 50).map((h) => (
                      <li key={h}><button type="button" onClick={() => openTx(h)} className="font-mono text-cyan hover:underline">{shortHash(h)}</button></li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </div>
        </Card>
      </div>
      {tx && <TxDetailPanel invId={inv.id} hash={tx} network={inv.network} onClose={() => openTx(null)} />}
    </div>
  )
}
