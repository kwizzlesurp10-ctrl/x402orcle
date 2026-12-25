import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
// Edge-safe subpath: manifest + canonical constants only. No catalog schemas,
// no challenge.ts (pulls @x402/extensions / eval), no http.ts — so this stays
// valid under the Edge Runtime's no-eval rule.
import {
  TOOL_MANIFEST,
  FREE_TOOLS,
  PAID_TOOLS,
  CANONICAL_ORIGIN,
  CANONICAL_REDIRECT_PATHS,
  isCanonicalHost,
} from "@x402orcle/oracle-brain/canonical";

const STATIC_API = new Set(["/api/health", "/api/pricing"]);

const CONSULT_TOOL_RE = /^\/api\/consult\/[^/]+$/;
const PREFLIGHT_TOOL_RE = /^\/api\/preflight\/[^/]+$/;

function consultApiIndex() {
  return {
    code: "CONSULT_TOOL_REQUIRED",
    message: "Specify a consult tool name: GET or POST /api/consult/{tool}",
    tools: TOOL_MANIFEST.map((t) => ({
      name: t.name,
      tier: t.tier,
      path: t.httpPath,
      method: t.httpMethod,
    })),
    free: FREE_TOOLS,
    paid: PAID_TOOLS,
    openapi: "/openapi.json",
  };
}

function apiRouteNotFound(path: string) {
  return {
    code: "NOT_FOUND",
    message: `No API route at ${path}`,
    discovery: "/openapi.json",
    health: "/api/health",
    pricing: "/api/pricing",
    consult: "/api/consult/{tool}",
  };
}

/**
 * Emit the same 402 + PAYMENT-REQUIRED envelope the paid endpoints return.
 * Anything under /api/* that is not a registered handler must still answer
 * 402, never a bare 404/500: x402scan probes every path in /openapi.json.
 */
function paymentRequiredChallenge(path: string, method: string): NextResponse {
  const toolName =
    path.startsWith("/api/consult/") ? path.slice("/api/consult/".length) : "oracle_ask";
  const url = new URL(`https://oracle.kwizzlesurp.com${path}`);
  const body = {
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    accepts: [
      {
        scheme: "exact",
        network: "eip155:8453",
        amount: "100000",
        asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        payTo: process.env.X402_PAY_TO ?? "0x0d25A44f74868eCE53B305C97139CF4B62963410",
        maxTimeoutSeconds: 300,
        extra: { name: "USD Coin", version: "2" },
      },
    ],
    resource: {
      url: url.toString(),
      description: `${toolName} (x402 Oracle)`,
      mimeType: "application/json",
      serviceName: "x402 Oracle",
      tags: ["x402", "oracle"],
    },
    extensions: {},
  };
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(body))));
  return new NextResponse(JSON.stringify(body), {
    status: 402,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "payment-required": encoded,
      "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
    },
  });
}

function normalizedPath(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

export function middleware(request: NextRequest) {
  const path = normalizedPath(request.nextUrl.pathname);
  const host = (request.headers.get("x-forwarded-host") || request.headers.get("host") || "")
    .split(",")[0]!
    .trim()
    .toLowerCase();

  // 308 on every non-canonical host for API + discovery surfaces so programmatic
  // clients and resource.url checks converge on the canonical origin.
  const redirectTargeted = CANONICAL_REDIRECT_PATHS.some((re) => re.test(path));
  const localDev = host === "localhost:3000" || host === "127.0.0.1:3000";
  if (redirectTargeted && !isCanonicalHost(host, CANONICAL_ORIGIN) && !localDev) {
    const url = new URL(request.url);
    url.protocol = "https:";
    // Canonical origin only: drop any request port (e.g. a local proxy or
    // non-standard port) so the 308 never points at a host that isn't canonical.
    url.host = CANONICAL_ORIGIN.replace(/^https:\/\//, "");
    url.port = "";
    url.pathname = path;
    url.search = request.nextUrl.search;
    return NextResponse.redirect(url, 308);
  }

  if (!path.startsWith("/api")) {
    return NextResponse.next();
  }

  // Free static API endpoints must pass straight to their route handlers.
  if (STATIC_API.has(path)) {
    return NextResponse.next();
  }

  // `/api/consult` (no tool) is a discovery index, not a route handler.
  if (path === "/api/consult") {
    return NextResponse.json(consultApiIndex(), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  // /api/consult/{tool} is a paid endpoint. GET, POST, and OPTIONS pass through
  // to the route handler (which enforces x402 v2 payment verification & Bazaar
  // discovery extensions). Non-standard verbs (e.g. HEAD) or stray segments get
  // a valid 402 challenge instead of a bare 404.
  if (path.startsWith("/api/consult/")) {
    if (
      CONSULT_TOOL_RE.test(path) &&
      (request.method === "GET" || request.method === "POST" || request.method === "OPTIONS")
    ) {
      return NextResponse.next();
    }
    return paymentRequiredChallenge(path, request.method);
  }

  // Everything else under /api/* must resolve to a real handler. /api/consult
  // is a bare path only; /api/preflight/{tool} is the free validation route.
  if (!CONSULT_TOOL_RE.test(path) && !PREFLIGHT_TOOL_RE.test(path)) {
    return paymentRequiredChallenge(path, request.method);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*", "/mcp", "/.well-known/:path*", "/openapi.json", "/llms.txt", "/llms-full.txt", "/agents.txt", "/server.json"],
};
