import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

let owner: string, m2: string, admin: string, groupId: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(owner, m2, admin);
  const g = await post(owner, "/groups", { name: "Expiry Group" });
  groupId = g.body.data.id;
  await post(m2, `/invites/${g.body.data.invite.token}/accept`);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

async function quotedRequest() {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Expiry test",
    preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
    headcount_requested: 2, budget_per_head_cents: 1500,
    venue_preference: "Expiry Court",
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
  await post(admin, `/admin/requests/${id}/transition`, { to: "under_review" });
  await quotePlan(owner, admin, id, {
    line_items: [{ label: "Court", qty: 1, unit_cents: 4200 }],
  });
  return id;
}

const statusOf = async (id: string) =>
  (await sql`SELECT status FROM activity_requests WHERE id = ${id}`)[0]!.status;

/**
 * request-routes.test.ts ticks the same cron from another worker; the loser
 * of the advisory lock gets a skipped tick. Retry until this tick really ran.
 */
async function tick() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const r = await post(admin, "/admin/cron/tick");
    if (!r.body.data?.skipped) return r;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("The cron lock never came free");
}

describe("expiring an unanswered quote", () => {
  it("releases the seat and expires the request", async () => {
    const id = await quotedRequest();
    await sql`UPDATE quotes SET expires_at = NOW() - interval '1 hour'
              WHERE request_id = ${id}`;

    const r = await tick();
    expect(r.body.data.quotes_expired).toBeGreaterThan(0);
    expect(await statusOf(id)).toBe("expired");

    const [q] = await sql`SELECT status FROM quotes WHERE request_id = ${id}`;
    expect(q!.status).toBe("expired");
  });

  it("leaves a live quote alone", async () => {
    const id = await quotedRequest();
    await tick();
    expect(await statusOf(id)).toBe("quoted");
  });

  it("leaves an accepted quote alone even once it is past its expiry", async () => {
    const id = await quotedRequest();
    await post(owner, `/requests/${id}/accept-quote`);
    await sql`UPDATE quotes SET expires_at = NOW() - interval '1 hour'
              WHERE request_id = ${id}`;
    await tick();
    expect(await statusOf(id)).toBe("accepted");
  });
});

describe("expiring a request whose window has passed", () => {
  it("takes a queued request out of the queue once every window is behind us", async () => {
    const r = await post(owner, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Past window",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 2,
    });
    const id = r.body.data.id;
    await put(owner, `/requests/${id}/vote`, { vote: "in" });
    await put(m2, `/requests/${id}/vote`, { vote: "in" });
    await post(owner, `/requests/${id}/submit`);
    expect(await statusOf(id)).toBe("queued");

    await sql`UPDATE activity_requests SET preferred_windows =
      ${JSON.stringify([{ start: "2020-01-01T00:00:00+08:00", end: "2020-01-01T02:00:00+08:00" }])}::jsonb
      WHERE id = ${id}`;

    const ran = await tick();
    expect(ran.body.data.windows_expired).toBeGreaterThan(0);
    expect(await statusOf(id)).toBe("expired");
  });

  it("leaves a future window alone", async () => {
    const id = await quotedRequest();
    await tick();
    expect(await statusOf(id)).toBe("quoted");
  });

  it("is admin-only", async () => {
    expect((await post(owner, "/admin/cron/tick")).status).toBe(403);
  });

  it("still rescores what is left", async () => {
    await quotedRequest();
    const r = await tick();
    expect(r.body.data.recomputed).toBeGreaterThan(0);
  });
});
