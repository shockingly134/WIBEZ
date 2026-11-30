/**
 * The truth gate for advice on a change request. Pure: no I/O, no clock.
 *
 * A concern counts as verified only when every citation is a quote found word
 * for word in a fetched page, or a fact that is on the plan. Anything less is
 * labelled unverified and its citations are dropped. No outcome rejects.
 */
import { CHANGE_REASON_MAX, ChangeCheckModelOutputSchema, safeAdviceText } from "@wibez/core";
import { normaliseText, parseModelJson } from "../suggestions/gate";
import type { QuoteEvidence } from "../quote-draft/prompt";
import { CHANGE_PLAN_FIELDS, type ChangePlanFacts } from "./prompt";

export type GatedCitation = { kind: "source"; url: string; quote: string } | { kind: "plan"; field: string; quote: string };
export type ChangeGateResult =
  | { outcome: "looks_possible" }
  | { outcome: "concern_verified"; reason: string | null; citations: GatedCitation[] }
  | { outcome: "concern_unverified"; reason: string | null }
  | { outcome: "unusable" };

/** Shorter than this, a single common word would "verify" anything. */
const MIN_QUOTE_CHARS = 12;

export function gateChangeCheck(input: { raw: string; evidence: readonly QuoteEvidence[]; planFacts: ChangePlanFacts }): ChangeGateResult {
  const parsed = ChangeCheckModelOutputSchema.safeParse(parseModelJson(input.raw));
  if (!parsed.success) return { outcome: "unusable" };
  // Nothing the model says about a pass is kept: code writes "looks possible".
  if (parsed.data.verdict === "looks_possible") return { outcome: "looks_possible" };

  const pages = new Map(input.evidence.map((page) => [page.id, page]));
  const citations: GatedCitation[] = [];
  for (const citation of parsed.data.citations) {
    const quote = citation.quote.trim();
    const wanted = normaliseText(quote);
    if (citation.kind === "source") {
      const page = pages.get(citation.source_id);
      if (!page || wanted.length < MIN_QUOTE_CHARS || !normaliseText(`${page.title} ${page.content}`).includes(wanted)) break;
      citations.push({ kind: "source", url: page.url, quote });
    } else {
      const field = CHANGE_PLAN_FIELDS.find((name) => name === citation.plan_field);
      if (!field || !wanted || normaliseText(input.planFacts[field]) !== wanted) break;
      citations.push({ kind: "plan", field, quote });
    }
  }
  const reason = safeAdviceText(parsed.data.reason, CHANGE_REASON_MAX);
  return citations.length && citations.length === parsed.data.citations.length
    ? { outcome: "concern_verified", reason, citations }
    : { outcome: "concern_unverified", reason };
}
