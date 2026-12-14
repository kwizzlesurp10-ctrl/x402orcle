import { NextRequest, NextResponse } from "next/server";
import { allowHeader, handleA2aJsonRpc, methodNotAllowedBody } from "@x402orcle/oracle-brain";
import { oracleEnv } from "../../lib/env";

export const dynamic = "force-dynamic";
export const preferredRegion = "fra1";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const env = oracleEnv();
  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
      { status: 400, headers: { "access-control-allow-origin": "*" } },
    );
  }
  const result = await handleA2aJsonRpc({
    env,
    body: body as {
      jsonrpc?: string;
      id?: unknown;
      method?: string;
      params?: Record<string, unknown>;
    },
  });
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { "access-control-allow-origin": "*" },
  });
}

export function GET(req: NextRequest) {
  const url = new URL(req.url);
  // A2A 0.3 JSON-RPC binding is POST-only. Returning a bare 405 makes the
  // endpoint look broken to discovery tools, so GET /a2a returns the agent
  // card and method list instead — still no execution of a request.
  const base = url.origin.replace(/\/$/, "");
  return NextResponse.json(
    {
      service: "x402 Oracle",
      a2a: {
        transport: "JSONRPC",
        binding: "A2A 0.3 JSON-RPC 2.0",
        endpoint: `${base}/a2a`,
        method: "POST",
        methods: ["message/send", "SendMessage", "tasks/get", "GetTask", "help", "getCapabilities"],
        agentCard: `${base}/.well-known/agent-card.json`,
        docs: `${base}/llms.txt`,
      },
      note: "POST JSON-RPC to /a2a to send a message or get a task. GET /a2a is discovery only.",
    },
    {
      status: 200,
      headers: { "content-type": "application/json", "access-control-allow-origin": "*", allow: "POST, OPTIONS" },
    },
  );
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "POST, OPTIONS",
      "access-control-allow-headers": "content-type, authorization",
    },
  });
}
