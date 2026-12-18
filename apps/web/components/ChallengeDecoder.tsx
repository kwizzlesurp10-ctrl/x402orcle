"use client";

import { useState } from "react";

type ParsedChallenge = {
  x402Version?: number;
  error?: string;
  accepts?: Array<{
    scheme?: string;
    network?: string;
    amount?: string;
    asset?: string;
    payTo?: string;
    maxTimeoutSeconds?: number;
  }>;
  resource?: { url?: string; description?: string; mimeType?: string; serviceName?: string };
  extensions?: { bazaar?: unknown };
};

/**
 * Client-side PAYMENT-REQUIRED decoder.
 * Pure browser parsing: no keys, no network, no wallet. Shows a human what an
 * unpaid 402 asks for before they spend anything.
 */
export function ChallengeDecoder() {
  const [input, setInput] = useState("");
  const [parsed, setParsed] = useState<ParsedChallenge | null>(null);
  const [error, setError] = useState<string | null>(null);

  function decode() {
    setError(null);
    setParsed(null);
    const raw = input.trim();
    if (!raw) {
      setError("Paste a base64 PAYMENT-REQUIRED value or its JSON.");
      return;
    }
    try {
      const text = raw.startsWith("{") ? raw : atob(raw);
      const json = JSON.parse(text) as ParsedChallenge;
      setParsed(json);
    } catch {
      setError("Not valid base64 or JSON. Copy the full PAYMENT-REQUIRED header value.");
    }
  }

  const accepts = parsed?.accepts ?? [];
  const first = accepts[0];

  return (
    <section aria-labelledby="decoder-heading" className="decoder">
      <h2 id="decoder-heading">Decode a 402 free (no wallet)</h2>
      <p className="lede">
        Paste any <code>PAYMENT-REQUIRED</code> value you have been given — base64 or JSON — and see the
        exact terms: network, asset, amount, payee, and target URL. Nothing leaves your browser.
      </p>
      <label htmlFor="challenge-input" className="field-label">
        PAYMENT-REQUIRED value
      </label>
      <textarea
        id="challenge-input"
        className="challenge-input"
        rows={4}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder={
          'eyJ4NDAyVmVyc2lvbiI6MiwiYWNjZXB0cyI6W119 or {"x402Version":2}'
        }
        spellCheck={false}
      />
      <button type="button" className="decoder-button" onClick={decode}>
        Decode
      </button>
      {error ? (
        <p className="decoder-error" role="alert">
          {error}
        </p>
      ) : null}
      {parsed ? (
        <dl className="decoder-grid">
          <dt>Protocol version</dt>
          <dd>{parsed.x402Version ?? "unknown"}</dd>
          <dt>Challenge type</dt>
          <dd>{parsed.error ?? "none"}</dd>
          <dt>Scheme / network</dt>
          <dd>
            {first?.scheme ?? "?"} / {first?.network ?? "?"}
          </dd>
          <dt>Amount (atomic / USD)</dt>
          <dd>
            {first?.amount ?? "?"}
            {first?.amount && /^\d+$/.test(first.amount)
              ? ` ($${(Number(first.amount) / 1_000_000).toFixed(2)} USDC)`
              : ""}{" "}
            {first?.asset ? `(${first.asset.slice(0, 10)}…)` : ""}
          </dd>
          <dt>Payee</dt>
          <dd>
            {first?.payTo && /^0x[0-9a-fA-F]{40}$/.test(first.payTo) ? (
              <a
                href={`https://basescan.org/address/${first.payTo}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {first.payTo}
              </a>
            ) : (
              first?.payTo ?? "?"
            )}
          </dd>
          <dt>Resource URL</dt>
          <dd>{parsed.resource?.url ?? "?"}</dd>
          <dt>MIME type</dt>
          <dd>{parsed.resource?.mimeType ?? "?"}</dd>
          <dt>Service</dt>
          <dd>{parsed.resource?.serviceName ?? "?"}</dd>
          <dt>Bazaar extension</dt>
          <dd>{parsed.extensions?.bazaar ? "present" : "absent"}</dd>
          <dt>Offers</dt>
          <dd>{accepts.length}</dd>
        </dl>
      ) : null}
      <p className="decoder-foot">
        This is a decoder, not a signer. It never asks for a key and never calls the facilitator.
      </p>
    </section>
  );
}