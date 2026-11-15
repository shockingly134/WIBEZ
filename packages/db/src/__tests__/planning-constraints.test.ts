import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { APP_ROLE, ROLE_PASSWORD } from "./global-setup";

/**
 * member_planning_constraints (0027), waitlist_signups (0028) and the
 * host_enabled default (0029). The API validates the same bounds; these prove
 * the database refuses them too, and that a member's private row cannot
 * outlive their membership whichever path ends it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("DATABASE_URL is required.");

const sql = postgres(DATABASE_URL, { max: 4, onnotice: () => {} });
const appUrl = new URL(DATABASE_URL);
appUrl.username = APP_ROLE; appUrl.password = ROLE_PASSWORD;
const app = postgres(appUrl.toString(), { max: 2, onnotice: () => {} });

const users: string[] = [];
const groups: string[] = [];

async function user(name = "Planner") {
  const [u] = await sql`INSERT INTO users (firebase_uid, display_name)
    VALUES (${`plan-${randomUUID()}`}, ${name}) RETURNING id`;
  users.push(u!.id);
  return u!.id as string;
}

async function groupWith(...members: string[]) {
  const [g] = await sql`INSERT INTO groups (name, created_by) VALUES ('Planning Group', ${members[0]!}) RETURNING id`;
  groups.push(g!.id);
  for (const [i, m] of members.entries()) {
    await sql`INSERT INTO group_members (group_id, user_id, role)
      VALUES (${g!.id}, ${m}, ${i === 0 ? "owner" : "member"})`;
  }
  return g!.id as string;
}

const rowFor = (groupId: string, userId: string) =>
  sql`SELECT * FROM member_planning_constraints WHERE group_id = ${groupId} AND user_id = ${userId}`;

/** Postgres error code of a rejected statement, or "ok". */
async function codeOf(p: Promise<unknown>) {
  try { await p; return "ok"; } catch (e) { return (e as { code?: string }).code; }
}
async function constraintOf(p: Promise<unknown>) {
  try { await p; return "ok"; } catch (e) { return (e as { constraint_name?: string }).constraint_name; }
}

let a: string, b: string, groupId: string;

beforeAll(async () => {
  a = await user("A"); b = await user("B");
  groupId = await groupWith(a, b);
});

afterAll(async () => {
  await app.end();
  await sql`DELETE FROM member_planning_constraints WHERE user_id = ANY(${users}::uuid[])`;
  await sql`DELETE FROM group_members WHERE group_id = ANY(${groups}::uuid[])`;
  await sql`DELETE FROM groups WHERE id = ANY(${groups}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${users}::uuid[])`;
  await sql`DELETE FROM waitlist_signups WHERE email LIKE '%@planning-test.wibez.test'`;
  await sql.end();
});

describe("member_planning_constraints bounds", () => {
  it("stores the column defaults for a bare row", async () => {
    await sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${groupId}, ${a})`;
    const [row] = await rowFor(groupId, a);
    expect(row).toMatchObject({
      halal_required: false, budget_limit_cents: null, budget_comfort_cents: null, has_car: false,
      home_station: null, travel_comfort_min: 30, weekday_late_ok: true, priority_factor: null,
    });
    await sql`DELETE FROM member_planning_constraints WHERE group_id = ${groupId} AND user_id = ${a}`;
  });

  it.each([
    ["negative limit", { budget_limit_cents: -1 }, "member_planning_constraints_budget_limit_nonnegative"],
    ["negative comfort", { budget_comfort_cents: -1 }, "member_planning_constraints_budget_comfort_nonnegative"],
    ["comfort above limit", { budget_limit_cents: 2000, budget_comfort_cents: 2001 }, "member_planning_constraints_comfort_within_limit"],
    ["travel under 5", { travel_comfort_min: 4 }, "member_planning_constraints_travel_comfort_range"],
    ["travel over 180", { travel_comfort_min: 181 }, "member_planning_constraints_travel_comfort_range"],
    ["unknown factor", { priority_factor: "fun" }, "member_planning_constraints_priority_factor_known"],
    ["postal code", { home_station: "Blk 123 S520123" }, "member_planning_constraints_home_station_coarse"],
    ["unit number", { home_station: "Tampines #12-34" }, "member_planning_constraints_home_station_coarse"],
    ["empty station", { home_station: "" }, "member_planning_constraints_home_station_coarse"],
  ])("rejects %s", async (_label, values, constraint) => {
    const row = { group_id: groupId, user_id: a, ...values };
    expect(await constraintOf(sql`INSERT INTO member_planning_constraints ${sql(row)}`)).toBe(constraint);
  });

  it("accepts the edges: equal comfort and limit, zero cents, 5 and 180 minutes, a station code", async () => {
    for (const [minutes, station] of [[5, "EW12"], [180, "Tampines"]] as const) {
      await sql`INSERT INTO member_planning_constraints
        (group_id, user_id, budget_limit_cents, budget_comfort_cents, travel_comfort_min, home_station, priority_factor)
        VALUES (${groupId}, ${a}, 0, 0, ${minutes}, ${station}, 'travel')`;
      await sql`DELETE FROM member_planning_constraints WHERE group_id = ${groupId} AND user_id = ${a}`;
    }
  });
});

describe("member_planning_constraints lifetime", () => {
  it("refuses a row for somebody who is not a current member", async () => {
    const outsider = await user("Outsider");
    // No membership row at all: the composite foreign key or the guard, either way refused.
    expect(await codeOf(sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${groupId}, ${outsider})`))
      .toMatch(/^(P0023|23503)$/);
    await sql`INSERT INTO group_members (group_id, user_id, role, left_at) VALUES (${groupId}, ${outsider}, 'member', now())`;
    expect(await codeOf(sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${groupId}, ${outsider})`))
      .toBe("P0023");
  });

  it("refuses a row for a deleted account (the 0022 live-owner guard)", async () => {
    const gone = await user("Gone");
    const g = await groupWith(a, gone);
    await sql`UPDATE users SET deleted_at = now() WHERE id = ${gone}`;
    expect(await codeOf(sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${g}, ${gone})`)).toBe("P0022");
  });

  it("cannot be moved onto another member", async () => {
    await sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${groupId}, ${a})`;
    expect(await codeOf(sql`UPDATE member_planning_constraints SET user_id = ${b} WHERE group_id = ${groupId} AND user_id = ${a}`))
      .toBe("P0023");
    await sql`DELETE FROM member_planning_constraints WHERE group_id = ${groupId} AND user_id = ${a}`;
  });

  it("is deleted when the member leaves, and only theirs", async () => {
    const leaver = await user("Leaver"); const stayer = await user("Stayer");
    const g = await groupWith(stayer, leaver);
    await sql`INSERT INTO member_planning_constraints (group_id, user_id, halal_required) VALUES (${g}, ${leaver}, true), (${g}, ${stayer}, true)`;
    await sql`UPDATE group_members SET left_at = now() WHERE group_id = ${g} AND user_id = ${leaver}`;
    expect(await rowFor(g, leaver)).toHaveLength(0);
    expect(await rowFor(g, stayer)).toHaveLength(1);
  });

  it("is deleted when the member is removed, and rejoining starts empty", async () => {
    const removed = await user("Removed"); const owner = await user("Owner");
    const g = await groupWith(owner, removed);
    await sql`INSERT INTO member_planning_constraints (group_id, user_id, budget_limit_cents) VALUES (${g}, ${removed}, 5000)`;
    await sql`UPDATE group_members SET left_at = now(), role = 'member', removed_at = now(), removed_by = ${owner}
      WHERE group_id = ${g} AND user_id = ${removed}`;
    expect(await rowFor(g, removed)).toHaveLength(0);
    await sql`UPDATE group_members SET left_at = NULL, removed_at = NULL, removed_by = NULL WHERE group_id = ${g} AND user_id = ${removed}`;
    expect(await rowFor(g, removed)).toHaveLength(0);
  });

  it("is deleted when the membership, group or user row is hard-deleted", async () => {
    const x = await user("X"); const y = await user("Y");
    const g1 = await groupWith(x, y);
    await sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${g1}, ${y})`;
    await sql`DELETE FROM group_members WHERE group_id = ${g1} AND user_id = ${y}`;
    expect(await rowFor(g1, y)).toHaveLength(0);

    const g2 = await groupWith(x, y);
    await sql`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${g2}, ${y})`;
    await sql`DELETE FROM group_members WHERE group_id = ${g2}`;
    await sql`DELETE FROM groups WHERE id = ${g2}`;
    expect(await rowFor(g2, y)).toHaveLength(0);
  });

  it("works the same for the least-privilege application role", async () => {
    const m = await user("AppRole"); const o = await user("AppOwner");
    const g = await groupWith(o, m);
    await app`INSERT INTO member_planning_constraints (group_id, user_id, has_car) VALUES (${g}, ${m}, true)
      ON CONFLICT (group_id, user_id) DO UPDATE SET has_car = EXCLUDED.has_car, updated_at = now()`;
    expect(await rowFor(g, m)).toHaveLength(1);
    await app`UPDATE group_members SET left_at = now() WHERE group_id = ${g} AND user_id = ${m}`;
    expect(await rowFor(g, m)).toHaveLength(0);
    expect(await codeOf(app`INSERT INTO member_planning_constraints (group_id, user_id) VALUES (${g}, ${m})`)).toBe("P0023");
  });

  it("states a self-only row policy with no admin bypass", async () => {
    const [table] = await sql`SELECT relrowsecurity FROM pg_class WHERE relname = 'member_planning_constraints'`;
    expect(table!.relrowsecurity).toBe(true);
    const [policy] = await sql`SELECT qual, with_check FROM pg_policies
      WHERE tablename = 'member_planning_constraints' AND policyname = 'member_planning_constraints_self_only'`;
    expect(policy!.qual).toContain("app_current_user()");
    expect(`${policy!.qual} ${policy!.with_check}`).not.toMatch(/app_is_admin|app_in_group/);
  });
});

describe("waitlist_signups", () => {
  it("keeps one row per lower-cased address", async () => {
    await sql`INSERT INTO waitlist_signups (email, consent_at) VALUES ('one@planning-test.wibez.test', now())`;
    expect(await codeOf(sql`INSERT INTO waitlist_signups (email, consent_at) VALUES ('one@planning-test.wibez.test', now())`)).toBe("23505");
    expect(await constraintOf(sql`INSERT INTO waitlist_signups (email, consent_at) VALUES ('One@planning-test.wibez.test', now())`))
      .toBe("waitlist_signups_email_normalised");
  });

  it("requires consent and a short source tag", async () => {
    expect(await codeOf(sql`INSERT INTO waitlist_signups (email) VALUES ('two@planning-test.wibez.test')`)).toBe("23502");
    expect(await codeOf(sql`INSERT INTO waitlist_signups (email, consent_at, source) VALUES ('two@planning-test.wibez.test', now(), ${"x".repeat(41)})`))
      .toBe("22001");
    expect(await constraintOf(sql`INSERT INTO waitlist_signups (email, consent_at, source) VALUES ('two@planning-test.wibez.test', now(), 'Free text, not a tag')`))
      .toBe("waitlist_signups_source_short");
  });
});

describe("groups.host_enabled default (0029)", () => {
  it("is off for a group inserted without it", async () => {
    const o = await user("HostDefault");
    const [g] = await sql`INSERT INTO groups (name, created_by) VALUES ('Default host', ${o}) RETURNING id, host_enabled`;
    groups.push(g!.id);
    expect(g!.host_enabled).toBe(false);
  });
});
