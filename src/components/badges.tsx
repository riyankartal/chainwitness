import type { InvestigationStatus, Priority, Verification } from '@shared/types'
import { Badge } from './ui'

export function StatusBadge({ status }: { status: InvestigationStatus }) {
  return <Badge tone={status === 'OPEN' ? 'cyan' : status === 'COMPLETED' ? 'ok' : 'neutral'}>{status.toLowerCase()}</Badge>
}

export function PriorityBadge({ priority }: { priority: Priority }) {
  const label = { LOW: 'Review: low', MEDIUM: 'Review: medium', HIGH: 'Review: high' }[priority]
  return <Badge tone={priority === 'HIGH' ? 'bad' : priority === 'MEDIUM' ? 'warn' : 'neutral'}>{label}</Badge>
}

export function VerificationBadge({ v }: { v: Verification }) {
  if (v === 'VERIFIED_VIA_RPC') return <Badge tone="ok">Verified via RPC</Badge>
  if (v === 'MISMATCH') return <Badge tone="bad">Source mismatch</Badge>
  return <Badge tone="warn">Unverified</Badge>
}
