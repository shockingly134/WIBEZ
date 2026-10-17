import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";

/**
 * Plan identity — migration 0015, ADR08.
 *
 * Several plans share one group chat, so each one has to carry its own
 * organiser, its own material version and votes that are about that version
 * only. These run against the real triggers; like the queue guard tests they
 * must never be skipped.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is required. Plan versions and vote scoping are enforced in " +
      "Postgres, so these tests cannot run without a database.",
  );
}

const sql = postgres(DATABASE_URL, { max: 6 });

let owner: string, member: string, other: string, outsider: string, admin: string;
let groupId: string;

const window = (days: number) => [{
  start: new Date(Date.now() + days * 86_400_000).toISOString(),
  end: new Date(Date.now() + days * 86_400_000 + 7_200_000).toISOString(),
  preference: 0,
}];

async function makePlan(overrides: Record<string, unknown> = {}): Promise<string> {
  const [r] = await sql`
    INSERT INTO activity_requests ${sql({
      group_id: groupId, created_by: owner, activity_type: "badminton",
      title: "Plan", headcount_requested: 4, preferred_windows: window(7),
      budget_per_head_cents: 1500, venue_preference: "Bishan",
      ...overrides,
    } as Record<string, unknown>)} RETURNING id`;
  return r!.id as string;
}

const vote = (planId: string, userId: string, v = "in", planVersion: number | null = null) => sql`
  INSERT INTO request_votes (request_id, user_id, vote, window_prefs, plan_version)
  VALUES (${planId}, ${userId}, ${v}, '[0]'::jsonb, ${planVersion})
  ON CONFLICT (request_id, user_id)
  DO UPDATE SET vote = EXCLUDED.vote, window_prefs = EXCLUDED.window_prefs,
                plan_version = EXCLUDED.plan_version, voted_at = NOW()`;

const planRow = async (id: string) =>
  (await sql`SELECT * FROM activity_requests WHERE id = ${id}`)[0]!;
const votesOf = (id: string) =>
  sql`SELECT user_id, vote, plan_version FROM request_votes WHERE request_id = ${id} ORDER BY user_id`;
const historyOf = (id: string) =>
  sql`SELECT user_id, vote, plan_version, action FROM request_vote_history
      WHERE request_id = ${id} ORDER BY recorded_at, id`;

async function makeUser(name: string, role = "member") {
  const [u] = await sql`
    INSERT INTO users (firebase_uid, display_name, role)
    VALUES (${`plan-${name}-${randomUUID()}`}, ${name}, ${role}) RETURNING id`;
  return u!.id as string;
}

beforeAll(async () => {
  owner = await makeUser("Owner");
  member = await makeUser("Member");
  other = await makeUser("Other");
  outsider = await makeUser("Outsider");
  admin = await makeUser("Admin", "admin");
  const [g] = await sql`
    INSERT INTO groups (name, kind, created_by) VALUES ('Plan Group', 'invite', ${owner})
    RETURNING id`;
  groupId = g!.id;
  await sql`INSERT INTO group_members ${sql([
    { group_id: groupId, user_id: owner, role: "owner" },
    { group_id: groupId, user_id: member, role: "member" },
    { group_id: groupId, user_id: other, role: "member" },
  ])}`;
});

beforeEach(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id = ${groupId}`;
  await sql`UPDATE group_members SET left_at = NULL WHERE group_id = ${groupId}`;
});

afterAll(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id = ${groupId}`;
  await sql`DELETE FROM group_members WHERE group_id = ${groupId}`;
  await sql`DELETE FROM groups WHERE id = ${groupId}`;
  await sql`DELETE FROM users WHERE id IN ${sql([owner, member, other, outsider, admin])}`;
  await sql.end();
});

describe("the organiser", () => {
  it("defaults to the creator", async () => {
    const id = await makePlan();
    expect((await planRow(id)).organiser_id).toBe(owner);
  });

  it("must be an active member when the plan is created", async () => {
    await expect(makePlan({ organiser_id: outsider })).rejects.toMatchObject({ code: "P0017" });
  });

  it("transfers to another active member without touching group ownership", async () => {
    const id = await makePlan();
    await sql`UPDATE activity_requests SET organiser_id = ${member} WHERE id = ${id}`;
    expect((await planRow(id)).organiser_id).toBe(member);
    const [role] = await sql`SELECT role FROM group_members WHERE group_id = ${groupId} AND user_id = ${owner}`;
    expect(role!.role).toBe("owner");
  });

  it("cannot be handed to someone outside the group, or who has left it", async () => {
    const id = await makePlan();
    await expect(sql`UPDATE activity_requests SET organiser_id = ${outsider} WHERE id = ${id}`)
      .rejects.toMatchObject({ code: "P0017" });
    await sql`UPDATE group_members SET left_at = NOW() WHERE group_id = ${groupId} AND user_id = ${other}`;
    await expect(sql`UPDATE activity_requests SET organiser_id = ${other} WHERE id = ${id}`)
      .rejects.toMatchObject({ code: "P0017" });
  });

  it("is a per-plan role: two plans in one group can have different organisers", async () => {
    const a = await makePlan();
    const b = await makePlan({ created_by: member });
    expect((await planRow(a)).organiser_id).toBe(owner);
    expect((await planRow(b)).organiser_id).toBe(member);
  });
});

describe("the material version", () => {
  it("starts at 1 whatever the insert says, with a first revision", async () => {
    const id = await makePlan({ version: 5 });
    expect((await planRow(id)).version).toBe(1);
    const revs = await sql`SELECT version, snapshot FROM plan_revisions WHERE request_id = ${id}`;
    expect(revs.map((r) => r.version)).toEqual([1]);
    expect(revs[0]!.snapshot.budget_per_head_cents).toBe(1500);
  });

  it("does not move for copy edits or the headcount target, and keeps the votes", async () => {
    const id = await makePlan();
    await vote(id, member);
    await sql`UPDATE activity_requests
              SET title = 'Renamed', notes = 'bring racquets', description = 'typo fixed',
                  headcount_requested = 6
              WHERE id = ${id}`;
    expect((await planRow(id)).version).toBe(1);
    expect(await votesOf(id)).toHaveLength(1);
  });

  for (const [field, value] of [
    ["preferred_windows", window(9)],
    ["budget_per_head_cents", 2500],
    ["venue_preference", "Tampines"],
    ["activity_type", "bowling"],
    ["needs_booking", false],
  ] as const) {
    it(`moves when ${field} changes, superseding every vote on the old version`, async () => {
      const id = await makePlan();
      await vote(id, owner);
      await vote(id, member, "out");
      await sql`UPDATE activity_requests SET headcount_confirmed = 1 WHERE id = ${id}`;

      await sql`UPDATE activity_requests SET ${sql({ [field]: value })} WHERE id = ${id}`;

      const row = await planRow(id);
      expect(row.version).toBe(2);
      expect(row.headcount_confirmed).toBe(0);
      expect(await votesOf(id)).toHaveLength(0);
      const superseded = (await historyOf(id)).filter((h) => h.action === "superseded");
      expect(superseded.map((h) => [h.vote, h.plan_version]).sort())
        .toEqual([["in", 1], ["out", 1]]);
      const revs = await sql`SELECT version FROM plan_revisions WHERE request_id = ${id} ORDER BY version`;
      expect(revs.map((r) => r.version)).toEqual([1, 2]);
    });
  }

  it("does not move when a material field is rewritten with the same value", async () => {
    const id = await makePlan();
    const before = await planRow(id);
    await sql`UPDATE activity_requests SET ${sql({ preferred_windows: before.preferred_windows })}
              WHERE id = ${id}`;
    expect((await planRow(id)).version).toBe(1);
  });

  it("treats a written version as an assertion: the current one passes, a stale one is P0015", async () => {
    const id = await makePlan();
    await sql`UPDATE activity_requests SET budget_per_head_cents = 2000 WHERE id = ${id}`;
    await expect(sql`UPDATE activity_requests SET title = 'stale', version = 1 WHERE id = ${id}`)
      .rejects.toMatchObject({ code: "P0015" });
    expect((await planRow(id)).title).toBe("Plan");
    await sql`UPDATE activity_requests SET title = 'fresh', version = 2 WHERE id = ${id}`;
    expect((await planRow(id)).title).toBe("fresh");
  });

  it("lets exactly one of two concurrent edits against the same version win", async () => {
    for (let trial = 0; trial < 5; trial++) {
      const id = await makePlan();
      const results = await Promise.allSettled([1500 + 100, 1500 + 200].map((cents) => sql`
        UPDATE activity_requests SET budget_per_head_cents = ${cents}, version = 1 WHERE id = ${id}`));
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ code: "P0015" });
      expect((await planRow(id)).version).toBe(2);
    }
  });

  it("is not moved by queue transitions", async () => {
    const id = await makePlan({ headcount_confirmed: 4 });
    await sql`SELECT transition_request(${id}::uuid, 'voting'::request_status, ${owner}::uuid)`;
    expect((await planRow(id)).version).toBe(1);
  });
});

describe("votes", () => {
  it("are stamped with the plan's current version", async () => {
    const id = await makePlan();
    await sql`UPDATE activity_requests SET venue_preference = 'Clementi' WHERE id = ${id}`;
    await vote(id, member);
    expect((await votesOf(id))[0]!.plan_version).toBe(2);
  });

  it("naming a superseded version are refused", async () => {
    const id = await makePlan();
    await sql`UPDATE activity_requests SET venue_preference = 'Clementi' WHERE id = ${id}`;
    await expect(vote(id, member, "in", 1)).rejects.toMatchObject({ code: "P0015" });
    await vote(id, member, "in", 2);
    expect(await votesOf(id)).toHaveLength(1);
  });

  it("come only from active members", async () => {
    const id = await makePlan();
    await expect(vote(id, outsider)).rejects.toMatchObject({ code: "P0016" });
    await expect(vote(id, admin)).rejects.toMatchObject({ code: "P0016" });
    await sql`UPDATE group_members SET left_at = NOW() WHERE group_id = ${groupId} AND user_id = ${other}`;
    await expect(vote(id, other)).rejects.toMatchObject({ code: "P0016" });
  });

  it("are about one plan: editing plan A leaves plan B's votes and version alone", async () => {
    const a = await makePlan({ title: "A" });
    const b = await makePlan({ title: "B", activity_type: "dining" });
    await vote(a, member, "in");
    await vote(b, member, "out");
    await sql`UPDATE activity_requests SET budget_per_head_cents = 4000 WHERE id = ${a}`;
    expect(await votesOf(a)).toHaveLength(0);
    expect((await votesOf(b)).map((v) => [v.vote, v.plan_version])).toEqual([["out", 1]]);
    expect((await planRow(b)).version).toBe(1);
  });

  it("cast during a material edit wait for it, then count for the new version", async () => {
    for (let trial = 0; trial < 5; trial++) {
      const id = await makePlan();
      let voting: Promise<unknown> | undefined;
      await sql.begin(async (tx) => {
        await tx`UPDATE activity_requests SET budget_per_head_cents = ${3000 + trial} WHERE id = ${id}`;
        voting = vote(id, member);
        await new Promise((r) => setTimeout(r, 50));
      });
      await voting;
      expect((await votesOf(id)).map((v) => v.plan_version)).toEqual([2]);
    }
  });

  it("committed just before a material edit are superseded by it, never left behind", async () => {
    for (let trial = 0; trial < 5; trial++) {
      const id = await makePlan();
      let editing: Promise<unknown> | undefined;
      await sql.begin(async (tx) => {
        await tx`INSERT INTO request_votes (request_id, user_id, vote) VALUES (${id}, ${member}, 'in')`;
        editing = sql`UPDATE activity_requests SET budget_per_head_cents = ${3000 + trial} WHERE id = ${id}`;
        await new Promise((r) => setTimeout(r, 50));
      });
      await editing;
      expect(await votesOf(id)).toHaveLength(0);
      expect((await historyOf(id)).map((h) => h.action)).toEqual(["cast", "superseded"]);
    }
  });
});

describe("vote history", () => {
  it("records casts, changes and withdrawals, but not a re-tap of the same answer", async () => {
    const id = await makePlan();
    await vote(id, member, "maybe");
    await vote(id, member, "maybe");
    await vote(id, member, "in");
    await sql`DELETE FROM request_votes WHERE request_id = ${id} AND user_id = ${member}`;
    expect((await historyOf(id)).map((h) => [h.action, h.vote])).toEqual([
      ["cast", "maybe"], ["changed", "in"], ["withdrawn", "in"],
    ]);
  });

  it("and plan revisions are append-only", async () => {
    const id = await makePlan();
    await vote(id, member);
    await expect(sql`UPDATE request_vote_history SET vote = 'out' WHERE request_id = ${id}`)
      .rejects.toMatchObject({ code: "P0018" });
    await expect(sql`UPDATE plan_revisions SET snapshot = '{}' WHERE request_id = ${id}`)
      .rejects.toMatchObject({ code: "P0018" });
  });

  it("goes with its plan when the plan is deleted", async () => {
    const id = await makePlan();
    await vote(id, member);
    await sql`DELETE FROM activity_requests WHERE id = ${id}`;
    expect(await historyOf(id)).toHaveLength(0);
    expect(await sql`SELECT 1 FROM plan_revisions WHERE request_id = ${id}`).toHaveLength(0);
  });

  it("outlives a deleted voter", async () => {
    const id = await makePlan();
    const leaver = await makeUser("Leaver");
    await sql`INSERT INTO group_members (group_id, user_id) VALUES (${groupId}, ${leaver})`;
    await vote(id, leaver);
    await sql`DELETE FROM group_members WHERE user_id = ${leaver}`;
    await sql`DELETE FROM users WHERE id = ${leaver}`;
    expect((await historyOf(id)).map((h) => h.action)).toEqual(["cast", "withdrawn"]);
  });
});

describe("create intents", () => {
  it("make one plan per intent, and distinct intents make distinct plans", async () => {
    const intent = randomUUID();
    await makePlan({ client_intent_id: intent });
    await expect(makePlan({ client_intent_id: intent })).rejects.toMatchObject({ code: "23505" });
    await makePlan({ client_intent_id: randomUUID() });
    await makePlan();
    await makePlan();
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM activity_requests WHERE group_id = ${groupId}`;
    expect(n).toBe(4);
  });

  it("are scoped to their creator", async () => {
    const intent = randomUUID();
    await makePlan({ client_intent_id: intent });
    await makePlan({ client_intent_id: intent, created_by: member });
  });
});

describe("money stays with its plan", () => {
  async function quoteFor(planId: string) {
    const [q] = await sql`
      INSERT INTO quotes (request_id, admin_id, venue_total_cents, platform_fee_cents,
                          total_cents, per_head_cents, chosen_window, expires_at)
      VALUES (${planId}, ${admin}, 4000, 800, 4800, 1200, '{}'::jsonb, NOW() + interval '1 day')
      RETURNING id`;
    return q!.id as string;
  }

  it("refuses a booking that cites another plan's quote", async () => {
    const a = await makePlan({ title: "A" });
    const b = await makePlan({ title: "B" });
    const quoteA = await quoteFor(a);
    await expect(sql`
      INSERT INTO bookings (request_id, quote_id, vendor, booked_by)
      VALUES (${b}, ${quoteA}, 'Vendor', ${admin})`).rejects.toMatchObject({ code: "23503" });
    await sql`
      INSERT INTO bookings (request_id, quote_id, vendor, booked_by)
      VALUES (${a}, ${quoteA}, 'Vendor', ${admin})`;
  });

  it("refuses a receipt whose booking and quote disagree", async () => {
    const a = await makePlan({ title: "A" });
    const quoteA = await quoteFor(a);
    const otherQuote = await quoteFor(a);
    const [booking] = await sql`
      INSERT INTO bookings (request_id, quote_id, vendor, booked_by)
      VALUES (${a}, ${quoteA}, 'Vendor', ${admin}) RETURNING id`;
    await expect(sql`
      INSERT INTO receipts (quote_id, booking_id, receipt_no, html)
      VALUES (${otherQuote}, ${booking!.id}, ${`R-${randomUUID().slice(0, 8)}`}, '<p/>')`)
      .rejects.toMatchObject({ code: "23503" });
  });

  it("refuses a WIBEZ share paid by another member's or another plan's payment", async () => {
    const a = await makePlan({ title: "A" });
    const b = await makePlan({ title: "B" });
    const pay = async (userId: string, planId: string) => (await sql`
      INSERT INTO payments (user_id, request_id, kind, rail, amount_cents)
      VALUES (${userId}, ${planId}, 'activity', 'paynow', 1000) RETURNING id`)[0]!.id as string;
    const memberOnB = await pay(member, b);
    const ownerOnA = await pay(owner, a);
    const memberOnA = await pay(member, a);

    const attempt = (paymentId: string) => sql.begin(async (tx) => {
      const [e] = await tx`
        INSERT INTO expenses (group_id, request_id, collected_by, paid_by, created_by,
                              description, total_cents, split_mode)
        VALUES (${groupId}, ${a}, 'wibez', NULL, ${owner}, 'Court', 1000, 'exact')
        RETURNING id`;
      await tx`INSERT INTO expense_shares (expense_id, user_id, amount_cents, payment_id)
               VALUES (${e!.id}, ${member}, 1000, ${paymentId})`;
    });

    await expect(attempt(memberOnB)).rejects.toMatchObject({ code: "P0019" });
    await expect(attempt(ownerOnA)).rejects.toMatchObject({ code: "P0019" });
    await attempt(memberOnA);
  });
});
