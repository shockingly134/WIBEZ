import { Hono } from "hono";
import { logger } from "hono/logger";
import { HttpError, fail } from "./http";
import { authRoutes } from "./routes/auth";
import { groupRoutes } from "./routes/groups";
import { inviteRoutes } from "./routes/invites";
import { requestRoutes } from "./routes/requests";
import { adminRoutes } from "./routes/admin";

export function createApp() {
  const app = new Hono();
  app.use(logger());

  app.get("/health", (c) =>
    c.json({ data: { status: "ok", timestamp: new Date().toISOString() } }));

  app.route("/auth", authRoutes);
  app.route("/groups", groupRoutes);
  app.route("/invites", inviteRoutes);
  app.route("/", requestRoutes);
  app.route("/admin", adminRoutes);

  /** Every thrown HttpError becomes `{ error: { code, message } }`. */
  app.onError((err, c) => {
    if (err instanceof HttpError) return fail(c, err);
    console.error(err);
    return fail(c, new HttpError(500, "internal_error", "Something went wrong"));
  });

  app.notFound((c) => fail(c, new HttpError(404, "not_found", "No such route")));

  return app;
}
