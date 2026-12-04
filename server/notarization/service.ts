import { createPublicClient, defineChain, getAddress, http, parseAbi, parseEventLogs, type PublicClient } from 'viem'
import { initiateDeveloperControlledWalletsClient } from '@circle-fin/developer-controlled-wallets'
import type { NotaryInfo } from '../../shared/types'
import { buildAddressExplorerUrl, buildTxExplorerUrl, requireChain } from '../../src/onchain-facts'
import { env, NOTARY_CHAIN_ID, resolveNotaryRpc } from '../env'
import { HttpError } from '../errors'

/**
 * Notarization boundary. The manifest SHA-256 is written to the ChainWitnessNotary contract on Arc Testnet
 * by a Circle developer-controlled wallet. A manifest is described as notarized ONLY after
 * confirmOnchain() has verified the receipt, the Notarized event and the contract's own record.
 */
const NOTARY_ABI = parseAbi([
  'function notarize(bytes32 manifestHash, string caseId)',
  'function verify(bytes32 manifestHash) view returns (bool exists, address submitter, uint256 timestamp, string caseId)',
  'event Notarized(bytes32 indexed manifestHash, address indexed submitter, uint256 timestamp, string caseId)',
])

export interface OnchainRecord {
  exists: boolean
  submitter: string | null
  timestamp: bigint | null
  caseId: string | null
}

export interface CircleTxStatus {
  state: string | undefined
  txHash: string | null
  errorReason: string | null
}

export type ConfirmResult =
  | { confirmed: true; blockNumber: bigint }
  | { confirmed: false; retryable: boolean; reason: string }

export interface NotarizationService {
  readonly enabled: boolean
  info(): NotaryInfo
  toBytes32(manifestSha256: string): `0x${string}`
  submit(input: { manifestSha256: string; caseId: string }): Promise<{ circleTransactionId: string }>
  circleStatus(circleTransactionId: string): Promise<CircleTxStatus>
  readRecord(manifestSha256: string): Promise<OnchainRecord>
  confirmOnchain(txHash: string, manifestSha256: string): Promise<ConfirmResult>
  explorerTxUrl(txHash: string): string
}

const chain = () => requireChain(NOTARY_CHAIN_ID)

function missingConfig(): string[] {
  const miss: string[] = []
  if (!env.circleApiKey) miss.push('CIRCLE_API_KEY')
  if (!env.circleEntitySecret) miss.push('CIRCLE_ENTITY_SECRET')
  if (!env.notaryWalletId) miss.push('NOTARY_WALLET_ID')
  if (!env.notaryWalletAddress) miss.push('NOTARY_WALLET_ADDRESS')
  if (!env.notaryContract) miss.push('NOTARY_CONTRACT_ADDRESS')
  return miss
}

class CircleArcNotarizationService implements NotarizationService {
  private publicClient: PublicClient | null = null
  private circle: ReturnType<typeof initiateDeveloperControlledWalletsClient> | null = null

  get enabled(): boolean {
    return missingConfig().length === 0
  }

  info(): NotaryInfo {
    const miss = missingConfig()
    const c = chain()
    if (miss.length > 0) {
      return { enabled: false, message: `Blockchain notarization is not configured. Missing server settings: ${miss.join(', ')}.`, network: null, contractAddress: null, contractUrl: null, notaryAddress: null, notaryUrl: null }
    }
    const contract = this.contract()
    const notary = getAddress(env.notaryWalletAddress as string)
    return {
      enabled: true,
      message: `Manifest hashes are recorded on ${c.name}. A manifest is shown as notarized only after the transaction is verified onchain.`,
      network: c.name,
      contractAddress: contract,
      contractUrl: buildAddressExplorerUrl(NOTARY_CHAIN_ID, contract),
      notaryAddress: notary,
      notaryUrl: buildAddressExplorerUrl(NOTARY_CHAIN_ID, notary),
    }
  }

  private contract(): `0x${string}` {
    return getAddress(env.notaryContract as string)
  }

  private requireEnabled(): void {
    const miss = missingConfig()
    if (miss.length > 0) throw new HttpError(503, `Blockchain notarization is not configured (missing ${miss.join(', ')}).`, 'NOTARIZATION_NOT_CONFIGURED')
  }

  private client(): PublicClient {
    if (this.publicClient) return this.publicClient
    const c = chain()
    const arc = defineChain({
      id: NOTARY_CHAIN_ID,
      name: c.name,
      nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: c.nativeCurrency.decimals },
      rpcUrls: { default: { http: [resolveNotaryRpc().url] } },
    })
    this.publicClient = createPublicClient({ chain: arc, transport: http(undefined, { timeout: 15_000, retryCount: 1 }) })
    return this.publicClient
  }

  private wallets() {
    this.circle ??= initiateDeveloperControlledWalletsClient({ apiKey: env.circleApiKey as string, entitySecret: env.circleEntitySecret as string })
    return this.circle
  }

  toBytes32(manifestSha256: string): `0x${string}` {
    if (!/^[0-9a-f]{64}$/.test(manifestSha256)) throw new HttpError(400, 'Manifest hash must be 64 lowercase hex characters', 'VALIDATION')
    return `0x${manifestSha256}`
  }

  async submit(input: { manifestSha256: string; caseId: string }): Promise<{ circleTransactionId: string }> {
    this.requireEnabled()
    const hash = this.toBytes32(input.manifestSha256)
    try {
      const res = await this.wallets().createContractExecutionTransaction({
        walletId: env.notaryWalletId as string,
        contractAddress: this.contract(),
        abiFunctionSignature: 'notarize(bytes32,string)',
        abiParameters: [hash, input.caseId],
        fee: { type: 'level', config: { feeLevel: 'MEDIUM' } },
      })
      const id = res.data?.id
      if (!id) throw new Error('no transaction id')
      return { circleTransactionId: id }
    } catch (e) {
      console.error('[notarization] submit failed', e instanceof Error ? e.message : 'unknown')
      throw new HttpError(502, 'Could not submit the notarization transaction. Check that the notary wallet is funded and try again.', 'NOTARIZATION_SUBMIT_FAILED')
    }
  }

  async circleStatus(circleTransactionId: string): Promise<CircleTxStatus> {
    this.requireEnabled()
    const res = await this.wallets().getTransaction({ id: circleTransactionId })
    const t = res.data?.transaction
    return { state: t?.state, txHash: t?.txHash ?? null, errorReason: t?.errorReason ?? null }
  }

  async readRecord(manifestSha256: string): Promise<OnchainRecord> {
    this.requireEnabled()
    try {
      const [exists, submitter, timestamp, caseId] = await this.client().readContract({
        address: this.contract(),
        abi: NOTARY_ABI,
        functionName: 'verify',
        args: [this.toBytes32(manifestSha256)],
      })
      return exists ? { exists, submitter, timestamp, caseId } : { exists: false, submitter: null, timestamp: null, caseId: null }
    } catch (e) {
      if (e instanceof HttpError) throw e
      throw new HttpError(503, 'Could not read the notarization contract (RPC unavailable).', 'RPC_ERROR')
    }
  }

  async confirmOnchain(txHash: string, manifestSha256: string): Promise<ConfirmResult> {
    this.requireEnabled()
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { confirmed: false, retryable: false, reason: 'Invalid transaction hash reported' }
    let receipt
    try {
      receipt = await this.client().getTransactionReceipt({ hash: txHash as `0x${string}` })
    } catch {
      return { confirmed: false, retryable: true, reason: 'Transaction receipt is not available from the RPC yet' }
    }
    if (receipt.status !== 'success') return { confirmed: false, retryable: false, reason: 'The transaction reverted onchain' }
    if (receipt.to?.toLowerCase() !== this.contract().toLowerCase()) return { confirmed: false, retryable: false, reason: 'The transaction did not target the notary contract' }
    const wanted = this.toBytes32(manifestSha256)
    const events = parseEventLogs({ abi: NOTARY_ABI, eventName: 'Notarized', logs: receipt.logs.filter((l) => l.address.toLowerCase() === this.contract().toLowerCase()) })
    if (!events.some((e) => e.args.manifestHash.toLowerCase() === wanted)) return { confirmed: false, retryable: false, reason: 'The transaction did not emit a Notarized event for this manifest hash' }
    const rec = await this.readRecord(manifestSha256)
    if (!rec.exists) return { confirmed: false, retryable: true, reason: 'The contract does not yet report this hash as recorded' }
    if (rec.submitter?.toLowerCase() !== (env.notaryWalletAddress as string).toLowerCase()) return { confirmed: false, retryable: false, reason: 'The contract record was submitted by a different address' }
    return { confirmed: true, blockNumber: receipt.blockNumber }
  }

  explorerTxUrl(txHash: string): string {
    return buildTxExplorerUrl(NOTARY_CHAIN_ID, txHash)
  }
}

export const notarization: NotarizationService = new CircleArcNotarizationService()
