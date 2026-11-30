import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import {
  ConfirmPlanSchema,
  CreateActivityRequestSchema,
  UpdateActivityRequestSchema,
  MIN_GROUP_SIZE,
  UPCOMING_STATUSES, type UpcomingPlan,
  VOTABLE_STATUSES,
  canEditPlan,
  canRebook,
  canVote,
  countsCurrentMembers,
  chosenTime,
  isStewardRole,
  isUpcoming,
  withDefaultEnd,
  type PlanFacts,
} from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok as rawOk } from "../http";
import { requireAuth, type Actor } from "../middleware/auth";
import { membershipOf, requireMember, requireGroupWritable } from "../services/groups";
import { recomputePriority } from "../services/priority";
import { transitionRequest, toQueueError } from "../services/request-queue";
import type { DatabaseSql } from "@wibez/db";

import { plansForViewer } from "../services/plan-privacy";
import { syncHeadcount } from "../services/plan-headcount";
import { requireQuoteTime } from "../services/quote-workflow";
import { addToBookingNote, withdrawOpenSuggestions } from "../services/plan-conversation";
import { paymentSummaries } from "../services/plan-payments";
import { cancellationBreakdown, planRefunds } from "../services/refunds";
import { cancelRequested, planProposals } from "../services/change-proposals";
import { notifyContactHandover } from "../services/booking-contacts";

const ok: typeof rawOk = (c, data, status) => rawOk(c, plansForViewer(data, c.get("actor")), status);

export const requestRoutes = new Hono();

/**
 * Path-scoped, not `use("*")`.
 *
 * This router is mounted at `/`, so a wildcard here would attach `requireAuth`
 * to every path in the whole API — including the routers mounted after it. That
 * mistake has already shipped once in this codebase (the matchmaking flag
 * closing quotes and bookings), so every router mounted at `/` now names its
 * own paths.
 */
const REQUEST_PATHS = [
  "/groups/:groupId/requests",
  "/groups/:groupId/plan-cards",
  "/me/plans-needing-vote",
  "/me/upcoming-plans",
  "/requests/:id",
  "/requests/:id/*",
] as const;
for (const path of REQUEST_PATHS) requestRoutes.use(path, requireAuth);
for (const path of REQUEST_PATHS) requestRoutes.use(path, async (c, next) => {
  const contentWrite = /^\/groups\/[^/]+\/requests$/.test(c.req.path)
    || /^\/requests\/[^/]+(?:\/(?:vote|votes|submit|review|decide|nudge|rebook|accept-quote))?$/.test(c.req.path);
  if (contentWrite && !["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    const groupId = c.req.param("groupId") ?? (await loadRequest(c.req.param("id")!)).group_id as string;
    await requireGroupWritable(groupId, c.get("actor"));
  }
  await next();
});

async function loadRequest(id: string, connection: DatabaseSql = sql) {
  const [row] = await connection`SELECT * FROM activity_requests WHERE id = ${id}::uuid`;
  if (!row) throw notFound("request_not_found", "No such request");
  return row;
}

/** A plan has an organiser independent of the group's owner. */
async function requireOrganiser(request: Record<string, unknown>, actor: { id: string; role: string }) {
  await requireMember(request.group_id as string, actor as Parameters<typeof requireMember>[1]);
  if ((request.organiser_id ?? request.created_by) !== actor.id)
    throw forbidden("plan_organiser_required", "Only this plan's organiser can change or finalise it");
}

/**
 * Cancelling a plan or accepting its quote commits the whole group, so it is
 * limited to the plan's organiser and the group's owner or admins. The database
 * function transition_request() still accepts any member for these transitions;
 * the API is deliberately stricter than Postgres here.
 */
async function requireOrganiserOrGroupAdmin(request: Record<string, unknown>, actor: { id: string; role: string }) {
  const role = await requireMember(request.group_id as string, actor as Parameters<typeof requireMember>[1]);
  if (role === "owner" || role === "admin") return;
  if ((request.organiser_id ?? request.created_by) !== actor.id)
    throw forbidden("plan_organiser_required", "Only this plan's organiser or a group owner or admin can do that");
}


/**
 * A matched group's first meet — PRODUCT §8.
 *
 * Group-only, minimum four, and somewhere public that a stranger can walk out
 * of. These people have never met, so the first one is the only one where the
 * product picks the shape of the evening rather than the group. Applies to
 * `kind = 'matched'` only: an invite group is people who already know each
 * other, and the rules would be theatre there.
 */
async function assertFirstMeetIsSafe(groupId: string, request: Record<string, unknown>) {
  const [group] = await sql`
    SELECT kind, first_meet_done FROM groups WHERE id = ${groupId}::uuid`;
  if (!group || group.kind !== "matched" || group.first_meet_done) return;

  if (!request.needs_booking) {
    throw forbidden(
      "first_meet_must_be_public",
      "The first time a matched group meets, it has to be somewhere public that we book.",
    );
  }
  if ((request.headcount_confirmed as number) < MIN_GROUP_SIZE) {
    throw forbidden(
      "first_meet_needs_four",
      `At least ${MIN_GROUP_SIZE} of you have to be going the first time.`,
    );
  }
}

/**
 * Per-window and per-answer tallies, derived from the votes that were already
 * fetched.
 *
 * Counted here rather than in SQL because it is arithmetic over rows the
 * request has in hand: a second query for it would be a round trip to count
 * what is already in memory. `headcount_confirmed` is still the column — the
 * screen and the priority score must never disagree about who is coming.
 *
 * Only current members are counted; a leaver's vote stays in the list.
 */
function tally(
  votes: readonly Record<string, unknown>[],
  windowCount: number,
) {
  const windows = Array.from({ length: windowCount }, (_, index) => ({
    index, in: 0, maybe: 0, out: 0,
  }));
  const totals = { in: 0, maybe: 0, out: 0 };

  for (const v of votes) {
    if (v.current_member === false) continue;
    const vote = v.vote as "in" | "maybe" | "out";
    totals[vote] += 1;
    // 'out' is a statement about the plan, not about a time. Counting their
    // window preferences would make a window look popular with people who
    // already said they are not coming.
    if (vote === "out") continue;
    for (const i of (v.window_prefs ?? []) as number[]) {
      if (windows[i]) windows[i]![vote] += 1;
    }
  }

  return { window_tallies: windows, vote_tally: totals };
}

/**
 * The one plan-creation path. The route below and "choose a suggestion"
 * (services/plan-suggestions.ts) both call it, so every invariant — membership,
 * archive, schema, intent-id idempotency, priority — holds for both.
 */
export async function createPlanForGroup(actor: Actor, groupId: string, body: unknown, source: "manual" | "host" = "manual", connection: DatabaseSql = sql) {
  await requireMember(groupId, actor, connection);

  const [group] = await connection`
    SELECT archived_at FROM groups WHERE id = ${groupId}::uuid`;
  if (group?.archived_at) {
    throw forbidden("group_archived", "That group has been archived");
  }

  const parsed = CreateActivityRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  // A retried intent lands on activity_requests_intent_key and returns the plan
  // the first attempt made. A request without an intent id always creates.
  const [req] = await connection`
    INSERT INTO activity_requests
      (group_id, created_by, source, activity_type, title, description,
       preferred_windows, headcount_requested, budget_per_head_cents,
       venue_preference, notes, needs_booking, client_intent_id)
    VALUES (${groupId}::uuid, ${actor.id}, ${source}, ${b.activity_type}, ${b.title},
            ${b.description ?? null}, ${JSON.stringify(b.preferred_windows)},
            ${b.headcount_requested}, ${b.budget_per_head_cents ?? null},
            ${b.venue_preference ?? null}, ${b.notes ?? null}, ${b.needs_booking ?? true},
            ${b.client_intent_id ?? null})
    ON CONFLICT (group_id, created_by, client_intent_id) WHERE client_intent_id IS NOT NULL
    DO NOTHING
    RETURNING *`;

  if (!req) {
    const [existing] = await connection`
      SELECT id FROM activity_requests
      WHERE group_id = ${groupId}::uuid AND created_by = ${actor.id}
        AND client_intent_id = ${b.client_intent_id!}::uuid`;
    return { created: false, request: await loadRequest(existing!.id as string, connection) };
  }

  await recomputePriority(req.id as string, undefined, connection);
  return { created: true, request: await loadRequest(req.id as string, connection) };
}

requestRoutes.post("/groups/:groupId/requests", async (c) => {
  const result = await createPlanForGroup(c.get("actor"), c.req.param("groupId"), await c.req.json().catch(() => ({})));
  return ok(c, result.request, result.created ? 201 : 200);
});

requestRoutes.get("/groups/:groupId/requests", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);
  const rows = await sql`
    SELECT * FROM activity_requests WHERE group_id = ${groupId}::uuid
    ORDER BY created_at DESC`;
  return ok(c, rows);
});

/**
 * Every plan in a group with the votes behind it, in one read — what the chat's
 * plan cards render from. `GET /requests/:id` has the same votes for one plan,
 * so a chat with several plans would otherwise poll once per card.
 *
 * Read-only, and authorised exactly like the plan list beside it. Votes from
 * people who have since left are returned but flagged, so a client can count
 * the current members without treating anybody's silence as an answer.
 */
requestRoutes.get("/groups/:groupId/plan-cards", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);

  const plans = await sql`
    SELECT r.*, o.display_name AS organiser_name
    FROM activity_requests r
    LEFT JOIN users o ON o.id = COALESCE(r.organiser_id, r.created_by)
    WHERE r.group_id = ${groupId}::uuid
    ORDER BY r.created_at, r.id`;
  const ids = plans.map((p) => p.id as string);
  const votes = ids.length === 0 ? [] : await sql`
    SELECT v.request_id, v.user_id, v.vote, v.window_prefs,
           to_json(v.voted_at) #>> '{}' AS voted_at,
           u.display_name, u.avatar_url,
           EXISTS (
             SELECT 1 FROM group_members gm
             WHERE gm.group_id = ${groupId}::uuid AND gm.user_id = v.user_id
               AND gm.left_at IS NULL
           ) AS current_member
    FROM request_votes v JOIN users u ON u.id = v.user_id
    WHERE v.request_id = ANY(${ids}::uuid[])
    ORDER BY v.voted_at, v.user_id`;
  const [members] = await sql`
    SELECT count(*)::int AS n FROM group_members
    WHERE group_id = ${groupId}::uuid AND left_at IS NULL`;

  const byPlan = new Map<string, Record<string, unknown>[]>();
  for (const { request_id, ...vote } of votes) {
    const list = byPlan.get(request_id as string) ?? [];
    list.push(vote);
    byPlan.set(request_id as string, list);
  }
  const payments = await paymentSummaries(sql, ids);
  return ok(c, {
    member_count: members!.n as number,
    plans: plans.map((p) => ({ ...p, ...payments.get(p.id as string), votes: byPlan.get(p.id as string) ?? [] })),
  });
});

/** How many rows the home screen's "Needs you" strip can ever show. */
const NEEDS_VOTE_LIMIT = 10;

/**
 * Plans waiting for the caller's answer, across all their groups: votable
 * status, a group they are currently in that is not archived, and no vote row
 * from them. Oldest first, capped, with `total` for a "+N more". One query:
 * the window count runs before the LIMIT, and the per-plan tallies are lateral
 * subqueries over only the rows that survive it. Read-only.
 */
requestRoutes.get("/me/plans-needing-vote", async (c) => {
  const actor = c.get("actor");
  const votable = [...VOTABLE_STATUSES];
  const rows = await sql`
    WITH waiting AS (
      SELECT r.id, r.title, r.version, r.group_id, g.name AS group_name,
             COALESCE(r.organiser_id, r.created_by) AS organiser_id,
             r.budget_per_head_cents, r.preferred_windows, r.created_at,
             count(*) OVER ()::int AS total
      FROM activity_requests r
      JOIN groups g ON g.id = r.group_id AND g.archived_at IS NULL
      JOIN group_members me ON me.group_id = r.group_id
                           AND me.user_id = ${actor.id}::uuid AND me.left_at IS NULL
      WHERE r.status::text = ANY(${votable}::text[])
        -- A plan whose every time has ended needs nobody. One with no times
        -- listed at all is still open for answers.
        AND (jsonb_array_length(r.preferred_windows) = 0 OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(r.preferred_windows) w
          WHERE (w->>'end')::timestamptz > now()))
        AND NOT EXISTS (
          SELECT 1 FROM request_votes v
          WHERE v.request_id = r.id AND v.user_id = ${actor.id}::uuid)
      ORDER BY r.created_at, r.id
      LIMIT ${NEEDS_VOTE_LIMIT}
    )
    SELECT w.id, w.title, w.version, w.group_id, w.group_name, w.total,
           o.display_name AS organiser_name,
           w.budget_per_head_cents, w.preferred_windows,
           t.in_count, t.maybe_count, t.out_count, m.member_count
    FROM waiting w
    LEFT JOIN users o ON o.id = w.organiser_id
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE v.vote = 'in')::int    AS in_count,
             count(*) FILTER (WHERE v.vote = 'maybe')::int AS maybe_count,
             count(*) FILTER (WHERE v.vote = 'out')::int   AS out_count
      FROM request_votes v
      JOIN group_members gm ON gm.group_id = w.group_id AND gm.user_id = v.user_id
                           AND gm.left_at IS NULL
      WHERE v.request_id = w.id
    ) t
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS member_count FROM group_members gm
      WHERE gm.group_id = w.group_id AND gm.left_at IS NULL
    ) m
    ORDER BY w.created_at, w.id`;
  return ok(c, {
    total: rows.length === 0 ? 0 : (rows[0]!.total as number),
    plans: rows.map(({ total: _total, ...plan }) => plan),
  });
});

/** The booking note's limit, in characters (docs/PLAN-LIFECYCLE.md). */
const BOOKING_NOTE_MAX = 500;

/** How many plans Home's Upcoming list can show. */
const UPCOMING_LIMIT = 20;

/**
 * Home's Upcoming list (docs/PLAN-LIFECYCLE.md): booked plans and confirmed
 * no-booking plans the caller said "in" to, in groups they are still in that
 * are not archived, soonest first, gone once the plan's time has ended. The
 * query narrows by status; plan policy decides what is upcoming. Read-only.
 */
requestRoutes.get("/me/upcoming-plans", async (c) => {
  const actor = c.get("actor");
  const rows = await sql`
    SELECT r.id, r.title, r.status, r.group_id, g.name AS group_name, r.activity_type,
           r.preferred_windows, r.selected_window_index, r.decided_at,
           -- Where it is: the booked venue when there is one, else the confirmed venue.
           nullif(btrim(coalesce(
             (SELECT coalesce(vn.name, b.vendor) FROM bookings b LEFT JOIN venues vn ON vn.id = b.venue_id
               WHERE b.request_id = r.id AND b.status = 'confirmed' ORDER BY b.booked_at DESC LIMIT 1),
             r.venue_preference)), '') AS location,
           -- Who is going: "in" votes from current members only.
           (SELECT count(*)::int FROM request_votes gv
              JOIN group_members gm ON gm.group_id = r.group_id AND gm.user_id = gv.user_id AND gm.left_at IS NULL
             WHERE gv.request_id = r.id AND gv.vote = 'in') AS going_count,
           (SELECT coalesce(json_agg(json_build_object('id', u.id, 'display_name', u.display_name, 'avatar_url', u.avatar_url)
                     ORDER BY gv.voted_at), '[]'::json)
              FROM (SELECT gv.user_id, gv.voted_at FROM request_votes gv
                      JOIN group_members gm ON gm.group_id = r.group_id AND gm.user_id = gv.user_id AND gm.left_at IS NULL
                     WHERE gv.request_id = r.id AND gv.vote = 'in' ORDER BY gv.voted_at LIMIT 4) gv
              JOIN users u ON u.id = gv.user_id) AS going
    FROM activity_requests r
    JOIN groups g ON g.id = r.group_id AND g.archived_at IS NULL
    JOIN group_members me ON me.group_id = r.group_id
                         AND me.user_id = ${actor.id}::uuid AND me.left_at IS NULL
    JOIN request_votes v ON v.request_id = r.id AND v.user_id = ${actor.id}::uuid AND v.vote = 'in'
    WHERE r.status::text = ANY(${[...UPCOMING_STATUSES]}::text[])`;
  const now = Date.now();
  const plans = rows
    .map((row) => {
      const facts = { status: row.status as string, decided_at: row.decided_at as string | null, preferred_windows: row.preferred_windows, selected_window_index: row.selected_window_index as number };
      const time = chosenTime(facts);
      if (!time || !isUpcoming(facts, now)) return null;
      const { start, end } = withDefaultEnd(time);
      return {
        id: row.id as string, title: row.title as string, status: row.status as string,
        group_id: row.group_id as string, group_name: row.group_name as string,
        start: new Date(start).toISOString(), end: new Date(end).toISOString(),
        activity_type: row.activity_type as string, location: (row.location as string | null) ?? null,
        going_count: Number(row.going_count), going: row.going as UpcomingPlan["going"],
      };
    })
    .filter((plan): plan is NonNullable<typeof plan> => plan !== null)
    .sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id))
    .slice(0, UPCOMING_LIMIT);
  return ok(c, { plans });
});

requestRoutes.get("/requests/:id", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  const role = await requireMember(req.group_id as string, actor);
  const isOrganiser = (req.organiser_id ?? req.created_by) === actor.id;

  const votes = await sql`
    SELECT v.user_id, v.vote, v.window_prefs, v.voted_at, u.display_name,
           EXISTS (
             SELECT 1 FROM group_members gm
             WHERE gm.group_id = ${req.group_id} AND gm.user_id = v.user_id AND gm.left_at IS NULL
           ) AS current_member
    FROM request_votes v JOIN users u ON u.id = v.user_id
    WHERE v.request_id = ${req.id} ORDER BY v.voted_at`;
  const [quote] = await sql`
    SELECT q.*, (qr.snapshot - 'input_hash') AS booking_snapshot, (qr.snapshot->>'headcount')::int AS headcount,
      qr.snapshot->>'venue_name' AS venue_name,qr.snapshot->>'activity_type' AS activity_type,
      coalesce(qr.model_output->'terms','[]'::jsonb) AS terms
    FROM quotes q LEFT JOIN quote_requests qr ON qr.id=q.quote_request_id
    WHERE q.request_id = ${req.id} ORDER BY q.created_at DESC LIMIT 1`;
  const [booking] = await sql`
    SELECT * FROM bookings WHERE request_id = ${req.id} ORDER BY created_at DESC LIMIT 1`;

  const payment = (await paymentSummaries(sql, [req.id as string])).get(req.id as string);
  const counted = tally(votes, ((req.preferred_windows ?? []) as unknown[]).length);

  return ok(c, {
    ...req,
    ...payment,
    votes,
    ...counted,
    // A plan no longer being organised reports the number it kept, not who is left.
    confirmed: countsCurrentMembers(req.status as string) ? counted.vote_tally.in : Number(req.headcount_confirmed),
    quote: quote ?? null,
    booking: booking ?? null,
    refunds: await planRefunds(sql, req.id as string),
    cancellation: await cancellationBreakdown(sql, req.id as string),
    // The same people as the private conversation: the organiser and a platform admin.
    open_proposal: isOrganiser || actor.role === "admin"
      ? (await planProposals(sql, req.id as string)).find((p) => p.status === "open") ?? null
      : null,
    cancel_requested: isStewardRole({ isOrganiser, role }) && req.status === "booked" && await cancelRequested(sql, req.id as string),
  });
});

/**
 * Edit — only while the group still owns the request.
 *
 * `draft` and `voting` are the two states where nobody outside the group has
 * acted on it yet. Once it is queued an admin is reading it, once it is quoted
 * a price has been given against these numbers, and once it is booked a venue
 * is holding seats. Editing underneath any of those changes what someone else
 * already committed to, so it is a typed 409 — not a silent no-op, and not a
 * partial write that leaves the request describing an evening nobody agreed to.
 */

requestRoutes.patch("/requests/:id", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireOrganiser(req, actor);

  if (!canEditPlan(req.status as string)) {
    throw conflict(
      "request_not_editable",
      `This request is ${req.status} — it can only be edited while it is a draft or in voting`,
    );
  }

  const parsed = UpdateActivityRequestSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  const patch: Record<string, unknown> = {};
  if (b.activity_type !== undefined)         patch.activity_type = b.activity_type;
  if (b.title !== undefined)                 patch.title = b.title;
  if (b.description !== undefined)           patch.description = b.description ?? null;
  if (b.headcount_requested !== undefined)   patch.headcount_requested = b.headcount_requested;
  if (b.budget_per_head_cents !== undefined) patch.budget_per_head_cents = b.budget_per_head_cents ?? null;
  if (b.venue_preference !== undefined)      patch.venue_preference = b.venue_preference ?? null;
  if (b.notes !== undefined)                 patch.notes = b.notes ?? null;
  if (b.needs_booking !== undefined)         patch.needs_booking = b.needs_booking;
  if (b.preferred_windows !== undefined) {
    patch.preferred_windows = JSON.stringify(b.preferred_windows);
  }
  // Writing the version asserts it; the database rejects a stale one (P0015).
  if (b.expected_version !== undefined)      patch.version = b.expected_version;

  /**
   * A change to the time, price, place, activity or booking need is material:
   * the database bumps the plan's version and supersedes every vote cast on
   * the old one (migration 0016), so nobody is counted in for an evening they
   * did not see. That is also why window preferences never need trimming here.
   */
  await sql`
    UPDATE activity_requests
    SET ${sql(patch)}, updated_at = NOW()
    WHERE id = ${req.id}`;

  const priority = await recomputePriority(req.id as string);
  return ok(c, { request: await loadRequest(req.id as string), priority });
});

/** One vote per member per request; re-voting upserts over the previous one. */
export async function castPlanVote(actor: Actor, requestId: string, body: unknown, connection: DatabaseSql = sql) {
  const req = await loadRequest(requestId, connection);

  // Membership, not `requireMember` — a platform admin may read any group, but
  // a vote is a statement about who is turning up. An admin's vote used to
  // inflate the confirmed headcount, and commitment feeds the queue ranking.
  const role = await membershipOf(req.group_id as string, actor.id, connection);
  if (!role) throw forbidden("not_a_member", "Only members of the group can vote");

  const parsed = z.object({
    vote: z.enum(["in", "out", "maybe"]),
    window_prefs: z.array(z.number().int().nonnegative()).default([]),
    /** The version the voter saw. Omitted means "whatever is current". */
    plan_version: z.number().int().positive().optional(),
  }).safeParse(body);
  if (!parsed.success) throw badRequest("invalid_body", "vote must be in, out or maybe");

  // Voting on a cancelled or already-quoted request would silently move the
  // confirmed headcount out from under a price the admin has already given.
  if (!canVote(req.status as string)) {
    throw badRequest("voting_closed", `Voting is closed on a ${req.status} request`);
  }

  // Preferences are indexes into the request's own windows. Anything else is a
  // client bug that would otherwise sit in the database looking like a choice.
  const windowCount = ((req.preferred_windows ?? []) as unknown[]).length;
  const stray = parsed.data.window_prefs.filter((i) => i >= windowCount);
  if (stray.length > 0) {
    throw badRequest("unknown_window", `No window at index ${stray.join(", ")}`);
  }

  // plan_version is stamped by the database when omitted, and checked when
  // sent; EXCLUDED carries whichever it was into the re-vote.
  await connection`
    INSERT INTO request_votes (request_id, user_id, vote, window_prefs, plan_version)
    VALUES (${req.id}, ${actor.id}, ${parsed.data.vote},
            ${JSON.stringify(parsed.data.window_prefs)}, ${parsed.data.plan_version ?? null})
    ON CONFLICT (request_id, user_id)
    DO UPDATE SET vote = EXCLUDED.vote, window_prefs = EXCLUDED.window_prefs,
                  plan_version = EXCLUDED.plan_version, voted_at = NOW()`;

  await syncHeadcount(req.id as string, connection);
  const priority = await recomputePriority(req.id as string, undefined, connection);
  return { request: await loadRequest(req.id as string, connection), priority };
}

async function castVote(c: Context) {
  // Bound to two routes, so the path parameter is not inferred from a literal.
  return ok(c, await castPlanVote(c.get("actor"), c.req.param("id")!, await c.req.json().catch(() => ({}))));
}

// Two spellings of one handler. `POST /votes` is the shape the rest of the API
// uses; `PUT /vote` is what the mobile client already ships, and breaking a
// released client to tidy a URL is not a trade worth making.
requestRoutes.put("/requests/:id/vote", castVote);
requestRoutes.post("/requests/:id/votes", castVote);

/**
 * Submit. The hard rules in `priority.ts` decide where it actually lands — a
 * plan that needs no booking goes to `self_serve` and never enters the queue,
 * and a request under half-confirmed stays in voting.
 */
requestRoutes.post("/requests/:id/submit", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireOrganiser(req, actor);

  // Both /submit and /decide get here before checking the status, and must not
  // rewrite the number a booked or closed plan kept.
  if (countsCurrentMembers(req.status as string)) await syncHeadcount(req.id as string);
  await assertFirstMeetIsSafe(req.group_id as string, await loadRequest(req.id as string));

  const priority = await recomputePriority(req.id as string);
  if (!priority) throw notFound("request_not_found", "No such request");

  const override = priority.override;
  let target: "queued" | "self_serve" | "voting" = "queued";
  if (override?.rule === "self_serve") target = "self_serve";
  else if (override?.rule === "insufficient_commitment") target = "voting";
  else if (override) {
    // too_late, held and expired are the console's call, not the group's.
    throw forbidden(`request_${override.rule}`, override.reason);
  }

  // Submitting is idempotent. Someone chasing their friends will hit this
  // button more than once, and "Illegal status transition: voting -> voting"
  // is not an answer to that.
  const current = await loadRequest(req.id as string);
  if (current.status === target) {
    return ok(c, { request: current, priority });
  }

  const row = await transitionRequest(req.id as string, target, { actorId: actor.id });
  return ok(c, { request: row, priority });
});

requestRoutes.post("/requests/:id/review", async c => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireOrganiser(req, actor);
  if (req.status === "voting") return ok(c, req);
  return ok(c, await transitionRequest(req.id as string, "voting", { actorId: actor.id }));
});

/** Confirmation never creates votes or treats silence as consent. */
requestRoutes.post("/requests/:id/decide", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireOrganiser(req, actor);
  // Review (docs/PLAN-LIFECYCLE.md): the time and the exact number of people are
  // both required; the booking note is optional and only the organiser and the
  // admin see it.
  const raw = await c.req.json().catch(() => null);
  const body = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (!Number.isInteger(body.window_index) || (body.window_index as number) < 0) {
    throw badRequest("time_required", "Choose the time for this plan");
  }
  if (!Number.isInteger(body.headcount) || (body.headcount as number) < 1) {
    throw badRequest("headcount_required", "Enter the exact number of people");
  }
  const parsed = ConfirmPlanSchema.safeParse(body);
  if (!parsed.success) throw badRequest("invalid_body", "Send the time, the number of people and an optional note");
  const note = parsed.data.note?.trim() || null;
  if (note && note.length > BOOKING_NOTE_MAX) throw badRequest("note_too_long", `Keep the note under ${BOOKING_NOTE_MAX} characters`);
  if (countsCurrentMembers(req.status as string)) await syncHeadcount(req.id as string);
  await assertFirstMeetIsSafe(req.group_id as string, await loadRequest(req.id as string));
  const priority = await recomputePriority(req.id as string);
  const rule = priority?.override?.rule;
  if (rule && rule !== "insufficient_commitment" && rule !== "self_serve") throw forbidden(`request_${rule}`, priority!.override!.reason);
  try {
    await sql.begin(async tx => {
      const [current] = await tx`SELECT * FROM activity_requests WHERE id=${req.id}::uuid FOR UPDATE`;
      const legacy = current && !current.decided_at && ["queued", "under_review", "info_needed", "held"].includes(current.status as string);
      if (!current || (!["draft", "voting"].includes(current.status as string) && !legacy)) throw conflict("already_decided", "This plan has already been confirmed");
      if ((current.organiser_id ?? current.created_by) !== actor.id) throw forbidden("plan_organiser_required", "Plan organiser has changed. Refresh and try again");
      const windows = current.preferred_windows as { start: string; end: string }[];
      if (!windows[parsed.data.window_index]) throw badRequest("invalid_window", "Choose one of this plan's time options");
      requireQuoteTime(windows[parsed.data.window_index]!);
      const venue = parsed.data.venue_name ?? String(current.venue_preference ?? "").trim();
      if (current.needs_booking && !venue) throw badRequest("venue_required", "Confirm the exact venue or location before requesting a quote");
      const [count] = await tx`SELECT count(*)::int AS n FROM request_votes v JOIN group_members m ON m.group_id=${req.group_id} AND m.user_id=v.user_id AND m.left_at IS NULL WHERE v.request_id=${req.id} AND v.vote='in'`;
      if (!count?.n) throw badRequest("no_attendees", "At least one member must explicitly vote yes before finalising");
      // A plan queued before confirmation existed keeps the note it already has;
      // anything typed now is added to the private conversation instead.
      const kept = legacy ? String(current.notes ?? "").trim() : "";
      if (kept && note && note !== kept) await addToBookingNote(tx, current.id as string, actor.id, note);
      const bookingNote = kept ? current.notes : note;
      // Naming the venue at confirmation is part of confirming, not a new plan: keep the votes (migration 0042).
      await tx`SELECT set_config('wibez.carry_votes','on',true)`;
      await tx`UPDATE activity_requests SET decided_by=${actor.id},decided_at=now(),headcount_confirmed=${count.n},selected_window_index=${parsed.data.window_index},
        headcount_requested=${parsed.data.headcount},notes=${bookingNote},venue_preference=${venue || null} WHERE id=${req.id}`;
      if (!legacy) await tx`SELECT * FROM transition_request(${req.id}::uuid,${rule === "self_serve" ? "self_serve" : "queued"}::request_status,${actor.id}::uuid,NULL)`;
    });
    await recomputePriority(req.id as string);
    return ok(c, { request: await loadRequest(req.id as string), decided_by: actor.id });
  } catch (e) { throw toQueueError(e); }
});

requestRoutes.post("/requests/:id/organiser", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireGroupWritable(req.group_id as string, actor);
  await requireOrganiser(req, actor);
  const parsed = z.object({ user_id: z.string().uuid() }).strict().safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_organiser", "Choose a group member");
  await sql.begin(async tx => {
    const [current] = await tx`SELECT coalesce(organiser_id,created_by) AS organiser FROM activity_requests WHERE id=${req.id} FOR UPDATE`;
    if (current?.organiser !== actor.id) throw conflict("organiser_changed", "The plan organiser has changed");
    const [member] = await tx`SELECT user_id FROM group_members WHERE group_id=${req.group_id} AND user_id=${parsed.data.user_id} AND left_at IS NULL FOR UPDATE`;
    if (!member) throw badRequest("member_required", "Choose an active member of this group");
    if (parsed.data.user_id === actor.id) return;
    await tx`INSERT INTO plan_organiser_transfers(request_id,actor_id,previous_id,next_id) VALUES(${req.id},${actor.id},${actor.id},${parsed.data.user_id})`;
    await tx`UPDATE activity_requests SET organiser_id=${parsed.data.user_id},updated_at=now() WHERE id=${req.id}`;
  });
  // Postgres moved any open request for contact details to the new organiser (0046).
  await notifyContactHandover(req.id as string);
  return ok(c, await loadRequest(req.id as string));
});

/**
 * Who has not answered, and a way to ask them.
 *
 * Social witnessing roughly doubles follow-through: people act on what other
 * people can see them not doing. A vote nobody can tell you skipped is free,
 * which is exactly why "yes" is cheap and plans evaporate.
 *
 * Nudges are recorded rather than fired and forgotten, so the group can see who
 * has already been asked and nobody gets chased twice.
 */
requestRoutes.get("/requests/:id/pending", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireMember(req.group_id as string, actor);

  const rows = await sql`
    SELECT u.id AS user_id, u.display_name, u.avatar_url,
           n.nudged_at, nb.display_name AS nudged_by_name
    FROM group_members gm
    JOIN users u ON u.id = gm.user_id
    LEFT JOIN request_nudges n
      ON n.request_id = ${req.id} AND n.user_id = u.id
    LEFT JOIN users nb ON nb.id = n.nudged_by
    WHERE gm.group_id = ${req.group_id} AND gm.left_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM request_votes v
        WHERE v.request_id = ${req.id} AND v.user_id = u.id
      )
    ORDER BY u.display_name`;

  return ok(c, rows);
});

requestRoutes.post("/requests/:id/nudge", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireMember(req.group_id as string, actor);

  const parsed = z.object({ user_id: z.string().uuid() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "user_id is required");

  if (parsed.data.user_id === actor.id) {
    throw badRequest("cannot_nudge_self", "You already know what you think");
  }

  const [voted] = await sql`
    SELECT 1 FROM request_votes
    WHERE request_id = ${req.id} AND user_id = ${parsed.data.user_id}::uuid`;
  if (voted) throw conflict("already_answered", "They have already answered");

  const [member] = await sql`
    SELECT 1 FROM group_members
    WHERE group_id = ${req.group_id} AND user_id = ${parsed.data.user_id}::uuid
      AND left_at IS NULL`;
  if (!member) throw badRequest("not_in_group", "They are not in this group");

  const [row] = await sql`
    INSERT INTO request_nudges (request_id, user_id, nudged_by)
    VALUES (${req.id}, ${parsed.data.user_id}::uuid, ${actor.id})
    ON CONFLICT (request_id, user_id) DO NOTHING
    RETURNING nudged_at`;

  // Nudging twice is a no-op, not an error: the point is that they were asked.
  return ok(c, { nudged: parsed.data.user_id, nudged_at: row?.nudged_at ?? null }, 201);
});

/**
 * Do it again.
 *
 * Most groups repeat: the same court, the same people, next Saturday. Making
 * them retype it is friction on the single behaviour the product most wants,
 * and it costs the admin nothing either — a repeat is a known vendor at a known
 * price, which is the cheapest request in the queue to clear.
 *
 * Only a completed or cancelled plan (declined and expired included) can be done
 * again, so a plan still happening is never duplicated (DECISIONS 2026-11-27).
 *
 * Copies the shape and rolls the windows forward to the same weekdays. Starts
 * in draft with the requester already in, because someone asking to do it again
 * is obviously coming.
 */
requestRoutes.post("/requests/:id/rebook", async (c) => {
  const actor = c.get("actor");
  const source = await loadRequest(c.req.param("id"));
  await requireMember(source.group_id as string, actor);

  const [group] = await sql`
    SELECT archived_at FROM groups WHERE id = ${source.group_id}`;
  if (group?.archived_at) throw forbidden("group_archived", "That group has been archived");
  if (!canRebook(source as unknown as PlanFacts)) {
    throw conflict("plan_not_finished", "Only a completed or cancelled plan can be done again");
  }

  const windows = (source.preferred_windows ?? []) as { start: string; end: string }[];
  if (windows.length === 0) {
    throw badRequest("no_windows", "That request has no windows to roll forward");
  }

  const WEEK = 7 * 86_400_000;
  const rolled = windows.map((w, i) => {
    const start = new Date(w.start).getTime();
    const end = new Date(w.end).getTime();
    // Advance in whole weeks so the weekday is preserved, until it is ahead of
    // now by at least a day — a rebook landing tomorrow is the `too_late` rule
    // waiting to happen.
    const floor = Date.now() + 86_400_000;
    const weeks = Math.max(1, Math.ceil((floor - start) / WEEK));
    return {
      start: new Date(start + weeks * WEEK).toISOString(),
      end: new Date(end + weeks * WEEK).toISOString(),
      preference: i,
    };
  });

  const [created] = await sql`
    INSERT INTO activity_requests
      (group_id, created_by, source, activity_type, title, description,
       preferred_windows, headcount_requested, budget_per_head_cents,
       venue_preference, needs_booking)
    VALUES (${source.group_id}, ${actor.id}, 'manual', ${source.activity_type},
            ${source.title}, ${source.description},
            ${JSON.stringify(rolled)}, ${source.headcount_requested},
            ${source.budget_per_head_cents}, ${source.venue_preference},
            ${source.needs_booking})
    RETURNING *`;

  await sql`
    INSERT INTO request_votes (request_id, user_id, vote, window_prefs)
    VALUES (${created!.id}, ${actor.id}, 'in', ${JSON.stringify([0])})`;
  await syncHeadcount(created!.id as string);
  await recomputePriority(created!.id as string);

  return ok(c, {
    request: await loadRequest(created!.id as string),
    rebooked_from: source.id,
  }, 201);
});

requestRoutes.post("/requests/:id/cancel", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireOrganiserOrGroupAdmin(req, actor);
  const row = await sql.begin(async (tx) => {
    const [cancelled] = await tx`SELECT * FROM transition_request(${req.id}::uuid,
      'cancelled'::request_status, ${actor.id}::uuid, NULL)`;
    await withdrawOpenSuggestions(tx, req.id as string, "The plan was cancelled, so the open change request was withdrawn.");
    return cancelled!;
  }).catch((error: unknown) => { throw toQueueError(error); });
  // Postgres has already added a full pending refund for anything received.
  return ok(c, { ...row, refunds: await planRefunds(sql, req.id as string) });
});

/** Accepting a quote is the group's decision, never the admin's. */
requestRoutes.post("/requests/:id/accept-quote", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireOrganiser(req, actor);

  const row = await sql.begin(async (tx) => {
    const [locked] = await tx`SELECT * FROM activity_requests WHERE id = ${req.id} FOR UPDATE`;
    if ((locked!.organiser_id ?? locked!.created_by) !== actor.id) throw forbidden("plan_organiser_required", "The organiser changed");
    if (locked?.status === "accepted") return locked;
    const [quote] = await tx`SELECT * FROM quotes WHERE request_id = ${req.id}
      ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`;
    if (!quote || quote.status !== "sent") throw conflict("no_live_quote", "There is no current quote to accept");
    if (new Date(quote.expires_at as string).getTime() <= Date.now()) {
      throw conflict("quote_expired", "This quote has expired. Please request a new quote.");
    }
    const [accepted] = await tx`SELECT * FROM transition_request(${req.id}::uuid,
      'accepted'::request_status, ${actor.id}::uuid, NULL)`;
    await tx`UPDATE quotes SET status = 'accepted' WHERE id = ${quote.id}`;
    await withdrawOpenSuggestions(tx, req.id as string, "Quote accepted, so the open change request was withdrawn.");
    return accepted!;
  }).catch((error: unknown) => {
    if (error instanceof Error && "status" in error) throw error;
    throw toQueueError(error);
  });
  return ok(c, row);
});
