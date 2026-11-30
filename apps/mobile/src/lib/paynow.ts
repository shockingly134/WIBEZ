/**
 * What a screen may offer for paying an accepted quote. No network, no React.
 * The API decides again on every call; this only picks what to show.
 */

export type PaymentRow = {
  id: string; kind: string; rail: string; status: string; amount_cents: number;
  user_id: string; collection_mode: "single" | "per_member"; checkout_status: string | null;
};

export type PaynowFacts = {
  /** The plan's payment rows, oldest first. */
  rows: readonly PaymentRow[];
  quote: { status: string; total_cents: number; expires_at: string } | null;
  planStatus: string;
  paid: boolean;
  /** Secure card checkout is connected. */
  cardsAvailable: boolean;
  now: number;
};

export type PaynowState =
  | { kind: "paid" }
  | { kind: "closed" }
  /** Someone says they sent it; WIBEZ has not confirmed. */
  | { kind: "claimed"; amount_cents: number }
  /** Past the quote's deadline. `claim_payment_id`: bank instructions were issued, so money may already be on its way. */
  | { kind: "expired"; claim_payment_id: string | null }
  | { kind: "pay_screen"; reason: "per_member" | "checkout" | "secure" }
  | { kind: "show_qr"; amount_cents: number; received_cents: number; not_received: boolean };

const OPEN = ["pending", "authorized"];
const activity = (rows: readonly PaymentRow[]) => rows.filter((r) => r.kind === "activity" && r.status !== "cancelled");

/** The one-payer payment to show: the open one, else the newest. Rows arrive oldest first. */
export function currentSinglePayment<T extends PaymentRow>(rows: readonly T[]): T | undefined {
  const single = activity(rows).filter((r) => r.collection_mode === "single") as T[];
  return [...single].reverse().find((r) => OPEN.includes(r.status)) ?? single.at(-1);
}

export function paynowState({ rows, quote, planStatus, paid, cardsAvailable, now }: PaynowFacts): PaynowState {
  if (paid) return { kind: "paid" };
  if (!quote || quote.status !== "accepted" || ["cancelled", "declined", "expired"].includes(planStatus)) return { kind: "closed" };
  const live = activity(rows);
  if (live.some((r) => r.collection_mode === "per_member")) return { kind: "pay_screen", reason: "per_member" };
  if (live.some((r) => ["creating", "open", "paid"].includes(r.checkout_status ?? ""))) return { kind: "pay_screen", reason: "checkout" };

  const current = currentSinglePayment(live);
  const open = current && OPEN.includes(current.status) ? current : undefined;
  if (open?.status === "authorized") return { kind: "claimed", amount_cents: open.amount_cents };
  if (new Date(quote.expires_at).getTime() <= now) {
    return { kind: "expired", claim_payment_id: open?.rail === "paynow" ? open.id : null };
  }
  if (open && open.rail !== "paynow") return { kind: "pay_screen", reason: "secure" };
  if (cardsAvailable && !live.some((r) => r.rail === "paynow")) return { kind: "pay_screen", reason: "secure" };

  const received = live.filter((r) => r.status === "captured").reduce((sum, r) => sum + r.amount_cents, 0);
  return {
    kind: "show_qr",
    amount_cents: open?.amount_cents ?? quote.total_cents - received,
    received_cents: received,
    not_received: current?.status === "failed",
  };
}
