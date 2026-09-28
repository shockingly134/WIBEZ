import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put } from "./helpers";

/**
 * The console's people and groups screens.
 *
 * Every one of these is an authorisation check, so every one is tested from
 * both sides — CLAUDE.md rule 9 says the check is server-side on every request,
 * and a read-only screen is exactly where that gets forgotten.
 */

let admin: string, member: string, other: string, reporter: string;
let groupId: string;
const created: string[] = [];

beforeAll(async () => {
  admin = await makeUser({ role: "admin" });
  member = await makeUser();
  other = await makeUser();
  reporter = await makeUser();
  created.push(admin, member, other, reporter);

  const g = await post(member, "/groups", { name: "Console Group" });
  groupId = g.body.data.id;
  const token = g.body.data.invite.token;
  for (const u of [other, reporter]) await post(u, `/invites/${token}/accept`);

  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Console Hall', '9 Console Rd', 'console-tennis', TRUE)`;

  const r = await post(member, `/groups/${groupId}/requests`, {
    activity_type: "console-tennis", title: "Tennis on Sunday",
    preferred_windows: [{ start: daysFromNow(8), end: daysFromNow(8.1), preference: 0 }],
    headcount_requested: 3, budget_per_head_cents: 1_800,
  });
  for (const u of [member, other, reporter]) {
    await put(u, `/requests/${r.body.data.id}/vote`, { vote: "in" });
  }
  await post(member, `/requests/${r.body.data.id}/submit`);

  await post(reporter, "/reports", {
    reported_user_id: member, group_id: groupId,
    reason: "conduct", detail: "Turned up late twice",
  });
});

afterAll(async () => {
  await sql`DELETE FROM reports WHERE group_id = ${groupId}::uuid`;
  await cleanupUsers(created);
  await sql`DELETE FROM venues WHERE activity_type = 'console-tennis'`;
  await sql.end();
});

describe("who can see the console", () => {
  it("lets an admin in", async () => {
    expect((await get(admin, "/admin/users")).status).toBe(200);
    expect((await get(admin, "/admin/groups")).status).toBe(200);
    expect((await get(admin, `/admin/users/${member}`)).status).toBe(200);
    expect((await get(admin, `/admin/groups/${groupId}`)).status).toBe(200);
  });

  it("403s an ordinary member on every one", async () => {
    for (const path of [
      "/admin/users", "/admin/groups",
      `/admin/users/${member}`, `/admin/groups/${groupId}`,
    ]) {
      const r = await get(member, path);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("admin_required");
    }
  });

  it("401s somebody signed in as nobody", async () => {
    expect((await get(null, "/admin/users")).status).toBe(401);
  });
});

describe("the people list", () => {
  it("shows the meter, group count and what they have asked for", async () => {
    const rows = (await get(admin, "/admin/users")).body.data as any[];
    const row = rows.find((u) => u.id === member);

    expect(row.group_count).toBeGreaterThanOrEqual(1);
    expect(row.request_count).toBeGreaterThanOrEqual(1);
    expect(row.wibez_score).toBeGreaterThan(0);
  });

  it("surfaces an open report rather than burying it", async () => {
    const rows = (await get(admin, "/admin/users")).body.data as any[];
    expect(rows.find((u) => u.id === member).open_reports).toBe(1);
    // Anybody with an unresolved report sorts to the top — the screen's job is
    // to put the thing that needs a decision in front of you.
    expect(rows[0].open_reports).toBeGreaterThanOrEqual(1);
  });

  it("searches by name and by address", async () => {
    await sql`UPDATE users SET email = 'searchable@wibez.test' WHERE id = ${other}`;
    const byEmail = (await get(admin, "/admin/users?q=searchable")).body.data as any[];
    expect(byEmail.map((u) => u.id)).toContain(other);

    const byName = (await get(admin, "/admin/users?q=Test%20User")).body.data as any[];
    expect(byName.length).toBeGreaterThan(0);
  });

  it("does not put a date of birth on the list", async () => {
    // An admin needs to know somebody is over 18, which the registration gate
    // already guaranteed. It does not need their birthday.
    const rows = (await get(admin, "/admin/users")).body.data as any[];
    expect(rows[0]).not.toHaveProperty("dob");
  });
});

describe("one person", () => {
  it("shows what they asked for, and what they only voted on", async () => {
    const d = (await get(admin, `/admin/users/${member}`)).body.data;
    const theirs = d.requests.find((r: any) => r.they_created_it);
    expect(theirs.title).toBe("Tennis on Sunday");
    expect(theirs.group_name).toBe("Console Group");

    const voted = (await get(admin, `/admin/users/${other}`)).body.data;
    expect(voted.requests[0].they_created_it).toBe(false);
    expect(voted.requests[0].vote).toBe("in");
  });

  it("shows reports against them and reports they made", async () => {
    const target = (await get(admin, `/admin/users/${member}`)).body.data;
    expect(target.reports_against).toHaveLength(1);
    expect(target.reports_against[0].reason).toBe("conduct");
    expect(target.reports_against[0].reporter_name).toBeTruthy();

    const author = (await get(admin, `/admin/users/${reporter}`)).body.data;
    expect(author.reports_by).toHaveLength(1);
    expect(author.reports_by[0].reported_name).toBeTruthy();
  });

  it("shows the groups they are in, including ones they left", async () => {
    await sql`UPDATE group_members SET left_at = NOW()
              WHERE group_id = ${groupId}::uuid AND user_id = ${other}`;
    const d = (await get(admin, `/admin/users/${other}`)).body.data;
    expect(d.groups.find((g: any) => g.id === groupId).left_at).not.toBeNull();
    await sql`UPDATE group_members SET left_at = NULL
              WHERE group_id = ${groupId}::uuid AND user_id = ${other}`;
  });

  it("shows what they owe or are owed, and leaves out the settled", async () => {
    await post(member, `/groups/${groupId}/expenses`, {
      description: "Balls", total_cents: 3_000,
      split: { mode: "equal", participants: [member, other, reporter] },
    });

    const d = (await get(admin, `/admin/users/${member}`)).body.data;
    const balance = d.balances.find((b: any) => b.group_id === groupId);
    expect(balance.net_cents).toBe(2_000);

    // Somebody square does not appear at all — the list is things to act on.
    const square = (await get(admin, `/admin/users/${admin}`)).body.data;
    expect(square.balances).toEqual([]);
  });

  it("404s an id that is not a person", async () => {
    const r = await get(admin, "/admin/users/00000000-0000-0000-0000-000000000000");
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("user_not_found");
  });

  it("400s a malformed id rather than 500ing", async () => {
    expect((await get(admin, "/admin/users/not-a-uuid")).status).toBe(400);
  });
});

describe("groups", () => {
  it("lists them with enough to tell a live one from a dead one", async () => {
    const rows = (await get(admin, "/admin/groups")).body.data as any[];
    const row = rows.find((g) => g.id === groupId);

    expect(row.member_count).toBe(3);
    expect(row.request_count).toBeGreaterThanOrEqual(1);
    expect(row.created_by_name).toBeTruthy();
    expect(row.last_request_at).not.toBeNull();
  });

  it("flags a group with an unresolved report against a member", async () => {
    const rows = (await get(admin, "/admin/groups")).body.data as any[];
    expect(rows.find((g) => g.id === groupId).has_open_report).toBe(true);
  });

  it("opens one group with its members, requests and expenses", async () => {
    const d = (await get(admin, `/admin/groups/${groupId}`)).body.data;
    expect(d.group.name).toBe("Console Group");
    expect(d.members).toHaveLength(3);
    expect(d.members[0].wibez_score).toBeGreaterThan(0);
    expect(d.requests.length).toBeGreaterThanOrEqual(1);
    expect(d.expenses.length).toBeGreaterThanOrEqual(1);
  });

  it("shows which members have an open report, on the group screen", async () => {
    const d = (await get(admin, `/admin/groups/${groupId}`)).body.data;
    expect(d.members.find((m: any) => m.id === member).open_reports).toBe(1);
  });

  it("searches by name", async () => {
    const rows = (await get(admin, "/admin/groups?q=Console")).body.data as any[];
    expect(rows.map((g) => g.id)).toContain(groupId);
  });

  it("404s a group that does not exist", async () => {
    expect((await get(admin, "/admin/groups/00000000-0000-0000-0000-000000000000")).status)
      .toBe(404);
  });
});
