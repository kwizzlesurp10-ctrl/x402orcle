import { NextRequest, NextResponse } from "next/server";
import { preflightConsult, isPaidConsultTool, getTool } from "@x402orcle/oracle-brain";

export const dynamic = "force-dynamic";
export const preferredRegion = "fra1";
export const runtime = "nodejs";

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ tool: string }> },
) {
  const { tool } = await ctx.params;
  const spec = getTool(tool);
  if (!spec) {
    return NextResponse.json(
      { ok: false, tool, valid: false, code: "UNKNOWN_TOOL", message: `UNKNOWN_TOOL:${tool}`, issues: [] },
      { status: 404, headers: { "content-type": "application/json" } },
    );
  }

  let input: Record<string, unknown> = {};
  try {
    const raw = await req.text();
    if (raw.trim()) input = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      {
        ok: false,
        tool,
        valid: false,
        code: "INVALID_REQUEST",
        message: "Request body must be valid JSON",
        issues: [{ path: "(root)", message: "Invalid JSON" }],
      },
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }

  const result = preflightConsult(tool, input);
  const paid = isPaidConsultTool(tool);

  return NextResponse.json(
    {
      ...result,
      tier: spec.tier,
      priceUsd: spec.priceUsd,
      payable: paid && result.ok,
      note: result.ok
        ? paid
          ? `Inputs valid. Pay $${spec.priceUsd} USDC on ${"eip155:8453"} and retry with PAYMENT-SIGNATURE.`
        : "Free tool; no payment required."
        : "Fix the listed issues; nothing was charged and nothing was executed.",
      paymentHint: paid
        ? "No payment header was read or accepted by this endpoint."
        : undefined,
    },
    {
      status: result.ok ? 200 : 400,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    },
  );
}

export async function GET(req: NextRequest) {
  const tool = req.nextUrl.pathname.split("/").pop() ?? "";
  const input: Record<string, unknown> = {};
  for (const [key, value] of req.nextUrl.searchParams.entries()) {
    if (key === "input") {
      try {
        input.body = JSON.parse(value) as unknown;
      } catch {
        input[key] = value;
      }
      continue;
    }
    input[key] = value;
  }
  // The HTTP layer (middleware/edge) may pass a single "input" query param
  // holding the JSON body; accept both that and top-level params.
  const merged =
    input.body && typeof input.body === "object"
      ? { ...(input.body as Record<string, unknown>), ...input }
      : input;
  const result = preflightConsult(tool, merged);
  return NextResponse.json(result, {
    status: result.ok ? 200 : 400,
    headers: { "content-type": "application/json" },
  });
}