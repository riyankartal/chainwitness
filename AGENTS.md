# ChainWitness

> Built with Arc Studio - money-powered apps in minutes

This is the **project memory** - what Arc Studio remembers about building this app. It helps future agents (or humans) understand and extend the project.

---

## What This App Does

Evidence-first blockchain forensics SaaS. Investigations on Ethereum Mainnet with real indexed history (Blockscout by default, Etherscan V2 adapter available), JSON-RPC verification, SHA-256 evidence manifests, versioned reports (PDF/JSON).

## Tech Stack

- Frontend: React 18, Vite, TypeScript, Tailwind CSS
- Web3: wagmi v2, viem v2, ConnectKit
- Contracts: Solidity 0.8.28 + Foundry. Sources in `contracts/`, unit tests in `contracts/test/*.t.sol`. Build with `bun run contracts:build` (`forge build`), test with `bun run contracts:test` (`forge test`).
- Wallet: injected (MetaMask, etc.)
- Chain: Arc Testnet (Chain ID: 5042002, imported from `viem/chains`)
- Token: USDC (6 decimals) (Address: 0x3600000000000000000000000000000000000000, Chain: Arc Testnet)
- Toasts: Sonner

## Architecture notes

- Vite + React frontend (Next.js was not used: the sandbox runs Vite). Frontend in `src/`, API in `server/` (Bun, port 3001, proxied at `/api` by Vite), DTOs and canonical hashing shared in `shared/`.
- PostgreSQL runs in a Docker container named `postgres` (named volume `pgdata`); Prisma 7 schema in `prisma/`, client generated to `server/generated/prisma`.
- Provider adapters in `server/providers/` (registry selects via DATA_PROVIDER). Analysis rules in `server/analysis/anomaly.ts` (versioned, deterministic). Evidence/manifest logic in `server/evidence/`. Notarization is an interface only (`server/notarization/service.ts`), disabled until a contract exists.
- Evidence, manifests, reports, findings and transactions are append-only via DB triggers (migration `immutability_guards`).
- Server typechecks with `tsconfig.server.json` (Bun types); `bun run typecheck` runs both configs.
- Internal transactions: TransferKind INTERNAL rows (provider endpoint first, JSON-RPC trace fallback in `server/providers/trace.ts`), status stored per run in AnalysisRun.collection and committed in the manifest `collection` section. Rule set 2026.2 includes them in ETH-value rules.
- Analysis runs as an in-process background job (`server/services/jobs.ts`): POST /analyze returns a job, GET /analysis polls progress. Provider pages are cached (`server/providers/cache.ts`, ProviderCache table); evidence is never cached.
- Restart the API after pause/resume: `bun run server:dev`.

## Key Files

- `src/App.tsx` - Main application logic
- `src/components/` - UI components
- `src/config.ts` - wagmi config (chains, connectors, transports)

## Share links

- Starter apps already ship `getShareBase`, `buildShareLink` and `installShareSync` in `src/lib/share.ts`; import them instead of rewriting them.
- Keep shareable state in the URL path or query, not in the `#fragment`.
- Never put a secret (private key, claim secret, seed phrase, session token, API key) in the URL path or query, encoded or not: every in-app path and query is mirrored to the visitor's studio.arc.io address bar and browser history and reaches servers. A bearer claim secret goes only in the `#fragment` appended to the share link (`` `${await buildShareLink('/claim')}#${secret}` ``) and is read from `location.hash` on load. A link to the app's own share URL shown inside the app must be copy-only or open in a new tab with `target="_blank" rel="noopener noreferrer"`.
- Build every link a user copies or sends with `buildShareLink()` from `src/lib/share.ts`.
- Keep the `installShareSync()` call in `src/main.tsx` when editing it; it keeps the Studio address bar in step with in-app navigation.
- Navigate inside the app with relative links.

## To Run

```bash
bun install
bun run dev
```

## Deployed contracts

- ChainWitnessNotary (Arc Testnet): 0x0e443a5a10f2fdc5d5b02c1a8cccb3388596be23, tx 0x74dc088b4642a1f2ec76c6db8115ebea801f28240288f6a19238050bf547290d. Wired: `server/notarization/` submits via a Circle developer-controlled wallet (NOTARY_WALLET_ID/ADDRESS in .env, funded with testnet USDC) and marks CONFIRMED only after receipt + Notarized event + contract record are verified onchain.
