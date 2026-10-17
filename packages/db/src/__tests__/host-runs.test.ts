import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

/**
 * Host run storage — migration 0016, TEAM-DECISION-TREES §6 and §7.
 *
 * The host is not built yet, so these are the guarantees its worker will lean
 * on: one trigger is one run, two workers never hold one run, a crashed worker's
 * run is reclaimed a bounded number of times, and a result is published only
 * if its requester is still a member and its plan has not moved underneath it.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is required. Host run rules are enforced in Postgres.");
}

const sql = postgres(DATABASE_URL, { max: 12 });

let owner: string, member: string, outsider: string;
let groupId: string, otherGroupId: string;

async function makeUser(name: string) {
  const [u] = await sql`
    INSERT INTO users (firebase_uid, display_name)
    VALUES (${`host-${name}-${randomUUID()}`}, ${name}) RETURNING id`;
  return u!.id as string;
}

async function makePlan(group = groupId, creator = owner) {
  const [r] = await sql`
    INSERT INTO activity_requests (group_id, created_by, activity_type, title, headcount_requested)
    VALUES (${group}, ${creator}, 'badminton', 'Plan', 4) RETURNING id`;
  return r!.id as string;
}

function enqueue(fields: Record<string, unknown> = {}) {
  return sql`
    INSERT INTO host_runs ${sql({
      group_id: groupId, mode: "create", requested_by: member,
      idempotency_key: randomUUID(), ...fields,
    } as Record<string, unknown>)} RETURNING *`.then((rows) => rows[0]!);
}

const claim = (worker: string, leaseSeconds = 120) =>
  sql`SELECT * FROM claim_host_run(${worker}, ${leaseSeconds})`.then((rows) => rows[0]);
const finish = (id: string, worker: string, outcome: string, result: unknown = { draft: true },
                requestId: string | null = null) =>
  sql`SELECT * FROM finish_host_run(${id}::uuid, ${worker}, ${outcome}::host_run_status,
        ${sql.json(result as never)}, ${requestId}::uuid)`.then((rows) => rows[0]!);
const runRow = async (id: string) => (await sql`SELECT * FROM host_runs WHERE id = ${id}`)[0]!;
const expireLease = (id: string) =>
  sql`UPDATE host_runs SET lease_expires_at = NOW() - interval '1 second' WHERE id = ${id}`;

beforeAll(async () => {
  owner = await makeUser("Owner");
  member = await makeUser("Member");
  outsider = await makeUser("Outsider");
  const [g] = await sql`INSERT INTO groups (name, created_by) VALUES ('Host Group', ${owner}) RETURNING id`;
  const [h] = await sql`INSERT INTO groups (name, created_by) VALUES ('Other Group', ${outsider}) RETURNING id`;
  groupId = g!.id; otherGroupId = h!.id;
  await sql`INSERT INTO group_members ${sql([
    { group_id: groupId, user_id: owner, role: "owner" },
    { group_id: groupId, user_id: member, role: "member" },
    { group_id: otherGroupId, user_id: outsider, role: "owner" },
  ])}`;
});

beforeEach(async () => {
  await sql`DELETE FROM host_runs WHERE group_id IN (${groupId}, ${otherGroupId})`;
  await sql`DELETE FROM activity_requests WHERE group_id IN (${groupId}, ${otherGroupId})`;
  await sql`UPDATE group_members SET left_at = NULL WHERE group_id = ${groupId}`;
});

afterAll(async () => {
  await sql`DELETE FROM host_runs WHERE group_id IN (${groupId}, ${otherGroupId})`;
  await sql`DELETE FROM activity_requests WHERE group_id IN (${groupId}, ${otherGroupId})`;
  await sql`DELETE FROM group_members WHERE group_id IN (${groupId}, ${otherGroupId})`;
  await sql`DELETE FROM groups WHERE id IN (${groupId}, ${otherGroupId})`;
  await sql`DELETE FROM users WHERE id IN (${owner}, ${member}, ${outsider})`;
  await sql.end();
});

describe("a trigger", () => {
  it("is one run however often it is retried", async () => {
    const key = randomUUID();
    await enqueue({ idempotency_key: key });
    await expect(enqueue({ idempotency_key: key })).rejects.toMatchObject({ code: "23505" });
    const [again] = await sql`
      INSERT INTO host_runs (group_id, mode, requested_by, idempotency_key)
      VALUES (${groupId}, 'create', ${member}, ${key})
      ON CONFLICT (group_id, idempotency_key) DO NOTHING RETURNING id`;
    expect(again).toBeUndefined();
  });

  it("starts queued whatever the caller sent", async () => {
    const run = await enqueue({ status: "succeeded", attempts: 2, result: sql.json({ fake: true }) });
    expect(run.status).toBe("queued");
    expect(run.attempts).toBe(0);
    expect(run.result).toBeNull();
  });

  it("comes only from an active member", async () => {
    await expect(enqueue({ requested_by: outsider })).rejects.toMatchObject({ code: "P0016" });
  });

  it("to update a plan names a plan in its own group, at its current version", async () => {
    const plan = await makePlan();
    const run = await enqueue({ mode: "update", request_id: plan });
    expect(run.input_version).toBe(1);

    const foreign = await makePlan(otherGroupId, outsider);
    await expect(enqueue({ mode: "update", request_id: foreign })).rejects.toThrow();

    await sql`UPDATE activity_requests SET budget_per_head_cents = 900 WHERE id = ${plan}`;
    await expect(enqueue({ mode: "update", request_id: plan, input_version: 1 }))
      .rejects.toMatchObject({ code: "P0015" });
    await expect(enqueue({ mode: "update" })).rejects.toMatchObject({ code: "23514" });
  });
});

describe("workers", () => {
  it("never hold the same run: twelve concurrent claims over five runs", async () => {
    for (let i = 0; i < 5; i++) await enqueue();
    const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => claim(`w${i}`)));
    const won = claims.filter(Boolean).map((r) => r!.id);
    expect(won).toHaveLength(5);
    expect(new Set(won).size).toBe(5);
  });

  it("find nothing to claim when nothing is queued", async () => {
    expect(await claim("idle")).toBeUndefined();
  });

  it("reclaim a crashed worker's run once its lease expires, and the crashed worker cannot finish it", async () => {
    const run = await enqueue();
    await claim("crashed");
    expect(await claim("eager")).toBeUndefined();

    await expireLease(run.id);
    const reclaimed = await claim("rescuer");
    expect(reclaimed!.id).toBe(run.id);
    expect(reclaimed!.attempts).toBe(2);

    await expect(finish(run.id, "crashed", "succeeded")).rejects.toMatchObject({ code: "P0020" });
    expect((await finish(run.id, "rescuer", "succeeded")).status).toBe("succeeded");
  });

  it("give up after max_attempts rather than retrying forever", async () => {
    const run = await enqueue({ max_attempts: 2 });
    await claim("a"); await expireLease(run.id);
    await claim("b"); await expireLease(run.id);
    expect(await claim("c")).toBeUndefined();
    const row = await runRow(run.id);
    expect(row.status).toBe("failed");
    expect(row.error_code).toBe("attempts_exhausted");
    expect(row.lease_owner).toBeNull();
  });

  it("can keep a long run alive, but only their own", async () => {
    const run = await enqueue();
    await claim("slow", 1);
    await sql`SELECT * FROM extend_host_run_lease(${run.id}::uuid, 'slow', 300)`;
    await expect(sql`SELECT * FROM extend_host_run_lease(${run.id}::uuid, 'thief', 300)`)
      .rejects.toMatchObject({ code: "P0020" });
    const row = await runRow(run.id);
    expect(new Date(row.lease_expires_at).getTime()).toBeGreaterThan(Date.now() + 200_000);
  });
});

describe("publishing", () => {
  it("records the plan a create made", async () => {
    const run = await enqueue();
    await claim("w");
    const plan = await makePlan(groupId, member);
    const done = await finish(run.id, "w", "succeeded", { title: "Badminton" }, plan);
    expect(done.status).toBe("succeeded");
    expect(done.request_id).toBe(plan);
    expect(done.finished_at).not.toBeNull();
  });

  it("marks an update stale when the plan changed while the model was thinking", async () => {
    const plan = await makePlan();
    const run = await enqueue({ mode: "update", request_id: plan });
    await claim("w");
    await sql`UPDATE activity_requests SET venue_preference = 'Bedok' WHERE id = ${plan}`;
    const done = await finish(run.id, "w", "succeeded");
    expect(done.status).toBe("stale");
    expect(done.error_code).toBe("plan_changed");
  });

  it("cancels when the person who asked has left the group", async () => {
    const run = await enqueue();
    await claim("w");
    await sql`UPDATE group_members SET left_at = NOW() WHERE group_id = ${groupId} AND user_id = ${member}`;
    const plan = await makePlan();
    const done = await finish(run.id, "w", "clarifying", { question: "Which day?" }, plan);
    expect(done.status).toBe("cancelled");
    expect(done.error_code).toBe("requester_not_member");
    expect(done.request_id).toBeNull();
  });

  it("applies the same checks to a direct UPDATE, which cannot skip them", async () => {
    const plan = await makePlan();
    const run = await enqueue({ mode: "update", request_id: plan });
    await claim("w");
    await sql`UPDATE activity_requests SET budget_per_head_cents = 4200 WHERE id = ${plan}`;
    await sql`UPDATE host_runs SET status = 'succeeded', result = '{"x":1}' WHERE id = ${run.id}`;
    expect((await runRow(run.id)).status).toBe("stale");
  });

  it("lets two plans in one group run at once without touching each other", async () => {
    const a = await makePlan();
    const b = await makePlan();
    const ra = await enqueue({ mode: "update", request_id: a });
    const rb = await enqueue({ mode: "update", request_id: b });
    await claim("w1"); await claim("w2");
    const holder = async (id: string) => (await runRow(id)).lease_owner as string;
    await sql`UPDATE activity_requests SET budget_per_head_cents = 4200 WHERE id = ${b}`;
    expect((await finish(ra.id, await holder(ra.id), "succeeded")).status).toBe("succeeded");
    expect((await finish(rb.id, await holder(rb.id), "succeeded")).status).toBe("stale");
  });
});

describe("a finished run", () => {
  it("is final: no new status, result or attempt", async () => {
    const run = await enqueue();
    await claim("w");
    await finish(run.id, "w", "failed", null as never);
    await expect(sql`UPDATE host_runs SET status = 'queued' WHERE id = ${run.id}`)
      .rejects.toMatchObject({ code: "P0021" });
    await expect(sql`UPDATE host_runs SET result = '{"late":true}' WHERE id = ${run.id}`)
      .rejects.toMatchObject({ code: "P0021" });
  });

  it("still takes its usage, because a failed call still cost money", async () => {
    const run = await enqueue();
    await claim("w");
    await finish(run.id, "w", "failed", null as never);
    await sql`UPDATE host_runs SET model = 'nemotron', input_tokens = 900, output_tokens = 120,
              cost_microusd = 450 WHERE id = ${run.id}`;
    expect(Number((await runRow(run.id)).cost_microusd)).toBe(450);
  });

  it("cannot be re-pointed at a different request or requester", async () => {
    const plan = await makePlan();
    const run = await enqueue({ mode: "update", request_id: plan });
    await expect(sql`UPDATE host_runs SET requested_by = ${owner} WHERE id = ${run.id}`)
      .rejects.toMatchObject({ code: "P0021" });
    await expect(sql`UPDATE host_runs SET request_id = ${await makePlan()} WHERE id = ${run.id}`)
      .rejects.toMatchObject({ code: "P0021" });
  });
});

describe("evidence", () => {
  async function evidence(fields: Record<string, unknown>) {
    const run = await enqueue();
    return sql`INSERT INTO plan_evidence ${sql({
      group_id: groupId, run_id: run.id, claim_kind: "venue", claim: "Court exists",
      support: "unknown", ...fields,
    } as Record<string, unknown>)} RETURNING *`;
  }

  it("is supported only with a source and the time it was checked", async () => {
    await expect(evidence({ support: "supported" })).rejects.toMatchObject({ code: "23514" });
    await expect(evidence({ support: "supported", source_url: "https://example.sg" }))
      .rejects.toMatchObject({ code: "23514" });
    await evidence({ support: "supported", source_url: "https://example.sg", retrieved_at: new Date() });
    await evidence({ support: "unknown" });
  });

  it("never calls live availability supported", async () => {
    await expect(evidence({
      claim_kind: "availability", support: "supported",
      source_url: "https://example.sg", retrieved_at: new Date(),
    })).rejects.toMatchObject({ code: "23514" });
    await evidence({ claim_kind: "availability", support: "unknown" });
  });

  it("carries integer cents on price claims only", async () => {
    await evidence({ claim_kind: "price", claim: "S$12 per hour", amount_cents: 1200 });
    await expect(evidence({ claim_kind: "venue", amount_cents: 1200 })).rejects.toMatchObject({ code: "23514" });
    await expect(evidence({ claim_kind: "price", amount_cents: -1 })).rejects.toMatchObject({ code: "23514" });
  });

  it("attaches only to a plan in the run's own group, at a named version", async () => {
    const foreign = await makePlan(otherGroupId, outsider);
    await expect(evidence({ request_id: foreign, plan_version: 1 })).rejects.toMatchObject({ code: "23503" });
    const mine = await makePlan();
    await expect(evidence({ request_id: mine })).rejects.toMatchObject({ code: "23514" });
    await evidence({ request_id: mine, plan_version: 1 });
  });

  it("is append-only", async () => {
    const [row] = await evidence({});
    await expect(sql`UPDATE plan_evidence SET support = 'supported' WHERE id = ${row!.id}`)
      .rejects.toMatchObject({ code: "P0018" });
  });
});
