import { planClashRoutes } from "./routes/plan-clashes";
import { internalJobRoutes } from "./routes/internal-jobs";
import { paymentMethodRoutes, stripeWebhookRoutes } from "./routes/payment-methods";
import { providerCheckRoutes } from "./routes/provider-checks";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { routePath } from "hono/route";
import { healthRoutes } from "./routes/health";
import { HttpError, fail } from "./http";
import { isProduction } from "./env";
import { authRoutes } from "./routes/auth";
import { groupRoutes } from "./routes/groups";
import { inviteRoutes } from "./routes/invites";
import { requestRoutes } from "./routes/requests";
import { adminRoutes } from "./routes/admin";
import { safetyRoutes } from "./routes/safety";
import { profileRoutes } from "./routes/profile";
import { socialRoutes, socialImageRoutes } from "./routes/social";
import { feedRoutes } from "./routes/feed";
import { chatRoutes } from "./routes/chat";
import { searchRoutes } from "./routes/search";
import { placesRoutes } from "./routes/places";
import { matchingRoutes } from "./routes/matching";
import { paymentRoutes } from "./routes/payments";
import { expenseRoutes } from "./routes/expenses";
import { assistantRoutes, calendarCallbackRoutes } from "./routes/assistant";
import { notificationRoutes } from "./routes/notifications";
import { walletPlusRoutes } from "./routes/wallet-plus";
import { waitlistRoutes } from "./routes/waitlist";
import { planSuggestionRoutes } from "./routes/plan-suggestions";
import { bookingReviewRoutes } from "./routes/booking-reviews";
import { quoteWorkflowRoutes } from "./routes/quote-workflow";
import { quoteGenerationRoutes } from "./routes/quote-generation";
import { planConversationRoutes } from "./routes/plan-conversation";
import { bookingContactRoutes } from "./routes/booking-contacts";

export function createApp() {
  const app = new Hono();
  app.use("*", async (c, next) => {
    const start = Date.now();
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    await next();
    // Templates omit invitation capabilities and other path values as well as queries.
    console.info(`${c.req.method} ${routePath(c) || "<unmatched>"} ${c.res.status} ${Date.now() - start}ms`);
  });
  app.use("*", bodyLimit({ maxSize: 7_100_000, onError: c => c.json({ error: { code: "body_too_large", message: "That upload is too large" } }, 413) }));

  /**
   * Browser clients need this: the Expo app running on web and, later, any
   * browser-side call from the console. The server-rendered Next pages do not,
   * which is why it was not needed until now.
   *
   * `CORS_ORIGINS` is a comma-separated allowlist. Development falls back to
   * the local Expo and Next ports; production must set it explicitly rather
   * than inherit a wildcard.
   */
  const allowed = (process.env.CORS_ORIGINS ?? "")
    .split(",").map((o) => o.trim()).filter(Boolean);
  const devOrigins = [
    "http://localhost:3000", "http://localhost:8081", "http://localhost:19006",
  ];
  app.use("*", cors({
    origin: (origin) => {
      const list = allowed.length > 0 ? allowed : (isProduction() ? [] : devOrigins);
      return list.includes(origin) ? origin : null;
    },
    allowHeaders: ["content-type", "authorization", "x-dev-user-id"],
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    credentials: true,
  }));

  app.route("/", healthRoutes);

  // Scheduler authenticates its own secret before any user-session router.
  app.route("/", internalJobRoutes);
  app.route("/", socialImageRoutes);
  app.route("/", calendarCallbackRoutes);
  // Public. Must stay above every "/"-mounted router that uses `use("*", requireAuth)`.
  app.route("/", stripeWebhookRoutes);
  app.route("/", waitlistRoutes);
  app.route("/", providerCheckRoutes);
  app.route("/auth", authRoutes);
  app.route("/groups", groupRoutes);
  app.route("/invites", inviteRoutes);
  app.route("/", requestRoutes);
  app.route("/", safetyRoutes);
  app.route("/", profileRoutes);
  app.route("/", feedRoutes);
  app.route("/", socialRoutes);
  app.route("/", chatRoutes);
  app.route("/", searchRoutes);
  app.route("/", placesRoutes);
  app.route("/", matchingRoutes);
  app.route("/", paymentMethodRoutes);
  app.route("/", paymentRoutes);
  app.route("/", expenseRoutes);
  app.route("/", assistantRoutes);
  app.route("/", planClashRoutes);
  app.route("/", planSuggestionRoutes);
  app.route("/", bookingReviewRoutes);
  app.route("/", quoteWorkflowRoutes);
  app.route("/", quoteGenerationRoutes);
  app.route("/", planConversationRoutes);
  app.route("/", bookingContactRoutes);
  app.route("/", notificationRoutes);
  app.route("/", walletPlusRoutes);
  app.route("/admin", adminRoutes);

  /** Every thrown HttpError becomes `{ error: { code, message } }`. */
  app.onError((err, c) => {
    if (err instanceof HttpError) return fail(c, err);

    /**
     * A malformed id in a path reaches Postgres as `not-a-uuid::uuid` and comes
     * back as 22P02. That is the caller's mistake, not ours, so it must not
     * read as a server error — and it must not put a driver message in the
     * response either.
     */
    const code = (err as { code?: string })?.code;
    if (code === "P0022") return fail(c, new HttpError(403, "account_unavailable", "This account is no longer available"));
    if (code === "P0014") return fail(c, new HttpError(403, "group_archived", "This group is archived and read-only"));
    // Plan identity and money association — migration 0016.
    if (code === "P0015") return fail(c, new HttpError(409, "stale_plan_version", "This plan has changed since you loaded it. Reload it and try again."));
    if (code === "P0016") return fail(c, new HttpError(403, "not_a_member", "Only members of the group can vote on its plans"));
    if (code === "P0017") return fail(c, new HttpError(400, "organiser_not_member", "A plan's organiser has to be a current member of the group"));
    // A planning-constraints write that raced the member leaving (0027): the
    // same answer a non-member gets from requireMember.
    if (code === "P0023") return fail(c, new HttpError(403, "not_a_member", "You are not a member of this group"));
    // Suggestion sets and reactions (0032): a write that raced a departure.
    if (code === "P0024") return fail(c, new HttpError(403, "not_a_member", "You are not a member of this group"));
    if (code === "P0025") return fail(c, new HttpError(409, "suggestions_not_shared", "Share these options with the group first."));
    if (code === "P0019") return fail(c, new HttpError(409, "payment_plan_mismatch", "That payment belongs to another member or plan"));
    // Refund rules (0045), for writes outside the queue wrapper.
    if (code === "P0046") return fail(c, new HttpError(409, "refund_exceeds_payment", "That would exceed the money received"));
    if (code === "P0047") return fail(c, new HttpError(409, "refund_not_editable", "This money record can no longer be changed"));
    if (code === "22P02") {
      return fail(c, new HttpError(400, "invalid_id", "That is not a valid id"));
    }

    console.error("API request failed", { path: routePath(c) || "<unmatched>", code: code ?? "unhandled" });
    return fail(c, new HttpError(500, "internal_error", "Something went wrong"));
  });

  app.notFound((c) => fail(c, new HttpError(404, "not_found", "No such route")));

  return app;
}
