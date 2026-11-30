import { ownBookingContacts } from "../services/booking-contacts";
import { Hono } from "hono";
import { z } from "zod";
import { PlanReviewSettingsSchema, BUDGET_COMFORT_ABOVE_LIMIT, PlanningProfileInputSchema, normaliseMobile, normaliseUen, text, wibezBand } from "@wibez/core";
import { sql } from "../db";
import { badRequest, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { isBlockedBetween } from "../services/blocks";
import { purgeAccountPrivateData } from "../services/account-privacy";
import { revokeDeletedCalendarGrant } from "../services/calendar";
import { deleteOwnPlanningProfile, readOwnPlanningProfile, upsertOwnPlanningProfile } from "../services/planning-profile";
import { planningLimitsEnabled } from "../env";
import { lockPlansForRecount, recountPlans, rescorePlans } from "../services/plan-headcount";

export const profileRoutes = new Hono();
profileRoutes.use("*", requireAuth);

// Account-wide, private preference. It never changes server validation.
profileRoutes.get("/me/plan-review-settings", async (c) => {
  const [row] = await sql`SELECT skip_headcount_confirmation FROM users WHERE id = ${c.get("actor").id}`;
  return ok(c, row);
});
profileRoutes.put("/me/plan-review-settings", async (c) => {
  const parsed = PlanReviewSettingsSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequest("invalid_body", "Choose whether to show headcount confirmations");
  const [row] = await sql`UPDATE users SET skip_headcount_confirmation = ${parsed.data.skip_headcount_confirmation}
    WHERE id = ${c.get("actor").id} RETURNING skip_headcount_confirmation`;
  return ok(c, row);
});

// ── first-run planning profile (sealed: only the member, and the ranking engine) ──
profileRoutes.use("/me/planning-profile", async (_c, next) => {
  if (!planningLimitsEnabled()) throw forbidden("planning_limits_closed", "Private planning limits aren't available yet.");
  await next();
});
profileRoutes.get("/me/planning-profile", async (c) => ok(c, await readOwnPlanningProfile(c.get("actor").id)));
profileRoutes.put("/me/planning-profile", async (c) => {
  const parsed = PlanningProfileInputSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    const comfort = parsed.error.issues.find(
      (i) => i.code === "custom" && (i as { params?: { code?: string } }).params?.code === BUDGET_COMFORT_ABOVE_LIMIT);
    if (comfort) throw badRequest(BUDGET_COMFORT_ABOVE_LIMIT, comfort.message);
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return ok(c, await upsertOwnPlanningProfile(c.get("actor").id, parsed.data));
});
profileRoutes.delete("/me/planning-profile", async (c) => ok(c, { deleted: await deleteOwnPlanningProfile(c.get("actor").id) }));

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
 * What deleting the account keeps, and why — part of the export so the file
 * answers "what happens to this" as well as "what do you have" (Q19).
 */
const RETAINED_AFTER_DELETION = [
  "Attendance records stay, under 'Deleted user', because they are part of other members' Wibez meters.",
  "Expenses, shares and confirmed settlements stay, because they are other members' balances.",
  "Votes stay in each plan's history so other members can see how a plan was decided.",
  "Messages you wrote stay in their group chats under 'Deleted user'.",
  "A record that you agreed to share contact details with a venue stays, without the details.",
] as const;

/**
 * Data export. Required by the App Store's account-deletion rules, and the
 * honest answer to "what do you have on me" (B21).
 *
 * Everything this account wrote or is recorded against, and nothing that is
 * only somebody else's: other members appear by name where they are the other
 * side of something you did, never with their contact details. Secrets are
 * never exported — no password hash, session token or one-time code.
 */
profileRoutes.get("/me/export", async (c) => {
  const actor = c.get("actor");
  const me = actor.id;

  const [user] = await sql`
    SELECT id, display_name, phone, email, dob, avatar_url, role, created_at,
           password_hash IS NOT NULL AS has_password, password_changed_at
    FROM users WHERE id = ${me}`;
  const [profile] = await sql`SELECT * FROM profiles WHERE user_id = ${me}`;
  const [wibez] = await sql`SELECT * FROM wibez_scores WHERE user_id = ${me}`;
  const [personality] = await sql`
    SELECT quiz_version, traits, answers, completed_at FROM personality WHERE user_id = ${me}`;
  const [match_pool] = await sql`SELECT * FROM match_pool WHERE user_id = ${me}`;
  const [payout_proxy] = await sql`
    SELECT kind, value, display_name, shared_at, created_at, updated_at
    FROM payout_proxies WHERE user_id = ${me}`;
  const verifications = await sql`
    SELECT kind, status, verified_at, created_at FROM verifications WHERE user_id = ${me}`;
  const sessions = await sql`
    SELECT user_agent, created_at, last_seen_at, expires_at, revoked_at
    FROM sessions WHERE user_id = ${me} ORDER BY created_at`;

  const groups = await sql`
    SELECT g.id, g.name, gm.role, gm.joined_at, gm.left_at, gm.removed_at,
           gm.notifications_muted
    FROM group_members gm JOIN groups g ON g.id = gm.group_id
    WHERE gm.user_id = ${me} ORDER BY gm.joined_at`;
  const invites_created = await sql`
    SELECT g.name AS group_name, i.created_at, i.expires_at, i.max_uses, i.use_count, i.revoked_at
    FROM group_invites i JOIN groups g ON g.id = i.group_id
    WHERE i.created_by = ${me} ORDER BY i.created_at`;
  const messages = await sql`
    SELECT g.name AS group_name, m.id, m.kind, m.body, m.attachment_url, m.reply_to,
           m.created_at, m.edited_at, m.deleted_at, m.pinned_at
    FROM dev_messages m JOIN threads t ON t.id = m.thread_id JOIN groups g ON g.id = t.group_id
    WHERE m.author_id = ${me} ORDER BY m.created_at`;
  const reactions = await sql`
    SELECT r.message_id, r.emoji, r.created_at FROM dev_message_reactions r
    WHERE r.user_id = ${me} ORDER BY r.created_at`;

  const plans = await sql`
    SELECT r.id, g.name AS group_name, r.title, r.activity_type, r.status, r.version,
           r.created_by = ${me} AS created_by_me, r.organiser_id = ${me} AS organised_by_me,
           r.created_at
    FROM activity_requests r JOIN groups g ON g.id = r.group_id
    WHERE r.created_by = ${me} OR r.organiser_id = ${me} ORDER BY r.created_at`;
  // Only what this account wrote in the private plan conversations.
  const plan_messages = await sql`
    SELECT r.title, m.kind, m.body, m.created_at, m.redacted_at
    FROM plan_messages m JOIN activity_requests r ON r.id = m.request_id
    WHERE m.author_id = ${me} ORDER BY m.created_at`;
  const plan_change_suggestions = await sql`
    SELECT r.title, s.status, s.proposed_window, s.proposed_headcount, s.note, s.created_at, s.decided_at
    FROM plan_change_suggestions s JOIN activity_requests r ON r.id = s.request_id
    WHERE s.author_id = ${me} ORDER BY s.created_at`;
  const booking_contacts = await ownBookingContacts(me);
  const votes = await sql`
    SELECT r.title, h.plan_version, h.vote, h.window_prefs, h.action, h.recorded_at
    FROM request_vote_history h JOIN activity_requests r ON r.id = h.request_id
    WHERE h.user_id = ${me} ORDER BY h.recorded_at`;
  const nudges = await sql`
    SELECT r.title, n.user_id = ${me} AS nudged_me, n.nudged_by = ${me} AS nudged_by_me, n.nudged_at
    FROM request_nudges n JOIN activity_requests r ON r.id = n.request_id
    WHERE n.user_id = ${me} OR n.nudged_by = ${me} ORDER BY n.nudged_at`;
  const attendance = await sql`
    SELECT r.title, a.outcome, a.method, a.recorded_at FROM attendance a
    JOIN activity_requests r ON r.id = a.request_id WHERE a.user_id = ${me}
    ORDER BY a.recorded_at`;

  const payments = await sql`
    SELECT r.title, p.kind, p.rail, p.amount_cents, p.status, p.reference,
           p.created_at, p.captured_at, p.refunded_at, p.confirmed_at
    FROM payments p JOIN activity_requests r ON r.id = p.request_id
    WHERE p.user_id = ${me} ORDER BY p.created_at`;
  // Refunds of this account's own transfers; the admin's notes are not included.
  const refunds = await sql`
    SELECT r.title, f.amount_cents, f.reason, f.status, f.created_at, f.sent_at
    FROM refunds f JOIN payments p ON p.id = f.payment_id JOIN activity_requests r ON r.id = f.request_id
    WHERE p.user_id = ${me} ORDER BY f.created_at`;
  const expenses = await sql`
    SELECT g.name AS group_name, e.id, e.description, e.total_cents, e.split_mode,
           e.collected_by, e.paid_by = ${me} AS paid_by_me, e.created_by = ${me} AS created_by_me,
           e.spent_at, e.supersedes, e.voided_at
    FROM expenses e JOIN groups g ON g.id = e.group_id
    WHERE e.created_by = ${me} OR e.paid_by = ${me} ORDER BY e.spent_at`;
  const expense_shares = await sql`
    SELECT e.description, g.name AS group_name, s.amount_cents, e.voided_at
    FROM expense_shares s JOIN expenses e ON e.id = s.expense_id JOIN groups g ON g.id = e.group_id
    WHERE s.user_id = ${me} ORDER BY e.spent_at`;
  const settlements = await sql`
    SELECT g.name AS group_name,
           CASE WHEN s.from_user_id = ${me} THEN 'paid' ELSE 'received' END AS direction,
           other.display_name AS counterparty, s.amount_cents, s.status, s.method,
           s.reference, s.note, s.claimed_at, s.confirmed_at, s.disputed_at
    FROM settlements s JOIN groups g ON g.id = s.group_id
    JOIN users other ON other.id = CASE WHEN s.from_user_id = ${me} THEN s.to_user_id ELSE s.from_user_id END
    WHERE s.from_user_id = ${me} OR s.to_user_id = ${me} ORDER BY s.claimed_at`;

  const posts = await sql`
    SELECT id, kind, caption, activity_type, event_at, capacity, visibility, created_at, deleted_at
    FROM posts WHERE author_id = ${me} ORDER BY created_at`;
  const comments = await sql`
    SELECT post_id, body, created_at, deleted_at FROM post_comments
    WHERE user_id = ${me} ORDER BY created_at`;
  const likes = await sql`SELECT post_id, created_at FROM post_likes WHERE user_id = ${me}`;
  const event_interests = await sql`
    SELECT post_id, status, created_at FROM event_interests WHERE user_id = ${me}`;

  // Your reports and blocks, never reports about you: who reported whom is
  // safety information about the reporter.
  const reports_filed = await sql`
    SELECT u.display_name AS reported, r.reason, r.detail, r.status, r.created_at, r.resolved_at
    FROM reports r JOIN users u ON u.id = r.reported_user_id
    WHERE r.reporter_id = ${me} ORDER BY r.created_at`;
  const blocks = await sql`
    SELECT u.display_name AS blocked, b.created_at FROM blocks b
    JOIN users u ON u.id = b.blocked_id WHERE b.blocker_id = ${me}`;

  // Social: the other person by name and which way the relationship runs, as
  // with settlements. Photos are included whole, because the public image route
  // only serves photos attached to something public.
  const follows = await sql`
    SELECT CASE WHEN f.follower_id = ${me} THEN 'following' ELSE 'follower' END AS direction,
           other.display_name AS person, f.created_at
    FROM user_follows f
    JOIN users other ON other.id = CASE WHEN f.follower_id = ${me} THEN f.followed_id ELSE f.follower_id END
    WHERE f.follower_id = ${me} OR f.followed_id = ${me} ORDER BY f.created_at`;
  const connections = await sql`
    SELECT CASE WHEN c.requester_id = ${me} THEN 'sent' ELSE 'received' END AS direction,
           other.display_name AS person, c.status, c.created_at
    FROM user_connections c
    JOIN users other ON other.id = CASE WHEN c.requester_id = ${me} THEN c.recipient_id ELSE c.requester_id END
    WHERE c.requester_id = ${me} OR c.recipient_id = ${me} ORDER BY c.created_at`;
  const stories = await sql`
    SELECT id, image_url, caption, created_at, expires_at, deleted_at
    FROM user_stories WHERE author_id = ${me} ORDER BY created_at`;
  const photos = await sql`
    SELECT id, mime, base64, created_at FROM social_images WHERE owner_id = ${me} ORDER BY created_at`;
  // Your own private planning limits, per group you are still in. Nobody
  // else's: these are never returned to anyone but their owner.
  const planning_constraints = await sql`
    SELECT g.name AS group_name, p.group_id, p.halal_required, p.budget_limit_cents,
           p.budget_comfort_cents, p.has_car, p.home_station, p.travel_comfort_min,
           p.weekday_late_ok, p.priority_factor, p.created_at, p.updated_at
    FROM member_planning_constraints p JOIN groups g ON g.id = p.group_id
    WHERE p.user_id = ${me} ORDER BY g.name`;
  const planning_profile = await readOwnPlanningProfile(me);

  return ok(c, {
    exported_at: new Date().toISOString(),
    format: "wibez-export/2",
    user, profile, wibez_score: wibez ?? null, verifications, sessions,
    personality: personality ?? null, match_pool: match_pool ?? null,
    payout_proxy: payout_proxy ?? null,
    groups, planning_constraints, planning_profile, invites_created, messages, reactions,
    plans, plan_messages, plan_change_suggestions, booking_contacts, votes, nudges, attendance,
    payments, refunds, expenses, expense_shares, settlements,
    posts, comments, likes, event_interests,
    follows, connections, stories, photos,
    reports_filed, blocks,
    retained_after_deletion: RETAINED_AFTER_DELETION,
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

  let recounted: string[] = [];
  const privacy=await sql.begin(async (tx) => {
    // Same lock order as Google mutations: calendar operation, then account.
    // A callback cannot attach another grant while deletion is committing.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${`calendar:${actor.id}`}))`;
    const plans=await lockPlansForRecount(tx,actor.id);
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
    await recountPlans(tx,plans);
    recounted=plans;
    await tx`DELETE FROM match_pool WHERE user_id = ${actor.id}`;
    await tx`UPDATE user_stories SET deleted_at=NOW() WHERE author_id=${actor.id} AND deleted_at IS NULL`;
    await tx`DELETE FROM social_images WHERE owner_id=${actor.id}`;
    await tx`DELETE FROM user_follows WHERE follower_id=${actor.id} OR followed_id=${actor.id}`;
    await tx`DELETE FROM user_connections WHERE requester_id=${actor.id} OR recipient_id=${actor.id}`;
    return removed;
  });
  await rescorePlans(recounted);
  await revokeDeletedCalendarGrant(actor.id,privacy.googleTokenCipher);

  return ok(c, { deleted: true, attendance_retained: true });
});
