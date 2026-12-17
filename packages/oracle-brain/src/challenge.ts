import { declareDiscoveryExtension } from "@x402/extensions/bazaar";
import { PAID_TOOLS, type OracleToolSpec } from "./catalog.js";
import { usdToAtomic, usdcForNetwork, type OracleEnv } from "./env.js";
import { CANONICAL_ORIGIN, isCanonicalHost } from "./canonical.js";
import { clampPrice } from "./catalog.js";

export type PaymentAccept = {
  scheme: "exact";
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds: number;
  extra: { name: "USD Coin"; version: "2" };
};

export type BazaarExtension = {
  bazaar: {
    info: Record<string, unknown>;
    schema?: Record<string, unknown>;
  };
};

export type PaymentRequired = {
  x402Version: 2;
  error: "PAYMENT_REQUIRED";
  accepts: PaymentAccept[];
  resource: {
    url: string;
    description: string;
    mimeType: "application/json";
    serviceName: string;
    tags: string[];
  };
  extensions: BazaarExtension;
};

function inputSchemaFor(tool: OracleToolSpec): {
  properties: Record<string, { type: string; description?: string }>;
  required?: string[];
} {
  const keys = Object.keys(tool.inputExample);
  const properties: Record<string, { type: string; description?: string }> = {};
  for (const k of keys) {
    const v = tool.inputExample[k];
    properties[k] = {
      type: Array.isArray(v) ? "array" : typeof v === "number" ? "number" : "string",
    };
  }
  return {
    properties,
    required: keys.length ? [keys[0]!] : undefined,
  };
}

export function bazaarForTool(tool: OracleToolSpec, transport: "http" | "mcp"): BazaarExtension {
  if (transport === "mcp") {
    return declareDiscoveryExtension({
      toolName: tool.name,
      description: tool.description.slice(0, 500),
      transport: "streamable-http",
      inputSchema: inputSchemaFor(tool),
      example: tool.inputExample,
      output: { example: tool.outputExample },
    } as never) as unknown as BazaarExtension;
  }
  const isGet = tool.httpMethod === "GET";
  return declareDiscoveryExtension({
    method: tool.httpMethod,
    ...(isGet ? {} : { bodyType: "json" as const }),
    input: tool.inputExample,
    inputSchema: inputSchemaFor(tool),
    output: { example: tool.outputExample },
  } as never) as unknown as BazaarExtension;
}

export function buildAccept(env: OracleEnv, priceUsd: number): PaymentAccept {
  return {
    scheme: "exact",
    network: env.network,
    amount: usdToAtomic(priceUsd),
    asset: usdcForNetwork(env.network),
    payTo: env.payTo,
    maxTimeoutSeconds: 60,
    extra: { name: "USD Coin", version: "2" },
  };
}

const LOCAL_DEV_HOST_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|::1)(:\d+)?$/i;

function canonicalHttpBase(env: OracleEnv, requestHost?: string): string {
  // Loopback keeps the URL the client called so a local payer can reach it.
  // Every other host gets the canonical public origin. Facilitators and
  // x402scan probe and settle that public URL.
  const host = (requestHost ?? "").split(",")[0]?.trim().toLowerCase() ?? "";
  if (isLocalDevHost(env.publicBaseUrl) || (host && LOCAL_DEV_HOST_RE.test(host))) {
    return env.publicBaseUrl.replace(/\/$/, "");
  }
  return CANONICAL_ORIGIN.replace(/\/$/, "");
}

function isLocalDevHost(base: string): boolean {
  try {
    const u = new URL(base);
    return LOCAL_DEV_HOST_RE.test(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function buildPaymentRequired(opts: {
  env: OracleEnv;
  tool: OracleToolSpec;
  priceUsd: number;
  transport?: "http" | "mcp";
  resourceUrl?: string;
  requestHost?: string;
}): PaymentRequired {
  const transport = opts.transport ?? "http";
  // The resource URL must be a fetchable HTTPS URL: the facilitator verifies and
  // settles against it, and x402scan compares resource.url against the probed
  // path. `mcp://tool/...` is not fetchable and can never match, so both
  // transports advertise an https URL. Loopback origins are kept as-is so local
  // clients pay the URL they actually called.
  const url =
    opts.resourceUrl ?? `${canonicalHttpBase(opts.env, opts.requestHost)}${opts.tool.httpPath}`;
  return {
    x402Version: 2,
    error: "PAYMENT_REQUIRED",
    accepts: [buildAccept(opts.env, opts.priceUsd)],
    resource: {
      url,
      description: opts.tool.description.slice(0, 500),
      mimeType: "application/json",
      serviceName: opts.tool.serviceName.slice(0, 32),
      tags: opts.tool.tags.slice(0, 5),
    },
    extensions: bazaarForTool(opts.tool, transport),
  };
}

/**
 * Pre-serialized challenge cache: unpaid probes should not re-encode the same
 * base64 JSON per request. Keyed by (tool, price, canonical resource url, version).
 * Values are immutable once built; the map is bounded by paid tool count.
 */
const challengeCache = new Map<string, string>();
const CHALLENGE_CACHE_MAX = 512;

export function cachedPaymentRequired(pr: PaymentRequired): string {
  const key = `${pr.x402Version}|${pr.resource.url}|${pr.accepts[0]?.amount}|${pr.accepts[0]?.network}`;
  const hit = challengeCache.get(key);
  if (hit) return hit;
  const encoded = encodePaymentRequired(pr);
  if (challengeCache.size >= CHALLENGE_CACHE_MAX) {
    const oldest = challengeCache.keys().next().value;
    if (oldest !== undefined) challengeCache.delete(oldest);
  }
  challengeCache.set(key, encoded);
  return encoded;
}

export function clearChallengeCacheForTests(): void {
  challengeCache.clear();
}

export function encodePaymentRequired(pr: PaymentRequired): string {
  return Buffer.from(JSON.stringify(pr), "utf8").toString("base64");
}

export function decodePaymentHeader(header: string | undefined): unknown | null {
  if (!header) return null;
  try {
    const raw = header.trim().startsWith("{")
      ? header
      : Buffer.from(header, "base64").toString("utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export type PaymentHeaderParse =
  | { kind: "absent" }
  | { kind: "invalid" }
  | { kind: "present"; payment: unknown };

export function parsePaymentHeader(header: string | undefined): PaymentHeaderParse {
  const trimmed = header?.trim() ?? "";
  if (!trimmed) return { kind: "absent" };
  const payment = decodePaymentHeader(trimmed);
  if (payment === null) return { kind: "invalid" };
  return { kind: "present", payment };
}

export function paidCatalogRequired(env: OracleEnv): PaymentRequired[] {
  return PAID_TOOLS.map((tool) =>
    buildPaymentRequired({
      env,
      tool,
      priceUsd: clampPrice(tool, undefined, env.maxPriceUsd),
    }),
  );
}
