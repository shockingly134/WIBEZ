import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

/**
 * suggestion_sets, suggestions and suggestion_reactions (0032). The API and
 * the gate enforce the same rules; these prove the database refuses them too.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("DATABASE_URL is required.");
const sql = postgres(DATABASE_URL, { max: 4, onnotice: () => {} });

const users: string[] = [];
const groups: string[] = [];
const hash = "a".repeat(64);

async function user(name = "Suggester") {
  const [u] = await sql`INSERT INTO users (firebase_uid, display_name) VALUES (${`sugg-${randomUUID()}`}, ${name}) RETURNING id`;
  users.push(u!.id);
  return u!.id as string;
}
async function groupWith(...members: string[]) {
  const [g] = await sql`INSERT INTO groups (name, created_by) VALUES ('Suggestion Group', ${members[0]!}) RETURNING id`;
  groups.push(g!.id);
  for (const [i, m] of members.entries()) await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${g!.id}, ${m}, ${i === 0 ? "owner" : "member"})`;
  return g!.id as string;
}
const set = (groupId: string, userId: string, extra: Record<string, unknown> = {}) =>
  sql`INSERT INTO suggestion_sets ${sql({ group_id: groupId, created_by: userId, headcount: 4, windows: sql.json([]) as never, candidate_dates: sql.json(["2026-12-05"]) as never, generating_version: 1, generating_stage: extra.generating_version === null ? null : "searching", ...extra } as never)} RETURNING id`;
const option = (setId: string, extra: Record<string, unknown> = {}) =>
  sql`INSERT INTO suggestions ${sql({ set_id: setId, version: 1, position: 0, title: "Bowling", activity_type: "bowling", venue_name: "Lanes", source_url: "https://a.sg", source_sha256: hash, checked_at: new Date(), why_it_fits: "Fun", ...extra } as never)} RETURNING id`;

async function codeOf(p: Promise<unknown>) {
  try { await p; return "ok"; } catch (e) { return (e as { code?: string }).code; }
}
async function constraintOf(p: Promise<unknown>) {
  try { await p; return "ok"; } catch (e) { return (e as { constraint_name?: string }).constraint_name; }
}

let a: string, b: string, outsider: string, groupId: string;
beforeAll(async () => {
  a = await user("A"); b = await user("B"); outsider = await user("C");
  groupId = await groupWith(a, b);
});
afterAll(async () => {
  await sql`DELETE FROM suggestion_sets WHERE group_id = ANY(${groups}::uuid[])`;
  await sql`DELETE FROM group_members WHERE group_id = ANY(${groups}::uuid[])`;
  await sql`DELETE FROM groups WHERE id = ANY(${groups}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${users}::uuid[])`;
  await sql.end();
});

describe("suggestion sets", () => {
  it("are started only by a live, current member", async () => {
    expect(await codeOf(set(groupId, outsider))).toBe("P0024");
    const gone = await user("Gone");
    await sql`INSERT INTO group_members (group_id, user_id) VALUES (${groupId}, ${gone})`;
    await sql`UPDATE users SET deleted_at = now() WHERE id = ${gone}`;
    expect(await codeOf(set(groupId, gone))).toBe("P0024");
    expect(await codeOf(set(groupId, a))).toBe("ok");
  });
  it("cannot move to another creator", async () => {
    const [s] = await set(groupId, a);
    expect(await codeOf(sql`UPDATE suggestion_sets SET created_by = ${b} WHERE id = ${s!.id}`)).toBe("P0025");
  });
  it("check status, versions, refinements and budget", async () => {
    expect(await constraintOf(set(groupId, a, { status: "available" }))).toBe("suggestion_sets_status_known");
    expect(await constraintOf(set(groupId, a, { refinements_used: 6 }))).toBe("suggestion_sets_refinements_bounded");
    expect(await constraintOf(set(groupId, a, { budget_cap_cents: -1 }))).toBe("suggestion_sets_budget_nonnegative");
    expect(await constraintOf(set(groupId, a, { status: "failed", generating_version: null }))).toBe("suggestion_sets_failed_has_reason");
    expect(await constraintOf(set(groupId, a, { status: "ready", generating_version: null }))).toBe("suggestion_sets_shown_has_version");
    expect(await constraintOf(set(groupId, a, { current_version: 2, generating_version: 2 }))).toBe("suggestion_sets_versions_valid");
  });
});

describe("handoff stage constraints", () => {
  it("requires a stage exactly when a version is in flight", async () => {
    for (const extra of [{generating_stage:null},{generating_stage:'other'},{generating_version:null,generating_stage:'searching'}])
      expect(await constraintOf(set(groupId,a,extra))).toBe('suggestion_sets_generation_stage_valid');
    expect(await codeOf(set(groupId,a,{generating_stage:'awaiting_model'}))).toBe('ok');
  });
});

describe("suggestions", () => {
  let setId: string;
  beforeAll(async () => { setId = (await set(groupId, a))[0]!.id as string; });
  it("keep prices as non-negative cents with min <= max", async () => {
    expect(await constraintOf(option(setId, { price_min_cents: 500, price_max_cents: 400 }))).toBe("suggestions_price_valid");
    expect(await constraintOf(option(setId, { price_min_cents: -1, price_max_cents: 400 }))).toBe("suggestions_price_valid");
    expect(await constraintOf(option(setId, { price_min_cents: 500 }))).toBe("suggestions_price_valid");
    expect(await constraintOf(option(setId, { over_budget: true }))).toBe("suggestions_over_budget_needs_price");
    const types = await sql`SELECT column_name, data_type FROM information_schema.columns
      WHERE table_name IN ('suggestions','suggestion_sets') AND column_name LIKE '%cents' ORDER BY column_name`;
    expect(types.map((t) => t.data_type)).toEqual(["integer", "integer", "integer"]);
  });
  it("allow only the two availability values and a bounded snippet", async () => {
    expect(await constraintOf(option(setId, { availability: "available" }))).toBe("suggestions_availability_known");
    expect(await constraintOf(option(setId, { availability: "hours_listed" }))).toBe("suggestions_hours_snippet_shape");
    expect(await constraintOf(option(setId, { hours_snippet: "10am-1am" }))).toBe("suggestions_hours_snippet_shape");
    expect(await codeOf(option(setId, { availability: "hours_listed", hours_snippet: "x".repeat(201) }))).toBe("22001");
    expect(await codeOf(option(setId, { position: 1, availability: "hours_listed", hours_snippet: "Open daily 10am to 1am" }))).toBe("ok");
  });
  it("hold up to eight options per version (positions 0 to 7), the over-fetched pool", async () => {
    expect(await codeOf(option(setId, { position: 7 }))).toBe("ok");
    expect(await constraintOf(option(setId, { position: 8 }))).toBe("suggestions_position_bounded");
    expect(await constraintOf(option(setId, { position: -1 }))).toBe("suggestions_position_bounded");
  });
  it("never store booking or availability claims in copy", async () => {
    expect(await constraintOf(option(setId, { title: "Lanes booked" }))).toBe("suggestions_no_booking_claims");
    expect(await constraintOf(option(setId, { why_it_fits: "Slots Available" }))).toBe("suggestions_no_booking_claims");
  });
});

describe("reactions", () => {
  let setId: string, optionId: string;
  beforeAll(async () => {
    setId = (await set(groupId, a))[0]!.id as string;
    optionId = (await option(setId))[0]!.id as string;
  });
  it("need a shared set, a current member and a known value", async () => {
    expect(await codeOf(sql`INSERT INTO suggestion_reactions (suggestion_id,user_id,reaction) VALUES (${optionId},${b},'up')`)).toBe("P0025");
    await sql`UPDATE suggestion_sets SET shared_at = now(), status = 'shared', current_version = 1, generating_version = NULL, generating_stage = NULL WHERE id = ${setId}`;
    expect(await codeOf(sql`INSERT INTO suggestion_reactions (suggestion_id,user_id,reaction) VALUES (${optionId},${outsider},'up')`)).toBe("P0024");
    expect(await constraintOf(sql`INSERT INTO suggestion_reactions (suggestion_id,user_id,reaction) VALUES (${optionId},${b},'love')`)).toBe("suggestion_reactions_value_known");
    expect(await codeOf(sql`INSERT INTO suggestion_reactions (suggestion_id,user_id,reaction) VALUES (${optionId},${b},'up')`)).toBe("ok");
    expect(await codeOf(sql`INSERT INTO suggestion_reactions (suggestion_id,user_id,reaction) VALUES (${optionId},${b},'down')`)).toBe("23505");
  });
});

describe("departure", () => {
  it("deletes the member's unshared drafts and keeps shared sets and their reactions", async () => {
    const c = await user("Leaver"); const d = await user("Stayer");
    const g = await groupWith(d, c);
    const draft = (await set(g, c))[0]!.id as string;
    const shared = (await set(g, c))[0]!.id as string;
    const opt = (await option(shared))[0]!.id as string;
    await sql`UPDATE suggestion_sets SET shared_at = now(), status = 'shared', current_version = 1, generating_version = NULL, generating_stage = NULL WHERE id = ${shared}`;
    await sql`INSERT INTO suggestion_reactions (suggestion_id,user_id,reaction) VALUES (${opt},${c},'up')`;
    await sql`UPDATE group_members SET left_at = now() WHERE group_id = ${g} AND user_id = ${c}`;
    expect(await sql`SELECT 1 FROM suggestion_sets WHERE id = ${draft}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM suggestion_sets WHERE id = ${shared}`).toHaveLength(1);
    expect(await sql`SELECT 1 FROM suggestion_reactions WHERE suggestion_id = ${opt}`).toHaveLength(1);
  });
});
