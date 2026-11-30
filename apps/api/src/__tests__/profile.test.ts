import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, patch, post, put, quotePlan } from "./helpers";

let me: string, friend: string, admin: string;
const created: string[] = [];

beforeAll(async () => {
  me = await makeUser(); friend = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(me, friend, admin);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

describe("editing your profile", () => {
  it("updates the user row and the profile row together", async () => {
    const r = await patch(me, "/me/profile", {
      display_name: "Renamed", bio: "Up for most things.",
      neighbourhood: "Tampines", interests: ["badminton", "food"],
    });
    expect(r.body.data.display_name).toBe("Renamed");
    expect(r.body.data.bio).toBe("Up for most things.");
    expect(r.body.data.interests).toEqual(["badminton", "food"]);
  });

  it("keeps working when only profile fields change", async () => {
    const r = await patch(me, "/me/profile", { bio: "Second pass" });
    expect(r.body.data.bio).toBe("Second pass");
    expect(r.body.data.display_name).toBe("Renamed");
  });

  it("rejects a bio past the limit", async () => {
    expect((await patch(me, "/me/profile", { bio: "x".repeat(501) })).status).toBe(400);
  });

  it("shows the meter and the band on your own profile", async () => {
    const r = await get(me, "/me/profile");
    expect(r.body.data.wibez_score).toBeTypeOf("number");
    expect(r.body.data.wibez_band).toBeTruthy();
    expect(Array.isArray(r.body.data.history)).toBe(true);
  });
});

describe("data export", () => {
  it("returns everything held about you, in one payload", async () => {
    const r = await get(me, "/me/export");
    expect(r.status).toBe(200);
    for (const key of ["user", "profile", "groups", "plans", "attendance", "payments"]) {
      expect(r.body.data).toHaveProperty(key);
    }
    expect(r.body.data.user.dob).toBeTruthy();
    expect(r.body.data.exported_at).toBeTruthy();
  });

  // B21: the export used to stop at six sections and leave out everything the
  // person had actually written.
  it("includes what you wrote and agreed to, and no secrets", async () => {
    const writer = await makeUser();
    const other = await makeUser();
    created.push(writer, other);
    const g = await post(writer, "/groups", { name: "Export Group" });
    const gid = g.body.data.id as string;
    await post(other, `/invites/${g.body.data.invite.token}/accept`);
    const otherEmail = `other-${Date.now()}@wibez.test`;
    const otherPhone = `+659${String(Date.now()).slice(-7)}`;
    await sql`UPDATE users SET email = ${otherEmail}, phone = ${otherPhone} WHERE id = ${other}`;

    expect((await post(writer, `/groups/${gid}/messages`, { body: "My own words" })).status).toBe(201);
    const plan = await post(writer, `/groups/${gid}/requests`, {
      activity_type: "export-badminton", title: "Exported plan", headcount_requested: 2,
      preferred_windows: [{ start: daysFromNow(5), end: daysFromNow(5.1), preference: 0 }],
    });
    await put(writer, `/requests/${plan.body.data.id}/vote`, { vote: "in" });
    expect((await post(writer, `/groups/${gid}/expenses`, {
      description: "Court", total_cents: 2_000, split: { mode: "equal", participants: [writer, other] },
    })).status).toBe(201);
    expect((await post(other, `/groups/${gid}/settlements`, { to_user_id: writer, amount_cents: 1_000 })).status)
      .toBe(201);
    expect((await post(writer, "/posts", { kind: "recap", caption: "Good night", group_id: gid })).status)
      .toBe(201);

    const r = await get(writer, "/me/export");
    expect(r.status).toBe(200);
    const d = r.body.data;
    expect(d.messages.map((m: { body: string }) => m.body)).toContain("My own words");
    expect(d.plans.map((p: { title: string }) => p.title)).toContain("Exported plan");
    expect(d.votes).toEqual([expect.objectContaining({ title: "Exported plan", vote: "in", action: "cast" })]);
    expect(d.expenses.map((e: { description: string }) => e.description)).toContain("Court");
    expect(d.expense_shares).toHaveLength(1);
    expect(d.settlements).toEqual([expect.objectContaining({ direction: "received", amount_cents: 1_000 })]);
    expect(d.posts.map((p: { caption: string }) => p.caption)).toContain("Good night");
    expect(d.retained_after_deletion.length).toBeGreaterThan(0);

    const text = JSON.stringify(d);
    for (const secret of ["password_hash", "token_hash", "code_hash", otherEmail, otherPhone]) {
      expect(text).not.toContain(secret);
    }
    // cleanupUsers does not know about posts.
    await sql`DELETE FROM posts WHERE author_id = ${writer}`;
  });

  it("needs an account", async () => {
    expect((await get(null, "/me/export")).status).toBe(401);
  });
});

describe("deleting your account", () => {
  it("refuses while you still own a group with people in it", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    created.push(owner, member);
    const g = await post(owner, "/groups", { name: "Owned Group" });
    await post(member, `/invites/${g.body.data.invite.token}/accept`);

    const r = await del(owner, "/me");
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("owns_active_groups");
  });

  it("allows it once the group is archived", async () => {
    const owner = await makeUser();
    const member = await makeUser();
    created.push(owner, member);
    const g = await post(owner, "/groups", { name: "To Archive" });
    await post(member, `/invites/${g.body.data.invite.token}/accept`);
    await post(owner, `/groups/${g.body.data.id}/archive`);

    expect((await del(owner, "/me")).status).toBe(200);
  });

  it("tombstones the row and scrubs the contact details", async () => {
    const doomed = await makeUser();
    created.push(doomed);
    await del(doomed, "/me");

    const [row] = await sql`SELECT * FROM users WHERE id = ${doomed}`;
    expect(row!.deleted_at).not.toBeNull();
    expect(row!.display_name).toBe("Deleted user");
    expect(row!.phone).toBeNull();
    expect(row!.email).toBeNull();
  });

  it("keeps attendance rows, because they feed other people's meters", async () => {
    const owner = await makeUser();
    const leaver = await makeUser();
    created.push(owner, leaver);

    const g = await post(owner, "/groups", { name: "Attendance Survives" });
    const groupId = g.body.data.id;
    await post(leaver, `/invites/${g.body.data.invite.token}/accept`);
    await sql`INSERT INTO venues (name, address, activity_type, bookable)
              VALUES ('Survive Hall', '9 Test Rd', 'badminton', TRUE) ON CONFLICT DO NOTHING`;

    const req = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Survives deletion",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 2, budget_per_head_cents: 1500,
      venue_preference: "Survive Hall",
    });
    const id = req.body.data.id;
    await put(owner, `/requests/${id}/vote`, { vote: "in" });
    await put(leaver, `/requests/${id}/vote`, { vote: "in" });
    await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
    await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
    await quotePlan(owner, admin, id, {
      line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
    });
    await post(owner, `/requests/${id}/accept-quote`);
    await sql`INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status, captured_at)
              VALUES (${owner}, ${id}, 'activity', 'paynow', 4600, 'captured', now())`;
    await post(admin, `/admin/requests/${id}/book`, { vendor: "Survive Hall" });
    await post(admin, `/admin/requests/${id}/attendance`, {
      entries: [{ user_id: owner, outcome: "attended" },
                { user_id: leaver, outcome: "attended" }],
    });

    await post(owner, `/groups/${groupId}/archive`);
    const r = await del(leaver, "/me");
    expect(r.body.data.attendance_retained).toBe(true);

    const [{ n }] = await sql`
      SELECT count(*)::int AS n FROM attendance WHERE user_id = ${leaver}`;
    expect(n).toBe(1);

    await sql`DELETE FROM venues WHERE name = 'Survive Hall'`;
  });

  it("hides the deleted user's posts", async () => {
    const doomed = await makeUser();
    created.push(doomed);
    const p = await post(doomed, "/posts", { kind: "recap", caption: "Goodbye" });
    await del(doomed, "/me");
    const [row] = await sql`SELECT deleted_at FROM posts WHERE id = ${p.body.data.id}`;
    expect(row!.deleted_at).not.toBeNull();
    await sql`DELETE FROM posts WHERE id = ${p.body.data.id}`;
  });

  it("takes them out of every group they were in", async () => {
    const doomed = await makeUser();
    const owner = await makeUser();
    created.push(doomed, owner);
    const g = await post(owner, "/groups", { name: "Leaves On Delete" });
    await post(doomed, `/invites/${g.body.data.invite.token}/accept`);
    await del(doomed, "/me");

    const [row] = await sql`SELECT left_at FROM group_members
      WHERE group_id = ${g.body.data.id} AND user_id = ${doomed}`;
    expect(row!.left_at).not.toBeNull();
  });

  it("a deleted account can no longer authenticate", async () => {
    const doomed = await makeUser();
    created.push(doomed);
    await del(doomed, "/me");
    expect((await get(doomed, "/me/profile")).status).toBe(401);
  });
});
