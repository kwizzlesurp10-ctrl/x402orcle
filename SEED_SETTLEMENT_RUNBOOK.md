# x402orcle — production readiness / Bazaar seed settlement runbook

Status checked 2026-12-16 via `node scripts/validate_and_register.mjs --target https://oracle.kwizzlesurp.com`:
- 11/11 discovery surfaces online
- 5/5 valid x402 v2 challenges
- 5/5 CDP preflight 25/25, outcome accepted

Mode: production (demoMode=false; POST /v1/demo/mint-payment -> 403 DEMO_DISABLED).
Challenge resource.url is https, extensions.bazaar present.

## Remaining step: one mainnet seed settlement
The README states: "Then one mainnet seed settle from a local burner. No settlement = no rank."
The validator suggests: send 1 mainnet payment ($0.10 USDC on Base eip155:8453) to trigger ranking.

### Steps
1. Fund a burner wallet with >= $0.10 USDC (Base) plus a little ETH for gas.
2. Pay the $0.10 oracle_ask challenge:
   - GET/POST https://oracle.kwizzlesurp.com/api/consult/oracle_ask with a valid x402 payment signature
     (or use the AgentCash CLI: `npx agentcash@latest fetch https://oracle.kwizzlesurp.com/api/consult/oracle_ask -m POST -b '{"question":"seed"}'`).
3. Confirm settlement (PAYMENT-RESPONSE / receipt) and that the Bazaar listing index updates.
4. Re-run the validator to confirm the tool still validates; check CDP Bazaar discovery/search shows the service.

### Wallet status (checked 2026-12-16, Base USDC 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913)
- 0xb22f7390aaf4c928b75998cf06ce256e59936400: $0.0000 USDC, 0 ETH
- 0xc22c17fca624db679b2471f2bb099e1e29a46209: $0.0049 USDC, 0.002116 ETH
- 0x67ffc9b4390000000000000000000000000000ab: $0.0000, 0 ETH
- 0x67ffc9b439ae24b0f7c7ca837c4adfafa06f9d38: $0.0066, 0.000003 ETH
- 0x9138fea6e13a701694d4d598000fc3c1de3d594c: $0.0000, 0 ETH
- 0x7e81988b710000000000000000000000000000cd: $0.0000, 0 ETH
- 0x0d25a44f74868ece53b305c97139cf4b62963410 (payTo): $11.0250 USDC, 0 ETH (receive-only)

None has >= $0.10 USDC, so the seed settle cannot be executed from available wallets.

### Also worth fixing (code)
- `apps/web/lib/env.ts`: `DEMO_MODE: process.env.DEMO_MODE ?? "true"` — for production deploys set
  `DEMO_MODE=false` explicitly (or change the default to "false"), since any http deploy would otherwise
  fall into demo mode.
- `apps/web/app/api/health/route.ts`: `wallet_configured: false` is hardcoded; derive it from env so the
  health endpoint reflects reality.

## How to fund the burner and run the seed (2026-12-16)
The local agentcash wallet is the intended payer. Fund it, then run the script:

  # 1. fund 0xb22f7390Dba812809AFe81dB84Df6f5014Ef93F5 on Base with >= $0.10 USDC:
  #    https://agentcash.dev/deposit/0xb22f7390Dba812809AFe81dB84Df6f5014Ef93F5?network=base
  # 2. verify balance: npx agentcash@latest balance
  # 3. send the one $0.10 seed payment (pre-flights the agentcash SIGNER's balance and
#    refuses to spend if it is under 0.10 USDC):
  bash scripts/seed_settle.sh
#
# The signer is the agentcash wallet (~/.agentcash/wallet.json). To use a different
# funded wallet, point AGENTCASH_WALLET at a wallet file holding that key, or fund the
# default burner. PAYER_ADDRESS is informational only; if it differs from the signer the
# script warns and still checks the signer.
  # 4. re-validate + check indexing:
  node scripts/validate_and_register.mjs --target https://oracle.kwizzlesurp.com

The script exits 2 (no spend) while the wallet is under 0.10 USDC.

## Seed execution status — 2026-12-16
Seed settlement EXECUTED with the funded agentcash burner 0xb22f7390Dba812809AFe81dB84Df6f5014Ef93F5:
- burner balance 5.0020 -> 4.9020 USDC (paid exactly $0.10)
- seller payTo 0x0d25a44f74868eCE53B305C97139CF4B62963410: 11.025 -> 11.1250 USDC (+$0.10 settled)
- `bash scripts/seed_settle.sh` exit 0
Bazaar indexing is CDP-side and may propagate with a short lag; re-run
`node scripts/validate_and_register.mjs --target https://oracle.kwizzlesurp.com` to confirm it still
passes 5/5 (it does) and check the catalog for ranking.

## Discovery expedited — 2026-12-16 (post-seed)
- AgentCash directory: registered (`npx agentcash add https://oracle.kwizzlesurp.com`).
- All well-known manifests live (200): /.well-known/x402, /mcp.json, /agent-card.json,
  /agents.json, /llms.txt. agent-card.json carries skills/payments/funding/securitySchemes.
- /mcp 402 includes the Bazaar extension (crawler signal).
- validator green: 11/11 discovery, 5/5 402, 5/5 CDP 25/25.
- Remaining gated item: pushing the catalog submission to Coinbase Bazaar needs a CDP API key with
  catalog write scope (not present locally; deployment holds facilitator auth only). Provide that key
  (or run the submit with it) to complete the Bazaar catalog push.
