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
