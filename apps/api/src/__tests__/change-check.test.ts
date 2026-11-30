/**
 * AI advice on change requests (docs/PLAN-LIFECYCLE.md, "Change suggestions").
 * AI never blocks or rejects: every request that passes the code checks is
 * waiting for the admin from the moment it is sent, and advice is only attached.
 * Every provider call here goes to a fake fetch; the Tavily credit reservation
 * is the real one, under a throwaway key.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { purgeAccountPrivateData } from "../services/account-privacy";
import { CHANGE_CHECK_DAILY_LIMIT } from "../services/usage-limits";
import { cleanupUsers, daysFromNow, get, makeUser, post, put, quotePlan } from "./helpers";

const users: string[] = [];
const keys: string[] = [];
let admin: string, owner: string, m2: string, groupId: string, key: string;
let outbound: { url: string; body: any }[] = [];

const PAGE = "https://venue.example/court";
const SENTENCE = "Each court takes at most 6 players.";
const NOTE = "Please add shuttlecocks, Zorb says so.";

function fakeFetch(content = `Court hire in Singapore. ${SENTENCE}`) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    outbound.push({ url: String(url), body: JSON.parse(String(init?.body ?? "null")) });
    return new Response(JSON.stringify({ results: [{ url: PAGE, title: "Court hire", content, raw_content: content }] }), { status: 200 });
  });
}

beforeEach(async () => {
  key = `test-${randomUUID()}`; keys.push(key); outbound = [];
  vi.stubEnv("SEARCH_FIXTURES_ENABLED", "false");
  vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "true");
  vi.stubEnv("TAVILY_API_KEY", key);
  vi.stubGlobal("fetch", fakeFetch());
  admin = await makeUser({ role: "admin" }); owner = await makeUser(); m2 = await makeUser(); users.push(admin, owner, m2);
  const g = await post(owner, "/groups", { name: "Advice" });
  groupId = g.body.data.id;
  await post(m2, `/invites/${g.body.data.invite.token}/accept`);
  await sql`UPDATE groups SET host_enabled=true WHERE id=${groupId}`;
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(async () => {
  for (const k of keys) await sql`DELETE FROM provider_monthly_usage WHERE key_hash=${createHash("sha256").update(k).digest("hex")}`;
  await sql`DELETE FROM plan_organiser_transfers WHERE actor_id = ANY(${users}::uuid[])`;
  await cleanupUsers(users);
  await sql.end();
});

/** A plan confirmed and, unless `quoted` is false, priced. Pricing runs with AI off so only advice touches providers. */
async function plan(quoted = false) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Advice plan", headcount_requested: 4, venue_preference: "Change Court",
    preferred_windows: [{ start: daysFromNow(6), end: daysFromNow(6.1), preference: 0 }],
  });
  const id = r.body.data.id as string;
  await put(owner, `/requests/${id}/vote`, { vote: "in" });
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  expect((await post(owner, `/requests/${id}/decide`, { window_index: 0, headcount: 4, note: "Private booking note Quux" })).status).toBe(200);
  if (quoted) {
    vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "false");
    expect((await quotePlan(owner, admin, id, { line_items: [{ label: "Court", qty: 1, unit_cents: 8000 }] })).status).toBe(201);
    vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "true");
  }
  return id;
}
const suggest = async (id: string, change: Record<string, unknown> = { headcount: 9, note: NOTE }) => {
  const r = await post(owner, `/requests/${id}/change-suggestions`, { idempotency_key: randomUUID(), ...change });
  expect(r.status).toBe(201);
  return r.body.data as { id: string; status: string; ai_check: boolean };
};
const input = (sid: string, user = owner) => get(user, `/change-suggestions/${sid}/model-input`);
const output = (sid: string, claim: string, answer: unknown, user = owner) =>
  post(user, `/change-suggestions/${sid}/check-output`, { claim, raw: JSON.stringify(answer), source: "in_cloud", model: "gemini-test" });
const failed = (sid: string, code: string, claim?: string) => post(owner, `/change-suggestions/${sid}/check-failed`, { code, ...(claim ? { claim } : {}) });
const concern = (quote: string, reason = "One court is too small") =>
  ({ verdict: "concern", reason, citations: [{ kind: "source", source_id: "source_1", quote, plan_field: "" }] });
const detail = async (id: string) => (await get(admin, `/admin/requests/${id}`)).body.data;
const adviceFor = async (id: string, sid: string) => (await detail(id)).change_advice.find((a: any) => a.suggestion_id === sid);
const statusOf = async (sid: string) => (await sql`SELECT status FROM plan_change_suggestions WHERE id=${sid}`)[0]!.status;
const reserved = async () => (await sql`SELECT coalesce(sum(reserved_credits),0)::int AS n FROM provider_monthly_usage
  WHERE key_hash=${createHash("sha256").update(key).digest("hex")}`)[0]!.n;

async function run(sid: string, answer: unknown) {
  const model = await input(sid);
  expect(model.status).toBe(200);
  expect((await output(sid, model.body.data.claim, answer)).status).toBe(200);
}

describe("a change request never waits on AI", () => {
  it("is with the admin at once, with W off or on", async () => {
    vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "false");
    const off = await plan();
    const quiet = await suggest(off);
    expect(quiet).toMatchObject({ status: "awaiting_admin", ai_check: false });
    expect(await adviceFor(off, quiet.id)).toMatchObject({ state: "off" });

    vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "true");
    const on = await plan();
    const sent = await suggest(on);
    expect(sent).toMatchObject({ status: "awaiting_admin", ai_check: true });
    expect(await adviceFor(on, sent.id)).toMatchObject({ state: "pending" });
    expect(outbound).toHaveLength(0);
  });

  it("follows the group's W switch", async () => {
    await sql`UPDATE groups SET host_enabled=false WHERE id=${groupId}`;
    const sent = await suggest(await plan());
    expect(sent.ai_check).toBe(false);
    expect((await input(sent.id)).body.error.code).toBe("change_check_unavailable");
  });

  it("lets the admin approve while W is still checking, and ignores the late answer", async () => {
    const id = await plan(true);
    const sent = await suggest(id);
    const model = await input(sent.id);
    expect((await post(admin, `/admin/change-suggestions/${sent.id}/approve`, {})).status).toBe(200);
    const late = await output(sent.id, model.body.data.claim, concern(SENTENCE));
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe("change_check_outdated");
    expect(await statusOf(sent.id)).toBe("approved");
    expect(await adviceFor(id, sent.id)).toMatchObject({ state: "pending", citations: [] });
  });

  it("stays decidable after a verified concern: advice changes neither the request nor the quote", async () => {
    const id = await plan(true);
    const sent = await suggest(id);
    await run(sent.id, concern(SENTENCE));
    expect(await statusOf(sent.id)).toBe("awaiting_admin");
    expect((await get(owner, `/requests/${id}`)).body.data.quote.status).toBe("sent");
    expect((await post(admin, `/admin/change-suggestions/${sent.id}/approve`, {})).status).toBe(200);
  });
});

describe("the advice itself", () => {
  it("shows a concern as verified with the quote, its link and the check time", async () => {
    const id = await plan();
    const sent = await suggest(id);
    await run(sent.id, concern(SENTENCE));
    const advice = await adviceFor(id, sent.id);
    expect(advice).toMatchObject({
      state: "concern_verified", reason: "One court is too small",
      citations: [{ kind: "source", url: PAGE, quote: SENTENCE }], sources: [{ url: PAGE, title: "Court hire" }],
    });
    expect(Date.now() - Date.parse(advice.citations[0].checked_at)).toBeLessThan(60_000);
  });

  it("labels an unsupported concern unverified, and a pass only looks possible", async () => {
    const first = await plan();
    const a = await suggest(first);
    await run(a.id, concern("Courts are closed every Sunday"));
    expect(await adviceFor(first, a.id)).toMatchObject({ state: "concern_unverified", citations: [] });

    const second = await plan();
    const b = await suggest(second);
    await run(b.id, { verdict: "looks_possible", reason: "It is available", citations: [] });
    expect(await adviceFor(second, b.id)).toMatchObject({ state: "looks_possible", reason: null });
  });

  it("is shown to the admin only", async () => {
    const id = await plan();
    const sent = await suggest(id);
    await run(sent.id, concern(SENTENCE));
    const mine = await get(owner, `/requests/${id}/conversation`);
    expect(JSON.stringify(mine.body)).not.toMatch(/One court is too small|concern_verified|change_advice/);
  });

  it("records an unusable, failed or unsupported check as no advice", async () => {
    const a = await plan();
    const bad = await suggest(a);
    await run(bad.id, { verdict: "reject" });
    expect(await adviceFor(a, bad.id)).toMatchObject({ state: "unavailable", error: "unusable_answer" });

    const b = await plan();
    const phone = await suggest(b);
    expect((await failed(phone.id, "unsupported")).status).toBe(200);
    expect(await adviceFor(b, phone.id)).toMatchObject({ state: "unavailable", error: "unsupported" });
    const searches = outbound.length;
    expect((await input(phone.id)).status).toBe(409);
    expect(outbound).toHaveLength(searches);

    const c = await plan();
    const offline = await suggest(c);
    const model = await input(offline.id);
    expect((await failed(offline.id, "model_error", randomUUID())).status).toBe(409);
    expect((await failed(offline.id, "model_error")).status).toBe(409);
    expect((await failed(offline.id, "model_error", model.body.data.claim)).status).toBe(200);
    expect(await statusOf(offline.id)).toBe("awaiting_admin");
  });

  it("keeps the on-device answer as extra advice, filtered, and only once", async () => {
    const id = await plan();
    const sent = await suggest(id);
    expect((await post(owner, `/change-suggestions/${sent.id}/device-check`, { verdict: "concern", reason: "Shuttlecocks may not be possible" })).status).toBe(200);
    expect(await adviceFor(id, sent.id)).toMatchObject({ state: "pending", device_verdict: "concern", device_reason: null });
    expect((await post(owner, `/change-suggestions/${sent.id}/device-check`, { verdict: "looks_possible", reason: "" })).status).toBe(409);
    expect((await post(owner, `/change-suggestions/${sent.id}/device-check`, { verdict: "reject", reason: "" })).status).toBe(400);
    expect(await statusOf(sent.id)).toBe("awaiting_admin");
  });
});

describe("what leaves the server", () => {
  it("searches for the venue only, through the Tavily credit reservation, once per request", async () => {
    const sent = await suggest(await plan());
    expect(await reserved()).toBe(0);
    const first = await input(sent.id);
    const again = await input(sent.id);
    expect(again.body.data).toEqual(first.body.data);
    expect(outbound).toHaveLength(1);
    expect(outbound[0]!.url).toContain("api.tavily.com");
    expect(JSON.stringify(outbound[0]!.body)).toMatch(/Change Court/);
    expect(JSON.stringify(outbound[0]!.body)).not.toMatch(/Zorb|shuttlecocks|Quux/i);
    expect(await reserved()).toBe(1);
  });

  it("gives the model the change note and the plan, never the booking note", async () => {
    const sent = await suggest(await plan());
    const model = await input(sent.id);
    expect(model.body.data.prompt).toContain("Zorb");
    expect(JSON.stringify(model.body.data)).not.toMatch(/Quux/);
    const [audit] = await sql`SELECT * FROM host_actions WHERE tool='change_check' AND input->>'suggestion_id'=${sent.id}`;
    expect(audit).toBeDefined();
    expect(JSON.stringify(audit)).not.toMatch(/Zorb/);
  });

  it("gives no advice when the search budget is spent, and the request still stands", async () => {
    vi.stubEnv("TAVILY_MONTHLY_CREDIT_LIMIT", "0");
    const id = await plan();
    const sent = await suggest(id);
    const model = await input(sent.id);
    expect(model.status).toBe(409);
    expect(model.body.error.code).toBe("change_check_unavailable");
    expect(outbound).toHaveLength(0);
    expect(await adviceFor(id, sent.id)).toMatchObject({ state: "unavailable", error: "tavily_monthly_limit" });
    expect(await statusOf(sent.id)).toBe("awaiting_admin");
  });

  it("stops checking after the organiser's daily limit, without refusing the request", async () => {
    const id = await plan();
    for (let i = 0; i < CHANGE_CHECK_DAILY_LIMIT; i++) {
      const sent = await suggest(id);
      expect((await input(sent.id)).status).toBe(200);
      await post(owner, `/requests/${id}/change-suggestions/${sent.id}/withdraw`);
    }
    const extra = await suggest(id);
    expect((await input(extra.id)).status).toBe(409);
    expect(outbound).toHaveLength(CHANGE_CHECK_DAILY_LIMIT);
    expect(await adviceFor(id, extra.id)).toMatchObject({ state: "unavailable", error: "daily_limit" });
  });

  it("is open to the organiser who asked and nobody else", async () => {
    const sent = await suggest(await plan());
    for (const user of [m2, admin]) {
      const r = await input(sent.id, user);
      expect(r.status).toBe(404);
      expect((await output(sent.id, randomUUID(), concern(SENTENCE), user)).status).toBe(404);
      expect((await post(user, `/change-suggestions/${sent.id}/check-failed`, { code: "offline" })).status).toBe(404);
      expect((await post(user, `/change-suggestions/${sent.id}/device-check`, { verdict: "concern", reason: "" })).status).toBe(404);
    }
    expect((await input("not-a-uuid")).status).toBe(404);
    expect((await get(null, `/change-suggestions/${sent.id}/model-input`)).status).toBe(401);
    expect(outbound).toHaveLength(0);
  });
});

describe("account deletion", () => {
  it("removes AI text that may echo the organiser's note", async () => {
    const id = await plan();
    const sent = await suggest(id);
    await post(owner, `/change-suggestions/${sent.id}/device-check`, { verdict: "concern", reason: "Zorb wants shuttlecocks" });
    await run(sent.id, concern(SENTENCE, "Zorb wants more than one court"));
    await sql.begin((tx) => purgeAccountPrivateData(tx, owner));
    const [row] = await sql`SELECT reason, device_reason FROM plan_change_advice WHERE suggestion_id=${sent.id}`;
    expect(row).toEqual({ reason: null, device_reason: null });
  });
});
