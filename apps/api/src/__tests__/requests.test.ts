import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put } from "./helpers";

let owner: string, m2: string, m3: string, m4: string, stranger: string, admin: string;
let groupId: string;
const created: string[] = [];

const window = (days: number) => [{
  start: daysFromNow(days), end: daysFromNow(days + 0.1), preference: 0,
}];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  m4 = await makeUser(); stranger = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, m3, m4, stranger, admin);

  const g = await post(owner, "/groups", { name: "Request Group" });
  groupId = g.body.data.id;
  const token = g.body.data.invite.token;
  for (const u of [m2, m3, m4]) await post(u, `/invites/${token}/accept`);

  // Bookable list drives `simplicity` and the console's viability check.
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Test Hall', '1 Test Rd', 'badminton', TRUE)
            ON CONFLICT DO NOTHING`;
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql`DELETE FROM venues WHERE name = 'Test Hall'`;
  await sql.end();
});

async function newRequest(overrides: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton",
    title: "Badminton on Saturday",
    preferred_windows: window(7),
    headcount_requested: 4,
    budget_per_head_cents: 1500,
    ...overrides,
  });
  return r.body.data;
}

describe("creating a request", () => {
  it("starts in draft with a computed priority score", async () => {
    const req = await newRequest();
    expect(req.status).toBe("draft");
    expect(Number(req.priority_score)).toBeGreaterThan(0);
  });

  it("rejects a non-member", async () => {
    const r = await post(stranger, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Sneaky",
      preferred_windows: window(7), headcount_requested: 4,
    });
    expect(r.status).toBe(403);
  });

  it("rejects a missing headcount", async () => {
    const r = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "No headcount", preferred_windows: window(7),
    });
    expect(r.status).toBe(400);
  });

  it("never trusts a client-sent status or score", async () => {
    const req = await newRequest({ status: "booked", priority_score: 1 });
    expect(req.status).toBe("draft");
    expect(Number(req.priority_score)).toBeLessThan(1);
  });
});

describe("voting", () => {
  it("derives confirmed headcount from the votes, not the client", async () => {
    const req = await newRequest();
    await put(owner, `/requests/${req.id}/vote`, { vote: "in" });
    const r = await put(m2, `/requests/${req.id}/vote`, { vote: "in" });
    expect(r.body.data.request.headcount_confirmed).toBe(2);
  });

  it("a maybe does not count towards confirmed", async () => {
    const req = await newRequest();
    await put(owner, `/requests/${req.id}/vote`, { vote: "in" });
    const r = await put(m2, `/requests/${req.id}/vote`, { vote: "maybe" });
    expect(r.body.data.request.headcount_confirmed).toBe(1);
  });

  it("re-voting replaces rather than double-counts", async () => {
    const req = await newRequest();
    await put(owner, `/requests/${req.id}/vote`, { vote: "in" });
    const r = await put(owner, `/requests/${req.id}/vote`, { vote: "out" });
    expect(r.body.data.request.headcount_confirmed).toBe(0);
  });

  it("moves the priority score when commitment changes", async () => {
    const req = await newRequest();
    const before = Number((await get(owner, `/requests/${req.id}`)).body.data.priority_score);
    await put(owner, `/requests/${req.id}/vote`, { vote: "in" });
    await put(m2, `/requests/${req.id}/vote`, { vote: "in" });
    const after = Number((await get(owner, `/requests/${req.id}`)).body.data.priority_score);
    expect(after).toBeGreaterThan(before);
  });

  it("rejects a vote from outside the group", async () => {
    const req = await newRequest();
    expect((await put(stranger, `/requests/${req.id}/vote`, { vote: "in" })).status).toBe(403);
  });

  it("rejects a nonsense vote value", async () => {
    const req = await newRequest();
    expect((await put(owner, `/requests/${req.id}/vote`, { vote: "perhaps" })).status)
      .toBe(400);
  });
});

describe("submitting", () => {
  it("queues a request with enough confirmed", async () => {
    const req = await newRequest();
    for (const u of [owner, m2, m3, m4]) {
      await put(u, `/requests/${req.id}/vote`, { vote: "in" });
    }
    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.body.data.request.status).toBe("queued");
    expect(r.body.data.request.queued_at).not.toBeNull();
  });

  it("keeps a half-empty request in voting instead of queueing it", async () => {
    const req = await newRequest();
    await put(owner, `/requests/${req.id}/vote`, { vote: "in" });
    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.body.data.request.status).toBe("voting");
    expect(r.body.data.priority.override.rule).toBe("insufficient_commitment");
  });

  it("sends a no-booking plan to self_serve, never the queue", async () => {
    const req = await newRequest({ needs_booking: false });
    for (const u of [owner, m2, m3, m4]) {
      await put(u, `/requests/${req.id}/vote`, { vote: "in" });
    }
    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.body.data.request.status).toBe("self_serve");
  });

  it("refuses a window under 24 hours away — that is the console's call", async () => {
    const req = await newRequest({
      preferred_windows: [{
        start: new Date(Date.now() + 6 * 3_600_000).toISOString(),
        end: new Date(Date.now() + 8 * 3_600_000).toISOString(),
        preference: 0,
      }],
    });
    for (const u of [owner, m2, m3, m4]) {
      await put(u, `/requests/${req.id}/vote`, { vote: "in" });
    }
    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("request_too_late");
  });

  it("holds a request when a group member has an open report", async () => {
    const req = await newRequest();
    for (const u of [owner, m2, m3, m4]) {
      await put(u, `/requests/${req.id}/vote`, { vote: "in" });
    }
    await sql`INSERT INTO reports (reporter_id, reported_user_id, group_id, reason, status)
              VALUES (${owner}, ${m2}, ${groupId}, 'conduct', 'open')`;
    const r = await post(owner, `/requests/${req.id}/submit`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("request_unresolved_report");
    await sql`DELETE FROM reports WHERE group_id = ${groupId}`;
  });
});

describe("reading and cancelling", () => {
  it("returns votes with the request", async () => {
    const req = await newRequest();
    await put(owner, `/requests/${req.id}/vote`, { vote: "in" });
    const r = await get(owner, `/requests/${req.id}`);
    expect(r.body.data.votes).toHaveLength(1);
    expect(r.body.data.votes[0].display_name).toBeTruthy();
  });

  it("403s a stranger reading it", async () => {
    const req = await newRequest();
    expect((await get(stranger, `/requests/${req.id}`)).status).toBe(403);
  });

  it("refuses an ordinary member cancelling someone else's plan", async () => {
    const req = await newRequest();
    const r = await post(m2, `/requests/${req.id}/cancel`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("plan_organiser_required");
    expect((await get(owner, `/requests/${req.id}`)).body.data.status).toBe("draft");
  });

  it("lets the organiser cancel", async () => {
    const mine = await post(m2, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "M2 plan", preferred_windows: window(7), headcount_requested: 4,
    });
    const r = await post(m2, `/requests/${mine.body.data.id}/cancel`);
    expect(r.body.data.status).toBe("cancelled");
    expect(r.body.data.resolved_at).not.toBeNull();
  });

  it("lets the group owner cancel a plan they do not organise", async () => {
    const mine = await post(m2, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "M2 plan", preferred_windows: window(7), headcount_requested: 4,
    });
    const r = await post(owner, `/requests/${mine.body.data.id}/cancel`);
    expect(r.body.data.status).toBe("cancelled");
  });

  it("lets a group admin cancel a plan they do not organise, but not a plain member", async () => {
    await sql`UPDATE group_members SET role = 'admin' WHERE group_id = ${groupId} AND user_id = ${m3}`;
    try {
      const req = await newRequest();
      expect((await post(m4, `/requests/${req.id}/cancel`)).status).toBe(403);
      const r = await post(m3, `/requests/${req.id}/cancel`);
      expect(r.body.data.status).toBe("cancelled");
    } finally {
      await sql`UPDATE group_members SET role = 'member' WHERE group_id = ${groupId} AND user_id = ${m3}`;
    }
  });

  describe("accepting a quote", () => {
    async function quotedPlan() {
      const mine = await post(m2, `/groups/${groupId}/requests`, {
        activity_type: "badminton", title: "Quoted plan", preferred_windows: window(7),
        headcount_requested: 3, budget_per_head_cents: 1500,
      });
      const id = mine.body.data.id as string;
      for (const u of [owner, m2, m3]) expect((await put(u, `/requests/${id}/vote`, { vote: "in" })).status).toBe(200);
      expect((await post(m2, `/requests/${id}/decide`)).status).toBe(200);
      await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
      await post(admin, `/admin/requests/${id}/quote`, {
        line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
        chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
      });
      return id;
    }

    it("refuses an ordinary member and lets the organiser accept, idempotently", async () => {
      const id = await quotedPlan();
      const denied = await post(m4, `/requests/${id}/accept-quote`);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe("plan_organiser_required");
      expect((await get(owner, `/requests/${id}`)).body.data.status).toBe("quoted");

      const ok = await post(m2, `/requests/${id}/accept-quote`);
      expect(ok.status).toBe(200);
      expect(ok.body.data.status).toBe("accepted");
      const again = await post(m2, `/requests/${id}/accept-quote`);
      expect(again.status).toBe(200);
      expect(again.body.data.status).toBe("accepted");
    });

    it("lets the group owner accept a quote on a plan they do not organise", async () => {
      const id = await quotedPlan();
      expect((await post(owner, `/requests/${id}/accept-quote`)).body.data.status).toBe("accepted");
    });
  });

  it("refuses to cancel twice", async () => {
    const req = await newRequest();
    await post(owner, `/requests/${req.id}/cancel`);
    const again = await post(owner, `/requests/${req.id}/cancel`);
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("illegal_transition");
  });
});
