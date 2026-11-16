import { z } from "zod";
import { MAX_EXPENSE_CENTS } from "./split";
import { type WalletRate } from "./wallet-plus";

export const SettlementCreateSchema = z.object({
  to_user_id: z.string().uuid(),
  amount_cents: z.number().int().positive().max(MAX_EXPENSE_CENTS),
  method: z.enum(["paynow", "cash", "other"]).default("paynow"),
  note: z.string().max(280).nullish(),
  idempotency_key: z.string().min(8).max(64).nullish(),
  intent_id: z.string().uuid().nullish(),
  foreign: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/).refine(c => c !== "SGD", "Use the SGD payment option"),
    amount_minor: z.number().int().positive().max(MAX_EXPENSE_CENTS),
    rate_id: z.string().uuid(),
    payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).nullish(),
}).refine(body => !(body.foreign && body.method === "paynow"), "PayNow payments are in SGD");
export type SettlementCreateInput = z.input<typeof SettlementCreateSchema>;
export type SettlementForeignPayment = Omit<WalletRate, "id"> & { amount_minor: number; payment_date: string; rate_id: string };

/** Display precision is ISO minor units; this does not perform money arithmetic. */
export function formatForeignMinor(minor: number, currency: string, digits: number): string {
  if (!Number.isSafeInteger(minor) || minor < 0 || !Number.isInteger(digits) || digits < 0 || digits > 3) throw new Error("Invalid currency amount");
  const scale = 10 ** digits;
  return `${currency} ${Math.floor(minor / scale)}${digits ? `.${String(minor % scale).padStart(digits, "0")}` : ""}`;
}
/** Nearest minor unit is an estimate; preview its exact SGD value before saving. */
export function foreignForSgd(cents: number, rate: Pick<WalletRate, "numerator" | "denominator" | "minor_digits">): number {
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > MAX_EXPENSE_CENTS) throw new Error("Invalid SGD amount");
  const top = BigInt(cents) * BigInt(rate.denominator) * 10n ** BigInt(rate.minor_digits);
  const bottom = BigInt(rate.numerator) * 100n;
  if (top <= 0n || bottom <= 0n) throw new Error("Invalid exchange rate");
  const result = (top * 2n + bottom) / (bottom * 2n);
  if (result <= 0n || result > BigInt(MAX_EXPENSE_CENTS)) throw new Error("Foreign amount is out of range");
  return Number(result);
}
/** Rate-only formatting. Ledger arithmetic always uses the saved rational. */
export function settlementRateLabel(rate: Pick<WalletRate, "currency" | "numerator" | "denominator">): string {
  const top = BigInt(rate.numerator), bottom = BigInt(rate.denominator);
  if (top <= 0n || bottom <= 0n) throw new Error("Invalid exchange rate");
  const scaled = (top * 1000000n * 2n + bottom) / (bottom * 2n);
  const fraction = String(scaled % 1000000n).padStart(6, "0").replace(/0+$/, "");
  return `1 ${rate.currency} = ${scaled / 1000000n}${fraction ? `.${fraction}` : ""} SGD`;
}
