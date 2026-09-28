import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put } from "./helpers";

let owner: string, m2: string, m3: string, m4: string, admin: string;
let groupId: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  m4 = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, m3, m4, admin);

  const g = await post(owner, "/groups", { name: "Console Group" });
  groupId = g.body.data.id;
  for (const u of [m2, m3, m4]) {
    await post(u, `/invites/${g.body.data.invite.token}/accept`);
  }
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Console Hall', '2 Test Rd', 'bowling', TRUE) ON CONFLICT DO NOTHING`;
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql`DELETE FROM venues WHERE name = 'Console Hall'`;
  await sql.end();
});

/** A request sitting in the queue with everyone confirmed. */
async function queuedRequest() {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "bowling",
    title: "Bowling next Saturday",
    preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
    headcount_requested: 4,
    budget_per_head_cents: 1500,
  });
  const id = r.body.data.id as string;
  for (const u of [owner, m2, m3, m4]) await put(u, `/requests/${id}/vote`, { vote: "in" });
  await post(owner, `/requests/${id}/submit`);
  return id;
}

describe("the admin gate", () => {
  it("403s a member on every console route", async () => {
    for (const path of ["/admin/queue", "/admin/reports", "/admin/bookings"]) {
      const r = await get(owner, path);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("admin_required");
    }
  });

  it("401s an unauthenticated caller", async () => {
    expect((await get(null, "/admin/queue")).status).toBe(401);
  });

  it("403s a member trying to transition a request directly", async () => {
    const id = await queuedRequest();
    const r = await post(owner, `/admin/requests/${id}/transition`, { to: "under_review" });
    expect(r.status).toBe(403);
  });

  it("lets a platform admin in", async () => {
    expect((await get(admin, "/admin/queue")).status).toBe(200);
  });
});

describe("the queue", () => {
  it("ranks by priority score, highest first", async () => {
    await queuedRequest();
    await queuedRequest();
    const r = await get(admin, "/admin/queue");
    const scores = r.body.data.map((x: any) => Number(x.priority_score));
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("carries the context a decision needs", async () => {
    const id = await queuedRequest();
    const row = (await get(admin, "/admin/queue")).body.data
      .find((x: any) => x.id === id);
    expect(row.group_name).toBe("Console Group");
    expect(row.member_count).toBe(4);
    expect(row.group_reliability).toBeTypeOf("number");
    expect(row.is_bookable).toBe(true);
    expect(row.hours_waiting).toBeTypeOf("number");
  });

  it("filters by status", async () => {
    await queuedRequest();
    const r = await get(admin, "/admin/queue?status=booked");
    expect(r.body.data.every((x: any) => x.status === "booked")).toBe(true);
  });

  it("summarises counts and the request-to-touch median", async () => {
    const r = await get(admin, "/admin/queue/summary");
    expect(Array.isArray(r.body.data.by_status)).toBe(true);
    expect(r.body.data.median_hours_to_first_touch).toBeTypeOf("number");
  });
});

describe("the request detail screen", () => {
  it("shows members with meters and how each of them voted", async () => {
    const id = await queuedRequest();
    const r = await get(admin, `/admin/requests/${id}`);
    expect(r.body.data.members).toHaveLength(4);
    expect(r.body.data.members[0].wibez_score).toBeTypeOf("number");
    expect(r.body.data.members.every((m: any) => m.vote === "in")).toBe(true);
  });

  it("offers only the transitions that are actually legal from here", async () => {
    const id = await queuedRequest();
    const actions = (await get(admin, `/admin/requests/${id}`)).body.data.actions
      .map((a: any) => a.to_status);
    expect(actions).toContain("under_review");
    expect(actions).toContain("held");
    expect(actions).not.toContain("booked");
  });

  it("surfaces bookable venues for the activity", async () => {
    const id = await queuedRequest();
    const r = await get(admin, `/admin/requests/${id}`);
    expect(r.body.data.venues.some((v: any) => v.name === "Console Hall")).toBe(true);
  });

  it("404s an unknown request", async () => {
    expect((await get(admin, "/admin/requests/00000000-0000-0000-0000-000000000000")).status)
      .toBe(404);
  });
});

describe("console actions", () => {
  it("picking a request up stamps first_touched_at", async () => {
    const id = await queuedRequest();
    const r = await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
    expect(r.body.data.first_touched_at).not.toBeNull();
  });

  it("declining records the reason the group will read", async () => {
    const id = await queuedRequest();
    await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
    const r = await post(admin, `/admin/requests/${id}/transition`, {
      to: "declined", reason: "No lanes free that evening.",
    });
    expect(r.body.data.decline_reason).toBe("No lanes free that evening.");
  });

  it("rejects an illegal transition with a 400, not a 500", async () => {
    const id = await queuedRequest();
    const r = await post(admin, `/admin/requests/${id}/transition`, { to: "booked" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("illegal_transition");
  });

  it("rejects a status that is not a status at all", async () => {
    const id = await queuedRequest();
    expect((await post(admin, `/admin/requests/${id}/transition`, { to: "nonsense" })).status)
      .toBe(400);
  });
});

describe("quoting", () => {
  it("computes every total from integer cents and moves the request to quoted", async () => {
    const id = await queuedRequest();
    const r = await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Two lanes, 2 hours", qty: 2, unit_cents: 4200 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    });
    expect(r.status).toBe(201);
    expect(r.body.data.venue_total_cents).toBe(8400);
    expect(r.body.data.platform_fee_cents).toBe(800);   // S$2 x 4 heads
    expect(r.body.data.total_cents).toBe(9200);
    expect(r.body.data.per_head_cents).toBe(2300);

    const req = await get(admin, `/admin/requests/${id}`);
    expect(req.body.data.request.status).toBe("quoted");
  });

  it("rounds the per-head split up, never down", async () => {
    const id = await queuedRequest();
    const r = await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Odd total", qty: 1, unit_cents: 1001 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    });
    // (1001 + 800) / 4 = 450.25
    expect(r.body.data.per_head_cents).toBe(451);
  });

  it("rejects a quote with no line items", async () => {
    const id = await queuedRequest();
    expect((await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [], chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    })).status).toBe(400);
  });

  it("rejects fractional cents outright", async () => {
    const id = await queuedRequest();
    expect((await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Float", qty: 1, unit_cents: 42.5 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    })).status).toBe(400);
  });

  it("blocks a member from quoting their own request", async () => {
    const id = await queuedRequest();
    expect((await post(owner, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Free please", qty: 1, unit_cents: 0 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    })).status).toBe(403);
  });
});

describe("the full round trip", () => {
  it("goes request, quote, group accepts, admin books", async () => {
    const id = await queuedRequest();
    await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Two lanes", qty: 2, unit_cents: 4200 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    });

    const accepted = await post(owner, `/requests/${id}/accept-quote`);
    expect(accepted.body.data.status).toBe("accepted");

    const booked = await post(admin, `/admin/requests/${id}/book`, {
      vendor: "Console Hall", external_ref: "REF-123",
    });
    expect(booked.status).toBe(201);
    expect(booked.body.data.request.status).toBe("booked");
    expect(booked.body.data.booking.status).toBe("confirmed");
    expect(booked.body.data.request.resolved_at).not.toBeNull();

    const ledger = await get(admin, "/admin/bookings");
    expect(ledger.body.data.some((b: any) => b.external_ref === "REF-123")).toBe(true);
  });

  it("refuses to book before the group has accepted", async () => {
    const id = await queuedRequest();
    await post(admin, `/admin/requests/${id}/quote`, {
      line_items: [{ label: "Two lanes", qty: 2, unit_cents: 4200 }],
      chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
    });
    const r = await post(admin, `/admin/requests/${id}/book`, { vendor: "Console Hall" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("no_accepted_quote");
  });
});

describe("safety triage", () => {
  it("lists open reports oldest first, with hours open", async () => {
    await sql`INSERT INTO reports (reporter_id, reported_user_id, group_id, reason, status)
              VALUES (${owner}, ${m2}, ${groupId}, 'conduct', 'open')`;
    const r = await get(admin, "/admin/reports");
    const mine = r.body.data.find((x: any) => x.group_name === "Console Group");
    expect(mine.hours_open).toBeTypeOf("number");
    expect(mine.reported_name).toBeTruthy();
  });

  it("resolving stamps resolved_at and drops it off the queue", async () => {
    const [rep] = await sql`
      INSERT INTO reports (reporter_id, reported_user_id, group_id, reason, status)
      VALUES (${owner}, ${m3}, ${groupId}, 'safety', 'open') RETURNING id`;
    const r = await post(admin, `/admin/reports/${rep!.id}/resolve`, { status: "resolved" });
    expect(r.body.data.resolved_at).not.toBeNull();

    const open = await get(admin, "/admin/reports");
    expect(open.body.data.map((x: any) => x.id)).not.toContain(rep!.id);
  });

  it("investigating keeps it on the queue with no resolved_at", async () => {
    const [rep] = await sql`
      INSERT INTO reports (reporter_id, reported_user_id, group_id, reason, status)
      VALUES (${owner}, ${m4}, ${groupId}, 'conduct', 'open') RETURNING id`;
    const r = await post(admin, `/admin/reports/${rep!.id}/resolve`, { status: "investigating" });
    expect(r.body.data.resolved_at).toBeNull();
    const open = await get(admin, "/admin/reports");
    expect(open.body.data.map((x: any) => x.id)).toContain(rep!.id);
  });
});

describe("the priority cron", () => {
  it("rescores every open request", async () => {
    await queuedRequest();
    const r = await post(admin, "/admin/priority/recompute");
    expect(r.body.data.recomputed).toBeGreaterThan(0);
  });
});
