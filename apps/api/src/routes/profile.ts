import { Hono } from "hono";
import { z } from "zod";
import { normaliseMobile, normaliseUen, text, wibezBand } from "@wibez/core";
import { sql } from "../db";
import { badRequest, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { isBlockedBetween } from "../services/blocks";
import { purgeAccountPrivateData } from "../services/account-privacy";
import { revokeDeletedCalendarGrant } from "../services/calendar";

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

  const follows = await sql`SELECT follower_id,followed_id,created_at FROM user_follows WHERE follower_id=${actor.id} OR followed_id=${actor.id}`;
  const connections = await sql`SELECT * FROM user_connections WHERE requester_id=${actor.id} OR recipient_id=${actor.id}`;
  const stories = await sql`SELECT id,image_url,caption,created_at,expires_at,deleted_at FROM user_stories WHERE author_id=${actor.id}`;
  return ok(c, {
    follows, connections, stories,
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
/**
 * Where to send you money.
 *
 * Deliberately not `users.phone`. That number is nullable, unverified outside
 * matchmaking, nulled when an account is deleted, and never shown to other
 * users — inheriting it would send real money to a mistyped number and quietly
 * reverse a privacy rule.
 *
 * `shared` is the consent to show it to people you owe or who owe you, and it
 * has to be honest about what is being shared: the number is *inside* the QR
 * payload in plaintext, so anyone who receives the QR can read it. There is no
 * version of this where the QR is shown and the number is not.
 */
profileRoutes.put("/me/payout-proxy", async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({
    kind:         z.enum(["mobile", "uen"]),
    value:        z.string().min(3).max(32),
    display_name: z.string().max(60).nullish(),
    shared:       z.boolean().default(false),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  // These throw plain Errors, which the app's handler would turn into a 500.
  // A badly typed phone number is the caller's mistake, so it reads as one.
  let value: string;
  try {
    value = b.kind === "mobile" ? normaliseMobile(b.value) : normaliseUen(b.value);
  } catch {
    throw badRequest(
      "invalid_paynow_proxy",
      b.kind === "mobile"
        ? "That does not look like a Singapore mobile number"
        : "That does not look like a UEN",
    );
  }

  const [row] = await sql`
    INSERT INTO payout_proxies (user_id, kind, value, display_name, shared_at)
    VALUES (${actor.id}, ${b.kind}, ${value}, ${b.display_name ?? null},
            ${b.shared ? new Date().toISOString() : null})
    ON CONFLICT (user_id) DO UPDATE SET
      kind = EXCLUDED.kind, value = EXCLUDED.value,
      display_name = EXCLUDED.display_name,
      shared_at = EXCLUDED.shared_at,
      updated_at = NOW()
    RETURNING user_id, kind, value, display_name, shared_at`;
  return ok(c, row);
});

profileRoutes.get("/me/payout-proxy", async (c) => {
  const actor = c.get("actor");
  const [row] = await sql`
    SELECT kind, value, display_name, shared_at FROM payout_proxies
    WHERE user_id = ${actor.id}`;
  return ok(c, row ?? null);
});

profileRoutes.delete("/me/payout-proxy", async (c) => {
  const actor = c.get("actor");
  await sql`DELETE FROM payout_proxies WHERE user_id = ${actor.id}`;
  return ok(c, { removed: true });
});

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

  /**
   * Money outstanding blocks deletion, for the same reason attendance rows
   * survive it: those rows feed other people's meters, and these feed other
   * people's wallets. Deleting now would leave somebody owed by "Deleted user",
   * with the payout proxy they were meant to pay gone with the account.
   */
  const owing = await sql`
    SELECT g.id, g.name FROM groups g
    WHERE EXISTS (
      SELECT 1 FROM expenses e JOIN expense_shares es ON es.expense_id = e.id
      WHERE e.group_id = g.id AND e.voided_at IS NULL AND e.collected_by = 'member'
        AND (es.user_id = ${actor.id} OR e.paid_by = ${actor.id})
    )
    GROUP BY g.id, g.name`;

  const unsettled: string[] = [];
  for (const g of owing) {
    const [row] = await sql`
      SELECT COALESCE((
        SELECT SUM(CASE WHEN e.paid_by = ${actor.id} THEN es.amount_cents ELSE 0 END)
             - SUM(CASE WHEN es.user_id = ${actor.id} THEN es.amount_cents ELSE 0 END)
        FROM expenses e JOIN expense_shares es ON es.expense_id = e.id
        WHERE e.group_id = ${g.id} AND e.voided_at IS NULL AND e.collected_by = 'member'
      ), 0) + COALESCE((
        SELECT SUM(CASE WHEN s.from_user_id = ${actor.id} THEN s.amount_cents
                        WHEN s.to_user_id   = ${actor.id} THEN -s.amount_cents ELSE 0 END)
        FROM settlements s
        WHERE s.group_id = ${g.id} AND s.status = 'confirmed'
      ), 0) AS net`;
    if (Number(row!.net) !== 0) unsettled.push(g.name as string);
  }

  if (unsettled.length > 0) {
    throw forbidden(
      "has_unsettled_balance",
      `Settle up in ${unsettled.join(", ")} before deleting your account.`,
    );
  }

  const privacy=await sql.begin(async (tx) => {
    // Same lock order as Google mutations: calendar operation, then account.
    // A callback cannot attach another grant while deletion is committing.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`calendar:${actor.id}`}))`;
    const [account]=await tx`SELECT email FROM users WHERE id=${actor.id} AND deleted_at IS NULL FOR UPDATE`;
    if(!account)throw forbidden("account_unavailable","This account is already unavailable.");
    await tx`SELECT group_id FROM group_members WHERE user_id=${actor.id} AND left_at IS NULL FOR UPDATE`;
    // Recheck money after the account/membership locks. A concurrent authorised
    // expense that committed first must still block deletion if it left debt.
    const pending=await tx`WITH entries AS (
      SELECT e.group_id,coalesce(sum(CASE WHEN e.paid_by=${actor.id} THEN es.amount_cents ELSE 0 END),0)-coalesce(sum(CASE WHEN es.user_id=${actor.id} THEN es.amount_cents ELSE 0 END),0) AS net
      FROM expenses e JOIN expense_shares es ON es.expense_id=e.id WHERE e.voided_at IS NULL AND e.collected_by='member' GROUP BY e.group_id
      UNION ALL SELECT group_id,sum(CASE WHEN from_user_id=${actor.id} THEN amount_cents WHEN to_user_id=${actor.id} THEN -amount_cents ELSE 0 END) FROM settlements WHERE status='confirmed' GROUP BY group_id
    ) SELECT group_id FROM entries GROUP BY group_id HAVING sum(net)<>0`;
    if(pending.length)throw forbidden("has_unsettled_balance","Settle your outstanding balances before deleting your account.");
    const unsettledClaims=await tx`SELECT id FROM settlements WHERE (from_user_id=${actor.id} OR to_user_id=${actor.id}) AND status IN('claimed','disputed') FOR UPDATE`;
    if(unsettledClaims.length)throw forbidden("has_pending_settlements","Confirm, resolve or cancel pending payment claims before deleting your account.");
    const ownership=await tx`SELECT gm.group_id FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=${actor.id} AND gm.role='owner' AND gm.left_at IS NULL AND g.archived_at IS NULL AND EXISTS(SELECT 1 FROM group_members other WHERE other.group_id=g.id AND other.user_id<>${actor.id} AND other.left_at IS NULL)`;
    if(ownership.length)throw forbidden("owns_active_groups","Hand over or archive the groups you own before deleting your account.");
    const removed=await purgeAccountPrivateData(tx,actor.id);
    if(account.email){await tx`DELETE FROM auth_codes WHERE lower(email)=lower(${account.email as string})`;await tx`DELETE FROM login_attempts WHERE lower(email)=lower(${account.email as string})`;}
    await tx`UPDATE users SET deleted_at = NOW(),
             display_name = 'Deleted user', avatar_url = NULL,
             phone = NULL, email = NULL,email_verified_at=NULL,
             password_hash=NULL,password_changed_at=NULL,firebase_uid=NULL
             WHERE id = ${actor.id}`;
    await tx`UPDATE posts SET deleted_at = NOW()
             WHERE author_id = ${actor.id} AND deleted_at IS NULL`;
    await tx`UPDATE post_comments SET deleted_at = NOW()
             WHERE user_id = ${actor.id} AND deleted_at IS NULL`;
    await tx`UPDATE group_members SET left_at = NOW()
             WHERE user_id = ${actor.id} AND left_at IS NULL`;
    await tx`DELETE FROM match_pool WHERE user_id = ${actor.id}`;
    await tx`UPDATE user_stories SET deleted_at=NOW() WHERE author_id=${actor.id} AND deleted_at IS NULL`;
    await tx`DELETE FROM social_images WHERE owner_id=${actor.id}`;
    await tx`DELETE FROM user_follows WHERE follower_id=${actor.id} OR followed_id=${actor.id}`;
    await tx`DELETE FROM user_connections WHERE requester_id=${actor.id} OR recipient_id=${actor.id}`;
    return removed;
  });
  await revokeDeletedCalendarGrant(actor.id,privacy.googleTokenCipher);

  return ok(c, { deleted: true, attendance_retained: true });
});
