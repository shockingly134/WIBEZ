import type { Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";

/**
 * The caller's IP for rate limiting. Forwarding headers are trusted only when
 * TRUST_PROXY=true, behind a proxy that sets them; otherwise the socket
 * address. Null when neither is available (in-process test requests), and the
 * per-IP limits are then skipped, as they always have been for sign-in.
 */
export function callerIp(c: Context): string | null {
  if (process.env.TRUST_PROXY === "true") {
    const forwarded = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded.slice(0, 45);
  }
  try { return getConnInfo(c).remote.address?.slice(0, 45) ?? null; } catch { return null; }
}
