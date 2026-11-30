import { tavilyUsage } from "../services/tavily-usage";
import { Hono } from "hono";
import { z } from "zod";
import { chosenTime, withDefaultEnd, RequestStatusSchema, text } from "@wibez/core";
import { quoteForApproval, quoteWorkflow } from "../services/quote-workflow";
import { sql } from "../db";
import { badRequest, conflict, notFound, ok } from "../http";
import { requireAdmin, requireAuth } from "../middleware/auth";
import { legalTransitions, toQueueError, transitionRequest } from "../services/request-queue";
import { priorityInputFor, recomputeOpenRequests, recomputePriority } from "../services/priority";
import { recomputeWibez } from "../services/wibez";
import { cronTick } from "../services/cron";
import { planAdvice } from "../services/change-check";
import { plansForViewer } from "../services/plan-privacy";
import { paymentSummaries } from "../services/plan-payments";
import { adminContact, linkContactToBooking, requestContact, useCompanyEmail } from "../services/booking-contacts";
import { createProposal, planProposals, withdrawProposal } from "../services/change-proposals";
import {
  adminRefunds, bookedAttention, cancelBooking, cancelRefund, cancellationBreakdown, listRefunds, restoreRefund, sendRefund, settleDeposit,
} from "../services/refunds";
import {
  approveSuggestion, closeConversation, openConversation, readConversation, refuseSuggestion,
  sendAdminMessage, withdrawOpenSuggestions,
} from "../services/plan-conversation";

/**
 * The console — CLAUDE.md rule 9. `requireAdmin` runs on every route in this
 * router; routing alone never protects it.
 */
export const adminRoutes = new Hono();
adminRoutes.use("*", requireAuth, requireAdmin);

adminRoutes.get("/usage/tavily", requireAuth, requireAdmin, async c => ok(c, await tavilyUsage()));

const OPEN_STATUSES = [
  "queued", "under_review", "info_needed", "quoted", "accepted", "held",
] as const;

/**
 * The queue. Priority-ranked, filterable — the screen you live in.
 *
 * `requireAuth, requireAdmin` are repeated on the route itself even though the
 * router already carries them. CLAUDE.md rule 9: the check is server-side on
 * every request, and it must survive someone remounting this router somewhere
 * the wildcard does not reach. Hono runs each middleware once per request, so
 * the repeat costs a role comparison on an already-loaded actor.
 */
adminRoutes.get("/queue", requireAuth, requireAdmin, async (c) => {
  const q = c.req.query();

  // A typo in the filter used to come back as an empty queue, which reads as
  // "nothing to do" — the most dangerous wrong answer this screen can give.
  const statuses = q.status ? q.status.split(",").map((s) => s.trim()) : [...OPEN_STATUSES];
  const unknown = statuses.filter((s) => !RequestStatusSchema.safeParse(s).success);
  if (unknown.length > 0) {
    throw badRequest("unknown_status", `Not a request status: ${unknown.join(", ")}`);
  }

  const limit = Number(q.limit ?? 100);
  if (!Number.isFinite(limit) || limit < 1) {
    throw badRequest("invalid_limit", "limit must be a positive number");
  }
  const rows = await sql`
    SELECT r.id, r.title, r.activity_type, r.status, r.priority_score,
           r.headcount_requested, r.headcount_confirmed, r.budget_per_head_cents,
           r.preferred_windows, r.needs_booking,
           r.created_at, r.queued_at, r.first_touched_at, r.decided_at,
           g.id AS group_id, g.name AS group_name, g.neighbourhood,
           (SELECT count(*)::int FROM group_members m
             WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count,
           (SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY w.score))::int
              FROM group_members m JOIN wibez_scores w ON w.user_id = m.user_id
             WHERE m.group_id = g.id AND m.left_at IS NULL) AS group_reliability,
           EXISTS (SELECT 1 FROM venues v
                    WHERE v.activity_type = r.activity_type AND v.bookable) AS is_bookable,
           (extract(epoch FROM (now() - coalesce(r.queued_at, r.created_at)))/3600)
             ::float8 AS hours_waiting,
           (SELECT count(*)::int FROM plan_change_suggestions s
             WHERE s.request_id = r.id AND s.status = 'awaiting_admin') AS open_suggestions
    FROM activity_requests r
    JOIN groups g ON g.id = r.group_id
    WHERE r.status::text = ANY(${statuses})
      ${q.activity_type ? sql`AND r.activity_type = ${q.activity_type}` : sql``}
      ${q.group_id ? sql`AND r.group_id = ${q.group_id}::uuid` : sql``}
    ORDER BY r.priority_score DESC, r.created_at ASC
    LIMIT ${Math.min(limit, 500)}`;
  return ok(c, rows);
});

/* ── people and groups ────────────────────────────────────────────────────── */

/**
 * Everybody, searchable.
 *
 * `requireAuth, requireAdmin` named on the route as well as on the router —
 * rule 9. The listing deliberately shows no date of birth and no phone: an
 * admin needs to know somebody is over 18, not when they were born.
 */
adminRoutes.get("/users", requireAuth, requireAdmin, async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const limit = Math.min(Number(c.req.query("limit") ?? 100) || 100, 500);

  const rows = await sql`
    SELECT u.id, u.display_name, u.email, u.avatar_url, u.role,
           u.created_at, u.deleted_at,
           coalesce(w.score, 60) AS wibez_score,
           coalesce(w.attended_count, 0) AS attended_count,
           coalesce(w.no_show_count, 0) AS no_show_count,
           (SELECT count(*)::int FROM group_members m
             WHERE m.user_id = u.id AND m.left_at IS NULL) AS group_count,
           (SELECT count(*)::int FROM activity_requests r
             WHERE r.created_by = u.id) AS request_count,
           (SELECT count(*)::int FROM reports rep
             WHERE rep.reported_user_id = u.id) AS reports_against,
           (SELECT count(*)::int FROM reports rep
             WHERE rep.reported_user_id = u.id AND rep.status IN ('open', 'investigating'))
             AS open_reports
    FROM users u
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE ${q
      ? sql`(u.display_name ILIKE ${"%" + q + "%"} OR u.email ILIKE ${"%" + q + "%"})`
      : sql`TRUE`}
    ORDER BY open_reports DESC, u.created_at DESC
    LIMIT ${limit}`;
  return ok(c, rows);
});

/**
 * One person, whole.
 *
 * What they are in, what they have asked for, what they paid, who has reported
 * them and who they have reported. This is the screen you open when a name
 * comes up, so it answers the question in one request rather than five.
 */
adminRoutes.get("/users/:id", requireAuth, requireAdmin, async (c) => {
  const id = c.req.param("id");

  const [user] = await sql`
    SELECT u.id, u.display_name, u.email, u.phone, u.avatar_url, u.role,
           u.created_at, u.deleted_at,
           coalesce(w.score, 60) AS wibez_score,
           coalesce(w.attended_count, 0) AS attended_count,
           coalesce(w.no_show_count, 0) AS no_show_count,
           coalesce(w.conduct_flags, 0) AS conduct_flags,
           coalesce(w.current_streak, 0) AS current_streak,
           p.bio, p.neighbourhood, p.languages, p.interests
    FROM users u
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    LEFT JOIN profiles p ON p.user_id = u.id
    WHERE u.id = ${id}::uuid`;
  if (!user) throw notFound("user_not_found", "No such user");

  const groups = await sql`
    SELECT g.id, g.name, g.kind, g.neighbourhood, m.role, m.joined_at, m.left_at
    FROM group_members m JOIN groups g ON g.id = m.group_id
    WHERE m.user_id = ${id}::uuid
    ORDER BY m.left_at NULLS FIRST, m.joined_at DESC`;

  // What they asked for — created, and separately what they said yes to.
  const requests = await sql`
    SELECT r.id, r.title, r.activity_type, r.status, r.priority_score,
           r.headcount_requested, r.headcount_confirmed, r.budget_per_head_cents,
           r.created_at, r.queued_at, r.resolved_at,
           g.name AS group_name,
           (r.created_by = ${id}::uuid) AS they_created_it,
           v.vote
    FROM activity_requests r
    JOIN groups g ON g.id = r.group_id
    LEFT JOIN request_votes v ON v.request_id = r.id AND v.user_id = ${id}::uuid
    WHERE r.created_by = ${id}::uuid OR v.user_id IS NOT NULL
    ORDER BY r.created_at DESC
    LIMIT 100`;

  const attendance = await sql`
    SELECT a.outcome, a.method, a.recorded_at, r.title, r.activity_type
    FROM attendance a JOIN activity_requests r ON r.id = a.request_id
    WHERE a.user_id = ${id}::uuid
    ORDER BY a.recorded_at DESC LIMIT 50`;

  const reportsAgainst = await sql`
    SELECT rep.id, rep.reason, rep.detail, rep.status, rep.created_at, rep.resolved_at,
           u.display_name AS reporter_name, g.name AS group_name
    FROM reports rep
    LEFT JOIN users u ON u.id = rep.reporter_id
    LEFT JOIN groups g ON g.id = rep.group_id
    WHERE rep.reported_user_id = ${id}::uuid
    ORDER BY rep.created_at DESC`;

  const reportsBy = await sql`
    SELECT rep.id, rep.reason, rep.status, rep.created_at,
           u.display_name AS reported_name
    FROM reports rep
    LEFT JOIN users u ON u.id = rep.reported_user_id
    WHERE rep.reporter_id = ${id}::uuid
    ORDER BY rep.created_at DESC`;

  const payments = await sql`
    SELECT p.id, p.amount_cents, p.status, p.kind, p.rail, p.reference,
           p.created_at, p.captured_at, r.title
    FROM payments p JOIN activity_requests r ON r.id = p.request_id
    WHERE p.user_id = ${id}::uuid
    ORDER BY p.created_at DESC LIMIT 50`;

  // What they currently owe or are owed, per group.
  const balances = await sql`
    SELECT g.id AS group_id, g.name AS group_name, (
      COALESCE((
        SELECT SUM(es.amount_cents) FROM expenses e
          JOIN expense_shares es ON es.expense_id = e.id
         WHERE e.group_id = g.id AND e.voided_at IS NULL
           AND e.collected_by = 'member' AND e.paid_by = ${id}::uuid
      ), 0)
      - COALESCE((
        SELECT SUM(es.amount_cents) FROM expenses e
          JOIN expense_shares es ON es.expense_id = e.id
         WHERE e.group_id = g.id AND e.voided_at IS NULL
           AND e.collected_by = 'member' AND es.user_id = ${id}::uuid
      ), 0)
      + COALESCE((
        SELECT SUM(CASE WHEN s.from_user_id = ${id}::uuid THEN s.amount_cents
                        WHEN s.to_user_id   = ${id}::uuid THEN -s.amount_cents
                        ELSE 0 END)
        FROM settlements s
        WHERE s.group_id = g.id AND s.status IN ('claimed', 'confirmed')
      ), 0)
    )::int AS net_cents
    FROM groups g
    WHERE EXISTS (SELECT 1 FROM group_members m
                   WHERE m.group_id = g.id AND m.user_id = ${id}::uuid)`;

  return ok(c, {
    user, groups, requests, attendance,
    reports_against: reportsAgainst, reports_by: reportsBy,
    payments,
    balances: balances.filter((b) => b.net_cents !== 0),
  });
});

/** Every group, with enough to tell a live one from a dead one. */
adminRoutes.get("/groups", requireAuth, requireAdmin, async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  const limit = Math.min(Number(c.req.query("limit") ?? 100) || 100, 500);

  const rows = await sql`
    SELECT g.id, g.name, g.kind, g.neighbourhood, g.created_at, g.archived_at,
           g.first_meet_done, g.simplify_debts,
           u.display_name AS created_by_name,
           (SELECT count(*)::int FROM group_members m
             WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count,
           (SELECT count(*)::int FROM activity_requests r
             WHERE r.group_id = g.id) AS request_count,
           (SELECT count(*)::int FROM activity_requests r
             WHERE r.group_id = g.id AND r.status = 'booked') AS booked_count,
           (SELECT max(r.created_at) FROM activity_requests r
             WHERE r.group_id = g.id) AS last_request_at,
           EXISTS (
             SELECT 1 FROM reports rep
              JOIN group_members m2 ON m2.user_id = rep.reported_user_id
             WHERE m2.group_id = g.id AND rep.status IN ('open', 'investigating')
           ) AS has_open_report
    FROM groups g
    LEFT JOIN users u ON u.id = g.created_by
    WHERE ${q ? sql`g.name ILIKE ${"%" + q + "%"}` : sql`TRUE`}
    ORDER BY has_open_report DESC, last_request_at DESC NULLS LAST
    LIMIT ${limit}`;
  return ok(c, rows);
});

adminRoutes.get("/groups/:id", requireAuth, requireAdmin, async (c) => {
  const id = c.req.param("id");

  const [group] = await sql`
    SELECT g.*, u.display_name AS created_by_name
    FROM groups g LEFT JOIN users u ON u.id = g.created_by
    WHERE g.id = ${id}::uuid`;
  if (!group) throw notFound("group_not_found", "No such group");

  const members = await sql`
    SELECT u.id, u.display_name, u.avatar_url, m.role, m.joined_at, m.left_at,
           coalesce(w.score, 60) AS wibez_score,
           (SELECT count(*)::int FROM reports rep
             WHERE rep.reported_user_id = u.id AND rep.status IN ('open', 'investigating'))
             AS open_reports
    FROM group_members m
    JOIN users u ON u.id = m.user_id
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE m.group_id = ${id}::uuid
    ORDER BY m.left_at NULLS FIRST, m.joined_at`;

  const requests = await sql`
    SELECT id, title, activity_type, status, priority_score,
           headcount_requested, headcount_confirmed, created_at, queued_at, resolved_at
    FROM activity_requests WHERE group_id = ${id}::uuid
    ORDER BY created_at DESC LIMIT 100`;

  const expenses = await sql`
    SELECT e.id, e.description, e.total_cents, e.collected_by, e.spent_at,
           e.voided_at, u.display_name AS paid_by_name
    FROM expenses e LEFT JOIN users u ON u.id = e.paid_by
    WHERE e.group_id = ${id}::uuid
    ORDER BY e.spent_at DESC LIMIT 50`;

  return ok(c, { group, members, requests, expenses });
});

/** Counts per status, for the console's filter chips. */
adminRoutes.get("/queue/summary", async (c) => {
  const rows = await sql`
    SELECT status::text AS status, count(*)::int AS count
    FROM activity_requests GROUP BY status ORDER BY status`;
  const [{ median_hours }] = await sql`
    SELECT coalesce(round(percentile_cont(0.5) WITHIN GROUP (
      ORDER BY extract(epoch FROM (first_touched_at - queued_at))/3600))::numeric, 0)
      AS median_hours
    FROM activity_requests WHERE first_touched_at IS NOT NULL AND queued_at IS NOT NULL`;
  return ok(c, { by_status: rows, median_hours_to_first_touch: Number(median_hours) });
});

/** Everything needed to make a decision, on one screen. */
adminRoutes.get("/requests/:id", async (c) => {
  const id = c.req.param("id");
  const [req] = await sql`
    SELECT r.*, g.name AS group_name, g.neighbourhood, g.kind AS group_kind
    FROM activity_requests r JOIN groups g ON g.id = r.group_id
    WHERE r.id = ${id}::uuid`;
  if (!req) throw notFound("request_not_found", "No such request");

  const members = await sql`
    SELECT u.id, u.display_name, u.avatar_url, gm.role,
           coalesce(w.score, 60) AS wibez_score,
           coalesce(w.attended_count, 0) AS attended_count,
           coalesce(w.no_show_count, 0) AS no_show_count,
           (SELECT vote::text FROM request_votes v
             WHERE v.request_id = r.id AND v.user_id = u.id) AS vote
    FROM group_members gm
    JOIN users u ON u.id = gm.user_id
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    CROSS JOIN (SELECT ${id}::uuid AS id) r
    WHERE gm.group_id = ${req.group_id} AND gm.left_at IS NULL
    ORDER BY gm.joined_at`;

  const quotes = await sql`
    SELECT * FROM quotes WHERE request_id = ${id}::uuid ORDER BY created_at DESC`;
  const openReports = await sql`
    SELECT rep.id, rep.reason, rep.status, rep.created_at, u.display_name AS reported
    FROM reports rep JOIN users u ON u.id = rep.reported_user_id
    JOIN group_members gm ON gm.user_id = rep.reported_user_id
    WHERE gm.group_id = ${req.group_id} AND gm.left_at IS NULL
      AND rep.status IN ('open', 'investigating')`;

  const priority = await priorityInputFor(id);
  const talk = await readConversation(c.get("actor"), id);

  /**
   * The last quote for this activity, so the builder can prefill. Most bookings
   * are the same court at the same price as last month; retyping the line items
   * is pure friction on the one screen where throughput is the point.
   */
  const [lastQuote] = await sql`
    SELECT q.line_items, q.venue_total_cents, q.per_head_cents, q.created_at,
           b.vendor, b.venue_id
    FROM quotes q
    JOIN activity_requests r2 ON r2.id = q.request_id
    LEFT JOIN bookings b ON b.quote_id = q.id
    WHERE r2.activity_type = ${req.activity_type}
      AND q.request_id <> ${id}::uuid
      AND q.status IN ('accepted', 'sent')
    ORDER BY q.created_at DESC LIMIT 1`;

  /**
   * Line items are the venue's cost only — the platform fee is computed per
   * head and added separately. A historical quote that happens to carry a fee
   * line would otherwise be prefilled straight back in and charged twice.
   */
  const prefill = lastQuote
    ? {
        ...lastQuote,
        line_items: ((lastQuote.line_items ?? []) as { label: string }[])
          .filter((li) => !/wibez|platform|booking fee|service fee/i.test(li.label ?? "")),
      }
    : null;
  const venues = await sql`
    SELECT id, name, address, neighbourhood, bookable FROM venues
    WHERE activity_type = ${req.activity_type} ORDER BY bookable DESC, name`;

  const payments = await sql`
    SELECT p.id, p.kind, p.rail, p.status, p.amount_cents, p.reference, p.collection_mode,
           p.payer_note, p.created_at, p.captured_at, p.confirmed_at,
           u.display_name AS payer_name, cu.display_name AS confirmed_by_name
    FROM payments p JOIN users u ON u.id = p.user_id
    LEFT JOIN users cu ON cu.id = p.confirmed_by
    WHERE p.request_id = ${id}::uuid ORDER BY p.created_at`;

  return ok(c, {
    request: req,
    payments,
    ...(await paymentSummaries(sql, [id])).get(id),
    refunds: await adminRefunds({ requestId: id }),
    // This one plan's admin view only: never the queue or any list.
    contact: await adminContact(id),
    cancellation: await cancellationBreakdown(sql, id),
    proposals: await planProposals(sql, id),
    attendance: await sql`SELECT user_id, outcome FROM attendance WHERE request_id=${id}::uuid`,
    deposit_settlement: (await sql`SELECT no_show_count, charged_cents, refund_cents, settled_at FROM deposit_settlements WHERE request_id=${id}::uuid`)[0] ?? null,
    quote_workflow: await quoteWorkflow(c.get("actor"), id),
    quote_draft: (await sql`SELECT * FROM quote_requests WHERE request_id=${id}::uuid ORDER BY revision_number DESC LIMIT 1`)[0] ?? null,
    members,
    quotes,
    conversation: talk.conversation,
    messages: talk.messages,
    change_suggestions: talk.suggestions,
    change_advice: await planAdvice(id),
    requotes: talk.requotes,
    open_reports: openReports,
    venues,
    /** what the console may offer as actions from here */
    actions: await legalTransitions(req.status),
    priority_input: priority,
    last_quote: prefill,
  });
});

/** Quote · Decline · Ask for info · Hold — all one guarded transition. */
adminRoutes.post("/requests/:id/transition", async (c) => {
  const actor = c.get("actor");
  const parsed = z.object({
    to: RequestStatusSchema,
    reason: z.string().max(2000).optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "to must be a request status");
  if (["quoted", "accepted", "booked"].includes(parsed.data.to)) throw conflict("dedicated_action_required", "Use quote approval, organiser acceptance or booking after payment");

  const row = await transitionRequest(c.req.param("id"), parsed.data.to, {
    actorId: actor.id,
    reason: parsed.data.reason ?? null,
  });
  // A plan the admin closed has no change left to decide.
  if (["declined", "cancelled", "expired"].includes(parsed.data.to)) {
    await sql.begin((tx) => withdrawOpenSuggestions(tx, row.id as string, "The plan was closed, so the open change request was withdrawn."));
  }
  await recomputePriority(row.id as string);
  return ok(c, row);
});

/** The admin's side of the private conversation and change requests (docs/PLAN-LIFECYCLE.md). */
const jsonBody = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => ({}));
adminRoutes.post("/requests/:id/conversation/messages", requireAuth, requireAdmin, async (c) =>
  ok(c, await sendAdminMessage(c.get("actor"), c.req.param("id"), await jsonBody(c)), 201));
adminRoutes.post("/requests/:id/conversation/open", requireAuth, requireAdmin, async (c) =>
  ok(c, await openConversation(c.get("actor"), c.req.param("id"))));
adminRoutes.post("/requests/:id/conversation/close", requireAuth, requireAdmin, async (c) =>
  ok(c, await closeConversation(c.get("actor"), c.req.param("id"))));
adminRoutes.post("/change-suggestions/:id/approve", requireAuth, requireAdmin, async (c) => {
  const actor = c.get("actor");
  return ok(c, plansForViewer(await approveSuggestion(actor, c.req.param("id"), await jsonBody(c)), actor));
});
adminRoutes.post("/change-suggestions/:id/refuse", requireAuth, requireAdmin, async (c) =>
  ok(c, await refuseSuggestion(c.get("actor"), c.req.param("id"), await jsonBody(c))));

/**
 * Money owed back, cancelling a booking, the deposit and proposed changes.
 * Nothing here sends money. `requireAuth, requireAdmin` are named on each route
 * as well as on the router (rule 9).
 */
/** Venue contact details: asked for per booking, answered by the organiser. */
adminRoutes.post("/requests/:id/contact-request", requireAuth, requireAdmin, async (c) =>
  ok(c, await requestContact(c.get("actor"), c.req.param("id"), await jsonBody(c)), 201));
adminRoutes.post("/requests/:id/contact-request/company-email", requireAuth, requireAdmin, async (c) =>
  ok(c, await useCompanyEmail(c.req.param("id"))));
adminRoutes.get("/refunds", requireAuth, requireAdmin, async (c) => ok(c, await listRefunds(c.req.query("status") ?? "pending")));
adminRoutes.get("/booked-attention", requireAuth, requireAdmin, async (c) => ok(c, await bookedAttention()));
adminRoutes.post("/refunds/:id/send", requireAuth, requireAdmin, async (c) =>
  ok(c, await sendRefund(c.get("actor"), c.req.param("id"), await jsonBody(c))));
adminRoutes.post("/refunds/:id/cancel", requireAuth, requireAdmin, async (c) =>
  ok(c, await cancelRefund(c.get("actor"), c.req.param("id"), await jsonBody(c))));
adminRoutes.post("/refunds/:id/restore", requireAuth, requireAdmin, async (c) =>
  ok(c, await restoreRefund(c.req.param("id")), 201));
adminRoutes.post("/requests/:id/cancel-booking", requireAuth, requireAdmin, async (c) =>
  ok(c, plansForViewer(await cancelBooking(c.get("actor"), c.req.param("id"), await jsonBody(c)), c.get("actor"))));
adminRoutes.post("/requests/:id/deposit/settle", requireAuth, requireAdmin, async (c) =>
  ok(c, await settleDeposit(c.get("actor"), c.req.param("id"))));
adminRoutes.post("/requests/:id/proposals", requireAuth, requireAdmin, async (c) =>
  ok(c, await createProposal(c.get("actor"), c.req.param("id"), await jsonBody(c)), 201));
adminRoutes.post("/requests/:id/proposals/:proposalId/withdraw", requireAuth, requireAdmin, async (c) =>
  ok(c, await withdrawProposal(c.get("actor"), c.req.param("id"), c.req.param("proposalId"))));

const LineItem = z.object({
  label: text(120),
  qty: z.number().int().positive(),
  /** integer cents, always — CLAUDE.md rule 2 */
  unit_cents: z.number().int().nonnegative(),
});

/** S$2 per head, PRODUCT §7. Itemised separately, never folded into the venue cost. */
export const PLATFORM_FEE_PER_HEAD_CENTS = 200;

/**
 * Builds a quote. Every total is computed here from integer cents and written
 * to the row — the model never sees a number it could round.
 */
adminRoutes.post("/requests/:id/quote", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const parsed = z.object({
    quote_request_id: z.string().uuid(),
    line_items: z.array(LineItem).min(1),
    chosen_window: z.object({
      start: z.string().datetime({ offset: true }),
      end: z.string().datetime({ offset: true }),
    }),
    headcount: z.number().int().positive().optional(),
    /** Refundable no-show deposit per person, integer cents. Part of the amount paid. */
    deposit_per_head_cents: z.number().int().nonnegative().max(2_147_483_647).default(0),
    ttl_hours: z.number().int().min(1).max(336).optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;

  const [req] = await sql`SELECT * FROM activity_requests WHERE id = ${id}::uuid`;
  if (!req) throw notFound("request_not_found", "No such request");

  /**
   * One transaction: the quote row and the status move stand or fall together.
   * Quoting a request the state machine will not accept used to insert the row
   * anyway and then fail, leaving a price attached to a request nobody quoted.
   *
   * Re-quoting supersedes the previous one. Two quotes sitting at 'sent' meant
   * the group could accept either, and the expiry cron would kill the request
   * off the back of the older one while a live price was on the table.
   */
  const quote = await sql.begin(async (tx) => {
    const [locked] = await tx`SELECT * FROM activity_requests WHERE id = ${id}::uuid FOR UPDATE`;
    if (!["queued", "under_review", "info_needed", "quoted", "held"].includes(locked?.status as string)) {
      throw conflict("request_not_quotable", "This request can no longer receive a quote");
    }
    const draft = await quoteForApproval(tx, locked!, b.quote_request_id);
    if (draft.quote_id && draft.status === "approved") {
      const [existing] = await tx`SELECT * FROM quotes WHERE id=${draft.quote_id}::uuid`;
      return existing!;
    }
    if (locked!.decided_at) {
      const selected = chosenTime({ status: locked!.status, decided_at: locked!.decided_at,
        preferred_windows: locked!.preferred_windows, selected_window_index: locked!.selected_window_index });
      if (!selected) throw conflict("confirmed_time_missing", "The confirmed time is missing. Ask the organiser to review it.");
      const time = withDefaultEnd(selected);
      if (Date.parse(b.chosen_window.start) !== time.start || Date.parse(b.chosen_window.end) !== time.end)
        throw conflict("quote_time_mismatch", "Quote the time confirmed by the organiser");
      if (b.headcount !== undefined && b.headcount !== locked!.headcount_requested)
        throw conflict("quote_headcount_mismatch", "Quote the number confirmed by the organiser");
    }

    const headcount = locked!.headcount_requested;
    if (headcount < 1) throw badRequest("no_headcount", "Nobody has confirmed yet");

    // A window that ends before it starts would go onto a receipt and into a
    // vendor call. Cheaper to catch here than to explain to a group on the day.
    if (Date.parse(b.chosen_window.end) <= Date.parse(b.chosen_window.start)) {
      throw badRequest("window_backwards", "The window has to end after it starts");
    }

    const venueTotal = b.line_items.reduce((sum, li) => sum + li.qty * li.unit_cents, 0);
    const platformFee = PLATFORM_FEE_PER_HEAD_CENTS * headcount;
    const deposit = b.deposit_per_head_cents * headcount;
    const total = venueTotal + platformFee + deposit;

    // Money is integer cents in an int4 column. A fat-fingered line item used to
    // reach the insert and come back as a 500; the real answer is that the number
    // is wrong, and this is a quote for a badminton court.
    const MAX_CENTS = 2_147_483_647;
    if (!Number.isSafeInteger(total) || total > MAX_CENTS || total < 0) {
      throw badRequest("total_out_of_range", "That total is not a plausible amount");
    }
    // Rounded up so the group never collects less than the bill.
    const perHead = Math.ceil(total / headcount);

    const expires = new Date(Date.now() + (b.ttl_hours ?? 48) * 3_600_000);

    await tx`
      UPDATE quotes SET status = 'superseded'
      WHERE request_id = ${id}::uuid AND status = 'sent'`;

    const [row] = await tx`
      INSERT INTO quotes (request_id, admin_id, quote_request_id, line_items, venue_total_cents,
                          platform_fee_cents, total_cents, per_head_cents,
                          chosen_window, expires_at, deposit_per_head_cents, deposit_cents)
      VALUES (${id}::uuid, ${actor.id}, ${b.quote_request_id}::uuid, ${JSON.stringify(b.line_items)}, ${venueTotal},
              ${platformFee}, ${total}, ${perHead},
              ${JSON.stringify(b.chosen_window)}, ${expires.toISOString()}, ${b.deposit_per_head_cents}, ${deposit})
      RETURNING *`;
    await tx`UPDATE quote_requests SET status='approved',quote_id=${row!.id}::uuid,updated_at=now() WHERE id=${b.quote_request_id}::uuid`;

    // A quote only means anything once the request says so.
    if (locked!.status !== "quoted") {
      if (["queued", "info_needed"].includes(locked!.status as string)) {
        await tx`SELECT transition_request(${id}::uuid, 'under_review'::request_status,
                 ${actor.id}::uuid, NULL)`;
      }
      await tx`SELECT transition_request(${id}::uuid, 'quoted'::request_status,
               ${actor.id}::uuid, NULL)`;
    }
    return row!;
  }).catch((err: unknown) => { throw toQueueError(err); });

  await recomputePriority(id);
  return ok(c, quote, 201);
});

/** Confirms the booking and moves the request to `booked`. */
adminRoutes.post("/requests/:id/book", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const parsed = z.object({
    vendor: text(200),
    external_ref: z.string().max(200).optional(),
    confirmation_url: z.string().url().optional(),
    venue_id: z.string().uuid().optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "vendor is required");
  const b = parsed.data;

  const [quote] = await sql`
    SELECT id FROM quotes WHERE request_id = ${id}::uuid AND status = 'accepted'
    ORDER BY created_at DESC LIMIT 1`;
  if (!quote) throw badRequest("no_accepted_quote", "The group has not accepted a quote yet");

  if (b.venue_id) {
    const [venue] = await sql`
      SELECT v.activity_type FROM venues v WHERE v.id = ${b.venue_id}::uuid`;
    if (!venue) throw notFound("venue_not_found", "No such venue");
    const [req] = await sql`
      SELECT activity_type FROM activity_requests WHERE id = ${id}::uuid`;
    if (venue.activity_type !== req!.activity_type) {
      throw badRequest(
        "venue_activity_mismatch",
        `That venue does ${venue.activity_type}, not ${req!.activity_type}`,
      );
    }
  }

  const result = await sql.begin(async (tx) => {
    const [plan] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if (plan?.status !== "accepted") throw conflict("request_not_bookable", "Accept the quote before booking");
    const [accepted] = await tx`SELECT 1 FROM quotes WHERE id=${quote.id}::uuid AND status='accepted'`;
    // The same sums as guard P0042: the quote and any accepted extra costs, against money held.
    const [money] = await tx`SELECT plan_amount_due(${id}::uuid) AS due, plan_settled_cents(${id}::uuid) AS settled`;
    if (!accepted || Number(money!.settled) < Number(money!.due)) throw conflict("payment_required", "Confirm full payment before booking");
    const [waiting] = await tx`SELECT 1 FROM plan_change_proposals WHERE request_id=${id}::uuid AND status='open'`;
    if (waiting) throw conflict("proposal_in_progress", "Wait for the organiser to answer your proposal, or withdraw it");
    const [booking] = await tx`
      INSERT INTO bookings (request_id, quote_id, venue_id, vendor, external_ref,
                            confirmation_url, booked_by, booked_at, status)
      VALUES (${id}::uuid, ${quote.id}, ${b.venue_id ?? null}, ${b.vendor},
              ${b.external_ref ?? null}, ${b.confirmation_url ?? null},
              ${actor.id}, NOW(), 'confirmed')
      RETURNING *`;

    await linkContactToBooking(tx, id, booking!.id as string);

    // Inside the transaction, so booking twice cannot leave a duplicate row in
    // the ledger behind a failed transition.
    const [request] = await tx`
      SELECT * FROM transition_request(${id}::uuid, 'booked'::request_status,
             ${actor.id}::uuid, NULL)`;

    // A matched group's first meet is behind it now, so its extra rules lift.
    await tx`
      UPDATE groups SET first_meet_done = TRUE
      WHERE id = ${request!.group_id} AND kind = 'matched' AND first_meet_done = FALSE`;

    return { booking: booking!, request: request! };
  }).catch((err: unknown) => { throw toQueueError(err); });

  return ok(c, result, 201);
});

/** Safety triage, 24h SLA — PRODUCT §8. */
adminRoutes.get("/reports", async (c) => {
  const rows = await sql`
    SELECT rep.*, reporter.display_name AS reporter_name,
           reported.display_name AS reported_name, g.name AS group_name,
           (extract(epoch FROM (now() - rep.created_at))/3600)::float8 AS hours_open
    FROM reports rep
    JOIN users reporter ON reporter.id = rep.reporter_id
    JOIN users reported ON reported.id = rep.reported_user_id
    LEFT JOIN groups g ON g.id = rep.group_id
    WHERE rep.status IN ('open', 'investigating')
    ORDER BY rep.created_at ASC`;
  return ok(c, rows);
});

adminRoutes.post("/reports/:id/resolve", async (c) => {
  const parsed = z.object({
    status: z.enum(["investigating", "resolved", "dismissed"]),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "status is required");

  const [row] = await sql`
    UPDATE reports SET status = ${parsed.data.status},
      resolved_at = ${parsed.data.status === "investigating" ? null : new Date().toISOString()}
    WHERE id = ${c.req.param("id")}::uuid RETURNING *`;
  if (!row) throw notFound("report_not_found", "No such report");

  // A resolved report counts as an upheld conduct flag, so the meter moves.
  await recomputeWibez(row.reported_user_id as string);
  return ok(c, row);
});

/**
 * Attendance. Recorded by an admin after the activity, which is what makes the
 * Wibez meter mean anything — see PRODUCT §5.
 */
adminRoutes.post("/requests/:id/attendance", async (c) => {
  const id = c.req.param("id");
  const parsed = z.object({
    entries: z.array(z.object({
      user_id: z.string().uuid(),
      outcome: z.enum(["attended", "no_show", "excused"]),
    })).min(1),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", "entries must be user_id and outcome pairs");
  }

  const [req] = await sql`SELECT id, status, group_id FROM activity_requests
                          WHERE id = ${id}::uuid`;
  if (!req) throw notFound("request_not_found", "No such request");
  if (req.status !== "booked") {
    throw badRequest("not_booked", "Attendance only applies to a booked activity");
  }

  // `left_at IS NULL` is deliberately absent: someone who attended and then
  // left the group still attended, and their meter should say so.
  const members = await sql`
    SELECT user_id FROM group_members WHERE group_id = ${req.group_id}`;
  const memberIds = new Set(members.map((m) => m.user_id as string));
  const stray = parsed.data.entries.filter((e) => !memberIds.has(e.user_id));
  if (stray.length > 0) {
    throw badRequest("not_a_member", "Every entry must be someone who was in the group");
  }

  for (const e of parsed.data.entries) {
    await sql`
      INSERT INTO attendance (user_id, request_id, outcome, method)
      VALUES (${e.user_id}::uuid, ${id}::uuid, ${e.outcome}, 'admin')
      ON CONFLICT (user_id, request_id)
      DO UPDATE SET outcome = EXCLUDED.outcome, recorded_at = NOW()`;
    await recomputeWibez(e.user_id);
  }

  const rows = await sql`
    SELECT a.user_id, a.outcome, w.score FROM attendance a
    LEFT JOIN wibez_scores w ON w.user_id = a.user_id
    WHERE a.request_id = ${id}::uuid`;
  return ok(c, rows, 201);
});

/**
 * Bundles — requests that could be one phone call.
 *
 * The queue's whole point is spending limited hours well (PRODUCT §5), and the
 * biggest saving available is not ranking: it is noticing that three groups all
 * want badminton on Saturday and booking them together. One vendor call, three
 * groups served, and usually a better rate.
 *
 * Windows are expanded to calendar days in Singapore time, because "Saturday"
 * is what a vendor books, not a timestamp range.
 */
adminRoutes.get("/bundles", async (c) => {
  const rows = await sql`
    WITH windows AS (
      SELECT r.id, r.group_id, r.activity_type, r.headcount_confirmed,
             r.headcount_requested, r.budget_per_head_cents, r.priority_score,
             g.name AS group_name, g.neighbourhood,
             ((w->>'start')::timestamptz AT TIME ZONE 'Asia/Singapore')::date AS day
      FROM activity_requests r
      JOIN groups g ON g.id = r.group_id
      CROSS JOIN LATERAL jsonb_array_elements(r.preferred_windows) w
      WHERE r.status IN ('queued', 'under_review')
        AND r.needs_booking
        AND (w->>'start')::timestamptz > now()
    )
    SELECT activity_type, day,
           count(DISTINCT id)::int AS request_count,
           sum(greatest(headcount_confirmed, 1))::int AS heads,
           sum(greatest(headcount_confirmed, 1)
               * coalesce(budget_per_head_cents, 0))::int AS value_cents,
           max(priority_score)::float8 AS top_score,
           array_agg(DISTINCT neighbourhood) FILTER (WHERE neighbourhood IS NOT NULL)
             AS neighbourhoods,
           json_agg(DISTINCT jsonb_build_object(
             'id', id, 'group_name', group_name, 'heads',
             greatest(headcount_confirmed, 1))) AS requests
    FROM windows
    GROUP BY activity_type, day
    HAVING count(DISTINCT id) > 1
    ORDER BY count(DISTINCT id) DESC, max(priority_score) DESC
    LIMIT 20`;

  return ok(c, rows);
});

/**
 * Issued receipts. Immutable once issued (ARCHITECTURE §9 rule 7), so this is a
 * ledger to read and resend from, never to edit.
 */
adminRoutes.get("/receipts", async (c) => {
  const rows = await sql`
    SELECT r.id, r.receipt_no, r.issued_at, r.pdf_url, r.recipients, r.supersedes,
           q.total_cents, q.per_head_cents,
           req.title, req.activity_type,
           g.name AS group_name,
           b.vendor, b.external_ref,
           (SELECT receipt_no FROM receipts old WHERE old.id = r.supersedes)
             AS supersedes_no
    FROM receipts r
    JOIN quotes q ON q.id = r.quote_id
    JOIN bookings b ON b.id = r.booking_id
    JOIN activity_requests req ON req.id = b.request_id
    JOIN groups g ON g.id = req.group_id
    ORDER BY r.issued_at DESC`;
  return ok(c, rows);
});

adminRoutes.get("/bookings", async (c) => {
  const rows = await sql`
    SELECT b.*, r.title, r.activity_type, g.name AS group_name,
           q.total_cents, q.per_head_cents
    FROM bookings b
    JOIN activity_requests r ON r.id = b.request_id
    JOIN groups g ON g.id = r.group_id
    JOIN quotes q ON q.id = b.quote_id
    ORDER BY b.booked_at DESC NULLS LAST`;
  return ok(c, rows);
});

/**
 * The 15-minute cron, exposed so it can be driven by a scheduler or by hand.
 *
 * Expiries run before the rescore: a request that has just expired should not
 * be handed a fresh staleness bump on the way out.
 */
adminRoutes.post("/cron/tick", async (c) => ok(c, await cronTick()));

/** Kept as its own route for when you only want to rescore. */
adminRoutes.post("/priority/recompute", async (c) => {
  const count = await recomputeOpenRequests();
  return ok(c, { recomputed: count });
});
