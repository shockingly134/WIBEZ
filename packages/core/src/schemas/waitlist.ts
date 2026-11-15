import { z } from "zod";
import { looksLikeEmail, normaliseEmail } from "../auth-otp";

/**
 * `POST /waitlist` — table waitlist_signups (migration 0028). Public. The
 * address is trimmed and lower-cased before it is stored, and consent must be
 * the literal `true`: a missing, false or "yes" consent is refused.
 */
export const WAITLIST_SOURCE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/;

export const WaitlistSignupSchema = z.object({
  email: z.string().max(320).refine(looksLikeEmail, "That does not look like an email address")
    .transform(normaliseEmail),
  consent: z.literal(true, { errorMap: () => ({ message: "Tick the box to agree before joining" }) }),
  source: z.string().regex(WAITLIST_SOURCE_PATTERN, "Unknown source").optional(),
});

export type WaitlistSignup = z.input<typeof WaitlistSignupSchema>;
/** The response is the same for a new and an already-listed address. */
export type WaitlistSignupResult = { ok: true };
