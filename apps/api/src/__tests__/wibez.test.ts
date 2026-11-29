import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

let owner: string, m2: string, admin: string, groupId: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, admin);
  const g = await post(owner, "/groups", { name: "Meter Group" });
  groupId = g.body.data.id;
  await post(m2, `/invites/${g.body.data.invite.token}/accept`);
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Meter Hall', '3 Test Rd', 'badminton', TRUE) ON CONFLICT DO NOTHING`;
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql`DELETE FROM venues WHERE name = 'Meter Hall'`;
  await sql.end();
});

/** Walks a request all the way to booked, which is the only place attendance applies. */
async function bookedRequest() {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Meter test",
    preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
    headcount_requested: 2, budget_per_head_cents: 1500,
    venue_preference: "Meter Hall",
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
  await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
  await quotePlan(owner, admin, id, {
    line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
  });
  await post(owner, `/requests/${id}/accept-quote`);
  await sql`INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status, captured_at)
            VALUES (${owner}, ${id}, 'activity', 'paynow', 4600, 'captured', now())`;
  await post(admin, `/admin/requests/${id}/book`, { vendor: "Meter Hall" });
  return id;
}

describe("recording attendance", () => {
  it("moves the meter up for someone who showed", async () => {
    const id = await bookedRequest();
    const before = (await get(owner, "/me/profile")).body.data.wibez_score;
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" }],
    });
    const after = (await get(owner, "/me/profile")).body.data.wibez_score;
    expect(after).toBe(before + 3);
  });

  it("moves it down four times as hard for a no-show", async () => {
    const id = await bookedRequest();
    const before = (await get(m2, "/me/profile")).body.data.wibez_score;
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: m2, outcome: "no_show" }],
    });
    const after = (await get(m2, "/me/profile")).body.data.wibez_score;
    expect(after).toBe(before - 12);
  });

  it("leaves an excused absence costing nothing", async () => {
    const id = await bookedRequest();
    const before = (await get(owner, "/me/profile")).body.data.wibez_score;
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "excused" }],
    });
    expect((await get(owner, "/me/profile")).body.data.wibez_score).toBe(before);
  });

  it("corrects rather than double-counts when an outcome is amended", async () => {
    const id = await bookedRequest();
    const before = (await get(owner, "/me/profile")).body.data.wibez_score;
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "no_show" }],
    });
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" }],
    });
    expect((await get(owner, "/me/profile")).body.data.wibez_score).toBe(before + 3);
  });

  it("refuses attendance on a request that was never booked", async () => {
    const r = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Not booked",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 2,
    });
    const res = await post(admin, `/admin/requests/${r.body.data.id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("not_booked");
  });

  it("refuses an entry for someone outside the group", async () => {
    const id = await bookedRequest();
    const outsider = await makeUser();
    created.push(outsider);
    const res = await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: outsider, outcome: "attended" }],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("not_a_member");
  });

  it("is admin-only", async () => {
    const id = await bookedRequest();
    expect((await post(owner, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" }],
    })).status).toBe(403);
  });
});

describe("the meter feeds the queue", () => {
  it("a resolved report counts against the meter as a conduct flag", async () => {
    const before = (await get(m2, "/me/profile")).body.data.wibez_score;
    const [rep] = await sql`
      INSERT INTO reports (reporter_id, reported_user_id, group_id, reason, status)
      VALUES (${owner}, ${m2}, ${groupId}, 'conduct', 'open') RETURNING id`;
    await post(admin, `/admin/reports/${rep!.id}/resolve`, { status: "resolved" });
    expect((await get(m2, "/me/profile")).body.data.wibez_score).toBe(before - 10);
    await sql`DELETE FROM reports WHERE id = ${rep!.id}`;
  });

  it("shows up as group reliability in the console queue", async () => {
    const id = await bookedRequest();
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" }, { user_id: m2, outcome: "attended" }],
    });
    const rows = (await get(admin, "/admin/queue?status=booked")).body.data;
    const row = rows.find((r: any) => r.id === id);
    expect(row.group_reliability).toBeTypeOf("number");
  });
});

describe("the profile screen", () => {
  it("shows the band alongside the number", async () => {
    const r = await get(owner, "/me/profile");
    expect(["excellent", "good", "fair", "poor"]).toContain(r.body.data.wibez_band);
  });

  it("lists activity history from the attendance rows", async () => {
    const id = await bookedRequest();
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" }],
    });
    const history = (await get(owner, "/me/profile")).body.data.history;
    expect(history.some((h: any) => h.id === id && h.outcome === "attended")).toBe(true);
  });

  it("never exposes another member's dob, phone or email", async () => {
    const r = await get(owner, `/users/${m2}`);
    expect(r.body.data.dob).toBeUndefined();
    expect(r.body.data.phone).toBeUndefined();
    expect(r.body.data.email).toBeUndefined();
  });
});
