import { describe, expect, it } from "vitest";
import request from "supertest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadEnv } from "@x402orcle/oracle-brain";
import { createOracleApp } from "../src/app.js";

const env = loadEnv({
  X402_PAY_TO: "0x0d25A44f74868eCE53B305C97139CF4B62963410",
  X402_NETWORK: "eip155:8453",
  DEMO_MODE: "true",
  PUBLIC_BASE_URL: "http://127.0.0.1:4021",
  MAX_PRICE_USD: "25",
});

const app = createOracleApp(env);

function assertSingleValidPaymentRequired(header: string | undefined) {
  expect(header).toBeTruthy();
  expect(header!).not.toContain(",");
  const decoded = JSON.parse(Buffer.from(header!, "base64").toString("utf8")) as {
    x402Version?: number;
    accepts?: unknown[];
    extensions?: { bazaar?: unknown };
  };
  expect(decoded.x402Version).toBe(2);
  expect(Array.isArray(decoded.accepts) && decoded.accepts.length).toBeGreaterThan(0);
  expect(decoded.extensions?.bazaar).toBeDefined();
  return decoded;
}

describe("oracle http", () => {
  it("health is free and seller-only", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.version).toBe("0.2.2");
    expect(res.body.wallet_configured).toBe(false);
    expect(res.body.pay_to_configured).toBe(true);

    const serverJson = await request(app).get("/server.json");
    expect(serverJson.status).toBe(200);
    expect(serverJson.body.version).toBe("0.2.2");
  });

  it("unpaid consult is 402 with bazaar", async () => {
    const res = await request(app)
      .post("/api/consult/oracle_ask")
      .send({ question: "How do I rank on Bazaar?" });
    expect(res.status).toBe(402);
    assertSingleValidPaymentRequired(res.headers["payment-required"]);
    expect(res.body.extensions.bazaar.info.input.method).toBe("POST");
    expect(res.body.extensions.bazaar.schema.$schema).toMatch(/json-schema/);
    expect(res.body.resource.url).toContain("/api/consult/oracle_ask");
  });

  it("unpaid empty-body POST is 402 for every paid consult", async () => {
    for (const tool of ["oracle_ask", "oracle_diagnose_402", "oracle_review_mcp", "oracle_bazaar_rewrite", "complete_oracle_task"]) {
      const res = await request(app).post(`/api/consult/${tool}`).set("Content-Type", "application/json");
      expect(res.status).toBe(402);
      assertSingleValidPaymentRequired(res.headers["payment-required"]);
    }
  });

  it("a2a message/send unpaid returns payment-required task", async () => {
    const res = await request(app)
      .post("/a2a")
      .send({
        jsonrpc: "2.0",
        id: 9,
        method: "message/send",
        params: {
          message: {
            role: "user",
            parts: [],
            metadata: { skillId: "oracle_ask", input: { question: "mcp?" } },
          },
        },
      });
    expect(res.status).toBe(200);
    expect(res.body.result.status.state).toBe("input-required");
    expect(res.body.result.status.message.metadata["x402.payment.required"]).toBeTruthy();
  });

  it("demo payment returns wisdom envelope + receipt", async () => {
    const mint = await request(app).post("/v1/demo/mint-payment").send({ tool: "oracle_ask" });
    expect(mint.status).toBe(200);
    const paid = await request(app)
      .post("/api/consult/oracle_ask")
      .set("PAYMENT-SIGNATURE", mint.body.payment_signature_header)
      .send({ question: "Why no rank without settlement?" });
    expect(paid.status).toBe(200);
    expect(paid.body.verdict).toBeTruthy();
    expect(paid.body.implementation_prompt).toMatch(/SYSTEM:/);
    expect(paid.body.receipt.mode).toBe("demo");
  });

  it("llms.txt and agent-card are crawlable", async () => {
    const llms = await request(app).get("/llms.txt");
    expect(llms.status).toBe(200);
    expect(llms.text).toContain("0x0d25A44f74868eCE53B305C97139CF4B62963410");
    const card = await request(app).get("/.well-known/agent-card.json");
    expect(card.body.payments.rails[0].id).toBe("x402");
    const x402 = await request(app).get("/.well-known/x402");
    expect(x402.body.payTo).toBe(env.payTo);
  });

  it("MCP free tools return seller posture and pricing; unknown tool is -32602", async () => {
    const health = await request(app).post("/mcp").send({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "oracle_health", arguments: {} },
    });
    expect(health.status).toBe(200);
    const healthBody = JSON.parse(health.body.result.content[0].text) as Record<string, unknown>;
    expect(healthBody.pay_to_configured).toBe(true);
    expect(healthBody.network).toBe(env.network);
    expect(healthBody.demoMode).toBe(true);
    expect(healthBody).toHaveProperty("seller_leak_warning");
    expect(health.body.result.structuredContent).toEqual(healthBody);

    const pricing = await request(app).post("/mcp").send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "oracle_pricing", arguments: {} },
    });
    expect(pricing.status).toBe(200);
    const pricingBody = JSON.parse(pricing.body.result.content[0].text) as {
      paid: { name: string; priceUsd: number }[];
    };
    expect(pricingBody.paid.find((t) => t.name === "oracle_ask")?.priceUsd).toBe(0.1);
    expect(pricing.body.result.structuredContent).toEqual(pricingBody);

    const nope = await request(app).post("/mcp").send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "nope", arguments: {} },
    });
    expect(nope.status).toBe(200);
    expect(nope.body.error).toBeUndefined();
    expect(nope.body.result.isError).toBe(true);
    expect(Array.isArray(nope.body.result.content)).toBe(true);
    expect(nope.body.result.content[0].text).toContain("UNKNOWN_TOOL:nope");
  });

  it("MCP unpaid tool omits structuredContent and returns _meta, content, and PAYMENT-REQUIRED header", async () => {
    const ping = await request(app).post("/mcp").send({
      jsonrpc: "2.0",
      id: 0,
      method: "ping",
      params: {},
    });
    expect(ping.status).toBe(200);
    expect(ping.body).toEqual({ jsonrpc: "2.0", id: 0, result: {} });

    const res = await request(app)
      .post("/mcp")
      .send({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "oracle_ask", arguments: { question: "mcp 402?" } },
      });
    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBe(true);
    expect(res.body.result.structuredContent).toBeUndefined();
    expect(res.body.result._meta?.["x402/payment-required"]?.x402Version).toBe(2);
    expect(JSON.parse(res.body.result.content[0].text).x402Version).toBe(2);
    assertSingleValidPaymentRequired(res.headers["payment-required"]);
  });

  it("MCP initialize returns single mcp-session-id and tools/call accepts PAYMENT-SIGNATURE header", async () => {
    const init = await request(app).post("/mcp").send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26", clientInfo: { name: "test", version: "1" }, capabilities: {} },
    });
    expect(init.status).toBe(200);
    expect(init.headers["mcp-session-id"]).toMatch(/^session-/);
    expect(init.headers["mcp-session-id"]).not.toContain(",");

    const mint = await request(app).post("/v1/demo/mint-payment").send({ tool: "oracle_ask" });
    expect(mint.status).toBe(200);
    const paid = await request(app)
      .post("/mcp")
      .set("PAYMENT-SIGNATURE", mint.body.payment_signature_header)
      .send({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "oracle_ask", arguments: { question: "header payment in MCP?" } },
      });
    expect(paid.status).toBe(200);
    expect(paid.body.result.isError).toBeUndefined();
    expect(paid.body.result.structuredContent.verdict).toBeTruthy();

    const invalid = await request(app)
      .post("/mcp")
      .set("PAYMENT-SIGNATURE", "not-valid-base64!!!")
      .send({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "oracle_ask", arguments: { question: "bad header?" } },
      });
    expect(invalid.status).toBe(200);
    expect(invalid.body.result.isError).toBe(true);
    expect(invalid.body.result.structuredContent).toBeUndefined();
    expect(invalid.body.result._meta?.["x402/payment-required"]?.error).toBe("INVALID_PAYMENT_SIGNATURE");
    expect(JSON.parse(invalid.body.result.content[0].text).error).toBe("INVALID_PAYMENT_SIGNATURE");
    assertSingleValidPaymentRequired(invalid.headers["payment-required"]);
  });

  it("GET /mcp serves JSON card and raw POST or ?probe=402 returns 402", async () => {
    const postProbe = await request(app).post("/mcp").send({});
    expect(postProbe.status).toBe(402);
    assertSingleValidPaymentRequired(postProbe.headers["payment-required"]);
    expect(postProbe.body.x402Version).toBe(2);
    expect(postProbe.body.resource.url).toBe(`${env.publicBaseUrl}/mcp`);

    const getCard = await request(app).get("/mcp");
    expect(getCard.status).toBe(200);
    expect(getCard.body.transport).toBe("streamable-http");
    expect(getCard.body.usage).not.toContain("not Server-Sent Events");

    const getCatalog = await request(app).get("/mcp?info=true");
    expect(getCatalog.status).toBe(200);
    expect(getCatalog.body.transport).toBe("streamable-http");

    const getProbe = await request(app).get("/mcp?probe=402");
    expect(getProbe.status).toBe(402);
    assertSingleValidPaymentRequired(getProbe.headers["payment-required"]);
    expect(getProbe.body.catalog).toBeDefined();
  });

  it("tools/call unpaid 402 uses canonical HTTPS /mcp resource (not mcp://)", async () => {
    const res = await request(app)
      .post("/mcp")
      .set("accept", "application/json, text/event-stream")
      .send({
        jsonrpc: "2.0",
        id: 99,
        method: "tools/call",
        params: { name: "oracle_ask", arguments: { question: "unpaid probe" } },
      });
    expect(res.status).toBe(200);
    expect(res.body.result.isError).toBe(true);
    const header = res.headers["payment-required"];
    expect(header).toBeTruthy();
    const decoded = Buffer.from(header as string, "base64").toString("utf8");
    const parsed = JSON.parse(decoded);
    // The streamable-http endpoint is reached over HTTPS, so the resource must
    // be a canonical HTTPS URL — an mcp:// scheme is not fetchable/verifiable.
    expect(parsed.resource.url).toBe("https://oracle.kwizzlesurp.com/mcp");
    expect(parsed.resource.url).toMatch(/^https:\/\//);
  });

  it("landing has JSON-LD and thesis", async () => {
    const res = await request(app).get("/");
    expect(res.status).toBe(200);
    expect(res.text).toContain("application/ld+json");
    expect(res.text).toContain("402 is the answer");
    expect(res.text).toContain("/v1/demo/mint-payment");
  });

  it("serves OpenAPI document with contact email, security: [], and FundingResponse schema (R1, R2, R3)", async () => {
    const res = await request(app).get("/openapi.json");
    expect(res.status).toBe(200);
    expect(res.body.info.contact.email).toBe("kwizzlesurp10@gmail.com");
    expect(res.body.paths["/api/health"].get.security).toEqual([]);
    expect(res.body.paths["/api/pricing"].get.security).toEqual([]);
    expect(res.body.paths["/.well-known/funding.json"].get.security).toEqual([]);
    expect(res.body.components.schemas.FundingResponse).toBeDefined();
    expect(
      res.body.paths["/.well-known/funding.json"].get.responses["200"].content["application/json"].schema.$ref,
    ).toBe("#/components/schemas/FundingResponse");
  });

  it("serves /.well-known/funding.json matching FundingResponse schema without auth", async () => {
    const res = await request(app).get("/.well-known/funding.json");
    expect(res.status).toBe(200);
    expect(res.body.schema_version).toBe("1.0");
    expect(res.body.payTo).toBe(env.payTo);
    expect(res.body.machineCashier.protocol).toBe("x402");
    expect(res.body.discovery.openapi).toBeTruthy();
  });

  it("GET /a2a and GET /v1/demo/mint-payment return 405 with Allow", async () => {
    const a2a = await request(app).get("/a2a");
    expect(a2a.status).toBe(405);
    expect(a2a.headers.allow).toBe("POST, OPTIONS");
    const mint = await request(app).get("/v1/demo/mint-payment");
    expect(mint.status).toBe(405);
    expect(mint.headers.allow).toBe("POST, OPTIONS");
  });

  it("GET /mcp with pure SSE Accept returns 405 Method Not Allowed, while Accept: application/json, text/event-stream returns JSON", async () => {
    const res = await request(app).get("/mcp").set("Accept", "text/event-stream");
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe("POST, OPTIONS");

    const dual = await request(app).get("/mcp").set("Accept", "application/json, text/event-stream");
    expect(dual.status).toBe(200);
    expect(dual.headers["content-type"]).toContain("application/json");
    expect(dual.body.transport).toBe("streamable-http");
  });

  it("real @modelcontextprotocol/sdk StreamableHTTPClientTransport succeeds on free tools and receives x402 challenge on paid tools without -32602 outputSchema errors", async () => {
    const server = await new Promise<import("node:http").Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    try {
      const addr = server.address() as import("node:net").AddressInfo;
      const client = new Client({ name: "sdk-probe-test", version: "1.0.0" });
      const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${addr.port}/mcp`));
      await client.connect(transport);

      const { tools } = await client.listTools();
      expect(tools.length).toBeGreaterThanOrEqual(7);

      const health = await client.callTool({ name: "oracle_health", arguments: {} });
      expect(health.isError).toBeFalsy();
      expect((health.structuredContent as { ok?: boolean })?.ok).toBe(true);

      const pricing = await client.callTool({ name: "oracle_pricing", arguments: {} });
      expect(pricing.isError).toBeFalsy();
      expect(Array.isArray((pricing.structuredContent as { paid?: unknown[] })?.paid)).toBe(true);

      for (const name of [
        "oracle_ask",
        "oracle_diagnose_402",
        "oracle_review_mcp",
        "oracle_bazaar_rewrite",
        "complete_oracle_task",
      ]) {
        const res = await client.callTool({ name, arguments: {} });
        expect(res.isError).toBe(true);
        const challenge = (res._meta as Record<string, { x402Version?: number }> | undefined)?.[
          "x402/payment-required"
        ];
        expect(challenge?.x402Version).toBe(2);
      }

      await client.close();
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("malformed PAYMENT-SIGNATURE returns 402 INVALID_PAYMENT_SIGNATURE", async () => {
    const res = await request(app)
      .post("/api/consult/oracle_ask")
      .set("PAYMENT-SIGNATURE", "not-valid-base64!!!")
      .send({ question: "test" });
    expect(res.status).toBe(402);
    expect(res.body.error).toBe("INVALID_PAYMENT_SIGNATURE");
    assertSingleValidPaymentRequired(res.headers["payment-required"]);
  });

  it("https public host refuses demo mint", async () => {
    const liveEnv = loadEnv({
      X402_PAY_TO: "0x0d25A44f74868eCE53B305C97139CF4B62963410",
      X402_NETWORK: "eip155:8453",
      DEMO_MODE: "true",
      PUBLIC_BASE_URL: "https://x402orcle.vercel.app",
      MAX_PRICE_USD: "25",
    });
    const liveApp = createOracleApp(liveEnv);
    const mint = await request(liveApp).post("/v1/demo/mint-payment").send({ tool: "oracle_ask" });
    expect(mint.status).toBe(403);
    const health = await request(liveApp).get("/health");
    expect(health.body.demoMode).toBe(false);
    const landing = await request(liveApp).get("/");
    expect(landing.text).not.toContain("/v1/demo/mint-payment");
    expect(landing.text).toContain("PAYMENT-SIGNATURE");
  });
});
