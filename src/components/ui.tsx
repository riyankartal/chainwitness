import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { AlertTriangle, Check, Copy, ExternalLink, Loader2 } from 'lucide-react'
import { clsx } from 'clsx'
import { explorerAddressUrl, explorerTxUrl } from '@shared/networks'
import { shortAddr, shortHash } from '@/lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'

export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-accent text-white hover:bg-blue-500 border-transparent',
    secondary: 'bg-raised text-ink hover:bg-line border-line-strong',
    ghost: 'bg-transparent text-mute hover:text-ink hover:bg-raised border-transparent',
    danger: 'bg-transparent text-bad hover:bg-bad/10 border-bad/40',
  }
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan',
        size === 'sm' ? 'min-h-7 px-2.5 text-xs' : 'min-h-9 px-3.5 text-[13px]',
        styles[variant],
        className,
      )}
    >
      {loading && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
      {children}
    </button>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={clsx('rounded-lg border border-line bg-panel', className)}>{children}</section>
}

export function CardHeader({ title, hint, actions }: { title: ReactNode; hint?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
      <div className="min-w-0">
        <h2 className="text-[13px] font-semibold tracking-tight text-ink">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-mute">{hint}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-balance text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-pretty text-[13px] text-mute">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

const tones = {
  neutral: 'border-line-strong bg-raised text-mute',
  blue: 'border-accent/40 bg-accent/10 text-blue-300',
  cyan: 'border-cyan/40 bg-cyan/10 text-cyan',
  ok: 'border-ok/40 bg-ok/10 text-ok',
  warn: 'border-warn/40 bg-warn/10 text-warn',
  bad: 'border-bad/40 bg-bad/10 text-bad',
}
export type Tone = keyof typeof tones

export function Badge({ tone = 'neutral', children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return <span className={clsx('inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-2xs font-medium uppercase tracking-wider', tones[tone], className)}>{children}</span>
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="rounded-lg border border-line bg-panel px-4 py-3">
      <div className="text-2xs font-medium uppercase tracking-widest text-faint">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-ink">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-mute">{hint}</div>}
    </div>
  )
}

const fieldCls = 'w-full rounded-md border border-line-strong bg-canvas px-3 text-[13px] text-ink placeholder:text-faint focus:border-cyan focus:outline-none focus:ring-1 focus:ring-cyan/40'

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-mute">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-faint">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-bad">{error}</span>}
    </label>
  )
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={clsx(fieldCls, 'h-9', className)} />
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={clsx(fieldCls, 'py-2', className)} />
}
export function Select({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={clsx(fieldCls, 'h-9', className)} />
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-xs text-mute" role="status">
      <Loader2 className="h-4 w-4 animate-spin text-cyan" />
      {label ?? 'Loading'}
    </div>
  )
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      {icon && <div className="mb-3 text-faint">{icon}</div>}
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {children && <div className="mt-1 max-w-md text-pretty text-xs text-mute">{children}</div>}
    </div>
  )
}

export function Notice({ tone = 'warn', title, children }: { tone?: 'warn' | 'bad' | 'blue'; title?: string; children: ReactNode }) {
  const c = { warn: 'border-warn/40 bg-warn/5 text-warn', bad: 'border-bad/40 bg-bad/5 text-bad', blue: 'border-accent/40 bg-accent/5 text-blue-300' }[tone]
  return (
    <div className={clsx('flex gap-2.5 rounded-md border px-3 py-2.5 text-xs', c)} role="alert">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        <div className="text-pretty text-ink/80">{children}</div>
      </div>
    </div>
  )
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false)
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={(e) => {
        e.stopPropagation()
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1200)
        })
      }}
      className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-faint hover:bg-raised hover:text-ink"
    >
      {done ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
    </button>
  )
}

export function AddressText({ address, network = 'ethereum', full, label }: { address: string; network?: string; full?: boolean; label?: string | null }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 font-mono text-xs text-ink">
      {label && <span className="font-sans text-mute">{label}</span>}
      <span className="truncate" title={address}>{full ? address : shortAddr(address)}</span>
      <CopyButton text={address} label="Copy address" />
      <a href={explorerAddressUrl(network, address)} target="_blank" rel="noopener noreferrer" className="text-faint hover:text-cyan" aria-label="Open in block explorer">
        <ExternalLink className="h-3 w-3" />
      </a>
    </span>
  )
}

export function HashText({ hash, network = 'ethereum', full, link = true }: { hash: string; network?: string; full?: boolean; link?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1 font-mono text-xs text-ink">
      <span className="truncate" title={hash}>{full ? hash : shortHash(hash)}</span>
      <CopyButton text={hash} label="Copy hash" />
      {link && (
        <a href={explorerTxUrl(network, hash)} target="_blank" rel="noopener noreferrer" className="text-faint hover:text-cyan" aria-label="Open in block explorer">
          <ExternalLink className="h-3 w-3" />
        </a>
      )}
    </span>
  )
}

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left text-xs">{children}</table>
    </div>
  )
}
export const Th = ({ children, className }: { children?: ReactNode; className?: string }) => (
  <th className={clsx('whitespace-nowrap border-b border-line px-4 py-2 text-2xs font-medium uppercase tracking-widest text-faint', className)}>{children}</th>
)
export const Td = ({ children, className, onClick }: { children?: ReactNode; className?: string; onClick?: () => void }) => (
  <td onClick={onClick} className={clsx('border-b border-line/60 px-4 py-2 align-middle text-ink/90', className)}>{children}</td>
)
