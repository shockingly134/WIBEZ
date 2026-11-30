import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "../db";
import { cleanupUsers, get, makeUser, post, put, quotePlan } from "./helpers";

/**
 * The two features that exist to save the admin's hours rather than to add a
 * screen: spotting requests that are one phone call, and letting a group repeat
 * itself without anyone retyping anything.
 */
let a: string, b: string, admin: string, g1: string, g2: string;
const created: string[] = [];

/** A Saturday comfortably in the future, so no hard rule fires. */
const saturday = (weeksOut = 2, hour = 19) => {
  const d = new Date();
  d.setDate(d.getDate() + ((6 - d.getDay() + 7) % 7 || 7) + (weeksOut - 1) * 7);
  d.setHours(hour, 0, 0, 0);
  return d;
};
const windowAt = (d: Date, hours = 2) => ({
  start: d.toISOString(),
  end: new Date(d.getTime() + hours * 3_600_000).toISOString(),
  preference: 0,
});

beforeAll(async () => {
  a = await makeUser(); b = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(a, b, admin);
  const one = await post(a, "/groups", { name: "Bundle One", neighbourhood: "Tampines" });
  g1 = one.body.data.id;
  await post(b, `/invites/${one.body.data.invite.token}/accept`);
  const two = await post(b, "/groups", { name: "Bundle Two", neighbourhood: "Bedok" });
  g2 = two.body.data.id;
  await sql`INSERT INTO venues (name, address, activity_type, bookable)
            VALUES ('Leverage Hall', '11 Test Rd', 'badminton', TRUE) ON CONFLICT DO NOTHING`;
});

beforeEach(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id IN (${g1}::uuid, ${g2}::uuid)`;
});

afterAll(async () => {
  await sql`DELETE FROM venues WHERE name = 'Leverage Hall'`;
  await cleanupUsers(created);
  await sql.end();
});

async function queued(groupId: string, owner: string, over: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Leverage",
    preferred_windows: [windowAt(saturday())],
    headcount_requested: 2, budget_per_head_cents: 1500, ...over,
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  const members = await get(owner, `/groups/${groupId}/members`);
  for (const m of members.body.data) {
    if (m.user_id !== owner) await put(m.user_id, `/requests/${id}/vote`, { vote: "in" });
  }
  await post(owner, `/requests/${id}/submit`);
  return id;
}

describe("bundles — requests that are one phone call", () => {
  it("groups two requests for the same activity on the same day", async () => {
    await queued(g1, a);
    await queued(g2, b, { headcount_requested: 1 });

    const r = await get(admin, "/admin/bundles");
    const bundle = r.body.data.find((x: any) =>
      x.requests.some((q: any) => q.group_name === "Bundle One")
      && x.requests.some((q: any) => q.group_name === "Bundle Two"));
    expect(bundle).toBeTruthy();
    expect(bundle.activity_type).toBe("badminton");
    expect(bundle.request_count).toBeGreaterThanOrEqual(2);
  });

  it("adds up the heads and the value across the bundle", async () => {
    await queued(g1, a, { headcount_requested: 2, budget_per_head_cents: 1500 });
    await queued(g2, b, { headcount_requested: 1, budget_per_head_cents: 2000 });

    const r = await get(admin, "/admin/bundles");
    const bundle = r.body.data.find((x: any) =>
      x.requests.some((q: any) => q.group_name === "Bundle One")
      && x.requests.some((q: any) => q.group_name === "Bundle Two"));
    expect(bundle.heads).toBeGreaterThanOrEqual(3);
    expect(bundle.value_cents).toBeGreaterThan(0);
  });

  it("names the neighbourhoods, so you know how far apart they are", async () => {
    await queued(g1, a);
    await queued(g2, b, { headcount_requested: 1 });
    const r = await get(admin, "/admin/bundles");
    const bundle = r.body.data.find((x: any) =>
      x.requests.some((q: any) => q.group_name === "Bundle One")
      && x.requests.some((q: any) => q.group_name === "Bundle Two"));
    expect(bundle.neighbourhoods).toEqual(expect.arrayContaining(["Bedok", "Tampines"]));
  });

  it("does not bundle a lone request", async () => {
    const only = await queued(g1, a, { activity_type: "sepak takraw solo" });
    const r = await get(admin, "/admin/bundles");
    const mine = r.body.data.filter((x: any) =>
      x.requests.some((q: any) => q.id === only));
    expect(mine).toHaveLength(0);
  });

  /** Whether any returned bundle contains both of the ids we made. */
  async function bundledTogether(x: string, y: string) {
    const r = await get(admin, "/admin/bundles");
    return r.body.data.some((bundle: any) => {
      const ids = bundle.requests.map((q: any) => q.id);
      return ids.includes(x) && ids.includes(y);
    });
  }

  it("does not bundle different activities on the same day", async () => {
    const one = await queued(g1, a, { activity_type: "badminton" });
    const two = await queued(g2, b, { activity_type: "bowling", headcount_requested: 1 });
    expect(await bundledTogether(one, two)).toBe(false);
  });

  it("does not bundle the same activity on different days", async () => {
    const one = await queued(g1, a, { preferred_windows: [windowAt(saturday(2))] });
    const two = await queued(g2, b, {
      headcount_requested: 1, preferred_windows: [windowAt(saturday(3))],
    });
    expect(await bundledTogether(one, two)).toBe(false);
  });

  it("is admin-only", async () => {
    expect((await get(a, "/admin/bundles")).status).toBe(403);
  });
});

describe("rebook — do it again", () => {
  /** Only a finished plan is done again (DECISIONS 2026-11-27); cancelling is the quickest way to finish one. */
  async function finished(overrides: Record<string, unknown> = {}) {
    const id = await queued(g1, a, overrides);
    expect((await post(a, `/requests/${id}/cancel`)).status).toBe(200);
    return id;
  }

  it("copies the shape and rolls the windows to the same weekday", async () => {
    const first = saturday(2);
    const id = await finished({ preferred_windows: [windowAt(first)] });

    const r = await post(a, `/requests/${id}/rebook`);
    expect(r.status).toBe(201);

    const next = new Date(r.body.data.request.preferred_windows[0].start);
    expect(next.getDay()).toBe(first.getDay());
    expect(next.getTime()).toBeGreaterThan(first.getTime());
    expect(r.body.data.request.activity_type).toBe("badminton");
    expect(r.body.data.request.budget_per_head_cents).toBe(1500);
    expect(r.body.data.rebooked_from).toBe(id);
  });

  it("starts in draft with the person who asked already in", async () => {
    const id = await finished();
    const r = await post(a, `/requests/${id}/rebook`);
    expect(r.body.data.request.status).toBe("draft");
    expect(r.body.data.request.headcount_confirmed).toBe(1);
  });

  it("never lands inside the 24-hour window that would auto-decline it", async () => {
    // A request whose window has already passed still rolls to a future one.
    const id = await finished();
    await sql`UPDATE activity_requests SET preferred_windows =
      ${JSON.stringify([{ start: "2020-01-04T19:00:00+08:00",
                          end: "2020-01-04T21:00:00+08:00" }])}::jsonb
      WHERE id = ${id}`;
    const r = await post(a, `/requests/${id}/rebook`);
    const start = new Date(r.body.data.request.preferred_windows[0].start).getTime();
    expect(start - Date.now()).toBeGreaterThan(24 * 3_600_000);
  });

  it("keeps the weekday even when rolling forward years", async () => {
    const id = await finished();
    await sql`UPDATE activity_requests SET preferred_windows =
      ${JSON.stringify([{ start: "2020-01-04T19:00:00+08:00",
                          end: "2020-01-04T21:00:00+08:00" }])}::jsonb
      WHERE id = ${id}`;
    const r = await post(a, `/requests/${id}/rebook`);
    // 2020-01-04 was a Saturday.
    expect(new Date(r.body.data.request.preferred_windows[0].start).getUTCDay())
      .toBe(new Date("2020-01-04T19:00:00+08:00").getUTCDay());
  });

  it("scores the new request rather than leaving it at zero", async () => {
    const id = await finished();
    const r = await post(a, `/requests/${id}/rebook`);
    expect(Number(r.body.data.request.priority_score)).toBeGreaterThan(0);
  });

  it("refuses a non-member", async () => {
    const outsider = await makeUser();
    created.push(outsider);
    const id = await queued(g1, a);
    expect((await post(outsider, `/requests/${id}/rebook`)).status).toBe(403);
  });

  it("refuses an archived group", async () => {
    const g = await post(a, "/groups", { name: "Rebook Archived" });
    const id = await post(a, `/groups/${g.body.data.id}/requests`, {
      activity_type: "badminton", title: "Old", headcount_requested: 2,
      preferred_windows: [windowAt(saturday())],
    });
    await post(a, `/groups/${g.body.data.id}/archive`);
    const r = await post(a, `/requests/${id.body.data.id}/rebook`);
    expect(r.body.error.code).toBe("group_archived");
  });
});

describe("quote prefill", () => {
  it("offers the last quote for the same activity", async () => {
    const first = await queued(g1, a, { activity_type: "sepak takraw", venue_preference: "Leverage Hall" });
    expect((await post(a, `/requests/${first}/decide`, { window_index: 0, headcount: 2 })).status).toBe(200);
    expect((await quotePlan(a, admin, first, {
      line_items: [{ label: "Two courts", qty: 2, unit_cents: 4200 }],
    })).status).toBe(201);

    const second = await queued(g2, b, {
      activity_type: "sepak takraw", headcount_requested: 1,
    });
    const detail = await get(admin, `/admin/requests/${second}`);
    expect(detail.body.data.last_quote).toBeTruthy();
    expect(detail.body.data.last_quote.line_items[0].label).toBe("Two courts");
  });

  it("offers nothing when the activity has never been quoted", async () => {
    const id = await queued(g1, a, { activity_type: "underwater hockey" });
    const detail = await get(admin, `/admin/requests/${id}`);
    expect(detail.body.data.last_quote).toBeNull();
  });
});

describe("prefill never re-charges the platform fee", () => {
  it("strips a fee line out of a historical quote", async () => {
    // A quote from before the rule, or from an import, carrying a fee line.
    const first = await queued(g1, a, { activity_type: "ultimate frisbee" });
    const [q] = await sql`
      INSERT INTO quotes (request_id, admin_id, line_items, venue_total_cents,
                          platform_fee_cents, total_cents, per_head_cents,
                          chosen_window, expires_at, status)
      VALUES (${first}::uuid, ${admin}::uuid,
              ${JSON.stringify([
                { label: "Pitch hire", qty: 1, unit_cents: 6000 },
                { label: "WIBEZ booking fee", qty: 4, unit_cents: 200 },
              ])},
              6000, 800, 6800, 1700, ${JSON.stringify(windowAt(saturday()))},
              ${new Date(Date.now() + 86_400_000).toISOString()}, 'accepted')
      RETURNING id`;

    const second = await queued(g2, b, {
      activity_type: "ultimate frisbee", headcount_requested: 1,
    });
    const detail = await get(admin, `/admin/requests/${second}`);
    const labels = detail.body.data.last_quote.line_items.map((li: any) => li.label);

    expect(labels).toEqual(["Pitch hire"]);
    await sql`DELETE FROM quotes WHERE id = ${q!.id}`;
  });
});
