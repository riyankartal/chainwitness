import { useQuery } from '@tanstack/react-query'
import { Lock } from 'lucide-react'
import { NETWORKS, networkOf } from '@shared/networks'
import type { NetworkCapabilityDto, SystemStatus } from '@shared/types'
import { Notice, Select } from '@/components/ui'
import { api } from '@/lib/api'

/** What the server can do on each network with its current provider configuration. */
export function useCapabilities(): Map<string, NetworkCapabilityDto> {
  const { data } = useQuery({ queryKey: ['system-status'], queryFn: () => api<SystemStatus>('/system/status'), staleTime: 60_000, retry: false })
  return new Map((data?.networks ?? []).map((n) => [n.id, n]))
}

export function NetworkSelect({ value, onChange, disabled, className, id }: { value: string; onChange: (v: string) => void; disabled?: boolean; className?: string; id?: string }) {
  const caps = useCapabilities()
  return (
    <Select id={id} value={value} disabled={disabled} className={className} onChange={(e) => onChange(e.target.value)} aria-label="Network">
      {Object.values(NETWORKS).map((n) => {
        const c = caps.get(n.id)
        return (
          <option key={n.id} value={n.id}>
            {n.name}
            {c && !c.addressHistory.available ? ' (transaction-level only)' : ''}
          </option>
        )
      })}
    </Select>
  )
}

/** Explains, for the selected network, what is and is not available. */
export function NetworkNotes({ network }: { network: string }) {
  const caps = useCapabilities()
  const c = caps.get(network)
  if (!c) return null
  const info = networkOf(network)
  return (
    <div className="space-y-2">
      {!c.addressHistory.available && (
        <Notice tone="warn" title={`Address history is not available on ${info.name} yet`}>
          {c.addressHistory.note} You can still start from a transaction hash to collect hashed evidence over JSON-RPC.
        </Notice>
      )}
      <p className="text-xs text-faint">
        {info.name} (chain {info.chainId}, gas token {info.nativeSymbol}). Data source: {c.provider.name}. RPC: {c.rpc.source.replace('-', ' ')}.{' '}
        {c.internalTransactions.available ? 'Internal transactions are included.' : `Internal transactions: ${c.internalTransactions.note}`}
      </p>
    </div>
  )
}

export function LockedNetwork({ name, reason }: { name: string; reason: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-mute" title={reason}>
      <Lock className="h-3 w-3" />
      {name}
    </span>
  )
}
