/**
 * AI advice on a change request (docs/PLAN-LIFECYCLE.md, "Change suggestions").
 *
 * Advice never blocks, rejects or delays a request: the request is waiting for
 * the admin from the moment it is sent, and this is only attached to it. It is
 * shown to the admin alone.
 */
import { z } from "zod";
import { CHANGE_DEVICE_REASON_MAX, ChangeAdviceVerdictSchema, type ChangeAdviceVerdict } from "./hybrid";
import type { ChangeSuggestion } from "./change-suggestions";

/** `pending` until the organiser's browser finishes; it may never do so, and nothing waits for it. */
export type ChangeAdviceState = "pending" | "off" | "unavailable" | "looks_possible" | "concern_verified" | "concern_unverified";

/** A quote found word for word in a fetched page, or a fact that was on the plan. */
export type ChangeCitation =
  | { kind: "source"; url: string; quote: string; checked_at: string }
  | { kind: "plan"; field: string; quote: string; checked_at: string };

export type ChangeAdvice = {
  suggestion_id: string;
  state: ChangeAdviceState;
  /** Why there is no advice, as a code. */
  error: string | null;
  /** The model's own words. Never checked, even beside a verified quote. */
  reason: string | null;
  /** Only ever filled for `concern_verified`. */
  citations: ChangeCitation[];
  /** Pages that were fetched for the check. */
  sources: { url: string; title: string }[];
  checked_at: string | null;
  device_verdict: ChangeAdviceVerdict | null;
  device_reason: string | null;
  created_at: string;
};

/** Words AI may never say about a plan; "looks possible" is written by code only. */
const BANNED_ADVICE_WORDS = /(possible|availab|booked|reserved|confirmed)/i;

/** One line of model text, or null when there is none or it claims too much. */
export function safeAdviceText(raw: string, max: number): string | null {
  const text = raw.replace(/\s+/g, " ").trim();
  return !text || BANNED_ADVICE_WORDS.test(text) ? null : text.slice(0, max);
}

/** After this long a check that has not answered is shown as unfinished. Nothing else changes. */
const PENDING_GIVE_UP_MS = 10 * 60_000;

export function changeAdviceHeadline(advice: ChangeAdvice, now: number): string {
  switch (advice.state) {
    case "pending":
      return now - Date.parse(advice.created_at) < PENDING_GIVE_UP_MS
        ? "W is still checking. You can decide now." : "No advice: W's check did not finish.";
    case "off": return "No advice: W is off.";
    case "unavailable": return "No advice: W could not check this one.";
    case "looks_possible": return "W (AI): looks possible. Not a confirmation.";
    case "concern_verified": return "W (AI) raised a concern. Quote found on the source below.";
    case "concern_unverified": return "W (AI) raised a concern. Unverified: no source backs it.";
  }
}

/** The change request as sent back to its organiser: whether the app should run W's advice. */
export type SubmittedChangeSuggestion = ChangeSuggestion & { ai_check: boolean };

/** The cloud step's input, built by the server. */
export type ChangeCheckModelInput = { suggestion_id: string; claim: string; system: string; prompt: string; schema: Record<string, unknown> };

export const ChangeCheckSubmitSchema = z.object({
  claim: z.string().uuid(), raw: z.string().max(20_000), source: z.literal("in_cloud"), model: z.string().min(1).max(120),
}).strict();
export type ChangeCheckSubmit = z.infer<typeof ChangeCheckSubmitSchema>;

/** `claim` is absent when the app gave up before asking for the model input. */
export const ChangeCheckFailedSchema = z.object({
  claim: z.string().uuid().optional(),
  code: z.enum(["offline", "cloud_off", "model_error", "unsupported", "unusable_answer"]),
}).strict();
export type ChangeCheckFailed = z.infer<typeof ChangeCheckFailedSchema>;

export const DeviceCheckSchema = z.object({
  verdict: ChangeAdviceVerdictSchema, reason: z.string().max(CHANGE_DEVICE_REASON_MAX),
}).strict();
export type DeviceCheck = z.infer<typeof DeviceCheckSchema>;
