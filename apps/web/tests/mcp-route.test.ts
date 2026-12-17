import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

// The /mcp route reads its env once from the app cache. In tests we force demo
// mode so demo-signed payments settle locally instead of being forwarded to a
// facilitator that requires CDP credentials.
beforeAll(() => {
  process.env.DEMO_MODE = "true";
  process.env.X402_PAY_TO = "0x0d25A44f74868eCE53B305C97139CF4B62963410";
});
import { NextRequest } from "next/server";
import {
  PAID_TOOLS,
  buildDemoPaymentPayload,
  buildPaymentRequired,
  clampPrice,
  loadEnv,
  requireTool,
} from "@x402orcle/oracle-brain";
import nextConfig from "../next.config";
import { GET, OPTIONS, POST } from "../app/mcp/route";

const TEST_ORIGIN = "https://x402orcle.vercel.app";

const CANONICAL_MCP_URL = "https://oracle.kwizzlesurp.com/mcp";



function makeReq(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  const headers = new Headers(init.headers);
  if (!headers.has("x-forwarded-host")) {
    headers.set("x-forwarded-host", "x402orcle.vercel.app");
    headers.set("x-forwarded-proto", "https");
  }
  const hasBody = init.body !== undefined;
  if (hasBody && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  return new NextRequest(url, {
    method: init.method ?? (hasBody ? "POST" : "GET"),
    headers,
    ...(hasBody ? { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) } : {}),
  });
}

function assertSingleValidPaymentRequired(res: Response) {
  const header = res.headers.get("payment-required");
  expect(header).toBeTruthy();
  expect(header!).not.toContain(",");
  const decoded = JSON.parse(Buffer.from(header!, "base64").toString("utf8")) as {
    x402Version?: number;
    accepts?: unknown[];
    resource?: { url?: string };
    extensions?: { bazaar?: unknown };
  };
  expect(decoded.x402Version).toBe(2);
  expect(Array.isArray(decoded.accepts) && decoded.accepts.length).toBeGreaterThan(0);
  expect(decoded.extensions?.bazaar).toBeDefined();
  return decoded;
}

const PAID_TOOL_INPUTS: Record<string, Record<string, unknown>> = {
  oracle_ask: { question: "Why no rank without settlement?" },
  oracle_diagnose_402: { challenge_b64_or_json: "{}" },
  oracle_review_mcp: { mcp_url: "https://x402orcle.vercel.app/mcp" },
  oracle_bazaar_rewrite: { service_url: "https://x402orcle.vercel.app/api/consult/oracle_ask" },
  complete_oracle_task: { goal: "Ship first Bazaar-listed paid consult" },
};

describe("apps/web /mcp route", () => {
  it("GET /mcp and trailing-slash /mcp/ return 200 JSON catalog with unified origin URLs", async () => {
    expect(nextConfig.skipTrailingSlashRedirect).toBe(true);

    for (const url of [`${TEST_ORIGIN}/mcp`, `${TEST_ORIGIN}/mcp/`]) {
      const res = await GET(makeReq(url, { headers: { accept: "application/json" } }));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("application/json");
      const body = (await res.json()) as {
        transport: string;
        url: string;
        endpoint: string;
        documentation: string;
        streamable_http_note: string;
        usage: string;
      };
      expect(body.transport).toBe("streamable-http");
      expect(body.url).toBe(`${TEST_ORIGIN}/mcp`);
      expect(body.endpoint).toBe(`${TEST_ORIGIN}/mcp`);
      expect(body.documentation).toBe(`${TEST_ORIGIN}/llms.txt`);
      expect(body.streamable_http_note).toContain("text/event-stream");
      expect(body.streamable_http_note).toContain("405");
      expect(body.usage).toContain("text/event-stream");
      expect(body.usage).toContain("405");
    }
  });

  it("GET /mcp returns 405 on pure SSE Accept and 200 JSON on dual Accept", async () => {
    const sse = await GET(
      makeReq(`${TEST_ORIGIN}/mcp`, { headers: { accept: "text/event-stream" } }),
    );
    expect(sse.status).toBe(405);
    expect(sse.headers.get("allow")).toBe("POST, OPTIONS");

    const both = await GET(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        headers: { accept: "application/json, text/event-stream" },
      }),
    );
    expect(both.status).toBe(200);
    expect(both.headers.get("content-type")).toContain("application/json");
    const body = (await both.json()) as { transport: string };
    expect(body.transport).toBe("streamable-http");
  });

  it("GET /mcp?probe=402 emits 402 with single non-comma valid payment-required header", async () => {
    const res = await GET(makeReq(`${TEST_ORIGIN}/mcp?probe=402`));
    expect(res.status).toBe(402);
    const decoded = assertSingleValidPaymentRequired(res);
    expect(decoded.resource?.url).toBe(CANONICAL_MCP_URL);
    const body = (await res.json()) as { catalog?: { url?: string } };
    expect(body.catalog?.url).toBe(`${TEST_ORIGIN}/mcp`);
  });

  it("POST /mcp {} emits 402 with single non-comma valid payment-required header", async () => {
    const res = await POST(makeReq(`${TEST_ORIGIN}/mcp`, { body: {} }));
    expect(res.status).toBe(402);
    const decoded = assertSingleValidPaymentRequired(res);
    expect(decoded.resource?.url).toBe(CANONICAL_MCP_URL);
  });

  it("POST /mcp initialize, notifications/initialized, ping, and tools/list emit single mcp-session-id", async () => {
    const initRes = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        body: {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2025-03-26", clientInfo: { name: "probe", version: "1" }, capabilities: {} },
        },
      }),
    );
    expect(initRes.status).toBe(200);
    const sid = initRes.headers.get("mcp-session-id");
    expect(sid).toMatch(/^session-/);
    expect(sid!).not.toContain(",");

    const notifRes = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        headers: { "mcp-session-id": sid! },
        body: { jsonrpc: "2.0", method: "notifications/initialized" },
      }),
    );
    expect(notifRes.status).toBe(202);
    expect(notifRes.headers.get("mcp-session-id")).toBe(sid);

    const pingRes = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        headers: { "mcp-session-id": sid! },
        body: { jsonrpc: "2.0", id: 2, method: "ping" },
      }),
    );
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ jsonrpc: "2.0", id: 2, result: {} });

    const listRes = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        headers: { "mcp-session-id": sid! },
        body: { jsonrpc: "2.0", id: 3, method: "tools/list" },
      }),
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { result: { tools: { name: string }[] } };
    expect(listBody.result.tools.length).toBeGreaterThanOrEqual(7);
  });

  it("POST /mcp tools/call unpaid emits canonical HTTPS /mcp resource for all 5 paid tools", async () => {
    for (const tool of PAID_TOOLS) {
      const res = await POST(
        makeReq(`${TEST_ORIGIN}/mcp`, {
          body: {
            jsonrpc: "2.0",
            id: `unpaid-${tool.name}`,
            method: "tools/call",
            params: { name: tool.name, arguments: PAID_TOOL_INPUTS[tool.name] ?? {} },
          },
        }),
      );
      expect(res.status).toBe(200);
      const decoded = assertSingleValidPaymentRequired(res);
      // /mcp is served over HTTPS; the challenge must carry a fetchable URL,
      // not an mcp:// scheme that no validator or CDN can resolve.
      expect(decoded.resource?.url).toBe(CANONICAL_MCP_URL);
      expect(decoded.resource?.url).toMatch(/^https:\/\//);
      const body = (await res.json()) as {
        result: {
          isError: boolean;
          structuredContent?: unknown;
          content?: { type: string; text: string }[];
          _meta?: { "x402/payment-required"?: { resource?: { url?: string } } };
        };
      };
      expect(body.result.isError).toBe(true);
      expect(body.result.structuredContent).toBeUndefined();
      expect(body.result._meta?.["x402/payment-required"]?.resource?.url).toBe(CANONICAL_MCP_URL);
      expect(JSON.parse(body.result.content![0]!.text).x402Version).toBe(2);
    }
  });

  it("POST /mcp tools/call handles _meta payment, PAYMENT-SIGNATURE header, malformed header, free tools, and unknown tool", async () => {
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
      transport: "mcp",
      resourceUrl: CANONICAL_MCP_URL,
    });
    const demoPayment = buildDemoPaymentPayload({
      accepts: pr.accepts[0]!,
      resourceUrl: pr.resource.url,
    });

    const metaPaid = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        body: {
          jsonrpc: "2.0",
          id: 10,
          method: "tools/call",
          params: {
            name: "oracle_ask",
            arguments: { question: "paid via _meta?" },
            _meta: { "x402/payment": demoPayment },
          },
        },
      }),
    );
    const metaBody = (await metaPaid.json()) as {
      result: {
        isError?: boolean;
        structuredContent: { verdict?: string };
        _meta?: { "x402/payment-required"?: unknown };
      };
    };
    // A valid _meta payment must settle (200, not isError) once the payment's
    // resource URL matches the /mcp resource the challenge advertises.
    expect(metaPaid.status).toBe(200);
    expect(metaBody.result.isError).toBeUndefined();
    expect(metaBody.result.structuredContent.verdict).toBeTruthy();

    // An unpaid _meta call returns the challenge with the exact payment to
    // submit, so clients never have to guess.
    const metaUnpaid = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        body: {
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: { name: "oracle_ask", arguments: { question: "probe unpaid" }, _meta: {} },
        },
      }),
    );
    const metaUnpaidBody = (await metaUnpaid.json()) as {
      result: { isError: boolean; _meta?: { "x402/payment-required"?: { resource?: { url?: string }; accepts?: unknown[] } } };
    };
    expect(metaUnpaid.status).toBe(200);
    expect(metaUnpaidBody.result.isError).toBe(true);
    expect(metaUnpaidBody.result._meta?.["x402/payment-required"]?.resource?.url).toBe(CANONICAL_MCP_URL);
    expect(
      (metaUnpaidBody.result._meta?.["x402/payment-required"]?.accepts?.length ?? 0),
    ).toBeGreaterThan(0);

    const headerSig = Buffer.from(JSON.stringify(demoPayment)).toString("base64");
    const headerPaid = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        headers: { "PAYMENT-SIGNATURE": headerSig },
        body: {
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: { name: "oracle_ask", arguments: { question: "paid via header?" } },
        },
      }),
    );
    expect(headerPaid.status).toBe(200);
    const headerBody = (await headerPaid.json()) as { result: { isError?: boolean; structuredContent: { verdict?: string } } };
    expect(headerBody.result.isError).toBeUndefined();
    expect(headerBody.result.structuredContent.verdict).toBeTruthy();

    const badHeader = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        headers: { "PAYMENT-SIGNATURE": "not-valid-base64!!!" },
        body: {
          jsonrpc: "2.0",
          id: 12,
          method: "tools/call",
          params: { name: "oracle_ask", arguments: { question: "bad header?" } },
        },
      }),
    );
    expect(badHeader.status).toBe(200);
    assertSingleValidPaymentRequired(badHeader);
    const badBody = (await badHeader.json()) as {
      result: {
        isError: boolean;
        structuredContent?: unknown;
        content: { type: string; text: string }[];
        _meta?: {
          "x402/payment-required"?: {
            error?: string;
            accepts?: unknown[];
            resource?: { url?: string };
          };
        };
      };
    };
    expect(badBody.result.isError).toBe(true);
    expect(badBody.result.structuredContent).toBeUndefined();
    expect(badBody.result._meta?.["x402/payment-required"]?.error).toBe("INVALID_PAYMENT_SIGNATURE");
    expect(JSON.parse(badBody.result.content[0]!.text).error).toBe("INVALID_PAYMENT_SIGNATURE");
    // A malformed header still yields a fresh valid challenge, not a bare error.
    expect(badHeader.headers.get("payment-required") ?? badHeader.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    expect(badBody.result._meta?.["x402/payment-required"]?.accepts).toBeDefined();

    const health = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        body: { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "oracle_health", arguments: {} } },
      }),
    );
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as { result: { structuredContent: { ok?: boolean; pay_to_configured?: boolean } } };
    expect(healthBody.result.structuredContent.ok).toBe(true);
    expect(healthBody.result.structuredContent.pay_to_configured).toBe(true);

    const pricing = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        body: { jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "oracle_pricing", arguments: {} } },
      }),
    );
    expect(pricing.status).toBe(200);
    const pricingBody = (await pricing.json()) as { result: { structuredContent: { paid?: unknown[] } } };
    expect(Array.isArray(pricingBody.result.structuredContent.paid)).toBe(true);

    const unknown = await POST(
      makeReq(`${TEST_ORIGIN}/mcp`, {
        body: { jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "does_not_exist", arguments: {} } },
      }),
    );
    expect(unknown.status).toBe(200);
    const unknownBody = (await unknown.json()) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(unknownBody.result.isError).toBe(true);
    expect(unknownBody.result.content[0]?.text).toContain("UNKNOWN_TOOL:does_not_exist");
  });

  it("OPTIONS /mcp returns 204 with aligned CORS headers and preserves x402-trust.txt verbatim", () => {
    const opt = OPTIONS();
    expect(opt.status).toBe(204);
    expect(opt.headers.get("access-control-allow-origin")).toBe("*");
    expect(opt.headers.get("access-control-expose-headers")).toContain("mcp-session-id");
    expect(opt.headers.get("access-control-expose-headers")).toContain("WWW-Authenticate");

    const trustPath = path.resolve(import.meta.dirname, "../public/.well-known/x402-trust.txt");
    const trust = readFileSync(trustPath, "utf8").trim();
    expect(trust).toBe(
      "x402-trust-verification=v1:MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAES7UjJ9XFU1xMwtXSfsSyOnBoTxMBdKTvypTHDwxiWeIzJ5k3JLtJRDtBo435MFhItcelm_1GFzzsF3ltaL6tjA",
    );
  });
});
