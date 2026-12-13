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

  // `/api/consult` (no tool) is a discovery index, not a route handler.
  if (path === "/api/consult") {
    return NextResponse.json(consultApiIndex(), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
  }

  // Every other /api/* path is delegated to its route handler (including
  // dynamic segments like /api/consult/:tool and /api/preflight/:tool).
  // Do NOT synthesize 404s here: Next already resolves routes, and an earlier
  // catch-all was shadowing valid handlers.
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*", "/mcp", "/.well-known/:path*", "/openapi.json", "/llms.txt", "/llms-full.txt", "/agents.txt", "/server.json"],
};
