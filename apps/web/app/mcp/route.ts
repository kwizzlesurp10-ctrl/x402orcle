import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  handleConsult,
  parsePaymentHeader,
  SERVICE,
  FREE_TOOLS,
  PAID_TOOLS,
  clampPrice,
  getTool,
  ORACLE_CONNECT_HOWTO,
  mcpJson,
  mcpToolDefinitions,
  allowHeader,
  methodNotAllowedBody,
} from "@x402orcle/oracle-brain";
import { oracleEnv } from "../../lib/env";

export const dynamic = "force-dynamic";
export const preferredRegion = "fra1";
export const runtime = "nodejs";

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS, HEAD",
  "access-control-allow-headers":
    "content-type, authorization, payment-signature, PAYMENT-SIGNATURE, x-payment, X-Payment, x402-version, mcp-session-id, Mcp-Session-Id, x402-authorization, x-payment-signature",
  "access-control-expose-headers":
    "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Payment-Required, Payment-Response, x402-version, mcp-session-id, Mcp-Session-Id, WWW-Authenticate",
};

function buildMcpHeaders(extra?: Record<string, string | undefined>): Headers {
  const headers = new Headers();
  for (const [k, v] of Object.entries(CORS_HEADERS)) {
    headers.set(k, v);
  }
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v !== undefined) headers.set(k, v);
    }
  }
  return headers;
}

function wantsEventStream(accept: string): boolean {
  const lower = accept.toLowerCase();
  return lower.includes("text/event-stream") && !lower.includes("application/json");
}

function getEffectiveBase(req: NextRequest, env: ReturnType<typeof oracleEnv>): { baseUrl: string; mcpUrl: string } {
  const rawHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const host = rawHost?.split(",")[0]?.trim();
  const rawProto = req.headers.get("x-forwarded-proto");
  const proto = rawProto
    ? rawProto.split(",")[0]!.trim()
    : host && (host.includes("localhost") || host.startsWith("127.0.0.1"))
      ? "http"
      : "https";
  const baseUrl = (host ? `${proto}://${host}` : env.publicBaseUrl).replace(/\/$/, "");
  return {
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
  };
}

function mcpHealthBody(env: ReturnType<typeof oracleEnv>) {
  return {
    ok: true,
    service: SERVICE.name,
    slug: SERVICE.slug,
    version: SERVICE.version,
    wallet_configured: false,
    pay_to_configured: Boolean(env.payTo),
    cdp_auth_configured: Boolean(env.cdpApiKeyId && env.cdpApiKeySecret),
    seller_leak_warning: env.sellerLeakWarning,
    demoMode: env.demoMode,
    network: env.network,
    thesis: SERVICE.thesis,
  };
}

function mcpPricingBody(env: ReturnType<typeof oracleEnv>) {
  return {
    maxPriceUsd: env.maxPriceUsd,
    network: env.network,
    payTo: env.payTo,
    connect: ORACLE_CONNECT_HOWTO,
    free: FREE_TOOLS.map((t) => ({ name: t.name, path: t.httpPath })),
    paid: PAID_TOOLS.map((t) => ({
      name: t.name,
      path: t.httpPath,
      method: t.httpMethod,
      priceUsd: clampPrice(t, undefined, env.maxPriceUsd),
    })),
  };
}

function mcpToolResult(id: unknown, body: unknown) {
  return {
    jsonrpc: "2.0" as const,
    id,
    result: {
      structuredContent: body,
      content: [{ type: "text" as const, text: JSON.stringify(body) }],
    },
  };
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: buildMcpHeaders(),
  });
}

/**
 * /mcp is served over HTTPS, so the challenge resource must be a fetchable HTTPS
 * URL — not an mcp:// scheme, which no validator or CDN can resolve. On a
 * loopback dev origin keep the URL the client actually called.
 */
function canonicalMcp(mcpUrl: string): string {
  try {
    const u = new URL(mcpUrl);
    if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname)) return mcpUrl;
    return "https://oracle.kwizzlesurp.com/mcp";
  } catch {
    return mcpUrl;
  }
}

export async function GET(req: NextRequest) {
  const env = oracleEnv();
  const { baseUrl, mcpUrl } = getEffectiveBase(req, env);
  const canonicalMcpUrl = canonicalMcp(mcpUrl);
  const accept = req.headers.get("accept") ?? "";
  const url = new URL(req.url);

  // 1. Explicit or detected 402 probe: emit 402 challenge with catalog embedded
  const is402Probe =
    url.searchParams.get("probe") === "402" ||
    req.headers.has("x-x402-probe") ||
    req.headers.get("x402-probe") === "true" ||
    accept.includes("application/x402+json");

  if (is402Probe) {
    const result = await handleConsult({
      env,
      toolName: "oracle_ask",
      input: {},
      payment: null,
      transport: "http",
      resourceUrl: canonicalMcpUrl,
      requestHost: req.headers.get("host") ?? undefined,
    });

    const paymentRequiredVal =
      result.headers?.["PAYMENT-REQUIRED"] || result.headers?.["payment-required"];

    return NextResponse.json(
      {
        ...((result.body ?? {}) as Record<string, unknown>),
        catalog: {
          ...mcpJson(env, { baseUrl }),
          transport: "streamable-http",
          endpoint: mcpUrl,
          methods_supported: ["initialize", "tools/list", "tools/call", "notifications/initialized"],
        },
      },
      {
        status: 402,
        headers: buildMcpHeaders({
          "cache-control": "no-store",
          ...(paymentRequiredVal ? { "PAYMENT-REQUIRED": paymentRequiredVal } : {}),
        }),
      },
    );
  }

  // 2. Pure SSE GET (Accept: text/event-stream without application/json):
  // Per MCP Streamable HTTP 2025-03-26, stateless servers that do not hold an open GET SSE stream
  // MUST return 405 Method Not Allowed so StreamableHTTPClientTransport does not spin reconnect loops.
  if (wantsEventStream(accept)) {
    return NextResponse.json(methodNotAllowedBody("POST, OPTIONS"), {
      status: 405,
      headers: buildMcpHeaders({
        ...allowHeader("POST, OPTIONS"),
        vary: "Accept",
      }),
    });
  }

  // 3. Standard MCP JSON server card (browsers, crawlers, validators, tools/list inspection):
  return NextResponse.json(
    {
      ...mcpJson(env, { baseUrl }),
      transport: "streamable-http",
      endpoint: mcpUrl,
      methods_supported: ["initialize", "tools/list", "tools/call", "notifications/initialized"],
      usage:
        "Send HTTP POST with JSON-RPC 2.0 payload to this endpoint. GET returns this catalog; pure SSE GET (Accept: text/event-stream without application/json) returns 405 Method Not Allowed.",
      documentation: `${baseUrl}/llms.txt`,
    },
    {
      headers: buildMcpHeaders({
        "cache-control": "public, max-age=3600, stale-while-revalidate=86400",
        vary: "Accept",
      }),
    },
  );
}

export async function POST(req: NextRequest) {
  const env = oracleEnv();
  const { mcpUrl } = getEffectiveBase(req, env);
  const canonicalMcpUrl = canonicalMcp(mcpUrl);
  const body = (await req.json().catch(() => ({}))) as {
    jsonrpc?: string;
    id?: unknown;
    method?: string;
    params?: {
      name?: string;
      arguments?: Record<string, unknown>;
      _meta?: Record<string, unknown>;
      protocolVersion?: string;
    };
  };

  // Dual-mode x402 probe: if request lacks JSON-RPC method, emit 402 challenge
  if (!body.jsonrpc || !body.method) {
    const result = await handleConsult({
      env,
      toolName: "oracle_ask",
      input: {},
      payment: null,
      transport: "http",
      resourceUrl: canonicalMcpUrl,
      requestHost: req.headers.get("host") ?? undefined,
    });
    const paymentRequiredVal =
      result.headers?.["PAYMENT-REQUIRED"] || result.headers?.["payment-required"];

    return NextResponse.json(result.body, {
      status: 402,
      headers: buildMcpHeaders({
        "cache-control": "no-store",
        ...(paymentRequiredVal ? { "PAYMENT-REQUIRED": paymentRequiredVal } : {}),
      }),
    });
  }

  const id = body.id ?? null;
  const sessionId = req.headers.get("mcp-session-id") || `session-${randomUUID()}`;

  if (body.method === "initialize") {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: body.params?.protocolVersion || "2025-03-26",
          serverInfo: { name: SERVICE.slug, version: SERVICE.version },
          capabilities: { tools: {} },
        },
      },
      {
        headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
      },
    );
  }

  if (body.method === "ping") {
    return NextResponse.json(
      { jsonrpc: "2.0", id, result: {} },
      { headers: buildMcpHeaders({ "mcp-session-id": sessionId }) },
    );
  }

  if (body.method === "notifications/initialized") {
    return new NextResponse(null, {
      status: 202,
      headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
    });
  }

  if (body.method === "tools/list") {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        result: {
          tools: mcpToolDefinitions(),
        },
      },
      {
        headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
      },
    );
  }

  if (body.method === "tools/call") {
    const name = body.params?.name ?? "";
    if (name === "oracle_health") {
      return NextResponse.json(mcpToolResult(id, mcpHealthBody(env)), {
        headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
      });
    }
    if (name === "oracle_pricing") {
      return NextResponse.json(mcpToolResult(id, mcpPricingBody(env)), {
        headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
      });
    }
    if (!getTool(name)) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: JSON.stringify({ error: `UNKNOWN_TOOL:${name}` }) }],
          },
        },
        {
          headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
        },
      );
    }

    const metaPayment = body.params?._meta?.["x402/payment"] ?? null;
    let payment: unknown | null = metaPayment;
    let paymentHeaderInvalid = false;
    // A malformed or unusable PAYMENT-SIGNATURE is still a 402: the client
    // needs the exact payment to submit, so hand back a fresh valid challenge
    // (and reuse the error from the first pass where one was produced).
    if (paymentHeaderInvalid) {
      const challenge = await handleConsult({
        env,
        toolName: name,
        input: body.params?.arguments ?? {},
        payment: null,
        paymentHeaderInvalid: true,
        transport: "mcp",
        resourceUrl: canonicalMcpUrl,
        requestHost: req.headers.get("host") ?? undefined,
      });
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(challenge.body) }],
            _meta: {
              "x402/payment-required": challenge.body,
              "x402/payment": (challenge.body as { accepts?: unknown[] }).accepts?.[0]
                ? {
                    ...(challenge.body as { accepts: Array<Record<string, unknown>> }).accepts[0],
                    resource: (challenge.body as { resource?: Record<string, unknown> }).resource,
                  }
                : undefined,
            },
          },
        },
        {
          headers: buildMcpHeaders({
            "mcp-session-id": sessionId,
            ...(challenge.headers?.["PAYMENT-REQUIRED"]
              ? { "PAYMENT-REQUIRED": challenge.headers["PAYMENT-REQUIRED"] }
              : {}),
          }),
        },
      );
    }

    if (payment === null) {
      const rawHeader =
        req.headers.get("payment-signature") ??
        req.headers.get("x-payment") ??
        "";
      const parsed = parsePaymentHeader(rawHeader);
      if (parsed.kind === "present") {
        payment = parsed.payment;
      } else if (parsed.kind === "invalid") {
        paymentHeaderInvalid = true;
      }
    }

    const result = await handleConsult({
      env,
      toolName: name,
      input: body.params?.arguments ?? {},
      payment,
      paymentHeaderInvalid,
      transport: "mcp",
      // /mcp is served over HTTPS, so the 402 resource must be the canonical
      // HTTPS URL — not an mcp:// scheme, which is not fetchable/verifiable.
      resourceUrl: canonicalMcpUrl,
      requestHost: req.headers.get("host") ?? undefined,
    });

    if (result.status === 402) {
      const paymentRequiredVal =
        result.headers?.["PAYMENT-REQUIRED"] || result.headers?.["payment-required"];
      const challenge = result.body as {
        accepts?: Array<Record<string, unknown>>;
        resource?: Record<string, unknown>;
      };
      // 402 is a normal MCP result: the client learns the exact payment it
      // must supply without needing to re-parse a header. The client can hand
      // the resource/accepts object back as _meta["x402/payment"].
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(result.body) }],
            _meta: {
              "x402/payment-required": challenge,
              "x402/payment": challenge.accepts?.[0]
                ? { ...challenge.accepts[0], resource: challenge.resource }
                : undefined,
            },
          },
        },
        {
          headers: buildMcpHeaders({
            "mcp-session-id": sessionId,
            ...(paymentRequiredVal ? { "PAYMENT-REQUIRED": paymentRequiredVal } : {}),
          }),
        },
      );
    }

    if (result.status >= 400) {
      return NextResponse.json(
        {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(result.body) }],
          },
        },
        {
          headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
        },
      );
    }

    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id,
        result: {
          structuredContent: result.body,
          content: [{ type: "text", text: JSON.stringify(result.body) }],
        },
      },
      {
        headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
      },
    );
  }

  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Unknown method ${body.method}` },
    },
    {
      headers: buildMcpHeaders({ "mcp-session-id": sessionId }),
    },
  );
}
