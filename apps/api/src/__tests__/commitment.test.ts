import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put } from "./helpers";

/**
 * The two behaviours that decide whether a plan happens at all.
 *
 * Plans that survive skip negotiation — one person decides. And a "yes" nobody
 * can see you skip is free, which is why unanswered votes rot. Both of those
 * are structural here, not copy.
 */
let owner: string, m2: string, m3: string, outsider: string, admin: string;
let groupId: string;
const created: string[] = [];

const WINDOW = { start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 };

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  outsider = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, m3, outsider, admin);
  const g = await post(owner, "/groups", { name: "Commitment Group" });
  groupId = g.body.data.id;
  for (const u of [m2, m3]) await post(u, `/invites/${g.body.data.invite.token}/accept`);
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Commit Hall', '12 Test Rd', 'badminton', TRUE) ON CONFLICT DO NOTHING`;
});

beforeEach(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id = ${groupId}::uuid`;
});

afterAll(async () => {
  await sql`DELETE FROM venues WHERE name = 'Commit Hall'`;
  await cleanupUsers(created);
  await sql.end();
});

const draft = (over: Record<string, unknown> = {}) =>
  post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Decide me",
    preferred_windows: [WINDOW], headcount_requested: 3,
    budget_per_head_cents: 1500, ...over,
  });

describe("deciding for the group", () => {
  it("queues it without waiting for a quorum to vote", async () => {
    const r = await draft();
    const id = r.body.data.id;
    // Nobody has voted at all.
    const decided = await post(owner, `/requests/${id}/decide`);
    expect(decided.status).toBe(200);
    expect(decided.body.data.request.status).toBe("queued");
  });

  it("counts everyone active in", async () => {
    const r = await draft();
    const decided = await post(owner, `/requests/${r.body.data.id}/decide`);
    expect(decided.body.data.request.headcount_confirmed).toBe(3);
  });

  it("respects someone who already said no", async () => {
    // Deciding for the group is not the same as overruling a person.
    const r = await draft();
    const id = r.body.data.id;
    await put(m2, `/requests/${id}/vote`, { vote: "out" });
    const decided = await post(owner, `/requests/${id}/decide`);
    expect(decided.body.data.request.headcount_confirmed).toBe(2);
  });

  it("keeps a maybe as a maybe", async () => {
    const r = await draft();
    const id = r.body.data.id;
    await put(m2, `/requests/${id}/vote`, { vote: "maybe" });
    const decided = await post(owner, `/requests/${id}/decide`);
    expect(decided.body.data.request.headcount_confirmed).toBe(2);
  });

  it("records who decided it", async () => {
    const r = await draft();
    await post(owner, `/requests/${r.body.data.id}/decide`);
    const [row] = await sql`
      SELECT decided_by, decided_at FROM activity_requests WHERE id = ${r.body.data.id}`;
    expect(row!.decided_by).toBe(owner);
    expect(row!.decided_at).not.toBeNull();
  });

  it("is the owner's call, not any member's", async () => {
    const r = await draft();
    const denied = await post(m2, `/requests/${r.body.data.id}/decide`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("group_admin_required");
  });

  it("still sends a no-booking plan to self_serve", async () => {
    const r = await draft({ needs_booking: false });
    const decided = await post(owner, `/requests/${r.body.data.id}/decide`);
    expect(decided.body.data.request.status).toBe("self_serve");
  });

  it("still refuses a window inside 24 hours", async () => {
    // Deciding bypasses the vote gate. It does not bypass the honest refusals.
    const r = await draft({
      preferred_windows: [{
        start: new Date(Date.now() + 6 * 3_600_000).toISOString(),
        end: new Date(Date.now() + 8 * 3_600_000).toISOString(), preference: 0,
      }],
    });
    const denied = await post(owner, `/requests/${r.body.data.id}/decide`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("request_too_late");
  });

  it("refuses once it is already in the queue", async () => {
    const r = await draft();
    await post(owner, `/requests/${r.body.data.id}/decide`);
    const again = await post(owner, `/requests/${r.body.data.id}/decide`);
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("already_decided");
  });
});

describe("who has not answered", () => {
  it("lists exactly the people with no vote", async () => {
    const r = await draft();
    const id = r.body.data.id;
    await put(owner, `/requests/${id}/vote`, { vote: "in" });

    const pending = await get(owner, `/requests/${id}/pending`);
    const ids = pending.body.data.map((p: any) => p.user_id).sort();
    expect(ids).toEqual([m2, m3].sort());
  });

  it("empties out once everyone has answered", async () => {
    const r = await draft();
    const id = r.body.data.id;
    for (const u of [owner, m2, m3]) await put(u, `/requests/${id}/vote`, { vote: "in" });
    expect((await get(owner, `/requests/${id}/pending`)).body.data).toHaveLength(0);
  });

  it("counts an 'out' as answered — they told you", async () => {
    const r = await draft();
    const id = r.body.data.id;
    await put(m2, `/requests/${id}/vote`, { vote: "out" });
    const pending = await get(owner, `/requests/${id}/pending`);
    expect(pending.body.data.map((p: any) => p.user_id)).not.toContain(m2);
  });

  it("shows who has already been chased, so nobody is asked twice", async () => {
    const r = await draft();
    const id = r.body.data.id;
    await post(owner, `/requests/${id}/nudge`, { user_id: m2 });

    const pending = await get(m3, `/requests/${id}/pending`);
    const nudged = pending.body.data.find((p: any) => p.user_id === m2);
    expect(nudged.nudged_at).not.toBeNull();
    expect(nudged.nudged_by_name).toBeTruthy();
  });

  it("nudging twice is a no-op, not an error", async () => {
    const r = await draft();
    const id = r.body.data.id;
    await post(owner, `/requests/${id}/nudge`, { user_id: m2 });
    expect((await post(m3, `/requests/${id}/nudge`, { user_id: m2 })).status).toBe(201);
  });

  it("refuses to nudge someone who already answered", async () => {
    const r = await draft();
    const id = r.body.data.id;
    await put(m2, `/requests/${id}/vote`, { vote: "in" });
    const n = await post(owner, `/requests/${id}/nudge`, { user_id: m2 });
    expect(n.status).toBe(409);
    expect(n.body.error.code).toBe("already_answered");
  });

  it("refuses to nudge yourself", async () => {
    const r = await draft();
    expect((await post(owner, `/requests/${r.body.data.id}/nudge`, { user_id: owner })).status)
      .toBe(400);
  });

  it("refuses to nudge someone outside the group", async () => {
    const r = await draft();
    const n = await post(owner, `/requests/${r.body.data.id}/nudge`, { user_id: outsider });
    expect(n.body.error.code).toBe("not_in_group");
  });

  it("refuses a non-member reading the list", async () => {
    const r = await draft();
    expect((await get(outsider, `/requests/${r.body.data.id}/pending`)).status).toBe(403);
  });
});

describe("streaks on the profile", () => {
  it("reports the current and best run", async () => {
    const r = await get(owner, "/me/profile");
    expect(r.body.data.current_streak).toBeTypeOf("number");
    expect(r.body.data.best_streak).toBeTypeOf("number");
  });

  it("grows as attendance is recorded and survives an excused absence", async () => {
    async function bookedAndAttended(outcome: "attended" | "excused" | "no_show") {
      const r = await draft({ headcount_requested: 3 });
      const id = r.body.data.id;
      await post(owner, `/requests/${id}/decide`);
      await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
      await post(admin, `/admin/requests/${id}/quote`, {
        line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
        chosen_window: { start: daysFromNow(7), end: daysFromNow(7.1) },
      });
      await post(owner, `/requests/${id}/accept-quote`);
      await post(admin, `/admin/requests/${id}/book`, { vendor: "Commit Hall" });
      await post(admin, `/admin/requests/${id}/attendance`, {
        entries: [{ user_id: m3, outcome }],
      });
    }

    await bookedAndAttended("attended");
    await bookedAndAttended("attended");
    const after = await get(m3, "/me/profile");
    expect(after.body.data.current_streak).toBe(2);

    await bookedAndAttended("excused");
    const excused = await get(m3, "/me/profile");
    expect(excused.body.data.current_streak).toBe(2);

    await bookedAndAttended("no_show");
    const broken = await get(m3, "/me/profile");
    expect(broken.body.data.current_streak).toBe(0);
    expect(broken.body.data.best_streak).toBe(2);
  });
});
