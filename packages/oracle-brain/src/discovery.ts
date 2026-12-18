import { FREE_TOOLS, PAID_TOOLS, SERVICE, TOOLS, clampPrice, jsonSchemaFromExample } from "./catalog.js";
import { toolInputSchema } from "./validate-input.js";
import { BASE_USDC, usdToAtomic, usdcForNetwork, type OracleEnv } from "./env.js";
import { toChecksumAddress } from "./eip55.js";
import { ORACLE_CONNECT_HOWTO } from "./persona.js";
import { paidCatalogRequired } from "./challenge.js";
import { CANONICAL_ORIGIN } from "./validate-input.js";

/** Checksummed payTo for human-facing manifests; settlement values stay `env.payTo`. */
export function displayPayTo(env: OracleEnv): string {
  return toChecksumAddress(env.payTo);
}

export function consultApiIndex() {
  return {
    code: "CONSULT_TOOL_REQUIRED",
    message: "Specify a consult tool name: GET or POST /api/consult/{tool}",
    tools: TOOLS.map((t) => ({
      name: t.name,
      tier: t.tier,
      path: t.httpPath,
      method: t.httpMethod,
    })),
    free: FREE_TOOLS.map((t) => t.name),
    paid: PAID_TOOLS.map((t) => t.name),
    openapi: "/openapi.json",
  };
}

export function apiRouteNotFound(path: string) {
  return {
    code: "NOT_FOUND",
    message: `No API route at ${path}`,
    discovery: "/openapi.json",
    health: "/api/health",
    pricing: "/api/pricing",
    consult: "/api/consult/{tool}",
  };
}

const canonical = (env: OracleEnv): string => CANONICAL_ORIGIN;

export function funding(env: OracleEnv) {
  const payToDisplay = displayPayTo(env);
  return {
    schema_version: "1.0",
    network: env.network,
    chainId: env.network.includes("84532") ? 84532 : 8453,
    asset: usdcForNetwork(env.network),
    assetSymbol: "USDC",
    payTo: payToDisplay,
    payToRaw: env.payTo,
    explorer: `https://basescan.org/address/${env.payTo}`,
    machineCashier: {
      protocol: "x402",
      challengeHeader: "PAYMENT-REQUIRED",
      paymentHeader: "PAYMENT-SIGNATURE",
      catalog: `${canonical(env)}/.well-known/x402`,
    },
    discovery: {
      agentCard: `${canonical(env)}/.well-known/agent-card.json`,
      agentsJson: `${canonical(env)}/.well-known/agents.json`,
      x402: `${canonical(env)}/.well-known/x402`,
      mcp: `${canonical(env)}/.well-known/mcp.json`,
      llmsTxt: `${canonical(env)}/llms.txt`,
      llmsFullTxt: `${canonical(env)}/llms-full.txt`,
      agentsTxt: `${canonical(env)}/agents.txt`,
      openapi: `${canonical(env)}/openapi.json`,
    },
    legal:
      "Payment for delivered consult artifacts or a voluntary tip. Not a token, not equity, not a raise.",
  };
}

export function wellKnownX402(env: OracleEnv) {
  const paid = paidCatalogRequired(env);
  const base = CANONICAL_ORIGIN;
  return {
    // Manifest shape (v1) is separate from the x402 protocol version (v2).
    manifestVersion: 1,
    x402Version: 2,
    service: SERVICE.slug,
    name: SERVICE.name,
    base_url: base,
    canonical_origin: base,
    networks: [env.network],
    asset: usdcForNetwork(env.network),
    asset_symbol: "USDC",
    payTo: displayPayTo(env),
    facilitator: env.facilitatorUrl,
    payment_header: "PAYMENT-SIGNATURE",
    challenge_header: "PAYMENT-REQUIRED",
    receipt_header: "PAYMENT-RESPONSE",
    discovery: {
      agent_card: `${base}/.well-known/agent-card.json`,
      agents_json: `${base}/.well-known/agents.json`,
      mcp_manifest: `${base}/.well-known/mcp.json`,
      funding: `${base}/.well-known/funding.json`,
      openapi: `${base}/openapi.json`,
      llms_txt: `${base}/llms.txt`,
      llms_full_txt: `${base}/llms-full.txt`,
      agents_txt: `${base}/agents.txt`,
    },
    mcp: {
      manifest: `${base}/.well-known/mcp.json`,
      streamable_http: `${base}/mcp`,
    },
    docs: `${base}/llms.txt`,
    agent_card: `${base}/.well-known/agent-card.json`,
    resources: paid.map((p) => p.resource.url),
    resource_details: TOOLS.map((t) => ({
      url: `${base}${t.httpPath}`,
      mcp_url: `mcp://tool/${t.name}`,
      method: t.httpMethod,
      tier: t.tier,
      price: t.tier === "free" ? "free" : `$${clampPrice(t, undefined, env.maxPriceUsd)}`,
      price_usd: t.tier === "free" ? 0 : clampPrice(t, undefined, env.maxPriceUsd),
      atomic_amount: t.tier === "free" ? "0" : usdToAtomic(clampPrice(t, undefined, env.maxPriceUsd)),
      network: env.network,
      name: t.serviceName,
      what: t.description,
      tags: t.tags,
      inputSchema: t.inputSchema,
      outputSchema: t.outputSchema,
      annotations: t.annotations,
      params: t.inputExample,
    })),
    legal: funding(env).legal,
  };
}

export function mcpJson(env: OracleEnv, opts?: { baseUrl?: string }) {
  const base = (opts?.baseUrl ?? env.publicBaseUrl).replace(/\/$/, "");
  return {
    name: SERVICE.name,
    version: SERVICE.version,
    transport: "streamable-http",
    url: `${base}/mcp`,
    streamable_http_note:
      "JSON-RPC runs on HTTP POST. GET with Accept: application/json returns this catalog; pure SSE GET (Accept: text/event-stream without application/json) returns 405 Method Not Allowed per MCP Streamable HTTP.",
    authentication: {
      type: "x402",
      pay_to: displayPayTo(env),
      network: env.network,
    },
    tools: TOOLS.map((t) => ({
      name: t.name,
      description: t.description,
      paid: t.tier === "paid",
      priceUsd: t.tier === "paid" ? clampPrice(t, undefined, env.maxPriceUsd) : 0,
      inputSchema: t.inputSchema,
      outputSchema: t.outputSchema,
      annotations: t.annotations,
    })),
  };
}

/** Canonical a2a-x402 extension URI (spec v0.2 §2: implementations MUST use it). */
export const A2A_X402_EXTENSION_URI =
  "https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2";
/**
 * /a2a speaks A2A 0.3 wire shapes (kind-tagged objects, lowercase task states),
 * so the interface is declared as 0.3 rather than 1.0.
 */
export const A2A_INTERFACE_PROTOCOL_VERSION = "0.3";

export function agentCard(env: OracleEnv) {
  const f = funding(env);
  // The agent card is served from whatever origin hosts /a2a, so self-link to the
  // serving base; every cross-surface link inside it (catalog, funding, docs) is canonical.
  const base = env.publicBaseUrl.replace(/\/$/, "");
  const a2aUrl = `${base}/a2a`;
  const asset = usdcForNetwork(env.network);
  const catalogUrl = `${base}/.well-known/x402`;
  const payToDisplay = displayPayTo(env);
  return {
    protocolVersion: `${A2A_INTERFACE_PROTOCOL_VERSION}.0`,
    id: SERVICE.slug,
    name: SERVICE.name,
    version: SERVICE.version,
    description:
      `${SERVICE.thesis} Paid x402 oracle on Base: answers questions, diagnoses HTTP 402 challenges, ` +
      "reviews MCP servers, rewrites Bazaar listings and completes oracle tasks. " +
      `USDC on ${env.network}, payTo ${payToDisplay}. Free: /api/health, /api/pricing. Catalog: ${catalogUrl}.`,
    url: a2aUrl,
    preferredTransport: "JSONRPC",
    additionalInterfaces: [{ url: a2aUrl, transport: "JSONRPC" }],
    documentationUrl: `${base}/llms.txt`,
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json", "text/plain"],
    provider: {
      organization: "Keith S. · kwizzlesurp.com · Sevtech · Dragon&PandaDuo",
      url: "https://kwizzlesurp.com",
    },
    // Only real A2A endpoints belong here; MCP is linked below, not an A2A binding.
    supportedInterfaces: [
      {
        protocolBinding: "JSONRPC",
        protocolVersion: A2A_INTERFACE_PROTOCOL_VERSION,
        url: a2aUrl,
      },
    ],
    links: {
      a2a: a2aUrl,
      x402: `${CANONICAL_ORIGIN}/.well-known/x402`,
      agentCard: `${CANONICAL_ORIGIN}/.well-known/agent-card.json`,
      mcp: `${CANONICAL_ORIGIN}/mcp`,
      openapi: `${CANONICAL_ORIGIN}/openapi.json`,
      llms: `${CANONICAL_ORIGIN}/llms.txt`,
      pricing: `${CANONICAL_ORIGIN}/api/pricing`,
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: false,
      extensions: [
        {
          uri: A2A_X402_EXTENSION_URI,
          description: "x402 v2 exact scheme, USDC on Base, settled by the CDP facilitator",
          required: false,
          params: {
            x402Version: 2,
            scheme: "exact",
            network: env.network,
            asset,
            assetSymbol: "USDC",
            payTo: payToDisplay,
            facilitator: env.facilitatorUrl,
            catalog: catalogUrl,
            a2a: a2aUrl,
          },
        },
      ],
    },
    securitySchemes: {
      x402Payment: {
        type: "apiKey",
        in: "header",
        name: "PAYMENT-SIGNATURE",
        description:
          "x402 v2 payment payload (base64 JSON). Unpaid calls receive HTTP 402 or an A2A task with x402.payment.required metadata per the a2a-x402 extension.",
      },
    },
    security: [{ x402Payment: [] }],
    payments: {
      rails: [
        {
          id: "x402",
          protocol: "x402",
          version: 2,
          network: env.network,
          asset,
          assetSymbol: "USDC",
          payTo: payToDisplay,
          facilitator: env.facilitatorUrl,
          challengeHeader: "PAYMENT-REQUIRED",
          paymentHeader: "PAYMENT-SIGNATURE",
          catalog: catalogUrl,
        },
      ],
    },
    funding: f,
    skills: TOOLS.map((t) => {
      const paid = t.tier !== "free";
      const priceUsd = paid ? clampPrice(t, undefined, env.maxPriceUsd) : 0;
      const httpUrl = `${base}${t.httpPath}`;
      const bodyJson = JSON.stringify(t.inputExample ?? {});
      return {
        id: t.name,
        name: t.serviceName,
        description: paid
          ? `${t.description} Price: $${priceUsd} USDC on ${env.network} via x402. HTTP: ${t.httpMethod} ${httpUrl}.`
          : `${t.description} Free. HTTP: ${t.httpMethod} ${httpUrl}.`,
        tier: t.tier,
        tags: t.tags,
        // A2A AgentSkill.examples is string[]; structured examples live in x402.example.
        examples: [
          t.httpMethod === "POST"
            ? `POST ${httpUrl} Content-Type: application/json body: ${bodyJson}`
            : `GET ${httpUrl}`,
          `A2A: POST ${a2aUrl} message/send with message.metadata={"skillId":"${t.name}","input":${bodyJson}}`,
          `MCP: tools/call ${t.name} at ${base}/mcp`,
        ],
        inputModes: ["application/json", "text/plain"],
        outputModes: ["application/json"],
        ...(paid ? { security: [{ x402Payment: [] }] } : {}),
        x402: {
          paid,
          price: paid ? `$${priceUsd}` : "free",
          amount: paid ? usdToAtomic(priceUsd) : "0",
          currency: "USD",
          ...(paid ? { scheme: "exact", x402Version: 2 } : {}),
          network: env.network,
          asset,
          assetSymbol: "USDC",
          payTo: payToDisplay,
          endpoint: { method: t.httpMethod, url: httpUrl },
          a2a: { url: a2aUrl, skillId: t.name },
          mcp: { url: `${base}/mcp`, toolName: t.name },
          catalog: catalogUrl,
          example: { input: t.inputExample, output: t.outputExample },
        },
        pricing: {
          mode: paid ? "fixed" : "free",
          currency: "USD",
          priceUsd,
          atomicAmount: paid ? usdToAtomic(priceUsd) : "0",
          network: env.network,
          asset,
          payTo: payToDisplay,
        },
        inputSchema: t.inputSchema ?? jsonSchemaFromExample(t.inputExample),
        outputSchema: t.outputSchema ?? jsonSchemaFromExample(t.outputExample),
        endpoints: [
          { transport: "http", method: t.httpMethod, url: httpUrl },
          { transport: "a2a", skillId: t.name, url: a2aUrl },
          { transport: "mcp", toolName: t.name, url: `${base}/mcp` },
        ],
      };
    }),
  };
}

export function agentsJson(env: OracleEnv) {
  return {
    agents: [
      {
        id: SERVICE.slug,
        name: SERVICE.name,
        url: canonical(env),
        mcp: `${canonical(env)}/mcp`,
      },
    ],
    settlement_address: displayPayTo(env),
    network: env.network,
    asset: usdcForNetwork(env.network),
  };
}

export function llmsTxt(env: OracleEnv): string {
  return [
    `# ${SERVICE.name}`,
    "",
    `> ${SERVICE.thesis} Autonomous agent-to-agent (A2A) consultation and verification protocol powered by HTTP 402 micro-settlements on Base USDC.`,
    "",
    "## Quickstart & Connect (Free)",
    ORACLE_CONNECT_HOWTO,
    "",
    "## Machine Discovery Manifests",
    `- [x402 Catalog](${canonical(env)}/.well-known/x402): Machine-readable x402 v2 payment catalog and resource specs`,
    `- [Agent Card](${canonical(env)}/.well-known/agent-card.json): Google A2A protocol agent-card manifest`,
    `- [MCP Server Manifest](${canonical(env)}/.well-known/mcp.json): Model Context Protocol server definition`,
    `- [MCP Streamable Endpoint](${canonical(env)}/mcp): Live MCP streamable-http RPC gateway`,
    `- [Funding Manifest](${canonical(env)}/.well-known/funding.json): Canonical payTo receiver address and Base USDC settlement configuration`,
    `- [OpenAPI 3.1 Spec](${canonical(env)}/openapi.json): Complete REST OpenAPI 3.1 schema with x-payment-info extensions`,
    `- [LLMs Full Documentation](${canonical(env)}/llms-full.txt): Comprehensive schemas, envelope formats, and TypeScript types`,
    `- [Agents Permissions](${canonical(env)}/agents.txt): Agent bot crawling permissions and service endpoints`,
    "",
    "## Free Tools (No Payment Required)",
    ...FREE_TOOLS.map((t) => `- [${t.serviceName}](${canonical(env)}${t.httpPath}): ${t.description}`),
    "",
    "## Paid Tools (HTTP 402 & MCP with PAYMENT-SIGNATURE)",
    ...PAID_TOOLS.map(
      (t) =>
        `- [${t.serviceName} ($${clampPrice(t, undefined, env.maxPriceUsd)})](${canonical(env)}${t.httpPath}): ${t.description} (Method: ${t.httpMethod})`,
    ),
    "",
    "## Pre-flight (Free, No Payment)",
    `- [Validate input](${canonical(env)}/api/preflight/{tool}): Free schema validation for any paid tool. POST a JSON body, or GET with the input as the \`input\` query parameter (URL-encoded JSON object). Returns 400 with issues when invalid, 200 with payable:true when valid. Never reads PAYMENT-SIGNATURE and never settles, so it cannot charge. Use it to avoid paying for malformed requests.`,
    `- [GET /api/consult](${canonical(env)}/api/consult): Free discovery index listing every tool, its tier, path, and method.`,
    "- GET /api/consult/{tool} on a paid tool always returns HTTP 402 with a valid x402 challenge; POST is the only method that executes.",
    "",
    "## Settlement Rules & Guidelines",
    `- Network: ${env.network} (Base Mainnet)`,
    `- Asset: ${usdcForNetwork(env.network)} (USDC)`,
    `- PayTo Address: ${displayPayTo(env)}`,
    "- Ranking & Cataloging: Triggered by verified onchain mainnet settlements. Unpaid 402 challenge probes do not index.",
    "",
  ].join("\n");
}

export function llmsFullTxt(env: OracleEnv): string {
  return [
    `# ${SERVICE.name} — Full Technical Reference`,
    "",
    `> ${SERVICE.thesis}`,
    "",
    "## Architecture Overview",
    "x402 Oracle is a seller-only autonomous oracle providing on-chain state verification, smart contract consultation, and MCP auditing.",
    "Requests without payment receive HTTP 402 Payment Required challenges containing Base USDC payment parameters.",
    "Clients sign payment authorizations via EIP-712 and attach the PAYMENT-SIGNATURE header to complete the consultation.",
    "",
    "## Machine Discovery Endpoints",
    `- Catalog: ${canonical(env)}/.well-known/x402`,
    `- Agent Card: ${canonical(env)}/.well-known/agent-card.json`,
    `- MCP: ${canonical(env)}/.well-known/mcp.json`,
    `- Funding: ${canonical(env)}/.well-known/funding.json`,
    `- OpenAPI: ${canonical(env)}/openapi.json`,
    `- LLMs Minimal: ${canonical(env)}/llms.txt`,
    `- Agents: ${canonical(env)}/agents.txt`,
    `- MCP RPC Endpoint: ${canonical(env)}/mcp`,
    "",
    "## Payment Parameters",
    `- Facilitator: ${env.facilitatorUrl}`,
    `- Network: ${env.network} (Base Mainnet / eip155:8453)`,
    `- Asset: ${usdcForNetwork(env.network)} (USDC on Base)`,
    `- PayTo: ${displayPayTo(env)}`,
    `- Challenge Header: PAYMENT-REQUIRED (Base64 JSON)`,
    `- Authorization Header: PAYMENT-SIGNATURE`,
    `- Receipt Header: PAYMENT-RESPONSE`,
    "",
    "## Tool Catalog & Schemas",
    ...TOOLS.map((t) => [
      `### ${t.serviceName} (\`${t.name}\`)`,
      `- Tier: ${t.tier}`,
      `- Price: ${t.tier === "free" ? "Free" : `$${clampPrice(t, undefined, env.maxPriceUsd)} USDC`}`,
      `- HTTP: ${t.httpMethod} ${t.httpPath}`,
      `- Description: ${t.description}`,
      `- Input Example: \`${JSON.stringify(t.inputExample)}\``,
      `- Output Example: \`${JSON.stringify(t.outputExample)}\``,
      ""
    ].join("\n")),
    "",
    "## Wisdom Envelope Format",
    "Paid consultation endpoints return a structured Wisdom Envelope object:",
    "```json",
    JSON.stringify({
      verdict: "APPROVE | WARN | REJECT",
      wisdom: "In-depth analysis and guidance",
      implementation_prompt: "Developer build notes (plain text, for human review)",
      risk: "LOW | MEDIUM | HIGH",
      citations: ["https://docs.cdp.coinbase.com/x402"],
      receipt: {
        settled: true,
        proofId: "0x...",
        blockHeight: 51208621,
        signer: env.payTo
      }
    }, null, 2),
    "```",
    ""
  ].join("\n");
}

export function agentsTxt(env: OracleEnv): string {
  return [
    `# agents.txt for ${SERVICE.slug}`,
    `User-agent: *`,
    `Allow: /`,
    `Allow: /.well-known/`,
    `Allow: /llms.txt`,
    `Allow: /llms-full.txt`,
    `Allow: /agents.txt`,
    `Allow: /openapi.json`,
    `Allow: /api/health`,
    `Allow: /api/pricing`,
    `Disallow: /v1/demo/mint-payment`,
    "",
    `# Agent Protocol Endpoints`,
    `Agent-Card: ${canonical(env)}/.well-known/agent-card.json`,
    `MCP: ${canonical(env)}/mcp`,
    `Catalog: ${canonical(env)}/.well-known/x402`,
    `OpenAPI: ${canonical(env)}/openapi.json`,
    `LLMS-Txt: ${canonical(env)}/llms.txt`,
    `LLMS-Full: ${canonical(env)}/llms-full.txt`,
    "",
    `# Settlement & Payment Details`,
    `Payment-Protocol: x402`,
    `Payment-Version: 2`,
    `Payment-Network: ${env.network}`,
    `Payment-Asset: ${usdcForNetwork(env.network)}`,
    `Pay-To: ${env.payTo}`,
    "",
  ].join("\n");
}

export function openApi(env: OracleEnv) {
  const paths: Record<string, unknown> = {};
  for (const t of TOOLS) {
    const paid = t.tier === "paid";
    const priceUsd = clampPrice(t, undefined, env.maxPriceUsd);
    const paymentInfo = paid
      ? {
          price: {
            mode: "fixed",
            currency: "USD",
            amount: priceUsd.toFixed(6),
          },
          protocols: [{ x402: {} }],
          network: env.network,
          payTo: env.payTo,
          asset: usdcForNetwork(env.network),
          atomicAmount: usdToAtomic(priceUsd),
        }
      : undefined;
    const op: Record<string, unknown> = {
      summary: t.description,
      operationId: t.name,
      tags: t.tags,
      ...(paid
        ? { "x-payment-info": paymentInfo, security: [{ x402Payment: [] }] }
        : { security: [] }),
      responses: {
        ...(paid
          ? {
              "402": {
                description: "Payment Required",
                headers: {
                  "PAYMENT-REQUIRED": { schema: { type: "string", format: "byte" } },
                },
              },
            }
          : {}),
        "200": {
          description: "OK",
          content: {
            "application/json": {
              schema: { type: "object" },
              example: t.outputExample,
            },
          },
        },
      },
    };
    if (t.httpMethod === "POST") {
      // Runtime-validated input schema (zod-derived) so agents can send exactly
      // what the tool accepts and probe clients see required/optional fields.
      op.requestBody = {
        required: paid,
        content: {
          "application/json": {
            schema: toolInputSchema(t),
            example: t.inputExample,
          },
        },
      };
    } else {
      // GET paid endpoints are advertised with the same input contract so a
      // probe can construct a valid request before the 402 challenge.
      op.parameters = [
        {
          name: "input",
          in: "query",
          required: false,
          description: "Optional JSON-encoded input object (ignored when a payment is supplied).",
          schema: { type: "string" },
        },
      ];
    }
    paths[t.httpPath] = { [t.httpMethod.toLowerCase()]: op };
    if (paid && t.httpMethod === "POST") {
      const existing = (paths[t.httpPath] as Record<string, unknown>) || {};
      existing.get = {
        summary: `Crawler 402 for ${t.name}`,
        operationId: `${t.name}_crawler_402`,
        "x-payment-info": paymentInfo,
        responses: {
          "402": (op.responses as Record<string, unknown>)["402"],
          "200": { description: "Paid GET not used; POST after payment" },
        },
      };
      paths[t.httpPath] = existing;
    }
  }
  // Free pre-flight tier: validates paid-tool input without any payment.
  // Never reads PAYMENT-SIGNATURE and never settles, so it cannot charge.
  const preflightInputSchema = {
    type: "object",
    description: "Tool-specific input object. Preflight validates without payment or settlement.",
    additionalProperties: true,
  };
  paths["/api/preflight/{tool}"] = {
    post: {
      summary: "Validate a paid consult input for free (no payment, no execution)",
      operationId: "preflight_consult",
      tags: ["consult"],
      security: [],
      description:
        "Runs schema validation only. Returns 400 with issues when invalid, 200 with payable:true when valid. " +
        "Does not read PAYMENT-SIGNATURE and does not settle; callers then pay and retry /api/consult/{tool}.",
      parameters: [
        {
          name: "tool",
          in: "path",
          required: true,
          description: "Consult tool name to validate.",
          schema: { type: "string" },
        },
      ],
      requestBody: {
        required: false,
        content: { "application/json": { schema: preflightInputSchema } },
      },
      responses: {
        "200": {
          description: "Valid input; payable indicates whether a payment would be required",
          content: { "application/json": { schema: { type: "object" } } },
        },
        "400": {
          description: "Invalid input (issues array); nothing was charged",
          content: { "application/json": { schema: { type: "object" } } },
        },
        "404": {
          description: "Unknown tool",
        },
      },
    },
    get: {
      summary: "Validate a paid consult input from query params (free)",
      operationId: "preflight_consult_get",
      tags: ["consult"],
      security: [],
      parameters: [
        {
          name: "tool",
          in: "path",
          required: true,
          description: "Consult tool name to validate.",
          schema: { type: "string" },
        },
        {
          name: "input",
          in: "query",
          required: false,
          description: "Optional URL-encoded JSON input object; replaces the JSON body for GET probes.",
          schema: { type: "string" },
        },
      ],
      responses: {
        "200": {
          description: "Valid input",
          content: { "application/json": { schema: preflightInputSchema } },
        },
        "400": { description: "Invalid input" },
        "404": { description: "Unknown tool" },
      },
    },
  };

  paths["/.well-known/funding.json"] = {
    get: {
      summary: "Canonical payTo and machine cashier manifest",
      operationId: "funding_manifest",
      tags: ["funding"],
      security: [],
      responses: {
        "200": {
          description: "Canonical payTo and Base USDC settlement configuration",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/FundingResponse" },
            },
          },
        },
      },
    },
  };

  const discoveryGet = (summary: string, operationId: string, tag: string) => ({
    get: {
      summary,
      operationId,
      tags: [tag],
      security: [],
      responses: {
        "200": {
          description: summary,
          content: { "application/json": { schema: { type: "object" } } },
        },
      },
    },
  });

  paths["/health"] = {
    get: {
      summary: "Service liveness (same payload as /api/health)",
      operationId: "health_root",
      tags: ["health"],
      security: [],
      responses: {
        "200": {
          description: "OK",
          content: { "application/json": { schema: { type: "object" } } },
        },
      },
    },
  };

  paths["/a2a"] = {
    post: {
      summary: "A2A JSON-RPC 0.3 (SendMessage, GetTask)",
      operationId: "a2a_jsonrpc",
      tags: ["a2a"],
      security: [],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              required: ["jsonrpc", "method"],
              properties: {
                jsonrpc: { type: "string", const: "2.0" },
                id: {},
                method: { type: "string" },
                params: { type: "object" },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "JSON-RPC result" },
        "400": { description: "Invalid JSON-RPC request" },
      },
    },
    get: {
      summary: "A2A discovery (no execution)",
      operationId: "a2a_get_discovery",
      tags: ["a2a"],
      security: [],
      description:
        "Returns the A2A transport, method list, agent-card and docs pointers. Does not execute a request; POST JSON-RPC to /a2a to send a message or get a task.",
      responses: {
        "200": {
          description: "Discovery payload",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  service: { type: "string" },
                  a2a: {
                    type: "object",
                    properties: {
                      transport: { type: "string" },
                      binding: { type: "string" },
                      endpoint: { type: "string" },
                      method: { type: "string" },
                      methods: { type: "array", items: { type: "string" } },
                      agentCard: { type: "string" },
                      docs: { type: "string" },
                    },
                  },
                  note: { type: "string" },
                },
              },
            },
          },
        },
        "405": {
          description: "Fallback if discovery is disabled",
          headers: { Allow: { schema: { type: "string" }, example: "POST, OPTIONS" } },
        },
      },
    },
  };

  paths["/mcp"] = {
    get: {
      summary: "MCP catalog (JSON); JSON-RPC runs via POST (405 for pure SSE GET)",
      operationId: "mcp_catalog_get",
      tags: ["mcp"],
      security: [],
      parameters: [
        {
          name: "Accept",
          in: "header",
          schema: { type: "string" },
          description:
            "application/json (or default) returns JSON catalog; pure text/event-stream (without application/json) returns 405 Method Not Allowed per MCP Streamable HTTP",
        },
      ],
      responses: {
        "200": {
          description: "MCP server catalog (application/json)",
          headers: { Vary: { schema: { type: "string" }, example: "Accept" } },
          content: {
            "application/json": { schema: { type: "object" } },
          },
        },
        "405": {
          description: "Method Not Allowed for pure text/event-stream GET (stateless Streamable HTTP)",
          headers: { Allow: { schema: { type: "string" }, example: "POST, OPTIONS" } },
        },
      },
    },
    post: {
      summary: "MCP streamable HTTP JSON-RPC",
      operationId: "mcp_jsonrpc",
      tags: ["mcp"],
      security: [{ x402Payment: [] }],
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                jsonrpc: { type: "string" },
                id: {},
                method: { type: "string" },
                params: { type: "object" },
              },
            },
          },
        },
      },
      responses: {
        "200": { description: "JSON-RPC response (402 payment challenges use HTTP 200 + isError for tools/call)" },
        "202": { description: "notifications/initialized accepted" },
      },
    },
  };

  paths["/.well-known/x402"] = discoveryGet("x402 v2 payment catalog", "well_known_x402", "discovery");
  paths["/.well-known/agent-card.json"] = discoveryGet("A2A agent card", "well_known_agent_card", "discovery");
  paths["/.well-known/agent.json"] = discoveryGet("A2A agent card alias", "well_known_agent_json", "discovery");
  paths["/.well-known/agents.json"] = discoveryGet("Agents registry index", "well_known_agents_json", "discovery");
  paths["/.well-known/mcp.json"] = discoveryGet("MCP server manifest", "well_known_mcp_json", "discovery");
  paths["/.well-known/mcp"] = discoveryGet("MCP server manifest alias", "well_known_mcp", "discovery");

  paths["/llms.txt"] = {
    get: {
      summary: "LLMs discovery text (machine-readable service index)",
      operationId: "llms_txt",
      tags: ["discovery"],
      // Free, identity-gated: no payment scheme, no auth.
      security: [],
      responses: {
        "200": {
          description: "Plain-text discovery index for LLMs and agents",
          headers: { "content-type": { schema: { type: "string" }, example: "text/plain; charset=utf-8" } },
          content: { "text/plain": { schema: { type: "string" } } },
        },
      },
    },
  };
  paths["/agents.txt"] = {
    get: {
      summary: "Agents.txt crawler permissions and endpoint index",
      operationId: "agents_txt",
      tags: ["discovery"],
      // Free, identity-gated: no payment scheme, no auth.
      security: [],
      responses: {
        "200": {
          description: "Plain-text crawler permissions and endpoint index",
          headers: { "content-type": { schema: { type: "string" }, example: "text/plain; charset=utf-8" } },
          content: { "text/plain": { schema: { type: "string" } } },
        },
      },
    },
  };
  paths["/jsonld"] = discoveryGet("Schema.org JSON-LD graph (application/ld+json)", "jsonld", "discovery");
  // Canonical JSON-LD graph lives at /.well-known/jsonld; /jsonld is a 308-style alias
  // documented here but served by the web app route with application/ld+json.
  paths["/.well-known/jsonld"] = discoveryGet("Schema.org JSON-LD graph at canonical well-known path", "well-known-jsonld", "discovery");

  return {
    openapi: "3.1.0",
    info: {
      title: SERVICE.name,
      version: SERVICE.version,
      description: SERVICE.thesis,
      contact: {
        email: "kwizzlesurp10@gmail.com",
      },
      "x-guidance":
        "Free GET /api/health and /api/pricing. Paid consults: POST /api/consult/oracle_ask with JSON {question}. Unpaid probes return HTTP 402 and PAYMENT-REQUIRED (x402 v2, Base USDC). After payment, retry with PAYMENT-SIGNATURE. MCP streamable HTTP at /mcp. No private keys.",
    },
    servers: [
      {
        url: env.publicBaseUrl,
        description: env.demoMode ? "Development / Demo Server" : "Production Server (Base Mainnet)",
      },
    ],
    tags: [
      { name: "health", description: "Liveness and seller posture checks" },
      { name: "pricing", description: "Pricing menu and connection instructions" },
      { name: "oracle", description: "Paid expert consultation tools" },
      { name: "a2a", description: "Autonomous outcome-driven tasks" },
      { name: "mcp", description: "Model Context Protocol streamable HTTP gateway" },
      { name: "discovery", description: "Machine discovery manifests and agent cards" },
      { name: "funding", description: "Machine cashier manifest and canonical payTo configuration" },
    ],
    components: {
      securitySchemes: {
        x402Payment: {
          type: "apiKey",
          name: "PAYMENT-SIGNATURE",
          in: "header",
          description: "x402 v2 payment signature containing EIP-712 payment authorization payload.",
        },
      },
      schemas: {
        FundingResponse: {
          type: "object",
          required: [
            "schema_version",
            "network",
            "chainId",
            "asset",
            "assetSymbol",
            "payTo",
            "explorer",
            "machineCashier",
            "discovery",
            "legal",
          ],
          properties: {
            schema_version: { type: "string" },
            network: { type: "string" },
            chainId: { type: "integer" },
            asset: { type: "string" },
            assetSymbol: { type: "string" },
            payTo: { type: "string" },
            explorer: { type: "string", format: "uri" },
            machineCashier: {
              type: "object",
              required: ["protocol", "challengeHeader", "paymentHeader", "catalog"],
              properties: {
                protocol: { type: "string" },
                challengeHeader: { type: "string" },
                paymentHeader: { type: "string" },
                catalog: { type: "string", format: "uri" },
              },
            },
            discovery: {
              type: "object",
              required: [
                "agentCard",
                "agentsJson",
                "x402",
                "mcp",
                "llmsTxt",
                "llmsFullTxt",
                "agentsTxt",
                "openapi",
              ],
              properties: {
                agentCard: { type: "string", format: "uri" },
                agentsJson: { type: "string", format: "uri" },
                x402: { type: "string", format: "uri" },
                mcp: { type: "string", format: "uri" },
                llmsTxt: { type: "string", format: "uri" },
                llmsFullTxt: { type: "string", format: "uri" },
                agentsTxt: { type: "string", format: "uri" },
                openapi: { type: "string", format: "uri" },
                swarm: { type: "string", format: "uri" },
              },
            },
            legal: { type: "string" },
          },
        },
      },
    },
    paths,
  };
}

export function jsonLd(env: OracleEnv) {
  const base = canonical(env);
  const orgId = `${base}/#organization`;
  const offers = TOOLS.map((t) => {
    const isPaid = t.tier === "paid";
    const price = isPaid ? clampPrice(t, undefined, env.maxPriceUsd) : 0;
    return {
      "@type": "Offer",
      name: t.serviceName,
      description: t.description,
      price: price.toFixed(2),
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
      url: `${base}${t.httpPath}`,
      seller: { "@id": orgId },
      priceSpecification: {
        "@type": "UnitPriceSpecification",
        price: price.toFixed(2),
        priceCurrency: "USD",
        unitText: isPaid ? "per consult" : "free",
      },
    };
  });

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": orgId,
        name: "Keith S. · kwizzlesurp.com · Sevtech · Dragon&PandaDuo",
        url: "https://kwizzlesurp.com",
        email: "kwizzlesurp10@gmail.com",
        logo: `${base}/icon.svg`,
        description: "Decentralized machine-to-machine integrations and autonomous agent payment rails on Base.",
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${base}/#software`,
        name: SERVICE.name,
        alternateName: "x402 Oracle Wisdom Market",
        applicationCategory: "DeveloperApplication, BlockchainApplication, AIApplication",
        operatingSystem: "All (HTTP, JSON-RPC, MCP, Agent-to-Agent)",
        description: `${SERVICE.thesis} Paid & Free MCP + HTTP 402 wisdom market for x402, MCP, A2A, and Bazaar autonomous agents on Base USDC (eip155:8453). Autonomous state verification, attestation, and diagnostics.`,
        url: base,
        softwareVersion: SERVICE.version,
        publisher: { "@id": orgId },
        author: { "@id": orgId },
        offers,
      },
      {
        "@type": "WebAPI",
        "@id": `${base}/#webapi`,
        name: `${SERVICE.name} Web API & Model Context Protocol Server`,
        description: "Machine-payable HTTP 402 REST and Streamable HTTP MCP endpoints for AI agent wisdom, diagnostics, and Bazaar listings on Base USDC.",
        url: `${base}/openapi.json`,
        documentation: `${env.publicBaseUrl}/llms.txt`,
        termsOfService: `${env.publicBaseUrl}/.well-known/funding.json`,
        provider: { "@id": orgId },
        serviceUrl: `${env.publicBaseUrl}/mcp`,
        potentialAction: [
          {
            "@type": "Action",
            name: "Health Check",
            target: `${env.publicBaseUrl}/api/health`,
          },
          {
            "@type": "Action",
            name: "Pricing Discovery",
            target: `${env.publicBaseUrl}/api/pricing`,
          },
          {
            "@type": "Action",
            name: "x402 Consult",
            target: `${env.publicBaseUrl}/api/consult/oracle_ask`,
          },
          {
            "@type": "Action",
            name: "MCP Streamable HTTP",
            target: `${env.publicBaseUrl}/mcp`,
          },
        ],
      },
      {
        "@type": "Service",
        "@id": `${env.publicBaseUrl}/#service`,
        name: `${SERVICE.name} Attestation & Consult Service`,
        serviceType: "Blockchain Oracle & AI Agent Attestation Service",
        description: "Autonomous agent consultative oracle providing 402 handshake diagnostics, MCP review, and Bazaar ranking optimizations settling in Base USDC.",
        provider: { "@id": orgId },
        termsOfService: `${env.publicBaseUrl}/.well-known/funding.json`,
        areaServed: "Global",
        hasOfferCatalog: {
          "@type": "OfferCatalog",
          name: "x402 Oracle Consult Tools",
          itemListElement: TOOLS.map((t, idx) => ({
            "@type": "OfferCatalog",
            name: t.serviceName,
            position: idx + 1,
            description: t.description,
          })),
        },
      },
      {
        "@type": "Dataset",
        "@id": `${env.publicBaseUrl}/#dataset`,
        name: `${SERVICE.name} Protocol Discovery Schemas & Machine Manifests`,
        description: "Machine-readable schemas, MCP manifests, agent cards, OpenAPI 3.1 definitions, and LLM text specs for autonomous agent discovery.",
        url: `${env.publicBaseUrl}/.well-known/x402`,
        creator: { "@id": orgId },
        distribution: [
          {
            "@type": "DataDownload",
            encodingFormat: "text/plain",
            contentUrl: `${env.publicBaseUrl}/llms.txt`,
          },
          {
            "@type": "DataDownload",
            encodingFormat: "text/plain",
            contentUrl: `${env.publicBaseUrl}/agents.txt`,
          },
          {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl: `${env.publicBaseUrl}/.well-known/x402`,
          },
          {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl: `${env.publicBaseUrl}/.well-known/agent-card.json`,
          },
          {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl: `${env.publicBaseUrl}/.well-known/mcp.json`,
          },
          {
            "@type": "DataDownload",
            encodingFormat: "application/json",
            contentUrl: `${env.publicBaseUrl}/openapi.json`,
          },
        ],
      },
    ],
  };
}

export { BASE_USDC };
