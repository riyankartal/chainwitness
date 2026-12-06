import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { Fingerprint, Lock } from 'lucide-react'
import { errorMessage } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { Button, Field, Input, Notice } from '@/components/ui'

export default function Login() {
  const { user, login, register } = useAuth()
  const nav = useNavigate()
  const loc = useLocation() as { state?: { from?: string } }
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (user) return <Navigate to={loc.state?.from ?? '/'} replace />

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (mode === 'login') await login(email, password)
      else await register(name, email, password)
      void nav(loc.state?.from ?? '/', { replace: true })
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden flex-col justify-between overflow-hidden border-r border-line bg-panel p-10 lg:flex">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-cyan/40 bg-cyan/10 text-cyan">
            <Fingerprint className="h-4 w-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight">ChainWitness</span>
        </div>
        <div className="max-w-md">
          <h1 className="text-balance text-4xl font-semibold leading-[1.08] tracking-[-0.03em] text-ink">Don't just track transactions. Investigate what happened. Prove it.</h1>
          <p className="mt-4 text-pretty text-[13px] leading-relaxed text-mute">
            Preserve raw blockchain evidence with SHA-256 hashes, apply transparent deterministic rules, and export reports anyone can independently verify.
          </p>
        </div>
        <ul className="grid max-w-md gap-2 text-xs text-mute">
          {['Real indexed history plus JSON-RPC verification', 'Canonical evidence manifests you can recompute', 'No wallet connection, signing or private keys'].map((t) => (
            <li key={t} className="flex items-center gap-2">
              <span className="h-1 w-1 rounded-full bg-cyan" />
              {t}
            </li>
          ))}
        </ul>
      </div>
      <div className="flex items-center justify-center px-5 py-10">
        <form onSubmit={(e) => void submit(e)} className="w-full max-w-sm space-y-4">
          <div>
            <h2 className="text-lg font-semibold tracking-tight">{mode === 'login' ? 'Sign in to ChainWitness' : 'Create your account'}</h2>
            <p className="mt-1 text-xs text-mute">Investigations are private to your account.</p>
          </div>
          {mode === 'register' && (
            <Field label="Name">
              <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoComplete="name" />
            </Field>
          )}
          <Field label="Email">
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
          </Field>
          <Field label="Password" hint={mode === 'register' ? 'At least 10 characters.' : undefined}>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={mode === 'register' ? 10 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
          </Field>
          {error && <Notice tone="bad">{error}</Notice>}
          <Button type="submit" variant="primary" className="w-full" loading={busy}>
            <Lock className="h-3.5 w-3.5" />
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </Button>
          <button type="button" className="w-full text-center text-xs text-mute hover:text-ink" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null) }}>
            {mode === 'login' ? 'New to ChainWitness? Create an account' : 'Already have an account? Sign in'}
          </button>
        </form>
      </div>
    </div>
  )
}
