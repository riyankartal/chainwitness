import { env } from './env'
import { handle } from './http'
import { pruneCache } from './providers/cache'
import './routes/auth'
import './routes/system'
import './routes/dashboard'
import './routes/investigations'
import './routes/evidence'

const port = Number(process.env.PORT) || env.port || 3001
const hostname = process.env.HOST || '0.0.0.0'

const server = Bun.serve({
  port,
  hostname,
  idleTimeout: 120,
  async fetch(req, srv) {
    const fwd = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
    const ip = fwd || srv.requestIP(req)?.address || 'unknown'
    return await handle(req, ip)
  },
})

console.log(`[chainwitness] API listening on http://${hostname}:${server.port}`)

void pruneCache()
setInterval(() => void pruneCache(), 3_600_000).unref()