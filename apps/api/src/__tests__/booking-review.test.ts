/**
 * Ranking and the Before we book card, end to end against the test database.
 * No provider is reached: global fetch answers Tavily from fixtures and throws
 * for anything else. Gemini runs in the browser, so the tests post its raw answer.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { call, cleanupUsers, get, makeUser, patch, post, put } from "./helpers";

let tavilyTestKey = "";
const users: string[] = [];
let host: string, friend: string, third: string, stranger: string, groupId: string;
const NAMES = { host: "Quillon Vantablack", friend: "Marisol Zephyrine" };
const PAGE_URL = "https://example.sg/karaoke-party-room";
const PAGE = "Party room from $40++ per pax. Prices are subject to 10% service charge and 9% GST. A deposit of $100 is required. " +
  "Cancellations made less than 48 hours before are non-refundable. Minimum spend $300 per room. Rooms are held for 3 hours.";
const day = (d: number, h: number) => new Date(Date.UTC(2026, 11, d, h - 8)).toISOString(); // SGT
const windows = [{ start: day(5, 19), end: day(5, 22), preference: 1 }];

type Outbound = { url: string; body: string; audits: number };
let outbound: Outbound[] = [];

function fakeFetch(opts: { extract?: "ok" | "empty"; search?: "ok" | "empty" } = {}) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    const [a] = await sql`SELECT count(*)::int AS n FROM host_actions WHERE group_id = ${groupId} AND tool = 'booking_review'`;
    outbound.push({ url, body, audits: a!.n });
    if (url === "https://api.tavily.com/extract") {
      return new Response(JSON.stringify({ results: opts.extract === "empty" ? [] : [{ url: PAGE_URL, raw_content: PAGE, title: "Party room terms" }] }));
    }
    if (url === "https://api.tavily.com/search") return new Response(JSON.stringify({ results: [] }));
    throw new Error(`Unexpected outbound call to ${url}`);
  }) as typeof fetch;
}

const q = (quote: string) => ({ quote, source_url: PAGE_URL });
const goodAnswer = JSON.stringify({
  listed_price: q("Party room from $40++ per pax"),
  service_and_tax: q("subject to 10% service charge and 9% GST"),
  deposit: q("A deposit of $100 is required"),
  cancellation: q("Cancellations made less than 48 hours before are non-refundable"),
  minimum_spend: q("Minimum spend $300 per room"),
  time_limit: q("Rooms are held for 3 hours"),
  other_terms: [],
});

async function user(name = "Test User") { const id = await makeUser(); users.push(id); await sql`UPDATE users SET display_name = ${name} WHERE id = ${id}`; return id; }

/** A shared set with three verified options, written directly (the search pipeline has its own tests). */
async function sharedSet() {
  const [set] = await sql`INSERT INTO suggestion_sets (group_id, created_by, status, current_version, headcount, windows, candidate_dates, budget_cap_cents, shared_at)
    VALUES (${groupId}, ${host}, 'shared', 1, 3, ${JSON.stringify(windows)}, '["2026-12-05"]', 5000, now()) RETURNING id`;
  const rows: [string, number | null, string][] = [["Omakase Bar", 6000, "Omakase $60++"], ["Teo KTV", 2000, "Karaoke rooms $20 per pax"], ["Board Game Den", null, "Board games"]];
  const ids: string[] = [];
  for (const [i, [venue, price, title]] of rows.entries()) {
    const [s] = await sql`INSERT INTO suggestions (set_id, version, position, title, activity_type, venue_name, price_min_cents, price_max_cents,
        source_url, source_title, source_sha256, checked_at, why_it_fits)
      VALUES (${set!.id}, 1, ${i}, ${venue}, 'karaoke', ${venue}, ${price}, ${price}, ${PAGE_URL}, ${title}, ${"a".repeat(64)}, now(), 'Fits the group')
      RETURNING id`;
    ids.push(s!.id as string);
  }
  return { setId: set!.id as string, ids };
}

function enable(f = fakeFetch()) {
  vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "true");
  vi.stubEnv("TAVILY_API_KEY", tavilyTestKey ||= `test-${randomUUID()}`);
  vi.stubEnv("GOOGLE_MAPS_API_KEY", "");
  vi.stubGlobal("fetch", f);
}

beforeAll(async () => {
  host = await user(NAMES.host); friend = await user(NAMES.friend); third = await user(); stranger = await user();
  groupId = (await post(host, "/groups", { name: "Booking test" })).body.data.id as string;
  await patch(host, `/groups/${groupId}`, { host_enabled: true });
  for (const m of [friend, third]) await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${groupId}, ${m}, 'member')`;
});
beforeEach(() => {
  vi.stubEnv("SEARCH_FIXTURES_ENABLED", "false"); enable(); outbound = []; });
afterEach(async () => {
  await sql`DELETE FROM provider_monthly_usage WHERE key_hash=${createHash("sha256").update(tavilyTestKey).digest("hex")}`;
  tavilyTestKey = "";
  vi.unstubAllEnvs(); vi.unstubAllGlobals();
});
afterAll(async () => { await cleanupUsers(users); await sql.end(); });

describe("ranking", () => {
  it("puts the option everyone can afford first and never returns anyone's limits", async () => {
    const { setId, ids } = await sharedSet();
    await sql`INSERT INTO member_planning_constraints (group_id, user_id, budget_limit_cents, home_station) VALUES (${groupId}, ${friend}, 3000, 'Zorbtown')`;
    await put(friend, `/suggestions/${ids[1]}/reaction`, { reaction: "up" });
    const r = await get(third, `/suggestion-sets/${setId}/ranking`);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ member_count: 3, travel_checked: false, params_version: 2, top_attend_count: null });
    // The attribution gate decides how much is released; when it names a pick, it is the affordable one.
    if (r.body.data.top !== null) expect(r.body.data.order[0]).toBe(ids[1]);
    expect([...r.body.data.order].sort()).toEqual([...ids].sort());
    expect(JSON.stringify(r.body)).not.toMatch(/3000|Zorbtown|budget_limit/);
    expect(outbound).toHaveLength(0);
    await sql`DELETE FROM member_planning_constraints WHERE group_id = ${groupId}`;
  });

  it("hides the ranking from strangers", async () => {
    const { setId } = await sharedSet();
    expect((await get(stranger, `/suggestion-sets/${setId}/ranking`)).status).toBe(404);
  });
});

describe("booking review", () => {
  it("writes the audit first, sends only the venue page, then posts a verified card", async () => {
    await sql`INSERT INTO member_planning_constraints (group_id, user_id, budget_limit_cents, home_station) VALUES (${groupId}, ${friend}, 1234, 'Zorbtown')`;
    const { setId, ids } = await sharedSet();
    const started = await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[1], headcount: 3 });
    expect(started.status).toBe(201);
    expect(outbound.length).toBeGreaterThan(0);
    for (const o of outbound) {
      expect(o.audits).toBeGreaterThan(0);
      for (const secret of [NAMES.host, NAMES.friend, "Zorbtown", "1234"]) expect(o.body).not.toContain(secret);
    }
    const input = started.body.data;
    expect(input.prompt).toContain('"headcount":3');
    expect(input.prompt).not.toMatch(/Zorbtown|1234|Quillon|Marisol/);
    expect(input.schema.required).toContain("cancellation");

    const out = await post(host, `/booking-reviews/${input.review_id}/output`, { raw: goodAnswer, source: "in_cloud", model: "gemini-2.5-flash" });
    expect(out.status).toBe(200);
    expect(out.body.data.status).toBe("ready");
    expect(out.body.data.money).toEqual({
      listed_cents: 4000, taxes: "plus_plus", per_head_cents: 4796, headcount: 3,
      group_total_cents: 14_388, deposit_cents: 10_000, minimum_spend_cents: 30_000,
    });
    const [msg] = await sql`SELECT body, meta FROM dev_messages WHERE meta->>'review_id' = ${input.review_id}`;
    expect(msg!.meta).toMatchObject({ card: "booking_review", set_id: setId });
    expect(msg!.body).not.toMatch(/booked|reserved|confirmed/i);
    // Posted: the group can see the card now.
    expect((await get(friend, `/booking-reviews/${input.review_id}`)).status).toBe(200);
    await sql`DELETE FROM member_planning_constraints WHERE group_id = ${groupId}`;
  });

  it("keeps an unposted check private to the host, and refuses a second answer", async () => {
    const { setId, ids } = await sharedSet();
    const id = (await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[0], headcount: 3 })).body.data.review_id;
    expect((await get(friend, `/booking-reviews/${id}`)).status).toBe(404);
    expect((await post(friend, `/booking-reviews/${id}/output`, { raw: goodAnswer, source: "in_cloud", model: "x" })).status).toBe(404);
    expect((await post(host, `/booking-reviews/${id}/output`, { raw: goodAnswer, source: "in_cloud", model: "x" })).status).toBe(200);
    const again = await post(host, `/booking-reviews/${id}/output`, { raw: goodAnswer, source: "in_cloud", model: "x" });
    expect([again.status, again.body.error.code]).toEqual([409, "booking_review_not_waiting"]);
  });

  it("only lets the set's creator start one, and not strangers", async () => {
    const { setId, ids } = await sharedSet();
    expect((await post(friend, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[0], headcount: 3 })).body.error.code).toBe("suggestion_creator_only");
    expect((await post(stranger, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[0], headcount: 3 })).status).toBe(404);
  });

  it("reports exhausted search budget rather than claiming venue pages do not exist", async () => {
    vi.stubEnv("TAVILY_MONTHLY_CREDIT_LIMIT", "0");
    const { setId, ids } = await sharedSet();
    const result = await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[0], headcount: 3 });
    expect(result.status).toBe(429);
    expect(result.body.error.code).toBe("tavily_monthly_limit");
    expect(result.body.error.message).toContain("monthly search budget");
    expect(outbound).toHaveLength(0);
  });

  it("fails plainly when the venue's pages can't be found", async () => {
    enable(fakeFetch({ extract: "empty" }));
    const { setId, ids } = await sharedSet();
    const r = await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[0], headcount: 3 });
    expect([r.status, r.body.error.code]).toEqual([502, "booking_pages_not_found"]);
  });

  it("stores a malformed answer as a failed check, with no card", async () => {
    const { setId, ids } = await sharedSet();
    const id = (await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[0], headcount: 3 })).body.data.review_id;
    const r = await post(host, `/booking-reviews/${id}/output`, { raw: '{"listed_price":{"quote":"","source_url":""}}', source: "in_cloud", model: "x" });
    expect(r.body.data).toMatchObject({ status: "failed", money: null });
    expect(await sql`SELECT 1 FROM dev_messages WHERE meta->>'review_id' = ${id}`).toHaveLength(0);
  });

  it("confirms only with the total on the card, then sends a booking request", async () => {
    const { setId, ids } = await sharedSet();
    const id = (await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[1], headcount: 3 })).body.data.review_id;
    const body = { acknowledged_total_cents: 14_388, windows, headcount: 3 };
    expect((await post(host, `/booking-reviews/${id}/confirm`, body)).body.error.code).toBe("booking_review_not_ready");
    await post(host, `/booking-reviews/${id}/output`, { raw: goodAnswer, source: "in_cloud", model: "x" });
    expect((await post(host, `/booking-reviews/${id}/confirm`, { ...body, acknowledged_total_cents: 9_999 })).body.error.code).toBe("booking_review_total_changed");
    expect((await post(host, `/booking-reviews/${id}/confirm`, { ...body, headcount: 4 })).body.error.code).toBe("booking_review_headcount_changed");
    expect((await post(friend, `/booking-reviews/${id}/confirm`, body)).body.error.code).toBe("booking_review_host_only");
    const ok = await post(host, `/booking-reviews/${id}/confirm`, body);
    expect(ok.status).toBe(201);
    expect(ok.body.data.request).toMatchObject({ needs_booking: true, venue_preference: "Teo KTV" });
    // A retry returns the same request rather than making a second plan.
    const again = await post(host, `/booking-reviews/${id}/confirm`, body);
    expect(again.body.data.request.id).toBe(ok.body.data.request.id);
  });

  it("refuses to confirm a check older than a day", async () => {
    const { setId, ids } = await sharedSet();
    const id = (await post(host, `/suggestion-sets/${setId}/booking-reviews`, { suggestion_id: ids[1], headcount: 3 })).body.data.review_id;
    await post(host, `/booking-reviews/${id}/output`, { raw: goodAnswer, source: "in_cloud", model: "x" });
    await sql`UPDATE host_actions SET created_at = now() - interval '25 hours' WHERE id = ${id}`;
    const r = await post(host, `/booking-reviews/${id}/confirm`, { acknowledged_total_cents: 14_388, windows, headcount: 3 });
    expect(r.body.error.code).toBe("booking_review_stale");
  });

  it("requires a session and the feature flag", async () => {
    const id = randomUUID();
    expect((await call(null, "GET", `/booking-reviews/${id}`)).status).toBe(401);
    vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "false");
    expect((await get(host, `/booking-reviews/${id}`)).body.error.code).toBe("plan_suggestions_disabled");
  });
});
