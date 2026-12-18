import type { MetadataRoute } from "next";
import { CANONICAL_ORIGIN } from "@x402orcle/oracle-brain";

export default function robots(): MetadataRoute.Robots {
  const baseUrl = CANONICAL_ORIGIN;

  const discoveryEndpoints = [
    "/",
    "/.well-known/",
    "/.well-known/x402",
    "/.well-known/agent-card.json",
    "/.well-known/agents.json",
    "/.well-known/mcp.json",
    "/.well-known/mcp",
    "/.well-known/funding.json",
    "/llms.txt",
    "/llms-full.txt",
    "/agents.txt",
    "/openapi.json",
    "/mcp",
    "/jsonld",
    "/health",
    "/api/health",
    "/api/pricing",
    "/api/consult/",
  ];

  const aiBots = [
    "GPTBot",
    "ChatGPT-User",
    "OAI-SearchBot",
    "ClaudeBot",
    "Claude-Web",
    "anthropic-ai",
    "PerplexityBot",
    "ExaBot",
    "FirecrawlAgent",
    "Googlebot",
    "Google-Extended",
    "bingbot",
    "CCBot",
    "Meta-ExternalAgent",
    "Cohere-ai",
    "Applebot",
    "Applebot-Extended",
    "Bytespider",
    "Diffbot",
  ];

  const uniqueDiscovery = [...new Set(discoveryEndpoints)];

  return {
    rules: [
      {
        userAgent: "*",
        allow: uniqueDiscovery,
        disallow: ["/v1/demo/mint-payment"],
      },
      {
        userAgent: aiBots,
        allow: uniqueDiscovery,
        disallow: ["/v1/demo/mint-payment"],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
