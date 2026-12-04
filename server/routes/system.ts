import { NETWORKS } from '../../shared/networks'
import type { SystemStatus } from '../../shared/types'
import { RULES, RULE_SET_VERSION } from '../analysis/anomaly'
import { dbHealthy } from '../db'
import { resolveRpc } from '../env'
import { route } from '../http'
import { notarization } from '../notarization/service'
import { describeProvider } from '../providers/registry'

route('GET', '/api/system/status', { auth: false }, async () => {
  const rpc = resolveRpc('ethereum')
  const status: SystemStatus = {
    database: await dbHealthy(),
    provider: describeProvider(),
    rpc: {
      configured: true,
      source: rpc.source,
      message: rpc.source === 'public-fallback' ? 'Using a public JSON-RPC endpoint. Set ETH_RPC_URL for a dedicated endpoint; public endpoints may rate limit.' : null,
    },
    notarization: notarization.info(),
    networks: Object.values(NETWORKS).map((n) => ({ id: n.id, name: n.name, chainId: n.chainId })),
  }
  return status
})

route('GET', '/api/system/rules', {}, () => Promise.resolve({ ruleSetVersion: RULE_SET_VERSION, rules: RULES }))
