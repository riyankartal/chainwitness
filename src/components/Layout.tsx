import { useState } from 'react'
import { NavLink, Navigate, Outlet, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Archive, FileText, FolderSearch, Fingerprint, LayoutDashboard, LogOut, Menu, Network, X } from 'lucide-react'
import { clsx } from 'clsx'
import type { SystemStatus } from '@shared/types'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { Notice, Spinner } from './ui'

const NAV = [
  { to: '/', label: 'Command Center', icon: LayoutDashboard, end: true },
  { to: '/investigations', label: 'Investigations', icon: FolderSearch, end: false },
  { to: '/flow', label: 'Fund Flow', icon: Network, end: false },
  { to: '/evidence', label: 'Evidence Vault', icon: Archive, end: false },
  { to: '/reports', label: 'Reports', icon: FileText, end: false },
]

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-7 w-7 items-center justify-center rounded-md border border-cyan/40 bg-cyan/10 text-cyan">
        <Fingerprint className="h-4 w-4" />
      </div>
      <div className="leading-tight">
        <div className="text-[13px] font-semibold tracking-tight text-ink">ChainWitness</div>
        <div className="text-2xs uppercase tracking-widest text-faint">Evidence-first forensics</div>
      </div>
    </div>
  )
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav className="flex flex-col gap-0.5" aria-label="Primary">
      {NAV.map((n) => (
        <NavLink
          key={n.to}
          to={n.to}
          end={n.end}
          onClick={onNavigate}
          className={({ isActive }) =>
            clsx(
              'flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors',
              isActive ? 'bg-accent/15 text-ink shadow-[inset_2px_0_0_0_#22d3ee]' : 'text-mute hover:bg-raised hover:text-ink',
            )
          }
        >
          <n.icon className="h-4 w-4" />
          {n.label}
        </NavLink>
      ))}
    </nav>
  )
}

function StatusBanner() {
  const { data } = useQuery({ queryKey: ['system-status'], queryFn: () => api<SystemStatus>('/system/status'), staleTime: 60_000, retry: false })
  if (!data) return null
  const items: string[] = []
  if (!data.database) items.push('The database is unreachable. Check DATABASE_URL and that PostgreSQL is running.')
  if (!data.provider.configured) items.push(`${data.provider.name}: ${data.provider.message ?? 'not configured'}. No transaction data can be retrieved until this is fixed; ChainWitness never substitutes mock data.`)
  if (items.length === 0) return null
  return (
    <div className="mb-4 space-y-2">
      {items.map((m) => (
        <Notice key={m} tone="bad" title="Configuration required">
          {m}
        </Notice>
      ))}
    </div>
  )
}

export function Layout() {
  const { user, loading, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  if (loading) return <Spinner label="Restoring session" />
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col justify-between border-r border-line bg-panel px-3 py-4 lg:flex">
        <div className="space-y-6">
          <div className="px-1">
            <Brand />
          </div>
          <NavList />
        </div>
        <div className="space-y-3 border-t border-line pt-3">
          <div className="px-1">
            <div className="truncate text-[13px] font-medium text-ink">{user.name}</div>
            <div className="truncate text-xs text-mute">{user.email}</div>
          </div>
          <button type="button" onClick={() => void logout()} className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-xs text-mute hover:bg-raised hover:text-ink">
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      <div className="flex items-center justify-between border-b border-line bg-panel px-4 py-3 lg:hidden">
        <Brand />
        <button type="button" aria-label="Open menu" onClick={() => setOpen(true)} className="flex h-9 w-9 items-center justify-center rounded-md border border-line-strong text-ink">
          <Menu className="h-4 w-4" />
        </button>
      </div>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <button type="button" aria-label="Close menu" className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-64 flex-col justify-between border-r border-line bg-panel px-3 py-4">
            <div className="space-y-6">
              <div className="flex items-center justify-between px-1">
                <Brand />
                <button type="button" aria-label="Close" onClick={() => setOpen(false)} className="text-mute">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <NavList onNavigate={() => setOpen(false)} />
            </div>
            <button type="button" onClick={() => void logout()} className="flex h-9 items-center gap-2 rounded-md px-2.5 text-xs text-mute hover:bg-raised hover:text-ink">
              <LogOut className="h-3.5 w-3.5" />
              Sign out ({user.email})
            </button>
          </div>
        </div>
      )}

      <main className="min-w-0 px-4 py-5 sm:px-6 lg:px-8 lg:py-7">
        <div className="mx-auto max-w-[1280px]">
          <StatusBanner />
          <Outlet />
        </div>
      </main>
    </div>
  )
}
