import { NextRequest, NextResponse } from "next/server";
import {
  getTool,
  handleConsult,
  isPaidConsultTool,
  parsePaymentHeader,
  canonicalUrl,
  buildPaymentRequired,
} from "@x402orcle/oracle-brain";
import { oracleEnv } from "../../../../lib/env";

/**
 * x402 v2 challenge envelope for a paid tool, keyed to the URL the caller used.
 * Shared by the method-rejection path and the unknown-tool path so probes on
 * either always see a parseable 402 with a valid x402 entry in `accepts`.
 */
function encodePaymentRequired(value: unknown): string {
  // x402 v2 sends the challenge base64-encoded in the PAYMENT-REQUIRED header.
  return Buffer.from(JSON.stringify(value)).toString("base64");
}

function challengeBody(env: ReturnType<typeof oracleEnv>, tool: string, resourceUrl: string) {
  const spec = getTool(tool);
  const paymentRequired = {
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    accepts: [
      {
        scheme: "exact",
        network: env.network,
        amount: "100000",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: env.payTo,
        maxTimeoutSeconds: 300,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
    resource: {
      url: resourceUrl,
      description: spec?.description.slice(0, 500) ?? "x402 Oracle",
      mimeType: "application/json",
      serviceName: spec?.serviceName.slice(0, 32) ?? "x402 Oracle",
      tags: spec?.tags.slice(0, 5) ?? ["x402", "oracle"],
    },
    extensions: {},
  };
  return paymentRequired;
}

function paymentUrlFrom(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  const parsed = (() => {
    try {
      return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as unknown;
    } catch {
      try {
        return JSON.parse(header) as unknown;
      } catch {
        return undefined;
      }
    }
  })();
  const resource = (parsed as { resource?: { url?: string } } | undefined)?.resource;
  return resource?.url;
}

export const dynamic = "force-dynamic";
export const preferredRegion = "fra1";
export const runtime = "nodejs";
export const maxDuration = 60;

function toHeaders(raw?: Record<string, string>): Headers | undefined {
  if (!raw) return undefined;
  const headers = new Headers();
  for (const [k, v] of Object.entries(raw)) {
    headers.set(k, v);
  }
  return headers;
}

function paymentHeaderFrom(req: NextRequest): string {
  return req.headers.get("payment-signature") || req.headers.get("x-payment") || "";
}

function getEffectiveResourceUrl(req: NextRequest, fallbackBaseUrl: string, httpPath: string): string {
  // Canonical origin wins for programmatic resource.url checks; the request host is
  // only used for local dev (localhost/127.0.0.1) where a redirect would loop.
  const rawHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const host = rawHost?.split(",")[0]?.trim();
  const local =
    !!host && /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/.test(host.toLowerCase());
  if (!local) return canonicalUrl(httpPath);
  const rawProto = req.headers.get("x-forwarded-proto");
  const proto = rawProto
    ? rawProto.split(",")[0]!.trim()
    : host.includes("localhost") || host.startsWith("127.0.0.1")
      ? "http"
      : "https";
  const baseUrl = `${proto}://${host}`.replace(/\/$/, "");
  return `${baseUrl}${httpPath}`;
}

async function consult(req: NextRequest, tool: string) {
  const env = oracleEnv();
  const spec = getTool(tool);
  if (!spec) {
    return NextResponse.json({ code: "UNKNOWN_TOOL", message: `UNKNOWN_TOOL:${tool}` }, { status: 404 });
  }
  // Challenge URL: canonical on the public host; request host only for loopback
  // (where a redirect would loop and dev clients must pay the URL they called).
  const resourceUrl = getEffectiveResourceUrl(req, env.publicBaseUrl, spec.httpPath);
  // Settlement URL: echo the resource.url the buyer's payment carries so the
  // facilitator accepts a payment aimed at the URL the client actually called.
  const settlementUrl = paymentUrlFrom(paymentHeaderFrom(req)) ?? resourceUrl;

  const paymentHeader = paymentHeaderFrom(req);
  const parsed = parsePaymentHeader(paymentHeader);
  // Unpaid GET/HEAD is a discovery probe. A signed retry on that same GET is
  // the AgentCash / x402-list path: discarding the header returned a fresh 402
  // and the facilitator never settled, so the call never became a USDC transfer.
  if (req.method !== "POST" && isPaidConsultTool(tool) && parsed.kind === "absent") {
    // GET/HEAD on a paid consult is a discovery/probe verb: never execute, and
    // always answer a complete 402 challenge (header + body) so probes and
    // x402scan see a valid payment option.
    const spec = getTool(tool);
    const priceUsd = spec?.priceUsd ?? 0.1;
    const challenge = buildPaymentRequired({
      env,
      tool: spec!,
      priceUsd,
      transport: "http",
      resourceUrl,
    });
    return NextResponse.json(challenge, {
      status: 402,
      headers: {
        "cache-control": "no-store",
        "payment-required": encodePaymentRequired(challenge),
      },
    });
  }

  if (isPaidConsultTool(tool) && parsed.kind === "absent") {
    const result = await handleConsult({
      env,
      toolName: tool,
      input: {},
      payment: null,
      transport: "http",
      resourceUrl,
    });
    return NextResponse.json(result.body, {
      status: result.status,
      headers: toHeaders(result.headers),
    });
  }

  let input: Record<string, unknown> = {};
  if (req.method === "POST") {
    const raw = await req.text();
    if (raw.trim()) {
      try {
        input = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return NextResponse.json(
          { code: "INVALID_REQUEST", message: "Request body must be valid JSON" },
          { status: 400 },
        );
      }
    }
  } else {
    input = Object.fromEntries(req.nextUrl.searchParams.entries());
  }

  const payment =
    parsed.kind === "present"
      ? parsed.payment
      : parsed.kind === "invalid"
        ? null
        : ((input.payment as unknown) ?? null);

  const result = await handleConsult({
    env,
    toolName: tool,
    input,
    payment,
    paymentHeaderInvalid: parsed.kind === "invalid",
    transport: "http",
    resourceUrl: settlementUrl,
  });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: toHeaders(result.headers),
  });
}

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ tool: string }> },
) {
  const { tool } = await ctx.params;
  return consult(req, tool);
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tool: string }> },
) {
  const { tool } = await ctx.params;
  return consult(req, tool);
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS, HEAD",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, Payment-Signature, PAYMENT-SIGNATURE, X-Payment, x402-version",
      "Access-Control-Expose-Headers":
        "PAYMENT-REQUIRED, PAYMENT-RESPONSE, Payment-Required, Payment-Response, x402-version",
    },
  });
}
