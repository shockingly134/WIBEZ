import { QuoteDraftModelOutputSchema, type GatedQuoteDraft, type QuoteDraftSnapshot } from "@wibez/core";
import { extractSgdAmounts, normaliseText, parseModelJson } from "../suggestions/gate";
import type { QuoteEvidence } from "./prompt";

const MAX_CENTS = 2_147_483_647;
const BASIS = {
  per_person: /\bper\s+(?:person|pax|guest|head)\b|\/\s*(?:pax|person)\b/i,
  per_booking: /\bper\s+(?:booking|room|session)\b|\/\s*(?:booking|room|session)\b/i,
  per_hour: /\bper\s+hour\b|\/\s*(?:hour|hr)\b/i,
};

/** Evidence does not prove suitability or availability; it is only an admin proposal. */
export function gateQuoteDraft(input: { raw: string; evidence: readonly QuoteEvidence[]; snapshot: QuoteDraftSnapshot }):
  { ok: true; draft: GatedQuoteDraft } | { ok: false; code: "quote_draft_malformed"; reason: string } {
  const parsed = QuoteDraftModelOutputSchema.safeParse(parseModelJson(input.raw));
  if (!parsed.success) return { ok: false, code: "quote_draft_malformed", reason: "The cloud draft did not match the evidence format." };
  const sources = new Map(input.evidence.map(page => [page.id, page]));
  const warnings = new Set<string>(["Admin must verify the exact outlet, date, package applicability and live availability before approval."]);
  const line_items: GatedQuoteDraft["line_items"] = [];
  const terms: GatedQuoteDraft["terms"] = [];
  const verify = (sourceId: string, quote: string) => {
    const page = sources.get(sourceId);
    return page && normaliseText(`${page.title} ${page.content}`).includes(normaliseText(quote)) ? page : null;
  };
  const seen = new Set<string>();
  for (const line of parsed.data.lines) {
    const page = verify(line.source_id, line.price_quote);
    if (!page) { warnings.add("A proposed price was omitted because its source or quoted text could not be verified."); continue; }
    const amounts = extractSgdAmounts(line.price_quote);
    if (amounts.size !== 1 || !amounts.has(line.amount_cents) || !BASIS[line.basis].test(line.price_quote)
      || /\b(?:deposit|minimum\s+spend|from|starting|up\s+to|between)\b/i.test(line.price_quote)
      || /\d\s*(?:–|—|\bto\b)\s*\$?\d/i.test(line.price_quote)) {
      warnings.add("An ambiguous price, range, unit or non-booking charge needs manual admin pricing."); continue;
    }
    const duration = (Date.parse(input.snapshot.chosen_window.end) - Date.parse(input.snapshot.chosen_window.start)) / 3_600_000;
    const qty = line.basis === "per_person" ? input.snapshot.headcount : line.basis === "per_booking" ? 1 : duration;
    if (!Number.isSafeInteger(qty) || qty < 1 || !Number.isSafeInteger(qty * line.amount_cents) || qty * line.amount_cents > MAX_CENTS) {
      warnings.add("The price quantity or total needs manual admin calculation."); continue;
    }
    const key = `${page.url}:${line.price_quote}:${line.basis}`;
    if (seen.has(key)) continue;
    seen.add(key);
    line_items.push({ label: "Venue cost", qty, unit_cents: line.amount_cents, source_url: page.url, price_quote: line.price_quote, basis: line.basis });
    if (/\+\+|service\s+charge|\bgst\b|\btax(?:es)?\b/i.test(line.price_quote))
      warnings.add("This price mentions tax or service charge. The admin must enter the applicable charges explicitly; no tax was added automatically.");
  }
  for (const term of parsed.data.terms) {
    const page = verify(term.source_id, term.quote);
    if (!page) { warnings.add("An unsupported term was omitted from the draft."); continue; }
    terms.push({ kind: term.kind, source_url: page.url, quote: term.quote });
  }
  if (!terms.some(term => term.kind === "tax")) warnings.add("Tax and service-charge treatment needs admin verification.");
  for (const missing of parsed.data.missing_fields) warnings.add(`Needs admin verification: ${missing.replaceAll("_", " ")}.`);
  if (!line_items.length) warnings.add("No unambiguous source-supported booking price was found. The admin must obtain and enter the price.");
  return { ok: true, draft: { line_items, terms, warnings: [...warnings] } };
}
