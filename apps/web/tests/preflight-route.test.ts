import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as preflightPOST } from "../app/api/preflight/[tool]/route";

const LOCAL = "http://127.0.0.1:3000";

function post(tool: string, body: unknown, url = `${LOCAL}/api/preflight/${tool}`) {
  return preflightPOST(
    new NextRequest(url, {
      method: "POST",
      headers: { "content-type": "application/json", host: "127.0.0.1:3000" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ tool }) },
  );
}

describe("preflight endpoint: free validation, no charge", () => {
  it("returns 200 and payable:true for valid paid input without reading payment", async () => {
    const res = await post("oracle_ask", { question: "why?" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.valid).toBe(true);
    expect(body.tier).toBe("paid");
    expect(body.payable).toBe(true);
    expect(body.paymentHint).toMatch(/No payment header/);
  });

  it("returns 400 for {} on oracle_bazaar_rewrite (empty charge guard)", async () => {
    const res = await post("oracle_bazaar_rewrite", {});
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(false);
    expect(body.code).toBe("INVALID_REQUEST");
    expect(body.payable).toBe(false);
  });

  it("returns 400 for whitespace-only buyer_phrases", async () => {
    const res = await post("oracle_bazaar_rewrite", { buyer_phrases: ["   "] });
    expect(res.status).toBe(400);
  });

  it("returns 200 for buyer_phrases within 1-5", async () => {
    const res = await post("oracle_bazaar_rewrite", { buyer_phrases: ["a", "b"] });
    expect(res.status).toBe(200);
  });

  it("returns 400 for both mcp_url and deployment_path on oracle_review_mcp", async () => {
    const res = await post("oracle_review_mcp", {
      mcp_url: "https://example.com/mcp",
      deployment_path: "/tmp/x",
    });
    expect(res.status).toBe(400);
  });

  it("returns 404 for an unknown tool (not 400)", async () => {
    const res = await post("nope_tool", {});
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("UNKNOWN_TOOL");
  });

  it("GET with no input returns 400 with the missing required field, never 402", async () => {
    const { GET } = await import("../app/api/preflight/[tool]/route");
    const res = await GET(
      new NextRequest(`${LOCAL}/api/preflight/oracle_ask`, { headers: { host: "127.0.0.1:3000" } }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.valid).toBe(false);
    expect(body.code).toBe("INVALID_REQUEST");
  });

  it("GET accepts the input as URL-encoded JSON in an input query param", async () => {
    const { GET } = await import("../app/api/preflight/[tool]/route");
    const res = await GET(
      new NextRequest(`${LOCAL}/api/preflight/oracle_ask?input=${encodeURIComponent(JSON.stringify({ question: "hi" }))}`, {
        headers: { host: "127.0.0.1:3000" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.valid).toBe(true);
    expect(body.ok).toBe(true);
  });

  it("returns 400 for malformed JSON body", async () => {
    const res = await preflightPOST(
      new NextRequest(`${LOCAL}/api/preflight/oracle_ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
      { params: Promise.resolve({ tool: "oracle_ask" }) },
    );
    expect(res.status).toBe(400);
  });

  it("GET validates from query params", async () => {
    const { GET } = await import("../app/api/preflight/[tool]/route");
    const res = await GET(
      new NextRequest(`${LOCAL}/api/preflight/oracle_ask?question=hi`, {
        headers: { host: "127.0.0.1:3000" },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.valid).toBe(true);
  });


  it("preflight is free: no PAYMENT-REQUIRED header and no 402", async () => {
    const res = await post("oracle_ask", { question: "still free?" });
    expect(res.status).toBe(200);
    expect(res.headers.get("payment-required")).toBeNull();
    expect((await res.json()).payable).toBe(true);
  });
});