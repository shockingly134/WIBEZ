/**
 * The two decisions of 27 Nov 2026 (docs/DECISIONS.md): only a finished plan is
 * done again, and the "in" headcount counts current members only. A booked plan
 * keeps its history, and no quoted, collected or owed amount ever moves.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";
import { moneyFixture } from "./money-helpers";

let money: Awaited<ReturnType<typeof moneyFixture>>;
const created: string[] = [];

const user = async (opts?: { role: "admin" }) => {
  const id = await makeUser(opts);
  created.push(id);
  return id;
};

/** A fresh organiser, two members and one group. */
async function trio() {
  const owner = await user(), m2 = await user(), m3 = await user();
  const g = await post(owner, "/groups", { name: "Plan rules" });
  const token = g.body.data.invite.token as string;
  for (const u of [m2, m3]) await post(u, `/invites/${token}/accept`);
  return { owner, m2, m3, groupId: g.body.data.id as string, token };
}

async function plan(owner: string, groupId: string, voters: string[] = [], overrides: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Rules plan", headcount_requested: 3, venue_preference: "Rules Court",
    preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }], ...overrides,
  });
  expect(r.status).toBe(201);
  const id = r.body.data.id as string;
  for (const voter of voters) expect((await put(voter, `/requests/${id}/vote`, { vote: "in" })).status).toBe(200);
  return id;
}

const column = async (id: string) =>
  Number((await sql`SELECT headcount_confirmed FROM activity_requests WHERE id=${id}::uuid`)[0]!.headcount_confirmed);

/** Moves the plan's time into the past without superseding its votes. */
async function endPlan(id: string) {
  const past = JSON.stringify([{ start: daysFromNow(-2), end: daysFromNow(-1.9), preference: 0 }]);
  await sql.begin(async (tx) => {
    await tx`SELECT set_config('wibez.carry_votes','on',true)`;
    await tx`UPDATE activity_requests SET preferred_windows=${past}::jsonb WHERE id=${id}::uuid`;
  });
}

const rebook = async (actor: string, id: string) => {
  const r = await post(actor, `/requests/${id}/rebook`);
  return { status: r.status, code: r.body.error?.code ?? null };
};
const refused = { status: 409, code: "plan_not_finished" };
const allowed = { status: 201, code: null };

beforeAll(async () => {
  money = await moneyFixture("Plan rules");
});

afterAll(async () => {
  await money.cleanup();
  await cleanupUsers(created);
  await sql.end();
});

describe("rebook: only a completed or cancelled plan", () => {
  it("allows cancelled, declined and expired plans", async () => {
    const { owner, groupId } = await trio();
    const admin = await user({ role: "admin" });

    const cancelled = await plan(owner, groupId, [owner]);
    expect((await post(owner, `/requests/${cancelled}/cancel`)).status).toBe(200);

    const declined = await plan(owner, groupId, [owner]);
    expect((await post(owner, `/requests/${declined}/decide`, { window_index: 0, headcount: 1 })).status).toBe(200);
    expect((await post(admin, `/admin/requests/${declined}/transition`, { to: "declined", reason: "Full" })).status).toBe(200);

    const expired = await plan(owner, groupId, [owner]);
    expect((await post(owner, `/requests/${expired}/review`)).status).toBe(200);
    await sql`SELECT transition_request(${expired}::uuid,'expired'::request_status,NULL,NULL)`;

    for (const id of [cancelled, declined, expired]) expect(await rebook(owner, id)).toEqual(allowed);
  });

  it("refuses a plan still being organised, from voting to an accepted quote", async () => {
    const { owner, groupId } = await trio();
    const voting = await plan(owner, groupId, [owner]);
    await post(owner, `/requests/${voting}/review`);
    expect(await rebook(owner, voting)).toEqual(refused);

    const { id, organiser } = await money.accepted();
    expect(await rebook(organiser, id)).toEqual(refused);
  });

  it("refuses a booked plan until its time has ended", async () => {
    const { id, organiser } = await money.booked();
    expect(await rebook(organiser, id)).toEqual(refused);
    await endPlan(id);
    expect(await rebook(organiser, id)).toEqual(allowed);
  });

  it("refuses a no-booking plan until its time has ended", async () => {
    const { owner, groupId } = await trio();
    const id = await plan(owner, groupId, [owner], { needs_booking: false });
    const decided = await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 1 });
    expect(decided.body.data.request.status).toBe("self_serve");
    expect(await rebook(owner, id)).toEqual(refused);
    await endPlan(id);
    expect(await rebook(owner, id)).toEqual(allowed);
  });
});

describe("headcount: current members only", () => {
  it("recounts when the owner removes a member, and the detail agrees with the column", async () => {
    const { owner, m2, m3, groupId } = await trio();
    const id = await plan(owner, groupId, [owner, m2, m3]);
    const other = await plan(owner, groupId, [m2]);
    expect((await del(owner, `/groups/${groupId}/members/${m2}`)).status).toBe(200);

    expect(await column(id)).toBe(2);
    expect(await column(other)).toBe(0);
    const detail = (await get(owner, `/requests/${id}`)).body.data;
    expect(detail.confirmed).toBe(2);
    expect(detail.headcount_confirmed).toBe(2);
    expect(detail.vote_tally.in).toBe(2);
    expect(detail.window_tallies[0].in).toBe(0);
    // The vote itself is kept, flagged as no longer a member's.
    expect(detail.votes).toHaveLength(3);
    expect(detail.votes.find((v: { user_id: string }) => v.user_id === m2).current_member).toBe(false);
  });

  it("recounts every group's open plans when an account is deleted", async () => {
    const first = await trio();
    const doomed = first.m2;
    const second = await trio();
    expect((await post(doomed, `/invites/${second.token}/accept`)).status).toBe(201);
    const a = await plan(first.owner, first.groupId, [first.owner, doomed]);
    const b = await plan(second.owner, second.groupId, [doomed]);

    expect((await del(doomed, "/me")).status).toBe(200);
    expect(await column(a)).toBe(1);
    expect(await column(b)).toBe(0);
  });

  it("counts a member's answer again when they rejoin", async () => {
    const { owner, m2, groupId, token } = await trio();
    const id = await plan(owner, groupId, [owner, m2]);
    await del(m2, `/groups/${groupId}/members/me`);
    expect(await column(id)).toBe(1);
    expect((await post(m2, `/invites/${token}/accept`)).status).toBe(201);
    expect(await column(id)).toBe(2);
  });

  it("keeps the history of a booked plan, even through a refused submit or confirm", async () => {
    const { id, organiser } = await money.booked();
    const leaver = await money.user();
    // A second member whose answer is part of the booked history.
    await sql`INSERT INTO group_members (group_id, user_id) VALUES (${money.groupId}::uuid, ${leaver}::uuid)`;
    await sql`INSERT INTO request_votes (request_id, user_id, vote, window_prefs) VALUES (${id}::uuid, ${leaver}::uuid, 'in', '[0]')`;
    await sql`UPDATE activity_requests SET headcount_confirmed=3 WHERE id=${id}::uuid`;

    expect((await del(leaver, `/groups/${money.groupId}/members/me`)).status).toBe(200);
    expect(await column(id)).toBe(3);
    expect((await post(organiser, `/requests/${id}/submit`)).status).toBeGreaterThanOrEqual(400);
    expect((await post(organiser, `/requests/${id}/decide`, { window_index: 0, headcount: 2 })).status).toBe(409);
    expect(await column(id)).toBe(3);
    expect((await get(organiser, `/requests/${id}`)).body.data.confirmed).toBe(3);
  });
});

describe("headcount: money already quoted, collected or owed does not move", () => {
  const amounts = async (id: string) => ({
    plan: (await sql`SELECT status, headcount_requested FROM activity_requests WHERE id=${id}::uuid`)[0],
    quote: (await sql`SELECT total_cents, per_head_cents, deposit_cents FROM quotes WHERE request_id=${id}::uuid AND status='accepted'`)[0],
    payments: [...await sql`SELECT user_id, amount_cents, status, reference FROM payments WHERE request_id=${id}::uuid ORDER BY user_id`],
    shares: [...await sql`SELECT s.user_id, s.amount_cents FROM expense_shares s JOIN expenses e ON e.id=s.expense_id
      WHERE e.request_id=${id}::uuid ORDER BY s.user_id`],
  });

  it("leaves the quote, the shares and the payments as they were when a payer leaves", async () => {
    const payer = await money.user();
    await sql`INSERT INTO group_members (group_id, user_id) VALUES (${money.groupId}::uuid, ${payer}::uuid)`;
    const { id, organiser, total } = await money.accepted({ headcount: 3, deposit: 500, voters: [money.member, payer] });
    const rows = await money.collect(id, organiser);
    expect(rows).toHaveLength(3);
    const before = await amounts(id);

    expect((await del(payer, `/groups/${money.groupId}/members/me`)).status).toBe(200);
    expect(await column(id)).toBe(2);
    expect(await amounts(id)).toEqual(before);
    const detail = (await get(organiser, `/requests/${id}`)).body.data;
    expect(detail.paid).toBe(true);
    expect(detail.payment_summary).toMatchObject({ due_cents: total, captured_cents: total });
  });

  it("splits a new per-member collection among the voters who are still in the group", async () => {
    const leaver = await money.user();
    await sql`INSERT INTO group_members (group_id, user_id) VALUES (${money.groupId}::uuid, ${leaver}::uuid)`;
    const { id, organiser, total } = await money.accepted({ headcount: 3, voters: [money.member, leaver] });
    expect((await del(leaver, `/groups/${money.groupId}/members/me`)).status).toBe(200);

    const made = await post(organiser, `/requests/${id}/collect-per-member`, {});
    expect(made.status).toBe(201);
    const rows = made.body.data.payments as { user_id: string; amount_cents: number }[];
    expect(rows.map((r) => r.user_id).sort()).toEqual([organiser, money.member].sort());
    expect(rows.reduce((sum, r) => sum + r.amount_cents, 0)).toBe(total);
  });
});
