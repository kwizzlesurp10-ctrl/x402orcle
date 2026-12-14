import { z } from "zod";

export type StructuredCitation = { source: string; url: string };

/**
 * Render a structured citation list as deterministic prose.
 * Order, count and content are exactly the input array — no model involvement —
 * so `human` can never drift from the authoritative `citations`.
 * Entries with an unusable URL are dropped rather than emitted.
 */
export function formatCitationsForHuman(citations: readonly StructuredCitation[]): string {
  const usable = citations.filter((c) => Boolean(c?.source?.trim()) && /^https?:\/\//i.test(c?.url ?? ""));
  if (usable.length === 0) return "No citations.";
  const lines = usable.map((c, i) => `${i + 1}. ${c.source.trim()} — ${c.url.trim()}`);
  return `References (${usable.length}):\n${lines.join("\n")}`;
}

/**
 * Append the structured citation block to a narrative, stripping the model's own
 * citation prose first so the block is authoritative and non-duplicated.
 * Keeps the core answer (wisdom / implementation_prompt / risk) intact.
 */
export function attachStructuredCitations(narrative: string, citations: readonly StructuredCitation[]): string {
  const body = String(narrative ?? "");
  // Drop any trailing model-authored citation block ("Sources:", "References:", "Citations:" + URLs).
  const stripped = body
    .replace(/\n?\s*\n?\s*(Sources?|References?|Citations?)\s*:\s*\n?((?:[-*]\s*https?:\/\/\S+\s*\n?)+)/gi, "")
    .trim();
  const block = formatCitationsForHuman(citations);
  const normalized = stripped.replace(/\s*$/, "");
  // Avoid appending twice if the narrative already ends with an identical block.
  if (normalized.endsWith(block)) return normalized;
  return `${normalized}\n\n${block}`;
}

export const WisdomEnvelopeSchema = z.object({
  verdict: z.string().min(1),
  wisdom: z.string().min(1),
  implementation_prompt: z.string().min(1),
  risk: z.string().min(1),
  citations: z.array(z.object({ source: z.string().min(1), url: z.string().url() })),
  receipt: z
    .object({
      tool: z.string(),
      priceUsd: z.number(),
      network: z.string(),
      payTo: z.string(),
      mode: z.enum(["demo", "live"]),
      settlementId: z.string().optional(),
      transaction: z.string().optional(),
      payer: z.string().optional(),
      paidAt: z.string(),
      bazaarIndexing: z
        .object({
          status: z.string(),
          rejectedReason: z.string().optional(),
          source: z.string(),
        })
        .optional(),
      discoveryBackfilled: z.object({ resource: z.boolean(), bazaar: z.boolean() }).optional(),
    })
    .optional(),
  human: z.string(),
  agent: z.record(z.string(), z.unknown()),
});

export type WisdomEnvelope = z.infer<typeof WisdomEnvelopeSchema>;

/**
 * Build a WisdomEnvelope.
 *
 * `citations` is required and authoritative. `human` is ALWAYS reconciled to
 * exactly those entries: any supplied narrative gets the structured block
 * appended (after stripping the model's own citation prose), and the default
 * narrative is built from the core fields first. This guarantees humans never
 * receive a citation list that omits or contradicts the structured field.
 */
export function envelope(
  partial: Omit<WisdomEnvelope, "human" | "agent" | "citations"> & {
    human?: string;
    agent?: Record<string, unknown>;
    citations: StructuredCitation[];
  },
): WisdomEnvelope {
  // `citations` is required at the call site and is the single authoritative
  // source: the narrative is always reconciled to exactly these entries.
  const citations: StructuredCitation[] = partial.citations.map((c) => ({
    source: String(c.source).trim(),
    url: String(c.url).trim(),
  }));

  // If the caller supplied a narrative, append the structured block; if not,
  // build the default narrative from the core fields and then attach.
  const base =
    partial.human ??
    `${partial.verdict}\n\n${partial.wisdom}\n\nImplementation prompt:\n${partial.implementation_prompt}\n\nRisk: ${partial.risk}`;

  const human = attachStructuredCitations(base, citations);
  const agent =
    partial.agent ??
    {
      verdict: partial.verdict,
      wisdom: partial.wisdom,
      implementation_prompt: partial.implementation_prompt,
      risk: partial.risk,
      citations,
      receipt: partial.receipt,
    };
  return WisdomEnvelopeSchema.parse({ ...partial, citations, human, agent });
}
