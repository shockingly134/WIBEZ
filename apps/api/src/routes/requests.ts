import { Hono } from "hono";
import { z } from "zod";
import { CreateActivityRequestSchema } from "@wibez/core";
import { sql } from "../db";
import { badRequest, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { membershipOf, requireMember } from "../services/groups";
import { recomputePriority } from "../services/priority";
import { transitionRequest } from "../services/request-queue";

export const requestRoutes = new Hono();
requestRoutes.use("*", requireAuth);

async function loadRequest(id: string) {
  const [row] = await sql`SELECT * FROM activity_requests WHERE id = ${id}::uuid`;
  if (!row) throw notFound("request_not_found", "No such request");
  return row;
}

/** Statuses where the group can still change its mind about who is coming. */
const VOTABLE = new Set(["draft", "voting", "queued", "info_needed"]);

/** Confirmed headcount is derived from the votes, never sent by the client. */
async function syncHeadcount(requestId: string) {
  await sql`
    UPDATE activity_requests SET headcount_confirmed = (
      SELECT count(*)::int FROM request_votes
      WHERE request_id = ${requestId}::uuid AND vote = 'in'
    ), updated_at = NOW()
    WHERE id = ${requestId}::uuid`;
}

requestRoutes.post("/groups/:groupId/requests", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);

  const [group] = await sql`
    SELECT archived_at FROM groups WHERE id = ${groupId}::uuid`;
  if (group?.archived_at) {
    throw forbidden("group_archived", "That group has been archived");
  }

  const parsed = CreateActivityRequestSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  const [req] = await sql`
    INSERT INTO activity_requests
      (group_id, created_by, source, activity_type, title, description,
       preferred_windows, headcount_requested, budget_per_head_cents,
       venue_preference, notes, needs_booking)
    VALUES (${groupId}::uuid, ${actor.id}, 'manual', ${b.activity_type}, ${b.title},
            ${b.description ?? null}, ${JSON.stringify(b.preferred_windows)},
            ${b.headcount_requested}, ${b.budget_per_head_cents ?? null},
            ${b.venue_preference ?? null}, ${b.notes ?? null}, ${b.needs_booking ?? true})
    RETURNING *`;

  await recomputePriority(req!.id as string);
  return ok(c, await loadRequest(req!.id as string), 201);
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

requestRoutes.get("/requests/:id", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireMember(req.group_id as string, actor);

  const votes = await sql`
    SELECT v.user_id, v.vote, v.window_prefs, v.voted_at, u.display_name
    FROM request_votes v JOIN users u ON u.id = v.user_id
    WHERE v.request_id = ${req.id} ORDER BY v.voted_at`;
  const [quote] = await sql`
    SELECT * FROM quotes WHERE request_id = ${req.id} ORDER BY created_at DESC LIMIT 1`;
  const [booking] = await sql`
    SELECT * FROM bookings WHERE request_id = ${req.id} ORDER BY created_at DESC LIMIT 1`;

  return ok(c, { ...req, votes, quote: quote ?? null, booking: booking ?? null });
});

/** One vote per member; re-voting replaces the previous one. */
requestRoutes.put("/requests/:id/vote", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));

  // Membership, not `requireMember` — a platform admin may read any group, but
  // a vote is a statement about who is turning up. An admin's vote used to
  // inflate the confirmed headcount, and commitment feeds the queue ranking.
  const role = await membershipOf(req.group_id as string, actor.id);
  if (!role) throw forbidden("not_a_member", "Only members of the group can vote");

  const parsed = z.object({
    vote: z.enum(["in", "out", "maybe"]),
    window_prefs: z.array(z.number().int().nonnegative()).default([]),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "vote must be in, out or maybe");

  // Voting on a cancelled or already-quoted request would silently move the
  // confirmed headcount out from under a price the admin has already given.
  if (!VOTABLE.has(req.status as string)) {
    throw badRequest("voting_closed", `Voting is closed on a ${req.status} request`);
  }

  // Preferences are indexes into the request's own windows. Anything else is a
  // client bug that would otherwise sit in the database looking like a choice.
  const windowCount = ((req.preferred_windows ?? []) as unknown[]).length;
  const stray = parsed.data.window_prefs.filter((i) => i >= windowCount);
  if (stray.length > 0) {
    throw badRequest("unknown_window", `No window at index ${stray.join(", ")}`);
  }

  await sql`
    INSERT INTO request_votes (request_id, user_id, vote, window_prefs)
    VALUES (${req.id}, ${actor.id}, ${parsed.data.vote},
            ${JSON.stringify(parsed.data.window_prefs)})
    ON CONFLICT (request_id, user_id)
    DO UPDATE SET vote = EXCLUDED.vote, window_prefs = EXCLUDED.window_prefs,
                  voted_at = NOW()`;

  await syncHeadcount(req.id as string);
  const priority = await recomputePriority(req.id as string);
  return ok(c, { request: await loadRequest(req.id as string), priority });
});

/**
 * Submit. The hard rules in `priority.ts` decide where it actually lands — a
 * plan that needs no booking goes to `self_serve` and never enters the queue,
 * and a request under half-confirmed stays in voting.
 */
requestRoutes.post("/requests/:id/submit", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireMember(req.group_id as string, actor);

  await syncHeadcount(req.id as string);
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

/**
 * Do it again.
 *
 * Most groups repeat: the same court, the same people, next Saturday. Making
 * them retype it is friction on the single behaviour the product most wants,
 * and it costs the admin nothing either — a repeat is a known vendor at a known
 * price, which is the cheapest request in the queue to clear.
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
  await requireMember(req.group_id as string, actor);
  const row = await transitionRequest(req.id as string, "cancelled", { actorId: actor.id });
  return ok(c, row);
});

/** Accepting a quote is the group's decision, never the admin's. */
requestRoutes.post("/requests/:id/accept-quote", async (c) => {
  const actor = c.get("actor");
  const req = await loadRequest(c.req.param("id"));
  await requireMember(req.group_id as string, actor);

  // Two people in the group tapping accept at nearly the same time is the
  // normal case, not an error.
  if (req.status === "accepted") return ok(c, req);

  const row = await transitionRequest(req.id as string, "accepted", { actorId: actor.id });
  await sql`
    UPDATE quotes SET status = 'accepted'
    WHERE request_id = ${req.id} AND status = 'sent'`;
  return ok(c, row);
});
