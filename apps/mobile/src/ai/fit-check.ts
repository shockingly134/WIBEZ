import type { FitVerdict, FitVerdictModelOutput } from "@wibez/core";

/**
 * "Would this work for me?", the pure half. Runs only on the member's device
 * (fit_check is only_on_device): their limits and their own words never leave
 * it, and the answer is shown only to them.
 *
 * Code checks first, from numbers it can trust. The model then judges only
 * the member's own note against the venue text, and its evidence quote must
 * appear in one of the two, or the answer becomes "unknown".
 */

export type FitLimits = { limitCents: number | null; comfortCents: number | null; halalRequired: boolean };
export type FitOption = { perHeadCents: number | null; halalStated: boolean; venueText: string };
export type FitResult = { verdict: FitVerdict; reason: string; evidence: string | null; by: "code" | "model" };

export const FIT_SYSTEM_PROMPT = [
  "You privately help one person decide if a group outing suits them.",
  "Compare ONLY their note with the venue text. Do not consider price; that is already checked.",
  "verdict: fits, stretch (possible with a compromise), clash (their note rules it out) or unknown (the venue text does not say).",
  "reason: one short friendly sentence for them. evidence_quote: copy the exact words from the venue text or their note that decided it, or \"\" if none.",
].join(" ");

const money = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

/** The checks code can make with certainty. null when nothing rules it out on price or halal. */
export function codeVerdict(limits: FitLimits, option: FitOption): FitResult | null {
  if (option.perHeadCents !== null && limits.limitCents !== null && option.perHeadCents > limits.limitCents) {
    return { verdict: "clash", reason: `${money(option.perHeadCents)} a person is over your ${money(limits.limitCents)} limit.`, evidence: null, by: "code" };
  }
  if (limits.halalRequired && !option.halalStated) {
    return { verdict: "unknown", reason: "The venue doesn't say it's halal. Check with them first.", evidence: null, by: "code" };
  }
  if (option.perHeadCents !== null && limits.comfortCents !== null && option.perHeadCents > limits.comfortCents) {
    return { verdict: "stretch", reason: `${money(option.perHeadCents)} a person is above your comfy ${money(limits.comfortCents)}.`, evidence: null, by: "code" };
  }
  return null;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKC").replace(/\s+/g, " ").trim();

/** The model's answer, kept only when its evidence is really in the note or the venue text. */
export function checkModelVerdict(out: FitVerdictModelOutput, note: string, venueText: string): FitResult {
  const quote = norm(out.evidence_quote);
  if (out.verdict !== "unknown" && (!quote || !(norm(note).includes(quote) || norm(venueText).includes(quote)))) {
    return { verdict: "unknown", reason: "W couldn't point to anything that settles it. Check the venue's page.", evidence: null, by: "model" };
  }
  return { verdict: out.verdict, reason: out.reason.trim().slice(0, 140), evidence: out.evidence_quote.trim() || null, by: "model" };
}

const RANK: Record<FitVerdict, number> = { clash: 3, stretch: 2, unknown: 1, fits: 0 };

/** The stricter of the code and model answers. */
export function combine(code: FitResult | null, model: FitResult | null): FitResult {
  if (code && model) return RANK[code.verdict] >= RANK[model.verdict] ? code : model;
  return code ?? model ?? { verdict: "unknown", reason: "Not enough to go on. Check the venue's page.", evidence: null, by: "code" };
}

export function fitPrompt(note: string, venueText: string): string {
  return `MY NOTE (private):\n${note.trim() || "(none)"}\n\nVENUE TEXT:\n${venueText.trim()}\n\nReturn the JSON verdict now.`;
}
