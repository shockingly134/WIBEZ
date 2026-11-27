import { Hono } from "hono";
import { PlanClashQuerySchema } from "@wibez/core";
import { requireAuth } from "../middleware/auth";
import { badRequest, ok } from "../http";
import { privatePlanClashes } from "../services/plan-clashes";

export const planClashRoutes = new Hono();
planClashRoutes.get("/me/plan-clashes", requireAuth, async c => {
  // Reject duplicate fields too: a proxy/client must not disagree about the selected window.
  const params = new URL(c.req.url).searchParams;
  const seen = new Set<string>();
  for (const key of params.keys()) {
    if (seen.has(key)) throw badRequest("invalid_clash_window", "Choose one valid time window.");
    seen.add(key);
  }
  const parsed = PlanClashQuerySchema.safeParse(c.req.query());
  if (!parsed.success) throw badRequest("invalid_clash_window", "Choose a valid start and optional end, including timezone, spanning up to 31 days.");
  c.header("Cache-Control", "private, no-store");
  return ok(c, await privatePlanClashes(c.get("actor"), parsed.data));
});
