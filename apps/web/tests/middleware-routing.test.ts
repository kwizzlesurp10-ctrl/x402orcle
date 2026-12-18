import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../middleware";

const LOCAL = "http://127.0.0.1:3000";
const VERCEL = "https://x402orcle.vercel.app";

function req(url: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, { headers: { host: new URL(url).host, ...headers } });
}

describe("middleware: canonical routing and no route shadowing", () => {
  it("does not shadow valid /api/preflight/:tool handlers (passes through)", async () => {
    const res = middleware(req(`${LOCAL}/api/preflight/oracle_ask`));
    expect(res.headers.get("location")).toBeNull();
    // Pass-through responses are not the middleware's JSON 404 envelope.
    const text = await res.text();
    expect(text).not.toContain("No API route at");
  });

  it("does not shadow valid /api/consult/:tool handlers (GET and POST)", async () => {
    const getRes = middleware(req(`${LOCAL}/api/consult/oracle_ask`));
    expect(getRes.headers.get("location")).toBeNull();
    expect(getRes.status).not.toBe(402);
    expect(await getRes.text()).not.toContain("No API route at");

    const postReq = new NextRequest(`${LOCAL}/api/consult/oracle_ask`, {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "content-type": "application/json" },
    });
    const postRes = middleware(postReq);
    expect(postRes.headers.get("location")).toBeNull();
    expect(postRes.status).not.toBe(402);
  });

  it("passes through static free API routes (/api/health, /api/pricing) on canonical host", () => {
    for (const p of ["/api/health", "/api/pricing"]) {
      const res = middleware(req(`https://oracle.kwizzlesurp.com${p}`));
      expect(res.headers.get("location"), p).toBeNull();
      expect(res.status, p).not.toBe(402);
    }
  });

  it("never 308-redirects domain verification proofs on x402orcle.vercel.app", () => {
    for (const p of ["/.well-known/x402-trust.txt", "/.well-known/402index-verify.txt"]) {
      const res = middleware(req(`${VERCEL}${p}`, { "x-forwarded-host": "x402orcle.vercel.app" }));
      expect(res.headers.get("location"), p).toBeNull();
      expect(res.status, p).not.toBe(308);
    }
  });

  it("serves the /api/consult discovery index for the bare path", async () => {
    const res = middleware(req(`${LOCAL}/api/consult`));
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.code).toBe("CONSULT_TOOL_REQUIRED");
    expect(Array.isArray(body.tools)).toBe(true);
  });

  it("308-redirects non-canonical hosts on API/discovery paths", async () => {
    const res = middleware(req(`${VERCEL}/api/consult/oracle_ask`, { "x-forwarded-host": "x402orcle.vercel.app" }));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://oracle.kwizzlesurp.com/api/consult/oracle_ask");
  });

  it("308 target never includes a port", async () => {
    const res = middleware(req(`${VERCEL}/api/health`, { "x-forwarded-host": "x402orcle.vercel.app:9999" }));
    expect(res.status).toBe(308);
    const loc = res.headers.get("location")!;
    expect(loc).toBe("https://oracle.kwizzlesurp.com/api/health");
    expect(loc).not.toContain(":9999");
  });

  it("passes through local loopback hosts without redirecting", async () => {
    for (const port of [3000, 3111, 4021]) {
      const res = middleware(req(`http://127.0.0.1:${port}/api/consult/oracle_ask`));
      expect(res.headers.get("location"), `port ${port}`).toBeNull();
    }
  });

  it("does not redirect the canonical host", async () => {
    const res = middleware(req(`https://oracle.kwizzlesurp.com/api/consult/oracle_ask`));
    expect(res.headers.get("location")).toBeNull();
  });

  it("still 308s on .well-known and llms surfaces from non-canonical hosts", async () => {
    for (const p of ["/.well-known/x402", "/openapi.json", "/llms.txt", "/agents.txt", "/server.json"]) {
      const res = middleware(req(`${VERCEL}${p}`, { "x-forwarded-host": "x402orcle.vercel.app" }));
      expect(res.status, p).toBe(308);
      expect(res.headers.get("location"), p).toBe(`https://oracle.kwizzlesurp.com${p}`);
    }
  });
});