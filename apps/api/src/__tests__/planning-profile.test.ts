/**
 * The first-run planning profile: sealed like group limits, the default for
 * every group, and read by the ranking engine. No route returns anyone else's.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, patch, post, put } from "./helpers";

const users: string[] = [];
let me: string, friend: string, groupId: string;
const body = {
  region: "north_east", home_station: "Punggol", travel_modes: ["transit", "ride_hail"],
  budget_comfort_cents: 3000, budget_limit_cents: 5000, halal_required: true, priorities: ["budget", "travel"], weekday_late_ok: false,
};

beforeAll(async () => {
  me = await makeUser(); friend = await makeUser(); users.push(me, friend);
  groupId = (await post(me, "/groups", { name: "Profile test" })).body.data.id as string;
  await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${groupId}, ${friend}, 'member')`;
});
beforeEach(() => { vi.stubEnv("PLANNING_LIMITS_ENABLED", "true"); });
afterEach(() => { vi.unstubAllEnvs(); });
afterAll(async () => { await cleanupUsers(users); await sql.end(); });

describe("/me/planning-profile", () => {
  it("is null until answered, then stores exactly what was sent", async () => {
    expect((await get(me, "/me/planning-profile")).body.data).toBeNull();
    const r = await put(me, "/me/planning-profile", body);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject(body);
    expect((await get(me, "/me/planning-profile")).body.data).toMatchObject(body);
  });

  it("needs a region, refuses an address-like station, unknown keys and comfort above limit", async () => {
    expect((await put(me, "/me/planning-profile", { home_station: "Punggol" })).body.error.code).toBe("invalid_body");
    expect((await put(me, "/me/planning-profile", { ...body, home_station: "Blk 123 #04-567 820123" })).body.error.code).toBe("invalid_body");
    expect((await put(me, "/me/planning-profile", { ...body, address: "Somewhere" })).body.error.code).toBe("invalid_body");
    expect((await put(me, "/me/planning-profile", { ...body, budget_comfort_cents: 9000 })).body.error.code).toBe("budget_comfort_above_limit");
  });

  it("is closed while the planning-limits switch is off", async () => {
    vi.stubEnv("PLANNING_LIMITS_ENABLED", "false");
    expect((await get(me, "/me/planning-profile")).body.error.code).toBe("planning_limits_closed");
  });

  it("stands in for a group's limits until the member sets their own there", async () => {
    await put(me, "/me/planning-profile", body);
    const r = (await get(me, `/groups/${groupId}/planning-constraints/me`)).body.data;
    expect(r).toMatchObject({ exists: false, halal_required: true, budget_comfort_cents: 3000, budget_limit_cents: 5000,
      has_car: false, home_station: "Punggol", travel_comfort_min: 45, weekday_late_ok: false, priority_factor: "budget" });
  });

  it("is never readable by another member", async () => {
    await put(me, "/me/planning-profile", body);
    const theirs = (await get(friend, "/me/planning-profile")).body.data;
    expect(theirs).toBeNull();
    expect(JSON.stringify((await get(friend, `/groups/${groupId}/planning-constraints/me`)).body)).not.toContain("Punggol");
  });

  it("can be deleted by its owner", async () => {
    await put(me, "/me/planning-profile", body);
    expect((await del(me, "/me/planning-profile")).body.data).toEqual({ deleted: true });
    expect((await get(me, "/me/planning-profile")).body.data).toBeNull();
  });

  it("only the profile service, group limits, ranking, export and account deletion touch the table", () => {
    const root = resolve(__dirname, "..");
    const allowed = new Set(["services/planning-profile.ts", "services/planning-constraints.ts", "services/suggestion-ranking.ts",
      "services/account-privacy.ts", "routes/profile.ts"]);
    const offenders: string[] = [];
    for (const dir of ["routes", "services"]) for (const file of readdirSync(resolve(root, dir))) {
      if (!file.endsWith(".ts")) continue;
      const rel = `${dir}/${file}`;
      if (readFileSync(resolve(root, rel), "utf8").includes("user_planning_profiles") && !allowed.has(rel)) offenders.push(rel);
    }
    expect(offenders).toEqual([]);
  });
});
void patch;
