import { NextRequest, NextResponse } from "next/server";
import {
  getTool,
  handleConsult,
  isPaidConsultTool,
  parsePaymentHeader,
  canonicalUrl,
} from "@x402orcle/oracle-brain";
import { oracleEnv } from "../../../../lib/env";

export const dynamic = "force-dynamic";
export const preferredRegion = "fra1";
export const runtime = "nodejs";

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
  const resourceUrl = getEffectiveResourceUrl(req, env.publicBaseUrl, spec.httpPath);

  const paymentHeader = paymentHeaderFrom(req);
  const parsed = parsePaymentHeader(paymentHeader);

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
    resourceUrl,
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
