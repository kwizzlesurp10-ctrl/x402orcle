import { PAID_TOOLS, FREE_TOOLS, SERVICE, clampPrice, landingConsultCopy } from "@x402orcle/oracle-brain";
import { oracleEnv } from "../lib/env";
import { ChallengeDecoder } from "../components/ChallengeDecoder";

export default function Page() {
  const env = oracleEnv();
  const consult = landingConsultCopy(env);

  return (
    <main className="slit-wrap" itemScope itemType="https://schema.org/SoftwareApplication">
      <div className="slit" aria-hidden="true" />
      <article className="ledger">
        <header>
          <p className="kicker">Inscribed ledger · {SERVICE.slug} · Base USDC ({env.network})</p>
          <h1 itemProp="name">{SERVICE.name}</h1>
          <p className="thesis" itemProp="headline">{SERVICE.thesis}</p>
        </header>

        <section itemProp="description">
          <p>
            Humans get calm prose and a copy-paste prompt. Agents get compact JSON, a
            receipt, and an implementation prompt they can hand to their builder.
            The Oracle never asks for private keys. Seller hosts take a receive
            address only.
          </p>
        </section>

        <section aria-label="Oracle Capability Menu" className="menu">
          {FREE_TOOLS.map((t) => (
            <div
              className="row"
              key={t.name}
              itemProp="offers"
              itemScope
              itemType="https://schema.org/Offer"
            >
              <span itemProp="name">{t.name}</span>
              <span className="free">
                <meta itemProp="price" content="0" />
                <meta itemProp="priceCurrency" content="USD" />
                free
              </span>
              <span itemProp="url">{t.httpPath}</span>
            </div>
          ))}
          {PAID_TOOLS.map((t) => {
            const price = clampPrice(t, undefined, env.maxPriceUsd);
            return (
              <div
                className="row"
                key={t.name}
                itemProp="offers"
                itemScope
                itemType="https://schema.org/Offer"
              >
                <span itemProp="name">{t.name}</span>
                <span className="price">
                  <meta itemProp="price" content={String(price)} />
                  <meta itemProp="priceCurrency" content="USD" />
                  ${price}
                </span>
                <span itemProp="url">{t.httpPath}</span>
              </div>
            );
          })}
        </section>

        <section aria-label="Consultation Example">
          <p>{consult.caption}</p>
          <pre><code>{consult.commands}</code></pre>
        </section>

        <nav aria-label="Machine Discovery Surfaces">
          <p>
            Machine surfaces:{" "}
            <a href="/.well-known/x402" title="x402 Protocol Manifest">/.well-known/x402</a> ·{" "}
            <a href="/.well-known/agent-card.json" title="A2A Agent Card">/.well-known/agent-card.json</a> ·{" "}
            <a href="/.well-known/mcp.json" title="MCP Manifest">/.well-known/mcp.json</a> ·{" "}
            <a href="/.well-known/funding.json" title="Funding Details">/.well-known/funding.json</a> ·{" "}
            <a href="/.well-known/agents.json" title="Agents Registry">/.well-known/agents.json</a> ·{" "}
            <a href="/.well-known/jsonld" title="Schema.org JSON-LD">/.well-known/jsonld</a> ·{" "}
            <a href="/llms.txt" title="LLMs.txt Discovery">/llms.txt</a> ·{" "}
            <a href="/llms-full.txt" title="Full LLMs Reference">/llms-full.txt</a> ·{" "}
            <a href="/agents.txt" title="Agents.txt Permissions">/agents.txt</a> ·{" "}
            <a href="/openapi.json" title="OpenAPI 3.1 Specification">/openapi.json</a> ·{" "}
            <a href="/mcp" title="Streamable MCP Gateway">/mcp</a>
          </p>
        </nav>

        <ChallengeDecoder />

        <section aria-labelledby="wallet-heading">
          <h2 id="wallet-heading">MCP Buyer Wallet Setup Guide</h2>
          <p>
            Paid tools need an x402-capable <strong>Base USDC signer</strong> — an embedded or
            hardware wallet holding USDC on Base — not OAuth and not an API key. The Oracle never
            asks for a private key; your client signs the EIP-3009 authorization and sends it as
            PAYMENT-SIGNATURE.
          </p>
          <ul>
            <li>
              <strong>Claude Code:</strong> configure an MCP server pointing at{" "}
              <code>https://oracle.kwizzlesurp.com/mcp</code> with your x402-capable client signer
              enabled (Base USDC). Free tools need no auth.
            </li>
            <li>
              <strong>Cursor:</strong> same endpoint; enable the x402 payment option in the MCP
              integration so the client attaches PAYMENT-SIGNATURE automatically.
            </li>
            <li>
              <strong>VS Code:</strong> register the server in <code>mcp.json</code> and use a
              client with x402 support; unsupported clients receive a 402 and no tool runs.
            </li>
          </ul>
          <p>
            Unpaid calls always return HTTP 402 with a base64 <code>PAYMENT-REQUIRED</code> body.
            Retry after paying with the <code>PAYMENT-SIGNATURE</code> header (or{" "}
            <code>_meta[&apos;x402/payment&apos;]</code> over MCP).
          </p>
        </section>

        <section aria-labelledby="developer-surfaces">
          <h2 id="developer-surfaces">For Developers: Exact Surfaces</h2>
          <ul>
            <li>
              <strong>Paid MCP + HTTP 402 wisdom market:</strong> five consult SKUs from $0.10 to
              $10, Base USDC (eip155:8453), CDP facilitator.
            </li>
            <li>
              <strong>Machine manifests:</strong> <code>/.well-known/x402</code>,{" "}
              <code>/.well-known/mcp.json</code>, <code>/.well-known/agent-card.json</code>,{" "}
              <code>/.well-known/funding.json</code>, <code>/.well-known/agents.json</code>,{" "}
              <code>/.well-known/jsonld</code>.
            </li>
            <li>
              <strong>Docs:</strong> <code>/llms.txt</code>, <code>/llms-full.txt</code>,{" "}
              <code>/agents.txt</code>, <code>/openapi.json</code>.
            </li>
            <li>
              <strong>Wire:</strong> MCP streamable HTTP at <code>/mcp</code>; A2A JSON-RPC at{" "}
              <code>/a2a</code>.
            </li>
          </ul>
        </section>

        <footer>
          <p className="x402-list-badge">
            <a
              href="https://x402-list.com/services/x402-oracle-kwizzlesurp?utm_source=badge&utm_medium=referral&utm_campaign=embed"
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- remote listing badge; not next/image */}
              <img
                src="https://x402-list.com/badge/x402-oracle-kwizzlesurp.svg"
                alt="x402 Oracle (KwizzleSurp) listed on x402-list"
                height={28}
              />
            </a>
            <a
              href="https://x402-list.com/services/x402-oracle-kwizzlesurp?utm_source=badge&utm_medium=referral&utm_campaign=embed"
              target="_blank"
              rel="noopener noreferrer"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- live uptime SVG; must not be optimized at build */}
              <img
                src="https://x402-list.com/badge/x402-oracle-kwizzlesurp.svg?data=uptime"
                alt="x402 Oracle (KwizzleSurp) uptime on x402-list"
                height={28}
              />
            </a>
          </p>
          <p>
            payTo{" "}
            <a
              href={`https://basescan.org/address/${env.payTo}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {env.payTo}
            </a>{" "}
            · Base USDC{" "}
            <a
              href="https://basescan.org/token/0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"
              target="_blank"
              rel="noopener noreferrer"
            >
              0x8335…2913
            </a>{" "}
            · {env.network} · MAX_PRICE_USD={env.maxPriceUsd} · indexed on Coinbase Bazaar,{" "}
            <a href="https://www.x402scan.com" target="_blank" rel="noopener noreferrer">x402scan</a>, AgentCash &amp;{" "}
            <a href="https://x402-trust.com" target="_blank" rel="noopener noreferrer">x402-trust.com</a>.
          </p>
          <p>
            Operated by <strong>Keith S.</strong> ·{" "}
            <a href="https://kwizzlesurp.com" target="_blank" rel="noopener noreferrer">kwizzlesurp.com</a> · Sevtech · Dragon&amp;PandaDuo ·{" "}
            <a href="mailto:kwizzlesurp10@gmail.com">kwizzlesurp10@gmail.com</a> · Minneapolis, MN, USA · payment for consult artifacts, not a token, not equity.
          </p>
        </footer>
      </article>
    </main>
  );
}
