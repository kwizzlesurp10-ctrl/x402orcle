import { describe, expect, it } from "vitest";
import {
  loadEnv,
  fallbackConsult,
  PAID_TOOLS,
  TOOLS,
  requireTool,
  validateConsultInput,
  preflightConsult,
  mcpToolDefinitions,
  buildPaymentRequired,
  clampPrice,
  canonicalUrl,
  CANONICAL_ORIGIN,
  isCanonicalHost,
  CANONICAL_REDIRECT_PATHS,
  formatCitationsForHuman,
  attachStructuredCitations,
  citationsFromModel,
} from "../src/index.js";

const env = loadEnv({
  X402_PAY_TO: "0x0d25A44f74868eCE53B305C97139CF4B62963410",
  X402_NETWORK: "eip155:8453",
  DEMO_MODE: "true",
  PUBLIC_BASE_URL: "https://x402orcle.vercel.app",
  MAX_PRICE_USD: "25",
});

const PAID = [
  "oracle_ask",
  "oracle_diagnose_402",
  "oracle_review_mcp",
  "oracle_bazaar_rewrite",
  "complete_oracle_task",
];

describe("output schema parity: full wisdom envelope on every paid tool", () => {
  it("declares receipt as required on all five paid tools", () => {
    for (const name of PAID) {
      const tool = requireTool(name);
      const receipt = tool.outputSchema.properties.receipt;
      expect(receipt, name).toBeDefined();
      expect(receipt!.type).toBe("object");
      expect(tool.outputSchema.required).toEqual(
        expect.arrayContaining(["verdict", "wisdom", "implementation_prompt", "risk", "receipt"]),
      );
      // oracle_bazaar_rewrite also carries `agent`
      if (name === "oracle_bazaar_rewrite") {
        expect(tool.outputSchema.required).toContain("agent");
        expect(tool.outputSchema.properties.agent?.type).toBe("object");
      }
    }
  });

  it("declares citations as array of strings on bazaar_rewrite and populates it in the fallback", () => {
    const tool = requireTool("oracle_bazaar_rewrite");
    expect(tool.outputSchema.properties.citations?.type).toBe("array");
    expect(tool.outputSchema.properties.citations?.items?.type).toBe("string");
    const envl = fallbackConsult({
      tool: requireTool("oracle_bazaar_rewrite"),
      env,
      input: { buyer_phrases: ["x402 mcp oracle"] },
    });
    expect(Array.isArray(envl.citations)).toBe(true);
    expect(envl.citations.length).toBeGreaterThan(0);
  });

  it("citations are structured objects with source+url and match the per-tool map", async () => {
    const { citationsFor, TOOL_CITATIONS } = await import("../src/consult.js");
    expect(Object.keys(TOOL_CITATIONS).sort()).toEqual(
      ["oracle_ask", "oracle_diagnose_402", "oracle_review_mcp", "oracle_bazaar_rewrite", "complete_oracle_task"].sort(),
    );
    for (const name of Object.keys(TOOL_CITATIONS)) {
      const list = citationsFor(name);
      expect(list.length).toBeGreaterThan(0);
      for (const c of list) {
        expect(typeof c.source).toBe("string");
        expect(c.source.length).toBeGreaterThan(0);
        expect(c.url).toMatch(/^https:\/\//);
      }
      expect(new Set(list.map((c) => c.source)).size).toBe(list.length);
    }
    expect(citationsFor("oracle_ask").map((c) => c.source)).toEqual(["mcp", "bazaar", "next", "bazaarMcp"]);
    expect(citationsFor("oracle_diagnose_402").map((c) => c.source)).toEqual(["validate", "bazaar"]);
  });

  it("human deterministically renders the exact structured citations (fallback path)", async () => {
    const tool = requireTool("oracle_ask");
    const envl = fallbackConsult({ tool, env, input: { question: "ranking question?" } });
    const block = formatCitationsForHuman(envl.citations);
    expect(envl.human.endsWith(block)).toBe(true);
    // Every resolved citation appears in human, in order, with no duplicates.
    for (const c of envl.citations) {
      expect(envl.human).toContain(c.source);
      expect(envl.human).toContain(c.url);
    }
    // Count of numbered references equals citation count, no duplicates.
    const refs = envl.human.match(/^\d+\. /gm) ?? [];
    expect(refs.length).toBe(envl.citations.length);
    expect(new Set(envl.citations.map((c) => c.source)).size).toBe(envl.citations.length);
    // Core answer preserved at the top.
    expect(envl.human).toContain(envl.verdict);
  });

  it("human reflects model-provided citations, not stale prose, and strips duplicates", async () => {
    // Simulate the LLM path with model-supplied citations; fall back when invalid.
    const good = [
      { source: "mcp", url: "https://example.com/a" },
      { source: "bazaar", url: "https://example.com/b" },
    ];
    const norm = citationsFromModel(good);
    expect(norm).toEqual(good);
    const assembled = attachStructuredCitations("Answer text.\n\nSources:\n- https://stale.example/old\n- https://stale.example/old2", norm!);
    expect(assembled).toContain("https://example.com/a");
    expect(assembled).toContain("https://example.com/b");
    expect(assembled).not.toContain("stale.example");
    expect(assembled.match(/https:\/\/example\.com\/a/g)?.length).toBe(1);
    expect(assembled.endsWith(formatCitationsForHuman(norm!))).toBe(true);

    // Invalid model output (strings, missing url, bad scheme, duplicates) -> null -> map.
    expect(citationsFromModel(["https://example.com/x"] as unknown as never)).toBeNull();
    expect(citationsFromModel([{ source: "x" }] as never)).toBeNull();
    expect(citationsFromModel([{ source: "x", url: "javascript:alert(1)" }] as never)).toBeNull();
    expect(citationsFromModel([{ source: "x", url: "https://a" }, { source: "x", url: "https://b" }] as never)).toEqual([{ source: "x", url: "https://a" }]);
    expect(citationsFromModel([])).toBeNull();
  });

  it("attachStructuredCitations does not double-append and preserves the core narrative", () => {
    const cits = [{ source: "next", url: "https://example.com/n" }];
    const once = attachStructuredCitations("Risk text.", cits);
    expect(once).toBe(`Risk text.\n\n${formatCitationsForHuman(cits)}`);
    const twice = attachStructuredCitations(once, cits);
    expect(twice).toBe(once);
    // Narrative without citations still ends with the block.
    expect(once).toContain("References (1):");
  });

  it("every paid fallback envelope human ends with its citations block", async () => {
    for (const name of PAID) {
      const tool = requireTool(name);
      const input = name === "oracle_bazaar_rewrite"
        ? { buyer_phrases: ["x402 mcp oracle"] }
        : name === "oracle_diagnose_402"
          ? { challenge_b64_or_json: "eyJ4ND...6Mn0=" }
          : name === "oracle_review_mcp"
            ? { deployment_path: "/apps/mcp" }
            : name === "complete_oracle_task"
              ? { goal: "ship first paid SKU" }
              : { question: "ranking question?" };
      const envl = fallbackConsult({ tool, env, input });
      expect(envl.human.endsWith(formatCitationsForHuman(envl.citations)), name).toBe(true);
    }
  });

  it("every paid fallback envelope has all six envelope fields", async () => {
    const { fallbackConsult } = await import("../src/index.js");
    for (const name of PAID) {
      const tool = requireTool(name);
      const input = name === "oracle_bazaar_rewrite"
        ? { buyer_phrases: ["x402 mcp oracle"] }
        : name === "oracle_diagnose_402"
          ? { challenge_b64_or_json: "eyJ4NDAyVmVyc2lvbiI6Mn0=" }
          : name === "oracle_review_mcp"
            ? { deployment_path: "/apps/mcp" }
            : name === "complete_oracle_task"
              ? { goal: "ship first paid SKU" }
              : { question: "ranking question?" };
      const envl = fallbackConsult({ tool, env, input });
      for (const key of ["verdict", "wisdom", "implementation_prompt", "risk", "citations", "receipt"] as const) {
        expect(envl, `${name}.${key}`).toHaveProperty(key);
      }
      expect(Array.isArray(envl.citations)).toBe(true);
    }
  });
});

describe("input validation: empty charge is impossible", () => {
  it("rejects {} on oracle_bazaar_rewrite with INVALID_REQUEST", () => {
    const tool = requireTool("oracle_bazaar_rewrite");
    const res = validateConsultInput(tool, {});
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("INVALID_REQUEST");
      expect(res.issues.length).toBeGreaterThan(0);
    }
  });

  it("rejects empty buyer_phrases and empty current_description", () => {
    const tool = requireTool("oracle_bazaar_rewrite");
    expect(validateConsultInput(tool, { buyer_phrases: [] }).ok).toBe(false);
    expect(validateConsultInput(tool, { current_description: "" }).ok).toBe(false);
    expect(validateConsultInput(tool, { buyer_phrases: ["   "] }).ok).toBe(false);
  });

  it("accepts current_description or buyer_phrases (1-5)", () => {
    const tool = requireTool("oracle_bazaar_rewrite");
    expect(validateConsultInput(tool, { current_description: "API for data" }).ok).toBe(true);
    expect(validateConsultInput(tool, { buyer_phrases: ["a", "b"] }).ok).toBe(true);
    expect(validateConsultInput(tool, { buyer_phrases: Array.from({ length: 6 }, (_, i) => `q${i}`) }).ok).toBe(false);
  });

  it("requires exactly one of mcp_url / deployment_path on oracle_review_mcp", () => {
    const tool = requireTool("oracle_review_mcp");
    expect(validateConsultInput(tool, {}).ok).toBe(false);
    expect(validateConsultInput(tool, { mcp_url: "https://example.com/mcp" }).ok).toBe(true);
    expect(validateConsultInput(tool, { deployment_path: "/apps/mcp" }).ok).toBe(true);
    expect(validateConsultInput(tool, { mcp_url: "https://example.com/mcp", deployment_path: "/x" }).ok).toBe(false);
    expect(validateConsultInput(tool, { mcp_url: "not a url" }).ok).toBe(false);
  });

  it("requires a non-empty goal on complete_oracle_task and question on oracle_ask", () => {
    expect(validateConsultInput(requireTool("complete_oracle_task"), {}).ok).toBe(false);
    expect(validateConsultInput(requireTool("complete_oracle_task"), { goal: " " }).ok).toBe(false);
    expect(validateConsultInput(requireTool("oracle_ask"), {}).ok).toBe(false);
    expect(validateConsultInput(requireTool("oracle_ask"), { question: "x" }).ok).toBe(true);
  });

  it("preflightConsult validates without payment or side effects", () => {
    const bad = preflightConsult("oracle_bazaar_rewrite", {});
    expect(bad.ok).toBe(false);
    const good = preflightConsult("oracle_bazaar_rewrite", { buyer_phrases: ["x402"] });
    expect(good.ok).toBe(true);
    expect(good.valid).toBe(true);
  });
});

describe("MCP tool metadata: TDQS fields and 402 retry contract", () => {
  it("exposes sideEffects, latency, and rate limit for every tool", () => {
    for (const def of mcpToolDefinitions()) {
      expect(def.sideEffects, def.name).toBeTruthy();
      expect(def.expectedLatencyMs[0]).toBeLessThanOrEqual(def.expectedLatencyMs[1]);
      expect(def.rateLimitPerMinute).toBeGreaterThan(0);
    }
  });

  it("all five descriptions document the 402 + _meta['x402/payment'] retry", () => {
    for (const name of PAID) {
      const desc = requireTool(name).description;
      expect(desc, name).toContain("isError: true");
      expect(desc, name).toContain("_meta['x402/payment']");
    }
  });

  it("oracle_ask/diagnose/complete descriptions carry the retry literal (acceptance criterion)", () => {
    for (const name of ["oracle_ask", "oracle_diagnose_402", "complete_oracle_task"]) {
      expect(requireTool(name).description).toContain("_meta['x402/payment']");
    }
  });

  it("oracle_review_mcp documents its one live fetch and the local-only alternative", () => {
    const desc = requireTool("oracle_review_mcp").description;
    expect(desc).toMatch(/ONE live outbound GET/);
    expect(desc).toMatch(/deployment_path/);
    expect(desc).toMatch(/without any network fetch/);
  });

  it("oracle_bazaar_rewrite documents 1-5 buyer_phrases and the {} rejection", () => {
    const desc = requireTool("oracle_bazaar_rewrite").description;
    expect(desc).toContain("buyer_phrases (1-5 items");
    expect(desc).toContain("{} is rejected with 400");
  });

  it("complete_oracle_task description is not comma-chained and mentions the price once", () => {
    const desc = requireTool("complete_oracle_task").description;
    expect(desc).toContain("Produce an end-to-end delivery plan");
    const priceOccurrences = desc.match(/\$10\.00 USDC/g) ?? [];
    expect(priceOccurrences).toHaveLength(1);
    // price appears exactly once and the opening clause is a clean imperative
    expect(desc.indexOf("$10.00 USDC")).toBe(desc.lastIndexOf("$10.00 USDC"));
    expect(desc.startsWith("Produce an end-to-end delivery plan")).toBe(true);
  });

  it("oracle_bazaar_rewrite input schema requires one of the two fields via anyOf", () => {
    const schema = requireTool("oracle_bazaar_rewrite").inputSchema;
    expect(schema.anyOf).toBeDefined();
    expect(schema.anyOf!.length).toBeGreaterThanOrEqual(2);
    expect(schema.required).toBeUndefined();
  });
});

describe("canonical origin consolidation", () => {
  it("CANONICAL_ORIGIN is the single canonical base", () => {
    expect(CANONICAL_ORIGIN).toBe("https://oracle.kwizzlesurp.com");
  });

  it("canonicalUrl builds canonical paths", () => {
    expect(canonicalUrl("/api/consult/oracle_ask")).toBe(
      "https://oracle.kwizzlesurp.com/api/consult/oracle_ask",
    );
    expect(canonicalUrl("mcp")).toBe("https://oracle.kwizzlesurp.com/mcp");
  });

  it("isCanonicalHost accepts canonical + local dev, rejects vercel", () => {
    expect(isCanonicalHost("oracle.kwizzlesurp.com")).toBe(true);
    expect(isCanonicalHost("ORACLE.KWIZZLESURP.COM")).toBe(true);
    expect(isCanonicalHost("x402orcle.vercel.app")).toBe(false);
    expect(isCanonicalHost("localhost:3000")).toBe(true);
    expect(isCanonicalHost(null)).toBe(false);
  });

  it("redirect path list covers api/consult, mcp, .well-known, openapi, llms, agents, server.json", () => {
    const samples = [
      "/api/consult/oracle_ask",
      "/api/health",
      "/api/pricing",
      "/mcp",
      "/.well-known/x402",
      "/.well-known/mcp.json",
      "/openapi.json",
      "/llms.txt",
      "/llms-full.txt",
      "/agents.txt",
      "/server.json",
    ];
    for (const p of samples) {
      expect(CANONICAL_REDIRECT_PATHS.some((re) => re.test(p)), p).toBe(true);
    }
    // arbitrary page is not redirected
    expect(CANONICAL_REDIRECT_PATHS.some((re) => re.test("/about"))).toBe(false);
  });

  it("402 challenge resource.url is canonical for paid tools (default, env base is vercel)", () => {
    for (const name of PAID) {
      const tool = requireTool(name);
      const pr = buildPaymentRequired({ env, tool, priceUsd: clampPrice(tool, undefined, 25) });
      expect(pr.resource.url, name).toBe(`https://oracle.kwizzlesurp.com${tool.httpPath}`);
    }
  });

  it("treats any loopback port as local dev, not canonical-but-redirectable", () => {
    expect(isCanonicalHost("127.0.0.1:3111")).toBe(true);
    expect(isCanonicalHost("localhost:3111")).toBe(true);
    expect(isCanonicalHost("0.0.0.0:8080")).toBe(true);
    expect(isCanonicalHost("oracle.kwizzlesurp.com:3111")).toBe(false);
  });

  it("isCanonicalHost ignores default ports but not non-default ones", () => {
    expect(isCanonicalHost("ORACLE.KWIZZLESURP.COM")).toBe(true);
    expect(isCanonicalHost("oracle.kwizzlesurp.com:443")).toBe(true);
    expect(isCanonicalHost("oracle.kwizzlesurp.com:8443")).toBe(false);
    expect(isCanonicalHost("x402orcle.vercel.app")).toBe(false);
    expect(isCanonicalHost("localhost:3000")).toBe(true);
  });

  it("whitespace-only inputs are rejected; whitespace-padded valid input is accepted", () => {
    const rewrite = requireTool("oracle_bazaar_rewrite");
    expect(validateConsultInput(rewrite, { buyer_phrases: ["   "] }).ok).toBe(false);
    expect(validateConsultInput(rewrite, { current_description: "\t\n" }).ok).toBe(false);
    expect(validateConsultInput(rewrite, { buyer_phrases: ["ok", "  ", "fine"] }).ok).toBe(false);
    expect(validateConsultInput(rewrite, { buyer_phrases: ["  ok  ", "fine"] }).ok).toBe(true);
    expect(validateConsultInput(requireTool("complete_oracle_task"), { goal: "   " }).ok).toBe(false);
    expect(validateConsultInput(requireTool("oracle_ask"), { question: "  " }).ok).toBe(false);
    expect(validateConsultInput(requireTool("oracle_ask"), { question: "  what?  " }).ok).toBe(true);
  });
});