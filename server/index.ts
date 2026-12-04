import { env } from './env'
import { handle } from './http'
import { pruneCache } from './providers/cache'
import './routes/auth'
import './routes/system'
import './routes/dashboard'
import './routes/investigations'
import './routes/evidence'

const server = Bun.serve({
  port: env.port,
  hostname: env.host,
  idleTimeout: 120,
  async fetch(req, srv) {
    const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    const ip = fwd || srv.requestIP(req)?.address || 'unknown'
    return await handle(req, ip)
  },
})

console.log(`[chainwitness] API listening on http://${env.host}:${server.port}`)

void pruneCache()
setInterval(() => void pruneCache(), 3_600_000).unref()
