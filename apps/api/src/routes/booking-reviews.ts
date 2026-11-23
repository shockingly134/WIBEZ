import { Hono } from "hono";
import { ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { assertFeatureEnabled } from "../services/plan-suggestions";
import {
  confirmBookingReview, failBookingReview, getBookingReview, startBookingReview, submitBookingReview,
} from "../services/booking-review";
import { rankSuggestionSet } from "../services/suggestion-ranking";

/**
 * Ranking and the Before we book card (ranking engine and booking review
 * plan). Mounted at "/", so it names its own paths rather than `use("*")`.
 */
export const bookingReviewRoutes = new Hono();
const PATHS = ["/suggestion-sets/:id/ranking", "/suggestion-sets/:id/booking-reviews", "/booking-reviews/:id", "/booking-reviews/:id/*"] as const;
for (const path of PATHS) bookingReviewRoutes.use(path, requireAuth);
for (const path of PATHS) bookingReviewRoutes.use(path, async (c, next) => { assertFeatureEnabled(); c.header("Cache-Control", "no-store"); await next(); });

const json = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => ({}));

bookingReviewRoutes.get("/suggestion-sets/:id/ranking", async (c) =>
  ok(c, await rankSuggestionSet(c.get("actor"), c.req.param("id"))));
bookingReviewRoutes.post("/suggestion-sets/:id/booking-reviews", async (c) =>
  ok(c, await startBookingReview(c.get("actor"), c.req.param("id"), await json(c)), 201));
bookingReviewRoutes.get("/booking-reviews/:id", async (c) =>
  ok(c, await getBookingReview(c.get("actor"), c.req.param("id"))));
bookingReviewRoutes.post("/booking-reviews/:id/output", async (c) =>
  ok(c, await submitBookingReview(c.get("actor"), c.req.param("id"), await json(c))));
bookingReviewRoutes.post("/booking-reviews/:id/failed", async (c) =>
  ok(c, await failBookingReview(c.get("actor"), c.req.param("id"), await json(c))));
bookingReviewRoutes.post("/booking-reviews/:id/confirm", async (c) =>
  ok(c, await confirmBookingReview(c.get("actor"), c.req.param("id"), await json(c)), 201));
