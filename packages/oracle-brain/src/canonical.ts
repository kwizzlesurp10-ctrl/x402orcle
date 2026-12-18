// Zero-dependency leaf: no catalog, no bazaar extension, no Node-only imports.
// Imported by middleware.ts (Edge) and challenge.ts so Edge bundles never pull
// @x402/extensions (which uses eval and cannot run in Edge Runtime).

export const CANONICAL_ORIGIN = "https://oracle.kwizzlesurp.com";

/** Redirect (308) every non-canonical host on API/discovery surfaces to the canonical origin. */
export const CANONICAL_REDIRECT_PATHS = [
  /^\/api\/(?!health\/?$|pricing\/?$).*/,
  /^\/api\/health$/,
  /^\/api\/pricing$/,
  /^\/mcp$/,
  /^\/\.well-known\/(?!x402-trust\.txt$|402index-verify\.txt$).*/,
  /^\/openapi\.json$/,
  /^\/llms(\-full)?\.txt$/,
  /^\/agents\.txt$/,
  /^\/server\.json$/,
];

const LOCAL_HOSTS = new Set([
  "localhost:3000",
  "127.0.0.1:3000",
  "127.0.0.1:4021",
]);

/** Any loopback/localhost origin is local dev and must not redirect to the public domain. */
function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  const bare = h.split(":")[0]!;
  return bare === "localhost" || bare === "127.0.0.1" || bare === "0.0.0.0" || bare === "::1";
}

export function isCanonicalHost(
  host: string | null | undefined,
  canonical: string = CANONICAL_ORIGIN,
): boolean {
  if (!host) return false;
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (LOCAL_HOSTS.has(h) || isLoopbackHost(h)) return true;
  const stripped = canonical.trim().toLowerCase();
  const canonicalHost = stripped.replace(/^https?:\/\//, "").replace(/\/$/, "");
  // Compare hostnames, ignoring an explicit default port; non-default ports are not canonical.
  const [hostOnly, port] = h.split(":");
  const [canonicalOnly, canonicalPort] = canonicalHost.split(":");
  const canonicalPortIsDefault = !canonicalPort || canonicalPort === "443";
  if (canonicalPortIsDefault && port && port !== "443") return false;
  return hostOnly === canonicalOnly;
}


// Tool manifest used by Edge middleware: names, tiers, HTTP paths only.
// Generated from the same catalog as the runtime so the shipped list cannot drift.
export interface ToolManifestEntry {
  name: string;
  tier: "free" | "paid";
  httpPath: string;
  httpMethod: "GET" | "POST";
}

export const TOOL_MANIFEST: readonly ToolManifestEntry[] = [
  { name: "oracle_health", tier: "free", httpPath: "/api/health", httpMethod: "GET" },
  { name: "oracle_pricing", tier: "free", httpPath: "/api/pricing", httpMethod: "GET" },
  { name: "oracle_ask", tier: "paid", httpPath: "/api/consult/oracle_ask", httpMethod: "POST" },
  { name: "oracle_diagnose_402", tier: "paid", httpPath: "/api/consult/oracle_diagnose_402", httpMethod: "POST" },
  { name: "oracle_review_mcp", tier: "paid", httpPath: "/api/consult/oracle_review_mcp", httpMethod: "POST" },
  { name: "oracle_bazaar_rewrite", tier: "paid", httpPath: "/api/consult/oracle_bazaar_rewrite", httpMethod: "POST" },
  { name: "complete_oracle_task", tier: "paid", httpPath: "/api/consult/complete_oracle_task", httpMethod: "POST" },
] as const;

export const FREE_TOOLS = TOOL_MANIFEST.filter((t) => t.tier === "free").map((t) => t.name);
export const PAID_TOOLS = TOOL_MANIFEST.filter((t) => t.tier === "paid").map((t) => t.name);

export function canonicalUrl(path: string): string {
  return `${CANONICAL_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;
}
