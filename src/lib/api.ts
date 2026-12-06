// Empty in development (Vite proxies /api). Set VITE_API_URL to the hosted API origin for a static deploy.
const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '').replace(/\/+$/, '')

const TOKEN_KEY = 'chainwitness.session'

export const tokenStore = {
  get: (): string | null => localStorage.getItem(TOKEN_KEY),
  set: (t: string) => localStorage.setItem(TOKEN_KEY, t),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message)
  }
}

type Json = Record<string, unknown> | unknown[]

export async function api<T>(path: string, opts: { method?: string; body?: Json } = {}): Promise<T> {
  const token = tokenStore.get()
  let res: Response
  try {
    res = await fetch(`${API_BASE}/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: { ...(opts.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    })
  } catch {
    throw new ApiError(0, 'Cannot reach the ChainWitness API. Is the server running?', 'NETWORK')
  }
  const data = (await res.json().catch(() => null)) as { error?: string; code?: string; details?: unknown } | null
  if (!res.ok) {
    if (res.status === 401 && token) {
      tokenStore.clear()
      window.dispatchEvent(new Event('chainwitness:unauthenticated'))
    }
    const detail = Array.isArray(data?.details) ? (data.details as { message?: string }[]).map((d) => d.message).filter(Boolean).join('; ') : ''
    throw new ApiError(res.status, detail || data?.error || `Request failed (${res.status})`, data?.code, data?.details)
  }
  return data as T
}

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong')
