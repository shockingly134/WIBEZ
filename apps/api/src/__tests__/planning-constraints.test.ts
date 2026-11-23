import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, post, put } from "./helpers";

/**
 * GET/PUT/DELETE /groups/:id/planning-constraints/me (migration 0027).
 *
 * A member's limits are private to that member. These tests prove the owner of
 * the row can use it, and that nobody else — a fellow member, the group owner,
 * an outsider, a removed member or a platform admin — can obtain it by any
 * route, including the responses that list or describe the group.
 */

const FIELDS = [
  "halal_required", "budget_limit_cents", "budget_comfort_cents", "has_car", "home_station",
  "travel_comfort_min", "weekday_late_ok", "priority_factor",
];
/** Distinctive values, so a leak shows up even under another field name. */
const SECRET_STATION = "Zqx Secret Area";
const SECRET_LIMIT = 987_654;

let owner: string, member: string, other: string, outsider: string, platformAdmin: string;
let groupId: string;
const created: string[] = [];

beforeAll(async () => {
  process.env.PLANNING_LIMITS_ENABLED = "true";
  owner = await makeUser(); member = await makeUser(); other = await makeUser();
  outsider = await makeUser(); platformAdmin = await makeUser({ role: "admin" });
  created.push(owner, member, other, outsider, platformAdmin);
  const g = await post(owner, "/groups", { name: "Private Planning" });
  groupId = g.body.data.id;
  await sql`INSERT INTO group_members (group_id, user_id, role)
    VALUES (${groupId}, ${member}, 'member'), (${groupId}, ${other}, 'member')`;
});

afterAll(async () => {
  delete process.env.PLANNING_LIMITS_ENABLED;
  await sql`DELETE FROM member_planning_constraints WHERE user_id = ANY(${created}::uuid[])`;
  await cleanupUsers(created);
  await sql.end();
});

const path = (g = groupId) => `/groups/${g}/planning-constraints/me`;
const secret = {
  halal_required: true, budget_limit_cents: SECRET_LIMIT, budget_comfort_cents: 500_000,
  has_car: true, home_station: SECRET_STATION, travel_comfort_min: 45,
  weekday_late_ok: false, priority_factor: "budget",
};

describe("your own planning constraints", () => {
  it("start as the defaults with exists: false", async () => {
    const r = await get(member, path());
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({
      group_id: groupId, exists: false, halal_required: false, budget_limit_cents: null,
      budget_comfort_cents: null, has_car: false, home_station: null, travel_comfort_min: 30,
      weekday_late_ok: true, priority_factor: null, created_at: null, updated_at: null,
    });
  });

  it("are saved, read back and replaced by their owner", async () => {
    const saved = await put(member, path(), secret);
    expect(saved.status).toBe(200);
    expect(saved.body.data).toMatchObject({ ...secret, exists: true, group_id: groupId });
    expect((await get(member, path())).body.data).toMatchObject({ ...secret, exists: true });

    // PUT is a full replacement: what is omitted goes back to its default.
    const replaced = await put(member, path(), { halal_required: true });
    expect(replaced.body.data).toMatchObject({ halal_required: true, budget_limit_cents: null, home_station: null, exists: true });
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM member_planning_constraints WHERE group_id = ${groupId} AND user_id = ${member}`;
    expect(n).toBe(1);
    await put(member, path(), secret);
  });

  it("are removed by DELETE, and a second DELETE says nothing was there", async () => {
    await put(other, path(), { has_car: true });
    expect((await del(other, path())).body.data).toEqual({ deleted: true });
    expect((await del(other, path())).body.data).toEqual({ deleted: false });
    expect((await get(other, path())).body.data.exists).toBe(false);
  });
});

describe("validation, at the API boundary", () => {
  it("rejects comfort above limit with its own code", async () => {
    const r = await put(other, path(), { budget_limit_cents: 2000, budget_comfort_cents: 2500 });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("budget_comfort_above_limit");
  });

  it.each([
    ["negative cents", { budget_limit_cents: -1 }],
    ["fractional cents", { budget_comfort_cents: 1.5 }],
    ["travel below 5", { travel_comfort_min: 4 }],
    ["travel above 180", { travel_comfort_min: 181 }],
    ["unknown factor", { priority_factor: "vibes" }],
    ["an address", { home_station: "Blk 123 Tampines St 11 #05-67" }],
    ["a postal code", { home_station: "S529123" }],
    ["somebody else's id", { user_id: "00000000-0000-0000-0000-000000000000" }],
  ])("rejects %s as invalid_body", async (_label, body) => {
    const r = await put(other, path(), body);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_body");
  });

  it("requires a signed-in caller", async () => {
    expect((await get(null, path())).status).toBe(401);
    expect((await put(null, path(), {})).status).toBe(401);
    expect((await del(null, path())).status).toBe(401);
  });
});

describe("nobody else can obtain them", () => {
  it("a fellow member's /me is their own row, never the other member's", async () => {
    const r = await get(other, path());
    expect(r.body.data.exists).toBe(false);
    expect(JSON.stringify(r.body)).not.toContain(SECRET_STATION);
  });

  it("an outsider gets the same error a non-member gets elsewhere", async () => {
    const elsewhere = await get(outsider, `/groups/${groupId}/members`);
    for (const r of [await get(outsider, path()), await put(outsider, path(), {}), await del(outsider, path())]) {
      expect(r.status).toBe(elsewhere.status);
      expect(r.body.error.code).toBe(elsewhere.body.error.code);
    }
    expect(elsewhere.body.error.code).toBe("not_a_member");
    const missing = await get(outsider, path("00000000-0000-0000-0000-000000000000"));
    expect(missing.body.error.code).toBe("group_not_found");
  });

  it("appears in no group-scoped response a member, the owner or a platform admin can call", async () => {
    await put(owner, path(), { ...secret, home_station: "Owner Area" });
    const memberViews = [
      "/groups", `/groups/${groupId}`, `/groups/${groupId}/members`, `/groups/${groupId}/messages`,
      `/groups/${groupId}/requests`, `/groups/${groupId}/expenses`, `/groups/${groupId}/balances`,
      `/groups/${groupId}/settlements`, `/groups/${groupId}/pinned`, `/groups/${groupId}/invites`,
      `/users/${member}`, `/social/profile/${member}`, "/search?q=Test",
    ];
    const adminViews = [
      "/admin/users", `/admin/users/${member}`, "/admin/groups", `/admin/groups/${groupId}`,
      "/admin/queue", "/admin/reports",
    ];
    const seen: string[] = [];
    for (const viewer of [other, owner]) {
      for (const p of memberViews) {
        const r = await get(viewer, p);
        seen.push(`${p} ${r.status}`);
        const json = JSON.stringify(r.body);
        for (const field of FIELDS) expect(json, `${p} as ${viewer === owner ? "owner" : "member"}`).not.toContain(field);
        expect(json).not.toContain(SECRET_STATION);
        expect(json).not.toContain(String(SECRET_LIMIT));
      }
    }
    for (const p of adminViews) {
      const r = await get(platformAdmin, p);
      seen.push(`${p} ${r.status}`);
      const json = JSON.stringify(r.body);
      for (const field of FIELDS) expect(json, p).not.toContain(field);
      expect(json).not.toContain(SECRET_STATION);
    }
    // The group views must actually have answered, or this proves nothing.
    expect(seen).toContain(`/groups/${groupId} 200`);
    expect(seen).toContain(`/groups/${groupId}/members 200`);
    expect(seen).toContain(`/admin/groups/${groupId} 200`);
    expect(seen).toContain(`/admin/users/${member} 200`);
  });

  it("a platform admin is not a member, so cannot read even through /me", async () => {
    const r = await get(platformAdmin, path());
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("not_a_member");
  });

  it("only the /me routes, the owner's export and account deletion touch the table", () => {
    // A new response that joins this table is a leak until proven otherwise.
    const root = resolve(__dirname, "..");
    // suggestion-ranking.ts feeds the engine; its response carries only the order and one count,
    // proven by "puts the option everyone can afford first and never returns anyone's limits" in booking-review.test.ts.
    const allowed = new Set(["services/planning-constraints.ts", "routes/profile.ts", "services/account-privacy.ts", "services/suggestion-ranking.ts"]);
    const offenders: string[] = [];
    for (const dir of ["routes", "services"]) {
      for (const file of readdirSync(resolve(root, dir))) {
        if (!file.endsWith(".ts")) continue;
        const rel = `${dir}/${file}`;
        if (readFileSync(resolve(root, rel), "utf8").includes("member_planning_constraints") && !allowed.has(rel)) offenders.push(rel);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the row ends with the membership", () => {
  it("leaving deletes it and the leaver can no longer read", async () => {
    const leaver = await makeUser(); created.push(leaver);
    await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${groupId}, ${leaver}, 'member')`;
    expect((await put(leaver, path(), secret)).status).toBe(200);
    expect((await del(leaver, `/groups/${groupId}/members/me`)).status).toBe(200);
    expect(await sql`SELECT 1 FROM member_planning_constraints WHERE user_id = ${leaver}`).toHaveLength(0);
    expect((await get(leaver, path())).body.error.code).toBe("not_a_member");
  });

  it("removal deletes it, the removed member cannot read or write, and rejoining starts empty", async () => {
    const removed = await makeUser(); created.push(removed);
    await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${groupId}, ${removed}, 'member')`;
    await put(removed, path(), secret);
    expect((await del(owner, `/groups/${groupId}/members/${removed}`)).status).toBe(200);
    expect(await sql`SELECT 1 FROM member_planning_constraints WHERE user_id = ${removed}`).toHaveLength(0);
    for (const r of [await get(removed, path()), await put(removed, path(), secret)]) {
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe("not_a_member");
    }
    const invite = await post(owner, `/groups/${groupId}/invites`, {});
    expect((await post(removed, `/invites/${invite.body.data.token}/accept`)).status).toBe(201);
    expect((await get(removed, path())).body.data.exists).toBe(false);
  });

  it("account deletion deletes it and it appears in the owner's own export until then", async () => {
    const leaving = await makeUser(); created.push(leaving);
    const g = await post(leaving, "/groups", { name: "Solo plans" });
    await put(leaving, path(g.body.data.id), { home_station: "EW12" });
    const exported = await get(leaving, "/me/export");
    expect(exported.body.data.planning_constraints).toEqual([
      expect.objectContaining({ group_id: g.body.data.id, group_name: "Solo plans", home_station: "EW12" }),
    ]);
    expect(JSON.stringify(exported.body.data.groups)).not.toContain("home_station");
    expect((await del(leaving, "/me")).status).toBe(200);
    expect(await sql`SELECT 1 FROM member_planning_constraints WHERE user_id = ${leaving}`).toHaveLength(0);
  });

  it("another member's export never contains your row", async () => {
    const r = await get(other, "/me/export");
    expect(r.body.data.planning_constraints).toEqual([]);
    expect(JSON.stringify(r.body)).not.toContain(SECRET_STATION);
  });

  it("an archived group accepts no new limits but still lets you delete yours", async () => {
    const solo = await makeUser(); created.push(solo);
    const g = await post(solo, "/groups", { name: "Archive me" });
    await put(solo, path(g.body.data.id), { has_car: true });
    await post(solo, `/groups/${g.body.data.id}/archive`);
    expect((await put(solo, path(g.body.data.id), { has_car: false })).body.error.code).toBe("group_archived");
    expect((await del(solo, path(g.body.data.id))).body.data).toEqual({ deleted: true });
  });
});

describe("the feature flag", () => {
  const flagged = async (value: string | undefined, fn: () => Promise<void>) => {
    const before = process.env.PLANNING_LIMITS_ENABLED;
    if (value === undefined) delete process.env.PLANNING_LIMITS_ENABLED; else process.env.PLANNING_LIMITS_ENABLED = value;
    try { await fn(); } finally { process.env.PLANNING_LIMITS_ENABLED = before; }
  };

  it.each([[undefined], ["false"], ["1"], ["TRUE"], [""]])("refuses GET, PUT and DELETE for a real member when it is %j", async (value) => {
    await put(member, path(), secret);
    await flagged(value, async () => {
      for (const r of [await get(member, path()), await put(member, path(), { has_car: false }), await del(member, path())]) {
        expect(r.status).toBe(403);
        expect(r.body.error.code).toBe("planning_limits_closed");
      }
    });
    // Nothing was read, changed or deleted while it was off.
    const [row] = await sql`SELECT home_station, has_car FROM member_planning_constraints WHERE group_id = ${groupId} AND user_id = ${member}`;
    expect(row).toMatchObject({ home_station: SECRET_STATION, has_car: true });
  });

  it("refuses before authentication and before looking at the group", async () => {
    await flagged(undefined, async () => {
      expect((await get(null, path())).body.error.code).toBe("planning_limits_closed");
      expect((await get(outsider, path("00000000-0000-0000-0000-000000000000"))).body.error.code).toBe("planning_limits_closed");
    });
  });

  it("closes only these routes, not the rest of the group API", async () => {
    await flagged(undefined, async () => {
      expect((await get(member, `/groups/${groupId}`)).status).toBe(200);
      expect((await get(member, `/groups/${groupId}/members`)).status).toBe(200);
    });
  });

  it("behaves as before when it is \"true\"", async () => {
    expect((await get(member, path())).status).toBe(200);
    expect((await put(member, path(), secret)).status).toBe(200);
  });
});
