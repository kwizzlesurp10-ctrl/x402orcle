import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  buildDemoPaymentPayload,
  buildPaymentRequired,
  clampPrice,
  loadEnv,
  requireTool,
} from "@x402orcle/oracle-brain";
import {
  GET as consultGet,
  OPTIONS as consultOptions,
  POST as consultPost,
} from "../app/api/consult/[tool]/route";
import { GET as apiHealthGet } from "../app/api/health/route";
import { GET as rootHealthGet } from "../app/health/route";
import { GET as serverJsonGet } from "../app/server.json/route";

describe("apps/web /api/consult/[tool] and health routes", () => {
  it("/api/health and /health derive pay_to_configured dynamically and return 200", async () => {
    for (const handler of [apiHealthGet, rootHealthGet]) {
      const res = handler();
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        version: string;
        pay_to_configured: boolean;
        wallet_configured: boolean;
      };
      expect(body.ok).toBe(true);
      expect(body.version).toBe("0.2.2");
      expect(body.wallet_configured).toBe(false);
      expect(body.pay_to_configured).toBe(true);
    }
  });

  it("/server.json returns 200 with version 0.2.2", async () => {
    const res = serverJsonGet();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { name: string; version: string };
    expect(body.name).toBe("io.github.kwizzlesurp10-ctrl/x402orcle");
    expect(body.version).toBe("0.2.2");
  });

  it("/api/consult/[tool] uses canonical resource.url for non-local hosts on 402 challenges", async () => {
    const unpaid = await consultPost(
      new NextRequest("https://x402orcle.vercel.app/api/consult/oracle_ask", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: "x402orcle.vercel.app",
          "x-forwarded-proto": "https",
        },
        body: JSON.stringify({ question: "Host test?" }),
      }),
      { params: Promise.resolve({ tool: "oracle_ask" }) },
    );
    expect(unpaid.status).toBe(402);
    const body = (await unpaid.json()) as { resource?: { url?: string } };
    expect(body.resource?.url).toBe("https://oracle.kwizzlesurp.com/api/consult/oracle_ask");
  });

  it("402 PAYMENT-REQUIRED header carries canonical resource.url", async () => {
    const unpaid = await consultPost(
      new NextRequest("https://oracle.kwizzlesurp.com/api/consult/oracle_bazaar_rewrite", {
        method: "POST",
        headers: { "content-type": "application/json", host: "oracle.kwizzlesurp.com" },
        body: JSON.stringify({ buyer_phrases: ["a", "b"] }),
      }),
      { params: Promise.resolve({ tool: "oracle_bazaar_rewrite" }) },
    );
    expect(unpaid.status).toBe(402);
    const header = unpaid.headers.get("payment-required") ?? unpaid.headers.get("PAYMENT-REQUIRED");
    expect(header).toBeTruthy();
    const decoded = JSON.parse(Buffer.from(header as string, "base64").toString("utf8"));
    expect(decoded.resource.url).toBe("https://oracle.kwizzlesurp.com/api/consult/oracle_bazaar_rewrite");
    expect(decoded.accepts[0].network).toBe("eip155:8453");
    expect(decoded.accepts[0].asset).toBe("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913");
  });

  it("/api/consult/[tool] keeps request host for local dev on 402 challenges", async () => {
    const unpaid = await consultPost(
      new NextRequest("http://127.0.0.1:3000/api/consult/oracle_ask", {
        method: "POST",
        headers: { "content-type": "application/json", host: "127.0.0.1:3000" },
        body: JSON.stringify({ question: "Local test?" }),
      }),
      { params: Promise.resolve({ tool: "oracle_ask" }) },
    );
    expect(unpaid.status).toBe(402);
    const body = (await unpaid.json()) as { resource?: { url?: string } };
    expect(body.resource?.url).toBe("http://127.0.0.1:3000/api/consult/oracle_ask");
  });

  it("/api/consult/[tool] emits single valid payment-required on unpaid 402 and handles paid/malformed/unknown", async () => {
    const unpaid = await consultPost(
      new NextRequest("http://127.0.0.1:3000/api/consult/oracle_ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: "Why 402?" }),
      }),
      { params: Promise.resolve({ tool: "oracle_ask" }) },
    );
    expect(unpaid.status).toBe(402);
    const hdr = unpaid.headers.get("payment-required");
    expect(hdr).toBeTruthy();
    expect(hdr!).not.toContain(",");
    const decoded = JSON.parse(Buffer.from(hdr!, "base64").toString("utf8")) as { x402Version?: number };
    expect(decoded.x402Version).toBe(2);

    const demoEnv = loadEnv({
      NODE_ENV: "test",
      X402_PAY_TO: "0x0d25A44f74868eCE53B305C97139CF4B62963410",
      DEMO_MODE: "true",
      PUBLIC_BASE_URL: "http://127.0.0.1:3000",
    });
    const pr = buildPaymentRequired({
      env: demoEnv,
      tool: requireTool("oracle_ask"),
      priceUsd: clampPrice(requireTool("oracle_ask"), undefined, demoEnv.maxPriceUsd),
      transport: "http",
    });
    const demoPayment = buildDemoPaymentPayload({
      accepts: pr.accepts[0]!,
      resourceUrl: pr.resource.url,
    });
    const paidHeader = Buffer.from(JSON.stringify(demoPayment)).toString("base64");

    const paid = await consultPost(
      new NextRequest("http://127.0.0.1:3000/api/consult/oracle_ask", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "PAYMENT-SIGNATURE": paidHeader,
        },
        body: JSON.stringify({ question: "Why no rank without settlement?" }),
      }),
      { params: Promise.resolve({ tool: "oracle_ask" }) },
    );
    expect(paid.status).toBe(200);
    const paidBody = (await paid.json()) as { verdict?: string; receipt?: { mode?: string } };
    expect(paidBody.verdict).toBeTruthy();
    expect(paidBody.receipt?.mode).toBe("demo");

    const bad = await consultGet(
      new NextRequest("http://127.0.0.1:3000/api/consult/oracle_ask", {
        method: "GET",
        headers: { "PAYMENT-SIGNATURE": "not-valid-base64!!!" },
      }),
      { params: Promise.resolve({ tool: "oracle_ask" }) },
    );
    expect(bad.status).toBe(402);
    const badBody = (await bad.json()) as { error?: string };
    expect(badBody.error).toBe("INVALID_PAYMENT_SIGNATURE");

    const unknown = await consultGet(
      new NextRequest("http://127.0.0.1:3000/api/consult/nope"),
      { params: Promise.resolve({ tool: "nope" }) },
    );
    expect(unknown.status).toBe(404);

    const opt = await consultOptions();
    expect(opt.status).toBe(204);
  });
});
