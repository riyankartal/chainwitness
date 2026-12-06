# ChainWitness

Evidence-first blockchain investigation platform. Create investigations from a wallet or transaction on Ethereum (default), Arc, Base, Arbitrum, Optimism, Polygon, BNB Smart Chain, Soneium, Ink, Robinhood Chain, Linea or Monad, retrieve real indexed history, inspect transfers, visualize fund flows, preserve hashed evidence, and export reports that anyone can verify independently.

Built with [Arc Studio](https://studio.arc.io)

## Features

- Command Center with open cases, latest findings and recent evidence.
- Investigation workspace: subjects, transfers, token movements, counterparties, notes.
- Interactive fund flow graph (zoom, pan, select, expand counterparties).
- Evidence Vault: immutable raw evidence with SHA-256 hashes, kept separate from findings and notes.
- Transparent deterministic analysis rules, each finding shows the exact rule and transactions.
- Canonical evidence manifests with a built-in verification mechanism.
- Versioned reports with PDF and JSON export, plus an offline "verify an export" tool.
- Optional blockchain notarization: the manifest hash is recorded on Arc Testnet and shown as notarized only after the transaction is verified onchain, with a transaction hash and explorer link.

## Tech stack

React, TypeScript, Vite, Tailwind CSS, React Router, React Flow (`@xyflow/react`), TanStack Query, viem, jsPDF.
API: Bun, Zod, Prisma 7, PostgreSQL.

## Development

Prerequisites: Bun, PostgreSQL 14+.

```bash
bun install
bun run db:migrate        # apply Prisma migrations (needs DATABASE_URL)
bun run db:generate       # generate the Prisma client
bun run server:dev        # API on http://127.0.0.1:3001
bun run dev               # web app on http://localhost:5173 (proxies /api to the API)
```

Notarization setup scripts (run once): `bun run scripts/register-entity-secret.ts`, then `bun run scripts/create-notary-wallet.ts`. Without these settings the app runs normally and shows notarization as not configured.

Other commands: `bun run check` (lint and typecheck), `bun run server` (API without watch).

### Environment variables

All credentials are read by the API server only and are never sent to the browser.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required). |
| `PORT_API` | API port. Defaults to `3001`. |
| `DATA_PROVIDER` | `auto` (default) picks a provider per network as described under Networks. `etherscan` tries Etherscan V2 first on networks it supports. |
| `BLOCKSCOUT_API_KEY` | Optional free key from dev.blockscout.com. Enables address history on networks whose public explorer blocks server access (see Networks). Sent only to `api.blockscout.com`. |
| `ETHERSCAN_API_KEY` | Optional Etherscan V2 key (free plan covers Ethereum, Arbitrum, Polygon, Linea and Monad). |
| `ETHERSCAN_MIN_INTERVAL_MS` | Minimum gap between Etherscan calls, shared across all networks. Default 380 (the free plan allows about 3 calls per second). |
| `ETHERSCAN_BASE_URL` | Optional override of the Etherscan V2 endpoint. |
| `<NETWORK>_RPC_URL` | Optional JSON-RPC endpoint for one network, used to verify receipts, blocks and logs. `<NETWORK>` is `ETHEREUM`, `ARC`, `BASE`, `ARBITRUM`, `OPTIMISM`, `POLYGON`, `BSC`, `SONEIUM`, `INK`, `ROBINHOOD`, `LINEA` or `MONAD`. Falls back to the sandbox proxy, then to a public endpoint. `ETH_RPC_URL` still works for Ethereum. |
| `<NETWORK>_TRACE_RPC_URL` | Optional trace-capable RPC for that network, used for the internal-transaction fallback. `ETH_TRACE_RPC_URL` still works for Ethereum. |
| `<NETWORK>_BLOCKSCOUT_URL` | Optional Blockscout instance for that network (no trailing path), used for address history. `BLOCKSCOUT_BASE_URL` still works for Ethereum. |
| `VITE_API_URL` | Public origin of the hosted API (for example `https://api.example.com`), read at build time. Leave empty in development, where Vite proxies `/api`. |
| `CORS_ALLOWED_ORIGINS` | Extra browser origins (comma-separated) allowed to call the API, in addition to the deployed Netlify site. |
| `PORT`, `HOST` | Port and bind address for the API on a hosting platform. When `PORT` is set the API listens on all interfaces. |
| `PROVIDER_MAX_PAGES` | Pages of provider history (about 50 items each) fetched per address and source before the first results are shown. Default 6, range 1 to 40. |
| `PROVIDER_BACKGROUND_MAX_PAGES` | Total pages per source the background job may reach after the first results. Default 20, range 0 to 100. 0 (or a value not above `PROVIDER_MAX_PAGES`) turns background deepening off. |
| `PROVIDER_CONCURRENCY` | Simultaneous requests to the data provider. Default 4, range 1 to 16. Lower it if the provider rate limits you. |
| `CACHE_ENABLED` | Set to `false` to disable the provider response cache. Default `true`. |
| `CACHE_TTL_SECONDS` | Lifetime of cached older history pages. Default 3600. |
| `CACHE_HEAD_TTL_SECONDS` | Lifetime of cached newest pages and balances, so new activity shows up quickly. Default 60. |
| `CIRCLE_API_KEY` | Circle developer API key. Needed for notarization (the signing wallet). |
| `CIRCLE_ENTITY_SECRET` | Registered Circle entity secret for the developer-controlled wallet. Keep it and its recovery file backed up. |
| `NOTARY_WALLET_ID`, `NOTARY_WALLET_ADDRESS` | The Circle wallet that submits notarization transactions on Arc Testnet. It must hold USDC for gas. |
| `NOTARY_CONTRACT_ADDRESS` | Deployed ChainWitnessNotary contract address (Arc Testnet). |
| `NOTARY_RPC_URL` | Optional Arc Testnet RPC override used to read and verify notarizations. |
| `RPC_PROXY_BASE_URL`, `RPC_PROXY_TOKEN`, `RPC_PROXY_CHAINS` | Optional. Provisioned by Arc Studio; used for RPC when present. |

If the provider is unreachable or misconfigured, the app shows a configuration message and returns no data. It never generates mock transactions.

## Findings language

Findings use review-oriented wording (for example "Rapid distribution pattern found — consider examining these transactions") and never characterise an address or its owner. The wording is a display layer only: the rules, thresholds, triggers and fingerprints are unchanged, and older stored findings are shown with the same wording.

## Networks

The network is chosen when you create an investigation (and can be changed on the investigation page until data, evidence or a manifest exists). It is stored on every investigation, evidence record, manifest and report, and every RPC call, explorer link, gas-token symbol and size threshold follows it. ChainWitness only reads public chain data on these networks. Ethereum is the default. Notarization always happens on Arc Testnet, whatever network was investigated.

Address history needs an indexer. Public JSON-RPC cannot list an address's transactions, so each network resolves to the first available option: your `<NETWORK>_BLOCKSCOUT_URL`, the chain's keyless public Blockscout, Blockscout API with `BLOCKSCOUT_API_KEY`, Etherscan V2 with `ETHERSCAN_API_KEY`, and finally JSON-RPC only.

| Network | Address history with no keys | With a free key | Notes |
| --- | --- | --- | --- |
| Ethereum | Yes (Blockscout) | | Internal transactions included. |
| OP Mainnet, Soneium, Ink | Yes (Blockscout) | | Internal transactions included. |
| Arbitrum One | No | `ETHERSCAN_API_KEY` (free) or `BLOCKSCOUT_API_KEY` | Tested with a free Etherscan key: full history, internal transactions and evidence cross-checked against RPC. Its public Blockscout sits behind a bot challenge that blocks servers. |
| Arc Mainnet, BNB Smart Chain, Robinhood Chain | No | `BLOCKSCOUT_API_KEY` | Etherscan covers them only on a paid plan. Public Blockscout sits behind a bot challenge that blocks servers. |
| Linea, Monad | No | `ETHERSCAN_API_KEY` or `BLOCKSCOUT_API_KEY` | |
| Polygon PoS | No | `ETHERSCAN_API_KEY` (free) | Tested with a free Etherscan key. Busy addresses are slow on the free rate limit. Blockscout API needs a paid plan for this chain. |
| Base | No | None on a free plan | Etherscan's free plan rejects Base (tested). Needs a paid Blockscout API or Etherscan plan, or a Blockscout instance of your own in `BASE_BLOCKSCOUT_URL`. Transaction-level evidence over RPC still works. |

Ethereum, OP Mainnet, Soneium, Ink (keyless), Arbitrum and Polygon (free Etherscan key) have been exercised end to end. The other keyed networks follow each provider's published plan lists but have not been run.

On a network with no available indexer ("transaction-level only"), the app says so and does not fake history. You can still paste a transaction hash to preserve hashed evidence over JSON-RPC, seal manifests and generate reports (such evidence has no independent provider cross-check and is marked unverified). Internal transactions come only from an indexer; public RPC endpoints do not allow trace calls, so on networks without one the analysis and reports state that internal transactions are not included. Native-token size thresholds are unit-based and scaled per network (for example 10 ETH, 50 BNB); the exact threshold is shown in each finding.

## Performance, caching and background analysis

- **Background analysis:** starting an analysis returns immediately. The workspace shows live progress (which page of which source is loading, processing, building the fund flow, saving) and you can leave the page. Jobs run inside the API process, so a server restart cancels a running job (saved analyses are kept); just start it again.
- **Two stages:** the first `PROVIDER_MAX_PAGES` pages per source are analyzed and saved quickly. If more history exists, the job keeps loading older pages in the background up to `PROVIDER_BACKGROUND_MAX_PAGES` and saves a second analysis version. The first results stay available and are never overwritten; the second run records what changed.
- **Parallel loading:** transactions, token transfers and internal transactions load at the same time, within the `PROVIDER_CONCURRENCY` limit.
- **Cache:** provider pages for address history are cached in memory and in the database (`ProviderCache` table). Newest pages expire after `CACHE_HEAD_TTL_SECONDS`, older pages after `CACHE_TTL_SECONDS`. A recently failed internal-transaction request is remembered for 10 minutes. "Refresh from provider" in the workspace bypasses the cache.
- **Evidence is never cached:** saving a transaction as evidence always makes live provider and RPC calls, and every stored transfer keeps its collection time and source, so evidence hashes and manifests are unaffected by caching.
- **Incomplete pages:** if a provider page keeps failing after retries, what was collected is kept, the analysis is marked incomplete, and the Overview and reports say so.

## Internal transactions

Native-token transfers made by contract execution are collected with the provider's internal-transaction endpoint (Blockscout `internal-transactions`, Etherscan `txlistinternal`) and stored next to top-level transfers, marked "internal". Only value-bearing internal calls are stored. If the provider cannot supply them, the app falls back to JSON-RPC tracing (`trace_transaction`, then `debug_traceTransaction` with the call tracer) of the most recent contract interactions, and reports and the Overview say clearly when internal transactions were partial or not included. Set `ETH_TRACE_RPC_URL` (or `ETH_RPC_URL`) to a trace-capable endpoint for the fallback; the Arc Studio RPC proxy does not allow trace methods.

## Security notes

- Passwords hashed with argon2id; sessions are random tokens stored hashed.
- Every investigation is scoped to its owner; other users receive a 404.
- Addresses are validated (EIP-55) and hashes validated before use.
- Rate limiting on authentication, writes and provider-backed endpoints.
- Evidence, manifests, reports, findings and collected transactions are append-only (enforced by database triggers).
- No wallet connection, signing or private keys are ever requested.
