import { z } from 'zod'
import { env } from './env'
import { HttpError } from './errors'
import { getUserFromRequest, type AuthUser } from './auth'
import { checkRate, type RateBucket } from './ratelimit'

export { HttpError }

export interface Ctx {
  req: Request
  url: URL
  params: Record<string, string>
  user: AuthUser | null
  ip: string
}

export interface AuthedCtx extends Ctx {
  user: AuthUser
}

interface RouteDef {
  method: string
  pattern: RegExp
  keys: string[]
  auth: boolean
  bucket: RateBucket
  handler: (ctx: Ctx) => Promise<unknown>
}

const routes: RouteDef[] = []

function compile(path: string): { pattern: RegExp; keys: string[] } {
  const keys: string[] = []
  const src = path.replace(/:([a-zA-Z]+)/g, (_m, k: string) => {
    keys.push(k)
    return '([^/]+)'
  })
  return { pattern: new RegExp(`^${src}$`), keys }
}

interface RouteOpts {
  auth?: boolean
  bucket?: RateBucket
}

export function route(method: 'GET' | 'POST' | 'PATCH', path: string, opts: RouteOpts, handler: (ctx: AuthedCtx) => Promise<unknown>): void
export function route(method: 'GET' | 'POST' | 'PATCH', path: string, opts: RouteOpts & { auth: false }, handler: (ctx: Ctx) => Promise<unknown>): void
export function route(method: 'GET' | 'POST' | 'PATCH', path: string, opts: RouteOpts, handler: (ctx: never) => Promise<unknown>): void {
  const { pattern, keys } = compile(path)
  routes.push({
    method,
    pattern,
    keys,
    auth: opts.auth !== false,
    bucket: opts.bucket ?? 'read',
    handler: handler as (ctx: Ctx) => Promise<unknown>,
  })
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(
    JSON.stringify(data, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v)),
    { status, headers: { 'content-type': 'application/json', ...SECURITY_HEADERS } },
  )
}

async function handleRoute(req: Request, ip: string): Promise<Response> {
  const url = new URL(req.url)
  try {
    for (const r of routes) {
      if (r.method !== req.method) continue
      const m = r.pattern.exec(url.pathname)
      if (!m) continue
      const params: Record<string, string> = {}
      r.keys.forEach((k, i) => {
        params[k] = decodeURIComponent(m[i + 1] ?? '')
      })
      const user = await getUserFromRequest(req)
      if (r.auth && !user) throw new HttpError(401, 'Authentication required', 'UNAUTHENTICATED')
      checkRate(r.bucket, user ? `u:${user.id}` : `ip:${ip}`)
      const out = await r.handler({ req, url, params, user, ip })
      if (out instanceof Response) return out
      return jsonResponse(out ?? { ok: true })
    }
    throw new HttpError(404, 'Not found', 'NOT_FOUND')
  } catch (err) {
    if (err instanceof HttpError) {
      const res = jsonResponse({ error: err.message, code: err.code, details: err.details }, err.status)
      if (err.status === 429 && typeof err.details === 'object' && err.details !== null) {
        const retry = (err.details as { retryAfter?: number }).retryAfter
        if (retry) res.headers.set('retry-after', String(retry))
      }
      return res
    }
    if (err instanceof z.ZodError) {
      return jsonResponse({ error: 'Invalid request', code: 'VALIDATION', details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) }, 400)
    }
    console.error('[api] unhandled error', err instanceof Error ? err.message : 'unknown')
    return jsonResponse({ error: 'Internal server error', code: 'INTERNAL' }, 500)
  }
}

export async function readJson<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  const text = await req.text()
  if (text.length > 200_000) throw new HttpError(413, 'Request body too large', 'TOO_LARGE')
  let body: unknown
  try {
    body = text.length ? JSON.parse(text) : {}
  } catch {
    throw new HttpError(400, 'Body must be valid JSON', 'BAD_JSON')
  }
  return schema.parse(body)
}

const CORS_METHODS = 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
const CORS_HEADERS = 'Content-Type, Authorization'

function allowedOrigin(req: Request): string | null {
  const origin = req.headers.get('origin')
  return origin && env.corsOrigins.includes(origin) ? origin : null
}

/** Entry point: handles CORS (allow-listed origins only; auth uses a bearer header, so no credentials mode), then routes. */
export async function handle(req: Request, ip: string): Promise<Response> {
  const origin = allowedOrigin(req)
  if (req.method === 'OPTIONS') {
    const res = new Response(null, { status: 204 })
    if (origin) {
      res.headers.set('access-control-allow-origin', origin)
      res.headers.set('access-control-allow-methods', CORS_METHODS)
      res.headers.set('access-control-allow-headers', CORS_HEADERS)
      res.headers.set('access-control-max-age', '600')
    }
    res.headers.set('vary', 'Origin')
    return res
  }
  const res = new Response(...(await splitResponse(await handleRoute(req, ip))))
  res.headers.set('vary', 'Origin')
  if (origin) {
    res.headers.set('access-control-allow-origin', origin)
    res.headers.set('access-control-expose-headers', 'retry-after')
  }
  return res
}

async function splitResponse(r: Response): Promise<[BodyInit, ResponseInit]> {
  return [await r.arrayBuffer(), { status: r.status, statusText: r.statusText, headers: new Headers(r.headers) }]
}
