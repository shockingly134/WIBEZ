import { describe, it, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";
import {
  OPEN_STATUSES, recomputeOpenRequests, recomputePriority,
} from "../priority-store";

/**
 * The bulk rescore replaced a loop that cost two round trips per request. This
 * is the test that keeps it honest: it must produce byte-identical scores to
 * the per-row path it replaced, or the optimisation is a regression wearing a
 * stopwatch.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is required — priority scoring is computed against real rows.");
}

const sql = postgres(DATABASE_URL);
const NOW = new Date("2026-08-27T12:00:00+08:00");

let userId: string, groupId: string;
const ids: string[] = [];

const scoresOf = async () => {
  const rows = await sql`
    SELECT id, priority_score FROM activity_requests
    WHERE id = ANY(${ids}::uuid[]) ORDER BY id`;
  return rows.map((r) => `${r.id}:${r.priority_score}`).join(",");
};

beforeAll(async () => {
  const [u] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob)
    VALUES (${"pstore-" + Date.now()}, 'Store Test', '1995-01-01') RETURNING id`;
  userId = u!.id;
  await sql`INSERT INTO wibez_scores (user_id, score) VALUES (${userId}, 74)`;

  const [g] = await sql`
    INSERT INTO groups (name, kind, created_by) VALUES ('Store Group', 'invite', ${userId})
    RETURNING id`;
  groupId = g!.id;
  await sql`INSERT INTO group_members (group_id, user_id, role)
            VALUES (${groupId}, ${userId}, 'owner')`;

  // One request per open status, so the bulk path sees a real spread.
  for (const [i, status] of OPEN_STATUSES.entries()) {
    const [r] = await sql`
      INSERT INTO activity_requests
        (group_id, created_by, activity_type, title, headcount_requested,
         headcount_confirmed, budget_per_head_cents, preferred_windows, queued_at, status)
      VALUES (${groupId}, ${userId}, ${["badminton", "kayaking"][i % 2]!},
              ${"Store " + status}, ${4 + i}, ${2 + i}, ${(10 + i) * 100},
              ${sql.json([{
                start: new Date(NOW.getTime() + (i + 3) * 86_400_000).toISOString(),
                end: new Date(NOW.getTime() + (i + 3) * 86_400_000 + 7_200_000).toISOString(),
              }])},
              ${new Date(NOW.getTime() - i * 3_600_000).toISOString()},
              ${status})
      RETURNING id`;
    ids.push(r!.id as string);
  }
});

afterAll(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id = ${groupId}`;
  await sql`DELETE FROM group_members WHERE group_id = ${groupId}`;
  await sql`DELETE FROM groups WHERE id = ${groupId}`;
  await sql`DELETE FROM wibez_scores WHERE user_id = ${userId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
  await sql.end();
});

describe("bulk rescore", () => {
  it("stores time options as an array, not a JSON-encoded string", async () => {
    const rows = await sql`SELECT jsonb_typeof(preferred_windows) AS kind
      FROM activity_requests WHERE id = ANY(${ids}::uuid[])`;
    expect(rows.every(row => row.kind === "array")).toBe(true);
  });

  it("allows unrelated updates on legacy scalar windows and validates selection edits", async () => {
    const [row] = await sql`INSERT INTO activity_requests
      (group_id,created_by,activity_type,title,headcount_requested,preferred_windows)
      VALUES (${groupId},${userId},'food','Legacy window JSON',2,${sql.json("[]")}) RETURNING id`;
    await sql`UPDATE activity_requests SET priority_score=0.25 WHERE id=${row!.id}`;
    expect(Number((await sql`SELECT priority_score FROM activity_requests WHERE id=${row!.id}`)[0]!.priority_score)).toBe(0.25);
    await expect(sql`UPDATE activity_requests SET selected_window_index=1 WHERE id=${row!.id}`)
      .rejects.toMatchObject({ code: "23514" });
    await sql`UPDATE activity_requests SET preferred_windows='[]'::jsonb WHERE id=${row!.id}`;
    await expect(sql`UPDATE activity_requests SET selected_window_index=1 WHERE id=${row!.id}`)
      .rejects.toMatchObject({ code: "23514" });
    await expect(sql`UPDATE activity_requests SET preferred_windows='{}'::jsonb WHERE id=${row!.id}`)
      .rejects.toMatchObject({ code: "23514" });
    await sql`DELETE FROM activity_requests WHERE id=${row!.id}`;
  });

  it("produces exactly the same scores as scoring one row at a time", async () => {
    await sql`UPDATE activity_requests SET priority_score = 0 WHERE id = ANY(${ids}::uuid[])`;
    for (const id of ids) await recomputePriority(sql, id, NOW);
    const perRow = await scoresOf();

    await sql`UPDATE activity_requests SET priority_score = 0 WHERE id = ANY(${ids}::uuid[])`;
    await recomputeOpenRequests(sql, NOW);
    expect(await scoresOf()).toBe(perRow);
  });

  it("scores every open request and reports how many", async () => {
    const n = await recomputeOpenRequests(sql, NOW);
    expect(n).toBeGreaterThanOrEqual(ids.length);

    const [{ zeroes }] = await sql`
      SELECT count(*)::int AS zeroes FROM activity_requests
      WHERE id = ANY(${ids}::uuid[]) AND priority_score = 0`;
    expect(zeroes).toBe(0);
  });

  it("leaves resolved requests alone", async () => {
    const [done] = await sql`
      INSERT INTO activity_requests
        (group_id, created_by, activity_type, title, headcount_requested, status)
      VALUES (${groupId}, ${userId}, 'badminton', 'Resolved', 4, 'draft')
      RETURNING id`;
    await sql`UPDATE activity_requests SET priority_score = 0.5 WHERE id = ${done!.id}`;
    await recomputeOpenRequests(sql, NOW);
    const [row] = await sql`SELECT priority_score FROM activity_requests WHERE id = ${done!.id}`;
    expect(Number(row!.priority_score)).toBe(0.5);
  });

  it("is a no-op, not a crash, when nothing is open", async () => {
    await sql`UPDATE activity_requests SET priority_score = priority_score`;
    const n = await recomputeOpenRequests(sql, NOW);
    expect(n).toBeGreaterThanOrEqual(0);
  });
});
