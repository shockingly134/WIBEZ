import { Hono } from "hono";
import { z } from "zod";
import { text, wibezBand } from "@wibez/core";
import { sql } from "../db";
import { badRequest, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { isBlockedBetween } from "../services/blocks";

export const profileRoutes = new Hono();
profileRoutes.use("*", requireAuth);

profileRoutes.get("/me/profile", async (c) => {
  const actor = c.get("actor");
  const [row] = await sql`
    SELECT u.id, u.display_name, u.avatar_url, u.role, u.created_at,
           p.bio, p.neighbourhood, p.languages, p.interests, p.availability,
           coalesce(w.score, 60) AS wibez_score,
           coalesce(w.attended_count, 0) AS attended_count,
           coalesce(w.no_show_count, 0) AS no_show_count,
           coalesce(w.current_streak, 0) AS current_streak,
           coalesce(w.best_streak, 0) AS best_streak
    FROM users u
    LEFT JOIN profiles p ON p.user_id = u.id
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE u.id = ${actor.id}`;

  const history = await sql`
    SELECT r.id, r.title, r.activity_type, r.status, a.outcome, a.recorded_at,
           g.name AS group_name
    FROM attendance a
    JOIN activity_requests r ON r.id = a.request_id
    JOIN groups g ON g.id = r.group_id
    WHERE a.user_id = ${actor.id}
    ORDER BY a.recorded_at DESC LIMIT 50`;

  return ok(c, {
    ...row,
    wibez_band: wibezBand(row!.wibez_score),
    history,
  });
});

profileRoutes.patch("/me/profile", async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({
    display_name: text(60).optional(),
    avatar_url: z.string().url().nullable().optional(),
    bio: z.string().max(500).nullable().optional(),
    neighbourhood: z.string().max(100).nullable().optional(),
    languages: z.array(z.string().max(30)).max(10).optional(),
    interests: z.array(z.string().max(30)).max(20).optional(),
    availability: z.record(z.unknown()).optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const { display_name, avatar_url, ...profile } = parsed.data;

  if (display_name !== undefined || avatar_url !== undefined) {
    const patch: Record<string, unknown> = {};
    if (display_name !== undefined) patch.display_name = display_name;
    if (avatar_url !== undefined) patch.avatar_url = avatar_url;
    await sql`UPDATE users SET ${sql(patch)} WHERE id = ${actor.id}`;
  }
  if (Object.keys(profile).length > 0) {
    await sql`
      INSERT INTO profiles ${sql({ user_id: actor.id, ...profile } as Record<string, unknown>)}
      ON CONFLICT (user_id) DO UPDATE SET ${sql(profile as Record<string, unknown>)}`;
  }

  const [row] = await sql`
    SELECT u.id, u.display_name, u.avatar_url, p.bio, p.neighbourhood,
           p.languages, p.interests, p.availability
    FROM users u LEFT JOIN profiles p ON p.user_id = u.id WHERE u.id = ${actor.id}`;
  return ok(c, row);
});

/** Someone else's profile. Never exposes dob, phone or email. */
profileRoutes.get("/users/:id", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  if (await isBlockedBetween(actor.id, id)) {
    throw notFound("user_not_found", "No such user");
  }

  const [row] = await sql`
    SELECT u.id, u.display_name, u.avatar_url, u.created_at,
           p.bio, p.neighbourhood, p.interests,
           coalesce(w.score, 60) AS wibez_score,
           coalesce(w.attended_count, 0) AS attended_count,
           coalesce(w.current_streak, 0) AS current_streak
    FROM users u
    LEFT JOIN profiles p ON p.user_id = u.id
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE u.id = ${id}::uuid AND u.deleted_at IS NULL`;
  if (!row) throw notFound("user_not_found", "No such user");

  return ok(c, { ...row, wibez_band: wibezBand(row.wibez_score) });
});

/**
 * Data export. Required by the App Store's account-deletion rules, and the
 * honest answer to "what do you have on me".
 */
profileRoutes.get("/me/export", async (c) => {
  const actor = c.get("actor");
  const [user] = await sql`
    SELECT id, display_name, phone, email, dob, created_at FROM users WHERE id = ${actor.id}`;
  const [profile] = await sql`SELECT * FROM profiles WHERE user_id = ${actor.id}`;
  const groups = await sql`
    SELECT g.name, gm.role, gm.joined_at, gm.left_at FROM group_members gm
    JOIN groups g ON g.id = gm.group_id WHERE gm.user_id = ${actor.id}`;
  const requests = await sql`
    SELECT title, activity_type, status, created_at FROM activity_requests
    WHERE created_by = ${actor.id}`;
  const attendance = await sql`
    SELECT r.title, a.outcome, a.recorded_at FROM attendance a
    JOIN activity_requests r ON r.id = a.request_id WHERE a.user_id = ${actor.id}`;
  const payments = await sql`
    SELECT kind, rail, amount_cents, status, created_at FROM payments
    WHERE user_id = ${actor.id}`;

  return ok(c, {
    exported_at: new Date().toISOString(),
    user, profile, groups, requests, attendance, payments,
  });
});

/**
 * Soft delete — CLAUDE.md rule 12.
 *
 * The user row is tombstoned and their posts hidden, but `attendance` rows are
 * left alone: they are part of other people's Wibez meters, and deleting them
 * would silently rewrite someone else's reliability history.
 */
profileRoutes.delete("/me", async (c) => {
  const actor = c.get("actor");

  const owned = await sql`
    SELECT g.id, g.name FROM groups g
    JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ${actor.id}
      AND gm.role = 'owner' AND gm.left_at IS NULL
    WHERE g.archived_at IS NULL
      AND (SELECT count(*) FROM group_members m
            WHERE m.group_id = g.id AND m.left_at IS NULL AND m.user_id <> ${actor.id}) > 0`;
  if (owned.length > 0) {
    throw forbidden(
      "owns_active_groups",
      `Hand over or archive ${owned.length} group(s) you own before deleting your account.`,
    );
  }

  await sql.begin(async (tx) => {
    await tx`UPDATE users SET deleted_at = NOW(),
             display_name = 'Deleted user', avatar_url = NULL,
             phone = NULL, email = NULL
             WHERE id = ${actor.id}`;
    await tx`UPDATE posts SET deleted_at = NOW()
             WHERE author_id = ${actor.id} AND deleted_at IS NULL`;
    await tx`UPDATE post_comments SET deleted_at = NOW()
             WHERE user_id = ${actor.id} AND deleted_at IS NULL`;
    await tx`UPDATE group_members SET left_at = NOW()
             WHERE user_id = ${actor.id} AND left_at IS NULL`;
    await tx`DELETE FROM match_pool WHERE user_id = ${actor.id}`;
  });

  return ok(c, { deleted: true, attendance_retained: true });
});
