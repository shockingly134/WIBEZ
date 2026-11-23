import {
  BookingReviewCardMetaSchema, type BookingFitNote, type BookingMoney, type BookingReview, type BookingReviewCardMeta,
  type ChatMessage, type SuggestionRanking,
} from "@wibez/core";
import { money } from "./format";

/**
 * Words and pure helpers for the Before we book card and the ranked options.
 * Every figure shown comes from the server's money (integer cents computed in
 * code); nothing here does arithmetic beyond formatting.
 */
export const BOOKING_COPY = {
  title: "Before we book",
  checkTerms: "Check terms first",
  checking: "W is reading the venue's terms…",
  cloudBadge: "Cloud: venue pages only",
  deviceBadge: "On this device",
  notStated: "Not stated, ask the venue",
  money: "Money",
  terms: "Terms",
  perHead: "Per person",
  groupTotal: "Group total",
  deposit: "Deposit",
  minimumSpend: "Minimum spend",
  listed: "Listed price",
  plusPlus: "Includes 10% service charge and 9% GST",
  nett: "Nett price, taxes included",
  taxesNotStated: "Service charge and GST not stated",
  priceNotListed: "Price not listed",
  sources: "Checked from",
  ack: (total: string, n: number) => `I've read the terms and the total of ${total} for ${n} ${n === 1 ? "person" : "people"}.`,
  ackNoTotal: (n: number) => `I've read the terms. The price isn't listed, so I'll confirm it with the venue for ${n} ${n === 1 ? "person" : "people"}.`,
  confirmTitle: "Send the booking request?",
  confirmSend: "Send booking request",
  confirmBack: "Go back",
  requestSent: "Request sent",
  requestSentLine: "The booking request is in the queue. Nothing is final until the venue says yes.",
  objections: (down: number) => `${down} ${down === 1 ? "person" : "people"} reacted Not for me on this option.`,
  failed: "Couldn't check the terms. Check the venue's own page before booking.",
  staleNote: "Checked more than a day ago: check again before booking.",
  bestFit: "Best fit for the group",
  fitsCount: (n: number, of: number) => `${n} of ${of} can make it`,
  rankedBy: "Ranked by budgets, travel and votes. Nobody's limits are shown.",
} as const;

export function bookingReviewCardMeta(message: Pick<ChatMessage, "kind" | "meta" | "deleted">): BookingReviewCardMeta | null {
  if (message.deleted || message.kind !== "host") return null;
  const parsed = BookingReviewCardMetaSchema.safeParse(message.meta);
  return parsed.success ? parsed.data : null;
}

export function taxesLine(m: BookingMoney): string {
  return m.taxes === "plus_plus" ? BOOKING_COPY.plusPlus : m.taxes === "nett" ? BOOKING_COPY.nett : BOOKING_COPY.taxesNotStated;
}

/** The money rows, in reading order. A row with no figure is left out, except the per-person price. */
export function moneyRows(m: BookingMoney): { label: string; value: string; strong?: boolean }[] {
  const rows: { label: string; value: string; strong?: boolean }[] = [];
  if (m.listed_cents !== null && m.taxes === "plus_plus") rows.push({ label: BOOKING_COPY.listed, value: `${money(m.listed_cents)}++` });
  rows.push({ label: BOOKING_COPY.perHead, value: m.per_head_cents === null ? BOOKING_COPY.priceNotListed : money(m.per_head_cents) });
  if (m.group_total_cents !== null) rows.push({ label: `${BOOKING_COPY.groupTotal} (${m.headcount})`, value: money(m.group_total_cents), strong: true });
  if (m.deposit_cents !== null) rows.push({ label: BOOKING_COPY.deposit, value: money(m.deposit_cents) });
  if (m.minimum_spend_cents !== null) rows.push({ label: BOOKING_COPY.minimumSpend, value: money(m.minimum_spend_cents) });
  return rows;
}

/** The private line under the card. Computed on this device from this member's limits only. */
export function fitNoteText(note: BookingFitNote): { text: string; tone: "good" | "warn" | "bad" | "neutral" } {
  switch (note.kind) {
    case "over_limit": return { text: `Over your limit by ${money(note.by_cents)}`, tone: "bad" };
    case "above_comfort": return { text: `Above your comfort budget by ${money(note.by_cents)}`, tone: "warn" };
    case "fits": return { text: "Fits your budget", tone: "good" };
    case "no_budget": return { text: "You haven't set a budget for this group", tone: "neutral" };
    case "price_not_listed": return { text: "Price not listed, so W can't check it against your budget", tone: "neutral" };
  }
}

export function isStale(review: Pick<BookingReview, "checked_at">, now: number, hours = 24): boolean {
  return now - Date.parse(review.checked_at) > hours * 3_600_000;
}

/** Options in the engine's order; anything the ranking didn't cover keeps its place at the end. */
export function rankedOrder<T extends { id: string }>(options: readonly T[], ranking: SuggestionRanking | null): T[] {
  if (!ranking || ranking.mode === "too_few_members") return [...options];
  const pos = new Map(ranking.order.map((id, i) => [id, i]));
  return [...options].sort((a, b) => (pos.get(a.id) ?? 99) - (pos.get(b.id) ?? 99));
}
