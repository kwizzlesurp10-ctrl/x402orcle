import { z } from "zod";
import { getTool, type OracleToolSpec } from "./catalog.js";

const oracleAskSchema = z.object({
  question: z.string().trim().min(1),
  audience: z.string().optional(),
});

const oracleDiagnose402Schema = z.object({
  challenge_b64_or_json: z.string().min(1),
  resource_url: z.string().url().optional(),
});

const oracleReviewMcpSchema = z
  .object({
    mcp_url: z.string().url().min(1).optional(),
    deployment_path: z.string().min(1).optional(),
    notes: z.string().optional(),
  })
  .refine((v) => Boolean(v.mcp_url) !== Boolean(v.deployment_path), {
    message: "Provide exactly one of mcp_url (format uri) or deployment_path (minLength 1)",
    path: [],
  });

const nonEmpty = z.string().trim().min(1);

const oracleBazaarRewriteSchema = z
  .object({
    current_description: nonEmpty.optional(),
    buyer_phrases: z.array(nonEmpty).min(1).max(5).optional(),
  })
  .refine((v) => Boolean(v.current_description) || Boolean(v.buyer_phrases?.length), {
    message: "Provide current_description (non-empty) or buyer_phrases (1-5 non-empty phrases)",
    path: [],
  });

const completeOracleTaskSchema = z.object({
  goal: z.string().trim().min(1),
  constraints: z.string().optional(),
});

const SCHEMAS: Record<string, z.ZodType<Record<string, unknown>>> = {
  oracle_ask: oracleAskSchema,
  oracle_diagnose_402: oracleDiagnose402Schema,
  oracle_review_mcp: oracleReviewMcpSchema,
  oracle_bazaar_rewrite: oracleBazaarRewriteSchema,
  complete_oracle_task: completeOracleTaskSchema,
};

export type ConsultInputIssue = { path: string; message: string };

export type ConsultInputValidation =
  | { ok: true; input: Record<string, unknown> }
  | { ok: false; code: "INVALID_REQUEST"; message: string; issues: ConsultInputIssue[] };

function formatIssues(error: z.ZodError): ConsultInputIssue[] {
  return error.issues.map((issue) => ({
    path: issue.path.join(".") || "(root)",
    message: issue.message,
  }));
}


export function preflightToolFromPath(pathname: string): string | undefined {
  const m = /^\/api\/preflight\/([^/]+)$/.exec(pathname);
  if (!m) return undefined;
  return getTool(m[1]!)?.name;
}

/**
 * Convert a tool's zod input schema to a plain JSON Schema (2020-12) suitable
 * for OpenAPI and for advertising to agents. Constraints (minLength, enums,
 * required keys) come from the same zod object the runtime validates with, so
 * the advertised contract cannot drift from behavior.
 */
type ZodDef = {
  type: string;
  shape?: Record<string, unknown> | (() => Record<string, unknown>);
  innerType?: ZodDef;
  element?: ZodDef;
  options?: string[];
  checks?: Array<{ kind?: string; value?: number; length?: number }>;
};

function defOf(schema: unknown): ZodDef {
  return ((schema as { def?: ZodDef } | undefined)?.def ?? {}) as ZodDef;
}

function zodToJsonSchema(schema: unknown, depth = 0): Record<string, unknown> {
  if (depth > 4) return {};
  const def = defOf(schema);
  switch (def.type) {
    case "object": {
      const shape = typeof def.shape === "function" ? def.shape() : def.shape ?? {};
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, value] of Object.entries(shape)) {
        properties[key] = zodToJsonSchema(value, depth + 1);
        const inner = defOf(value);
        if (inner.type !== "optional" && inner.type !== "default") required.push(key);
      }
      const out: Record<string, unknown> = { type: "object", properties };
      if (required.length) out.required = required;
      return out;
    }
    case "optional":
    case "default":
      return zodToJsonSchema(def.innerType, depth + 1);
    case "array":
      return { type: "array", items: zodToJsonSchema(def.element, depth + 1) };
    case "enum":
      return { type: "string", enum: def.options ?? [] };
    case "string": {
      const out: Record<string, unknown> = { type: "string" };
      // zod v3 encodes minLength in a "min" check; some builds put the length
      // on the check object itself, so read both before defaulting.
      const minCheck = def.checks?.find((c) => c.kind === "min");
      const minLength =
        (minCheck as { length?: number } | undefined)?.length ??
        (minCheck as { min?: number } | undefined)?.min;
      if (minLength !== undefined) out.minLength = minLength;
      return out;
    }
    case "number": {
      const out: Record<string, unknown> = { type: "number" };
      const min = def.checks?.find(
        (c) => (c.kind ?? "") === "min" && (c as { value?: number }).value !== undefined,
      );
      if (min?.value !== undefined) out.minimum = min.value;
      return out;
    }
    case "boolean":
      return { type: "boolean" };
    case "union":
    case "discriminatedUnion": {
      const options = (def as { options?: unknown[] }).options ?? [];
      return { anyOf: options.map((o) => zodToJsonSchema(o, depth + 1)) };
    }
    default:
      return {};
  }
}

export function toolInputSchema(tool: OracleToolSpec): Record<string, unknown> {
  const schema = SCHEMAS[tool.name];
  if (!schema) return tool.inputSchema as unknown as Record<string, unknown>;
  const converted = zodToJsonSchema(schema);
  // Fall back to the curated schema when the converter produced nothing usable
  // (unknown zod types or a schema outside the tool catalogue).
  if (!converted || (Object.keys(converted).length === 0 && Object.keys(tool.inputSchema).length)) {
    return tool.inputSchema as unknown as Record<string, unknown>;
  }
  return converted;
}

export function validateConsultInput(
  tool: OracleToolSpec,
  raw: Record<string, unknown>,
): ConsultInputValidation {
  if (tool.tier !== "paid") {
    return { ok: true, input: raw };
  }
  const schema = SCHEMAS[tool.name];
  if (!schema) {
    return { ok: true, input: raw };
  }
  const stripped = { ...raw };
  delete stripped.payment;
  const parsed = schema.safeParse(stripped);
  if (!parsed.success) {
    return {
      ok: false,
      code: "INVALID_REQUEST",
      message: `Invalid request for ${tool.name}`,
      issues: formatIssues(parsed.error),
    };
  }
  return { ok: true, input: parsed.data as Record<string, unknown> };
}

export type PreflightFailure = {
  ok: false;
  tool: string;
  valid: false;
  code: "INVALID_REQUEST" | "UNKNOWN_TOOL";
  message: string;
  issues: ConsultInputIssue[];
};

export type PreflightResult =
  | { ok: true; tool: string; valid: true; input: Record<string, unknown> }
  | PreflightFailure;

/**
 * Deterministic, payment-free schema validation for the low-cost preflight tier.
 * No LLM, no facilitator call, no settlement: pure input checking.
 */
export function preflightConsult(
  toolName: string,
  input: Record<string, unknown>,
): PreflightResult {
  const tool = getTool(toolName);
  if (!tool) {
    return {
      ok: false,
      tool: toolName,
      valid: false,
      code: "UNKNOWN_TOOL",
      message: `UNKNOWN_TOOL:${toolName}`,
      issues: [],
    };
  }
  if (tool.tier !== "paid") {
    return { ok: true, tool: toolName, valid: true, input };
  }
  const validated = validateConsultInput(tool, input);
  if (!validated.ok) {
    return {
      ok: false,
      tool: toolName,
      valid: false,
      code: "INVALID_REQUEST",
      message: validated.message,
      issues: validated.issues,
    };
  }
  return { ok: true, tool: toolName, valid: true, input: validated.input };
}

export function isPaidConsultTool(name: string): boolean {
  const tool = getTool(name);
  return tool?.tier === "paid";
}

/**
 * /api/preflight/{tool} is a free validation route Next resolves from the path
 * segment. Maps an unknown tool to a 404 and a valid tool to its real preflight
 * result instead of a generic 402 challenge.
 */

// Re-exported from the zero-dependency leaf module (./canonical.js) so Edge
// middleware can import canonical routing constants without pulling in
// @x402/extensions, which uses eval and cannot run in the Edge Runtime.
export {
  CANONICAL_ORIGIN,
  CANONICAL_REDIRECT_PATHS,
  isCanonicalHost,
  canonicalUrl,
  TOOL_MANIFEST,
  FREE_TOOLS,
  PAID_TOOLS,
} from "./canonical.js";
