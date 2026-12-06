import { NETWORK_IDS } from '../../shared/networks'
import type { SystemStatus } from '../../shared/types'
import { RULES, RULE_SET_VERSION } from '../analysis/anomaly'
import { dbHealthy } from '../db'
import { route } from '../http'
import { notarization } from '../notarization/service'
import { describeNetwork } from '../providers/registry'

route('GET', '/api/system/status', { auth: false }, async () => {
  const status: SystemStatus = {
    database: await dbHealthy(),
    notarization: notarization.info(),
    networks: NETWORK_IDS.map(describeNetwork),
  }
  return status
})

route('GET', '/api/system/rules', {}, () => Promise.resolve({ ruleSetVersion: RULE_SET_VERSION, rules: RULES }))
