// One-time: creates the developer-controlled EOA wallet that signs notarization transactions on Arc Testnet.
import fs from 'node:fs'
import path from 'node:path'
import { initiateDeveloperControlledWalletsClient } from '@circle-fin/developer-controlled-wallets'

const apiKey = process.env.CIRCLE_API_KEY
const entitySecret = process.env.CIRCLE_ENTITY_SECRET
if (!apiKey || !entitySecret) throw new Error('CIRCLE_API_KEY and CIRCLE_ENTITY_SECRET are required')
if (process.env.NOTARY_WALLET_ID) throw new Error('NOTARY_WALLET_ID already set. Not creating another wallet.')

const client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret })
const set = await client.createWalletSet({ name: 'ChainWitness Notary' })
const setId = set.data?.walletSet?.id
if (!setId) throw new Error('Wallet set was not created')
const res = await client.createWallets({ walletSetId: setId, blockchains: ['ARC-TESTNET'], count: 1, accountType: 'EOA' })
const wallet = res.data?.wallets?.[0]
if (!wallet) throw new Error('Wallet was not created')
fs.appendFileSync(path.join(process.cwd(), '.env'), `\nNOTARY_WALLET_ID=${wallet.id}\nNOTARY_WALLET_ADDRESS=${wallet.address}\n`)
console.log(JSON.stringify({ walletId: wallet.id, address: wallet.address, blockchain: wallet.blockchain }))
