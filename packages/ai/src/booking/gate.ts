/**
 * The truth gate for the Before we book card. Pure: no I/O, no clock.
 *
 *  1. The answer must match the strict checklist schema. A skipped item fails
 *     the whole answer (the coverage check), so a term can never silently
 *     disappear from the card.
 *  2. A quote survives only if it appears word for word in the stored page it
 *     cites. Anything else becomes "Not stated".
 *  3. The model writes no numbers. Every figure is read by code from a
 *     verified quote, and every total is computed in integer cents.
 *  4. "++" means 10% service charge then 9% GST, applied only when a verified
 *     quote says "++" or names both service charge and GST.
 */
import {
  BOOKING_TERM_KEYS, BOOKING_TERM_LABELS, BookingReviewModelOutputSchema, allInCents, mentionsPlusPlus,
  type BookingMoney, type BookingTerm, type BookingTermKey,
} from "@wibez/core";
import { extractSgdAmounts, normaliseText, normaliseUrl, parseModelJson, type SourceResult } from "../suggestions/gate";

export type BookingGateResult =
  | { ok: true; terms: BookingTerm[]; money: BookingMoney; dropped: { key: string; reason: string }[] }
  | { ok: false; code: "malformed_output"; reason: string };

export const BOOKING_MALFORMED = "W's answer could not be checked, so no terms are shown. Check the venue's own page before booking.";

const smallest = (amounts: Set<number>) => (amounts.size ? Math.min(...amounts) : null);

/** The quote if it really is in the cited page, else null with the reason. */
function verify(quote: string, sourceUrl: string, pages: Map<string, string>): { ok: true; quote: string; url: string } | { ok: false; reason: string } {
  const q = quote.trim();
  if (!q) return { ok: false, reason: "not_stated" };
  const url = normaliseUrl(sourceUrl);
  const page = url ? pages.get(url) : undefined;
  if (!url || page === undefined) return { ok: false, reason: "source_not_in_pages" };
  if (!page.includes(normaliseText(q))) return { ok: false, reason: "quote_not_in_source" };
  return { ok: true, quote: q, url };
}

export function gateBookingReview(input: { raw: string; pages: readonly SourceResult[]; headcount: number }): BookingGateResult {
  const parsed = BookingReviewModelOutputSchema.safeParse(parseModelJson(input.raw));
  if (!parsed.success) return { ok: false, code: "malformed_output", reason: BOOKING_MALFORMED };
  const out = parsed.data;

  const pages = new Map<string, string>();
  for (const p of input.pages) {
    const u = normaliseUrl(p.url);
    if (u) pages.set(u, normaliseText(`${p.title} ${p.content}`));
  }

  const dropped: { key: string; reason: string }[] = [];
  const verified: Partial<Record<BookingTermKey, string>> = {};
  const terms: BookingTerm[] = BOOKING_TERM_KEYS.map((key) => {
    const v = verify(out[key].quote, out[key].source_url, pages);
    if (!v.ok) {
      if (v.reason !== "not_stated") dropped.push({ key, reason: v.reason });
      return { key, label: BOOKING_TERM_LABELS[key], status: "not_stated" as const, quote: null, source_url: null };
    }
    verified[key] = v.quote;
    return { key, label: BOOKING_TERM_LABELS[key], status: "stated" as const, quote: v.quote, source_url: v.url };
  });
  for (const [i, t] of out.other_terms.entries()) {
    const v = verify(t.quote, t.source_url, pages);
    const label = t.label.replace(/\s+/g, " ").trim().slice(0, 40);
    if (!v.ok || !label) { dropped.push({ key: `other_terms.${i}`, reason: v.ok ? "empty_label" : v.reason }); continue; }
    terms.push({ key: `other_${i}`, label, status: "stated", quote: v.quote, source_url: v.url });
  }

  // ── money: read from verified quotes only ──
  const priceQuote = verified.listed_price ?? "";
  const taxQuote = verified.service_and_tax ?? "";
  const listed = smallest(extractSgdAmounts(priceQuote));
  const taxText = `${priceQuote} ${taxQuote}`.toLowerCase();
  const plusPlus = mentionsPlusPlus(taxText) || (/service charge/.test(taxText) && /\bgst\b/.test(taxText));
  const nett = !plusPlus && /\bnett?\b/.test(taxText);
  const taxes: BookingMoney["taxes"] = plusPlus ? "plus_plus" : nett ? "nett" : "not_stated";
  const perHead = listed === null ? null : allInCents(listed, plusPlus);
  const money: BookingMoney = {
    listed_cents: listed,
    taxes,
    per_head_cents: perHead,
    headcount: input.headcount,
    group_total_cents: perHead === null ? null : perHead * input.headcount,
    deposit_cents: smallest(extractSgdAmounts(verified.deposit ?? "")),
    minimum_spend_cents: smallest(extractSgdAmounts(verified.minimum_spend ?? "")),
  };
  return { ok: true, terms, money, dropped };
}
