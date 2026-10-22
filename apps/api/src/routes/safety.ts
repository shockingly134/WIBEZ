import { Hono } from "hono";
import { z } from "zod";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { blockedUserIds } from "../services/blocks";

/**
 * Report and block. PRODUCT §8 makes both a hard precondition for strangers
 * meeting strangers, so they ship inside v0.1 rather than alongside v0.2
 * matchmaking.
 */
export const safetyRoutes = new Hono();
safetyRoutes.use("*", requireAuth);

const REASONS = ["conduct", "safety", "harassment", "spam", "impersonation", "other"] as const;

safetyRoutes.post("/reports", async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({
    reported_user_id: z.string().uuid(),
    reason: z.enum(REASONS),
    detail: z.string().max(4000).optional(),
    group_id: z.string().uuid().optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  if (b.reported_user_id === actor.id) {
    throw badRequest("cannot_report_self", "You cannot report yourself");
  }
  const [target] = await sql`
    SELECT id FROM users WHERE id = ${b.reported_user_id}::uuid AND deleted_at IS NULL`;
  if (!target) throw notFound("user_not_found", "No such user");

  /**
   * A report naming a group puts that group's whole queue on hold through the
   * §4 unresolved-report rule. Without this check anyone could stall any
   * group's bookings by filing a report against a stranger and pointing it at
   * them. Both people must actually be in the group.
   */
  if (b.group_id) {
    const [reporterIn] = await sql`
      SELECT 1 FROM group_members
      WHERE group_id = ${b.group_id}::uuid AND user_id = ${actor.id} AND left_at IS NULL`;
    if (!reporterIn) {
      throw forbidden("not_a_member", "You can only report someone in a group you are in");
    }
    const [targetIn] = await sql`
      SELECT 1 FROM group_members
      WHERE group_id = ${b.group_id}::uuid AND user_id = ${b.reported_user_id}::uuid
        AND left_at IS NULL`;
    if (!targetIn) {
      throw badRequest("not_in_group", "That person is not in this group");
    }
  }

  // One open report per pair; piling on does not speed up triage.
  const [existing] = await sql`
    SELECT id FROM reports
    WHERE reporter_id = ${actor.id} AND reported_user_id = ${b.reported_user_id}
      AND status IN ('open', 'investigating')`;
  if (existing) {
    throw conflict("report_already_open", "You already have an open report about this person");
  }

  const [report] = await sql`
    INSERT INTO reports (reporter_id, reported_user_id, group_id, reason, detail)
    VALUES (${actor.id}, ${b.reported_user_id}, ${b.group_id ?? null},
            ${b.reason}, ${b.detail ?? null})
    RETURNING id, reason, status, created_at`;

  return ok(c, {
    ...report,
    /** Set the reporter's expectation explicitly — PRODUCT §8's 24h promise. */
    sla_hours: 24,
  }, 201);
});

safetyRoutes.get("/reports/mine", async (c) => {
  const actor = c.get("actor");
  const rows = await sql`
    SELECT id, reason, status, created_at, resolved_at FROM reports
    WHERE reporter_id = ${actor.id} ORDER BY created_at DESC`;
  return ok(c, rows);
});

safetyRoutes.post("/blocks", async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({ user_id: z.string().uuid() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "user_id is required");

  if (parsed.data.user_id === actor.id) {
    throw badRequest("cannot_block_self", "You cannot block yourself");
  }
  const [target] = await sql`
    SELECT id FROM users
    WHERE id = ${parsed.data.user_id}::uuid AND deleted_at IS NULL`;
  if (!target) throw notFound("user_not_found", "No such user");

  await sql`
    INSERT INTO blocks (blocker_id, blocked_id) VALUES (${actor.id}, ${parsed.data.user_id})
    ON CONFLICT DO NOTHING`;
  await sql`DELETE FROM user_follows WHERE (follower_id=${actor.id} AND followed_id=${parsed.data.user_id}) OR (follower_id=${parsed.data.user_id} AND followed_id=${actor.id})`;
  await sql`DELETE FROM user_connections WHERE (requester_id=${actor.id} AND recipient_id=${parsed.data.user_id}) OR (requester_id=${parsed.data.user_id} AND recipient_id=${actor.id})`;
  return ok(c, { blocked: parsed.data.user_id }, 201);
});

safetyRoutes.delete("/blocks/:userId", async (c) => {
  const actor = c.get("actor");
  await sql`DELETE FROM blocks
            WHERE blocker_id = ${actor.id} AND blocked_id = ${c.req.param("userId")}::uuid`;
  return ok(c, { unblocked: c.req.param("userId") });
});

/** Only the blocks you made — a block you are on the receiving end of is not shown. */
safetyRoutes.get("/blocks", async (c) => {
  const actor = c.get("actor");
  const rows = await sql`
    SELECT b.blocked_id AS user_id, u.display_name, u.avatar_url, b.created_at
    FROM blocks b JOIN users u ON u.id = b.blocked_id
    WHERE b.blocker_id = ${actor.id} ORDER BY b.created_at DESC`;
  return ok(c, rows);
});

/** Used by the feed and by group joins to filter both directions of a block. */
safetyRoutes.get("/blocks/effective", async (c) => {
  return ok(c, await blockedUserIds(c.get("actor").id));
});
