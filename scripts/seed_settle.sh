#!/usr/bin/env bash
# x402orcle — one-shot Bazaar seed settlement.
# Requires a FUNDED payer wallet with >= $0.10 USDC (Base, eip155:8453) and gas.
# Uses the agentcash CLI, which signs from ~/.agentcash/wallet.json (or AGENTCASH_WALLET).
set -euo pipefail
TARGET="https://oracle.kwizzlesurp.com/api/consult/oracle_ask"
echo "== pre-flight: check the local payer wallet has >= 0.10 USDC on Base"
python3 - <<'PY'
import json,urllib.request,sys,os
def rpc(m,p):
    req=urllib.request.Request("https://mainnet.base.org",data=json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode(),
        headers={"Content-Type":"application/json","User-Agent":"probe"})
    return json.load(urllib.request.urlopen(req,timeout=20))['result']
# The signer is the agentcash wallet (agentcash signs from ~/.agentcash/wallet.json).
# Check the SIGNER's balance; if the user wants a different wallet, point AGENTCASH_WALLET
# (or the agentcash config) at it - PAYER_ADDRESS is only informational and must equal the signer.
wfile=os.environ.get("AGENTCASH_WALLET","/home/keef/.agentcash/wallet.json")
try:
    payer=json.load(open(wfile))["address"]
except Exception as e:
    print("   cannot read agentcash wallet",wfile,":",e); sys.exit(2)
info=os.environ.get("PAYER_ADDRESS")
if info and info.lower()!=payer.lower():
    print(f"   note: PAYER_ADDRESS={info} != agentcash signer {payer}; fund the agentcash wallet (or set AGENTCASH_WALLET).")
usdc="0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
try:
    bal=int(rpc("eth_call",[{"to":usdc,"data":"0x70a08231000000000000000000000000"+payer[2:].lower()},"latest"]),16)
    eth=int(rpc("eth_getBalance",[payer,"latest"]),16)
    print(f"   payer {payer}: USDC ${bal/1e6:.4f}  ETH {eth/1e18:.6f}")
    if bal < 100_000:
        print("   !! under 0.10 USDC — fund the agentcash wallet (or point AGENTCASH_WALLET at a funded one), then re-run."); sys.exit(2)
except Exception as e:
    print("   wallet check failed:", e); sys.exit(2)
PY
echo "== sending the $0.10 oracle_ask payment (this is the seed settlement)"
npx --yes agentcash@latest fetch "$TARGET" -m POST -b '{"question":"bazaar seed settlement"}' 2>&1 | tail -20
echo "== done. Re-run the validator to confirm the service still validates and check Bazaar indexing:"
echo "   node scripts/validate_and_register.mjs --target https://oracle.kwizzlesurp.com"
