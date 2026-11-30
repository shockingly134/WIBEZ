import { Hono } from "hono";
import { ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { organiserContact, respondContact } from "../services/booking-contacts";

/** The current organiser's side of venue contact details; the admin's is in routes/admin.ts. */
export const bookingContactRoutes = new Hono();
for (const path of ["/requests/:id/contact-request", "/requests/:id/contact-request/respond"]) {
  bookingContactRoutes.use(path, requireAuth);
}
bookingContactRoutes.get("/requests/:id/contact-request", async (c) => ok(c, await organiserContact(c.get("actor"), c.req.param("id"))));
bookingContactRoutes.post("/requests/:id/contact-request/respond", async (c) =>
  ok(c, await respondContact(c.get("actor"), c.req.param("id"), await c.req.json().catch(() => null))));
