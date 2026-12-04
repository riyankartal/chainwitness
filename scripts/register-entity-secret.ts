// One-time bootstrap: generates and registers a Circle entity secret. Never prints the secret.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { initiateDeveloperControlledWalletsClient, registerEntitySecretCiphertext } from '@circle-fin/developer-controlled-wallets'

const apiKey = process.env.CIRCLE_API_KEY
if (!apiKey) throw new Error('CIRCLE_API_KEY is not set')
if (process.env.CIRCLE_ENTITY_SECRET || process.env.ENTITY_SECRET) throw new Error('An entity secret is already configured. Not registering another.')

const entitySecret = crypto.randomBytes(32).toString('hex')
const recoveryDir = path.join(process.cwd(), '.circle')
fs.mkdirSync(recoveryDir, { recursive: true })

const response = await registerEntitySecretCiphertext({ apiKey, entitySecret, recoveryFileDownloadPath: recoveryDir })
const recoveryPath = path.join(recoveryDir, 'recovery_file.dat')
if (!fs.existsSync(recoveryPath) && response.data?.recoveryFile) fs.writeFileSync(recoveryPath, response.data.recoveryFile)

fs.appendFileSync(path.join(process.cwd(), '.env'), `\nCIRCLE_ENTITY_SECRET=${entitySecret}\n`, 'utf-8')

const client = initiateDeveloperControlledWalletsClient({ apiKey, entitySecret })
await client.listWalletSets({ pageSize: 1 })
console.log('entity secret registered and verified; recovery file written:', fs.existsSync(recoveryPath))
