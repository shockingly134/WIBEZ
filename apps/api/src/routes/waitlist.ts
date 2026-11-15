import { Hono } from "hono";
import { WaitlistSignupSchema } from "@wibez/core";
import { sql } from "../db";
import { HttpError, badRequest, ok } from "../http";
import { callerIp } from "../services/client-ip";

/**
 * `POST /waitlist` — public, no authentication.
 *
 * Mounted in app.ts before every router that is mounted at "/" with
 * `use("*", requireAuth)` (safety, profile, feed, social, search): such a
 * router's middleware applies to every route registered after it. The
 * unauthenticated test in waitlist.test.ts fails if that order changes.
 *
 * The answer is identical whether the address is new or already listed, so
 * the form cannot be used to find out who has signed up.
 */
export const waitlistRoutes = new Hono();

/** Per IP, counted the way sign-in counts login_attempts (auth-session.ts). */
export const WAITLIST_MAX_PER_IP = 10;
export const WAITLIST_WINDOW_MINUTES = 15;

waitlistRoutes.post("/waitlist", async (c) => {
  const parsed = WaitlistSignupSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    const consent = parsed.error.issues.some((i) => i.path[0] === "consent");
    if (consent) throw badRequest("consent_required", "Tick the box to agree before joining the waitlist");
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const { email, source } = parsed.data;
  const ip = callerIp(c);

  await sql.begin(async (tx) => {
    if (ip) {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`waitlist:ip:${ip}`}, 0))`;
      // Nothing older than the window is needed, so nothing older is kept.
      await tx`DELETE FROM waitlist_attempts
        WHERE created_at < now() - make_interval(mins => ${WAITLIST_WINDOW_MINUTES})`;
      const [count] = await tx`SELECT count(*)::int AS n FROM waitlist_attempts WHERE request_ip = ${ip}`;
      if (count!.n >= WAITLIST_MAX_PER_IP) {
        throw new HttpError(429, "rate_limited", `Too many sign-ups from here. Try again in ${WAITLIST_WINDOW_MINUTES} minutes.`);
      }
      await tx`INSERT INTO waitlist_attempts (request_ip) VALUES (${ip})`;
    }
    await tx`INSERT INTO waitlist_signups (email, consent_at, source)
      VALUES (${email}, now(), ${source ?? null})
      ON CONFLICT (email) DO NOTHING`;
  });
  return ok(c, { ok: true as const });
});
