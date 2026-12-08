import { NextResponse } from "next/server";
import serverManifest from "../../../../server.json";

export function GET() {
  return NextResponse.json(serverManifest, {
    headers: {
      "access-control-allow-origin": "*",
      "cache-control": "public, max-age=300",
    },
  });
}
