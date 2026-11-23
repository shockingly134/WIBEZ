/**
 * "Ask W for options" end to end against the test database. No provider is
 * ever reached: global fetch throws, and the pipeline gets a fake fetch that
 * answers with the recorded fixtures from @wibez/ai.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { MODEL_OUTPUTS, RESULTS, MALFORMED_OUTPUT, NO_SUPPORTED_SUGGESTIONS } from "@wibez/ai";
import { sql } from "../db";
import { call, cleanupUsers, del, get, makeUser, patch, post, put } from "./helpers";
import { processSuggestionJob, SUGGESTION_JOB } from "../services/plan-suggestions";
import type { DurableJob } from "../services/jobs";

const users: string[] = [];
let creator: string, friend: string, stranger: string, admin: string, groupId: string;
const SECRET_CHAT = "Secret chat line about Zanzibar karaoke";
const NAMES = { creator: "Quillon Vantablack", friend: "Marisol Zephyrine" };

const day = (d: number, h: number) => new Date(Date.UTC(2026, 11, d, h - 8)).toISOString(); // SGT
const windows = [{ start: day(5, 10), end: day(5, 13), preference: 1 }, { start: day(6, 18), end: day(6, 22), preference: 1 }];
const startBody = (extra: Record<string, unknown> = {}) => ({ description: "Something fun and active", budget_cap_cents: 3000, headcount: 4, windows, activity_hint: "bowling", ...extra });

type Outbound = { url: string; body: string; searchAudits: number; modelAudits: number };
let outbound: Outbound[] = [];

/** Answers Tavily and Nebius from fixtures, and records what was sent and what audit existed at that moment. */
function fakeFetch(opts: { model?: string; search?: "ok" | "fail" | "empty"; modelError?: "timeout" | "500"; runId?: () => string } = {}) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    const [audits] = await sql`SELECT count(*) FILTER (WHERE tool = 'web_search')::int AS s, count(*) FILTER (WHERE tool = 'model_call')::int AS m
      FROM host_actions WHERE group_id = ANY(${[groupId, ...extraGroups]}::uuid[]) AND host_state = 'dispatching'`;
    outbound.push({ url, body, searchAudits: audits!.s, modelAudits: audits!.m });
    if (url.startsWith("https://api.tavily.com/")) {
      if (opts.search === "fail") return new Response("{}", { status: 500 });
      const results = opts.search === "empty" ? [] : RESULTS.map((r, i) => ({ ...r, score: 1 - i / 10 }));
      return new Response(JSON.stringify({ results }), { status: 200 });
    }
    if (/nebius/.test(new URL(url).hostname)) {
      if (opts.modelError === "timeout") throw new DOMException("The operation timed out.", "TimeoutError");
      if (opts.modelError === "500") return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: opts.model ?? MODEL_OUTPUTS.all_good!.raw } }], usage: { prompt_tokens: 900, completion_tokens: 300 } }), { status: 200 });
    }
    throw new Error(`Unexpected outbound call to ${url}`);
  }) as typeof fetch;
}
const extraGroups: string[] = [];

async function pendingJob(setId: string): Promise<DurableJob> {
  const [row] = await sql`SELECT * FROM durable_jobs WHERE kind = ${SUGGESTION_JOB} AND payload->>'set_id' = ${setId} AND status = 'queued' ORDER BY created_at DESC LIMIT 1`;
  if (!row) throw new Error("no pending job");
  return { id: row.id, kind: row.kind, payload: row.payload, idempotencyKey: row.idempotency_key, attempt: 1 };
}
async function runJob(setId: string, f = fakeFetch()) {
  const job = await pendingJob(setId);
  await processSuggestionJob(job, { fetch: f });
  await sql`UPDATE durable_jobs SET status = 'done', completed_at = now() WHERE id = ${job.id}`;
  return job;
}
/** These tests start more runs than the per-minute limit allows; age the earlier ones. The limit itself has its own test. */
const ageJobs = () => sql`UPDATE durable_jobs SET created_at = now() - interval '2 minutes' WHERE kind = ${SUGGESTION_JOB} AND payload->>'user_id' = ANY(${users}::text[])`;
async function readySet(owner = creator, group = groupId, f = fakeFetch(), body = startBody()) {
  await ageJobs();
  const started = await post(owner, `/groups/${group}/suggestion-sets`, body);
  expect(started.status).toBe(202);
  await runJob(started.body.data.id, f);
  return (await get(owner, `/suggestion-sets/${started.body.data.id}`)).body.data;
}
async function user(name = "Test User") { const id = await makeUser(); users.push(id); await sql`UPDATE users SET display_name = ${name} WHERE id = ${id}`; return id; }
async function groupOf(owner: string, ...members: string[]) {
  const g = (await post(owner, "/groups", { name: "Suggestions test" })).body.data.id as string;
  await patch(owner, `/groups/${g}`, { host_enabled: true });
  for (const m of members) await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${g}, ${m}, 'member')`;
  return g;
}

function enable() {
  vi.stubEnv("PLAN_SUGGESTIONS_PROVIDER", "nebius");
  vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "true");
  vi.stubEnv("ASSISTANT_ENABLED", "true");
  vi.stubEnv("NEBIUS_API_KEY", "test-nebius-key");
  vi.stubEnv("NEBIUS_MODEL", "nvidia/test-model");
  vi.stubEnv("NEBIUS_BASE_URL", "https://api.tokenfactory.nebius.com/v1");
  vi.stubEnv("TAVILY_API_KEY", "test-tavily-key");
  vi.stubEnv("PLAN_SUGGESTIONS_GROUP_DAILY_CAP", "1000");
  vi.stubEnv("FIREBASE_SUGGESTION_MODEL", "gemini-3.5-flash-lite");
  // Belt and braces: nothing in these tests may reach a real network.
  vi.stubGlobal("fetch", async () => { throw new Error("Real network access is not allowed in tests"); });
}

beforeAll(async () => {
  creator = await user(NAMES.creator); friend = await user(NAMES.friend); stranger = await user(); admin = await makeUser({ role: "admin" }); users.push(admin);
  groupId = await groupOf(creator, friend);
});
beforeEach(async () => { enable(); outbound = []; await ageJobs(); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
afterAll(async () => {
  await sql`DELETE FROM durable_jobs WHERE kind = ${SUGGESTION_JOB} AND payload->>'user_id' = ANY(${users}::text[])`;
  await sql`DELETE FROM durable_jobs WHERE kind = 'assistant.complete' AND payload->>'user_id' = ANY(${users}::text[])`;
  await cleanupUsers(users);
  await sql.end();
});

describe("authorisation and switches", () => {
  it("requires a session on every route", async () => {
    const id = randomUUID();
    for (const [m, p] of [["POST", `/groups/${groupId}/suggestion-sets`], ["GET", `/groups/${groupId}/suggestion-sets`], ["GET", `/suggestion-sets/${id}`],
      ["POST", `/suggestion-sets/${id}/refine`], ["DELETE", `/suggestion-sets/${id}/suggestions/${id}`], ["POST", `/suggestion-sets/${id}/share`],
      ["POST", `/suggestion-sets/${id}/choose`], ["PUT", `/suggestions/${id}/reaction`]] as const) {
      expect((await call(null, m, p, m === "GET" ? undefined : {})).status).toBe(401);
    }
  });
  it("refuses every route with its own code when the feature is off", async () => {
    vi.stubEnv("PLAN_SUGGESTIONS_ENABLED", "false");
    const id = randomUUID();
    for (const [m, p] of [["POST", `/groups/${groupId}/suggestion-sets`], ["GET", `/groups/${groupId}/suggestion-sets`], ["GET", `/suggestion-sets/${id}`],
      ["POST", `/suggestion-sets/${id}/refine`], ["DELETE", `/suggestion-sets/${id}/suggestions/${id}`], ["POST", `/suggestion-sets/${id}/share`],
      ["POST", `/suggestion-sets/${id}/choose`], ["PUT", `/suggestions/${id}/reaction`]] as const) {
      const r = await call(creator, m, p, m === "GET" ? undefined : {});
      expect([r.status, r.body.error.code]).toEqual([503, "plan_suggestions_disabled"]);
    }
  });
  it("names each missing precondition before anything is queued", async () => {
    vi.stubEnv("NEBIUS_API_KEY", "");
    expect((await post(creator, `/groups/${groupId}/suggestion-sets`, startBody())).body.error.code).toBe("assistant_not_configured");
    vi.stubEnv("NEBIUS_API_KEY", "test-nebius-key"); vi.stubEnv("ASSISTANT_ENABLED", "false");
    expect((await post(creator, `/groups/${groupId}/suggestion-sets`, startBody())).body.error.code).toBe("assistant_disabled");
    vi.stubEnv("ASSISTANT_ENABLED", "true"); vi.stubEnv("TAVILY_API_KEY", "");
    expect((await post(creator, `/groups/${groupId}/suggestion-sets`, startBody())).body.error.code).toBe("search_not_configured");
    vi.stubEnv("TAVILY_API_KEY", "test-tavily-key");
    expect((await post(stranger, `/groups/${groupId}/suggestion-sets`, startBody())).body.error.code).toBe("not_a_member");
    expect((await post(admin, `/groups/${groupId}/suggestion-sets`, startBody())).body.error.code).toBe("not_a_member");
    expect((await post(creator, `/groups/${groupId}/suggestion-sets`, { ...startBody(), description: "x".repeat(301) })).body.error.code).toBe("invalid_body");
    await sql`UPDATE groups SET host_enabled = false WHERE id = ${groupId}`;
    expect((await post(creator, `/groups/${groupId}/suggestion-sets`, startBody())).body.error.code).toBe("group_ai_disabled");
    await sql`UPDATE groups SET host_enabled = true WHERE id = ${groupId}`;
    expect(await sql`SELECT 1 FROM suggestion_sets WHERE group_id = ${groupId}`).toHaveLength(0);
    expect(outbound).toHaveLength(0);
  });
});

describe("the pipeline", () => {
  it("searches, gates and stores only verified options, writing host_actions before each call", async () => {
    await post(creator, `/groups/${groupId}/messages`, { body: SECRET_CHAT });
    await post(friend, `/groups/${groupId}/messages`, { body: SECRET_CHAT });
    await sql`INSERT INTO member_planning_constraints (group_id, user_id, home_station, budget_limit_cents) VALUES (${groupId}, ${friend}, 'Zorbtown', 1234)`;
    const started = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody());
    expect(started.status).toBe(202);
    expect(started.body.data).toMatchObject({ status: "generating", generating_version: 1, current_version: 0, candidate_dates: ["2026-12-05", "2026-12-06"] });
    await runJob(started.body.data.id);

    // Ordering: every outbound call happened with its audit row already written.
    expect(outbound.filter((o) => o.url.includes("tavily"))).toHaveLength(3);
    for (const o of outbound) expect(o.url.includes("tavily") ? o.searchAudits : o.modelAudits).toBeGreaterThan(0);
    // Privacy: no chat text, no member names, no planning limits left WIBEZ.
    for (const o of outbound) {
      for (const secret of [SECRET_CHAT, "Zanzibar", NAMES.creator, NAMES.friend, "Zorbtown", "1234"]) expect(o.body).not.toContain(secret);
    }
    const prompt = outbound.find((o) => o.url.includes("nebius"))!.body;
    expect(prompt).toContain("Singapore");
    expect(prompt).toContain("2026-12-05");
    expect(JSON.parse(prompt).response_format).toEqual({ type: "json_object" });

    const set = (await get(creator, `/suggestion-sets/${started.body.data.id}`)).body.data;
    expect(set.status).toBe("ready");
    expect(set.suggestions.map((s: { venue_name: string; price_min_cents: number | null; availability: string }) => [s.venue_name, s.price_min_cents, s.availability]))
      .toEqual([["Strike Lane Bowl", 550, "hours_listed"], ["Lockbox Escape Rooms", 2500, "not_checked"], ["Hilltop Ridge Walk", null, "not_checked"]]);
    expect(set.suggestions[1].over_budget).toBe(false);
    expect(set.sent_to_providers).toContain("the location: Singapore");

    // Audit trail: run → queries and result hashes → each option.
    const [run] = await sql`SELECT * FROM host_runs WHERE group_id = ${groupId} AND idempotency_key = ${`plan-suggestions:${set.id}:1`}`;
    expect(run!.status).toBe("succeeded");
    const actions = await sql`SELECT tool, input, output, host_state FROM host_actions WHERE run_id = ${run!.id} ORDER BY created_at`;
    expect(actions.map((a) => [a.tool, a.host_state])).toEqual([["web_search", "completed"], ["model_call", "completed"]]);
    expect((actions[0]!.input as { queries: string[] }).queries).toHaveLength(3);
    const urls = (actions[0]!.output as { results: { url: string; content_sha256: string }[] }).results;
    const stored = await sql`SELECT source_url, source_sha256, run_id FROM suggestions WHERE set_id = ${set.id}`;
    for (const s of stored) expect(urls).toContainEqual(expect.objectContaining({ url: s.source_url, content_sha256: s.source_sha256 }));
  });

  it.each([
    ["search failure", fakeFetch({ search: "fail" }), "We couldn't search for places just now. Try again later.", "search_failed"],
    ["model timeout", fakeFetch({ modelError: "timeout" }), "W couldn't come up with options just now. Try again later.", "model_failed"],
    ["malformed model JSON", fakeFetch({ model: "{not json" }), MALFORMED_OUTPUT, "malformed_output"],
    ["every option dropped", fakeFetch({ model: MODEL_OUTPUTS.all_unsupported!.raw }), NO_SUPPORTED_SUGGESTIONS, "no_supported_suggestions"],
    ["no search results", fakeFetch({ search: "empty" }), NO_SUPPORTED_SUGGESTIONS, "no_search_results"],
  ])("fails plainly on %s and stores nothing", async (_name, f, reason, code) => {
    const started = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody());
    await runJob(started.body.data.id, f);
    const set = (await get(creator, `/suggestion-sets/${started.body.data.id}`)).body.data;
    expect([set.status, set.failure_reason, set.suggestions]).toEqual(["failed", reason, []]);
    expect(await sql`SELECT 1 FROM suggestions WHERE set_id = ${set.id}`).toHaveLength(0);
    const [run] = await sql`SELECT status, error_code FROM host_runs WHERE idempotency_key = ${`plan-suggestions:${set.id}:1`}`;
    expect([run!.status, run!.error_code]).toEqual(["failed", code]);
  });

  it("makes one set and one version from a retried request and a retried job", async () => {
    const nonce = randomUUID();
    const a = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody({ client_nonce: nonce }));
    const b = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody({ client_nonce: nonce }));
    expect(b.body.data.id).toBe(a.body.data.id);
    expect(await sql`SELECT 1 FROM durable_jobs WHERE payload->>'set_id' = ${a.body.data.id}`).toHaveLength(1);
    const job = await pendingJob(a.body.data.id);
    await processSuggestionJob(job, { fetch: fakeFetch() });
    await processSuggestionJob({ ...job, attempt: 2 }, { fetch: fakeFetch() });
    expect(await sql`SELECT 1 FROM suggestions WHERE set_id = ${a.body.data.id}`).toHaveLength(3);
    expect(await sql`SELECT 1 FROM host_runs WHERE idempotency_key LIKE ${`plan-suggestions:${a.body.data.id}:%`}`).toHaveLength(1);
    await sql`UPDATE durable_jobs SET status = 'done' WHERE id = ${job.id}`;
  });

  it("re-checks the group before calling out from the worker", async () => {
    const started = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody());
    await sql`UPDATE groups SET host_enabled = false WHERE id = ${groupId}`;
    await runJob(started.body.data.id);
    await sql`UPDATE groups SET host_enabled = true WHERE id = ${groupId}`;
    expect(outbound).toHaveLength(0);
    expect((await get(creator, `/suggestion-sets/${started.body.data.id}`)).body.data.status).toBe("failed");
  });
});

describe("limits", () => {
  it("applies the per-group daily cap", async () => {
    const [{ n }] = await sql`SELECT count(*)::int AS n FROM host_runs WHERE group_id = ${groupId}` as unknown as [{ n: number }];
    vi.stubEnv("PLAN_SUGGESTIONS_GROUP_DAILY_CAP", String(n));
    const r = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody());
    expect([r.status, r.body.error.code]).toEqual([429, "suggestion_daily_cap"]);
  });
  it("shares the assistant's per-user rate limit", async () => {
    const solo = await user(); const g = await groupOf(solo); extraGroups.push(g);
    for (let i = 0; i < 8; i++) await sql`INSERT INTO durable_jobs (kind, idempotency_key, payload, status) VALUES ('assistant.complete', ${randomUUID()}, ${JSON.stringify({ user_id: solo })}, 'done')`;
    const r = await post(solo, `/groups/${g}/suggestion-sets`, startBody());
    expect([r.status, r.body.error.code]).toEqual([429, "assistant_rate_limit"]);
  });
  it("stops refining at five", async () => {
    const set = await readySet();
    await sql`UPDATE suggestion_sets SET refinements_used = 5 WHERE id = ${set.id}`;
    const r = await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "cheaper" });
    expect([r.status, r.body.error.code]).toEqual([409, "refine_limit_reached"]);
  });
});

describe("review, share, react, refine and choose", () => {
  let set: { id: string; suggestions: { id: string }[] };
  beforeAll(async () => { enable(); set = await readySet(); });

  it("keeps an unshared set private to its creator", async () => {
    for (const u of [friend, stranger, admin]) expect((await get(u, `/suggestion-sets/${set.id}`)).status).toBe(404);
    const mine = await get(creator, `/suggestion-sets/${set.id}`);
    expect(mine.body.data.description).toBe("Something fun and active");
    expect((await get(friend, `/groups/${groupId}/suggestion-sets`)).body.data.map((s: { id: string }) => s.id)).not.toContain(set.id);
  });

  it("lets only the creator remove an option before sharing", async () => {
    expect((await del(friend, `/suggestion-sets/${set.id}/suggestions/${set.suggestions[2]!.id}`)).status).toBe(404);
    const r = await del(creator, `/suggestion-sets/${set.id}/suggestions/${set.suggestions[2]!.id}`);
    expect(r.body.data.suggestions.map((s: { removed: boolean }) => s.removed)).toEqual([false, false, true]);
  });

  it("refuses reactions before sharing", async () => {
    const r = await put(creator, `/suggestions/${set.suggestions[0]!.id}/reaction`, { reaction: "up" });
    expect([r.status, r.body.error.code]).toEqual([409, "suggestions_not_shared"]);
  });

  it("refuses to share while AI is off for the group", async () => {
    await sql`UPDATE groups SET host_enabled = false WHERE id = ${groupId}`;
    expect((await post(creator, `/suggestion-sets/${set.id}/share`)).body.error.code).toBe("group_ai_disabled");
    await sql`UPDATE groups SET host_enabled = true WHERE id = ${groupId}`;
  });

  it("shares once into chat with the documented meta", async () => {
    expect((await post(friend, `/suggestion-sets/${set.id}/share`)).status).toBe(404);
    const first = await post(creator, `/suggestion-sets/${set.id}/share`);
    const again = await post(creator, `/suggestion-sets/${set.id}/share`);
    expect(first.body.data.status).toBe("shared");
    expect(again.body.data.shared_message_id).toBe(first.body.data.shared_message_id);
    const messages = await sql`SELECT kind, meta, body FROM dev_messages WHERE meta->>'set_id' = ${set.id}`;
    expect(messages).toHaveLength(1);
    expect(messages[0]!.kind).toBe("host");
    expect(messages[0]!.meta).toEqual({ card: "plan_suggestions", set_id: set.id, version: 1, option_count: 2 });
    expect((await del(creator, `/suggestion-sets/${set.id}/suggestions/${set.suggestions[0]!.id}`)).body.error.code).toBe("suggestions_already_shared");
    expect((await post(friend, `/suggestion-sets/${set.id}/share`)).body.error.code).toBe("suggestion_creator_only");
  });

  it("shows a shared set to members without the creator's description", async () => {
    const theirs = await get(friend, `/suggestion-sets/${set.id}`);
    expect(theirs.status).toBe(200);
    expect(theirs.body.data.description).toBeNull();
    expect(theirs.body.data.suggestions).toHaveLength(2);
    for (const u of [stranger, admin]) expect((await get(u, `/suggestion-sets/${set.id}`)).status).toBe(404);
    expect((await get(friend, `/groups/${groupId}/suggestion-sets`)).body.data[0]).toMatchObject({ id: set.id, option_count: 2 });
    expect((await get(stranger, `/groups/${groupId}/suggestion-sets`)).status).toBe(403);
  });

  it("records one reaction per member, counting only current members", async () => {
    const opt = set.suggestions[0]!.id;
    expect((await put(friend, `/suggestions/${opt}/reaction`, { reaction: "love" })).status).toBe(400);
    expect((await put(friend, `/suggestions/${opt}/reaction`, { reaction: "up" })).body.data.reactions).toEqual({ up: 1, down: 0 });
    expect((await put(friend, `/suggestions/${opt}/reaction`, { reaction: "down" })).body.data.reactions).toEqual({ up: 0, down: 1 });
    expect((await put(creator, `/suggestions/${opt}/reaction`, { reaction: "up" })).body.data.reactions).toEqual({ up: 1, down: 1 });
    for (const u of [stranger, admin]) expect((await put(u, `/suggestions/${opt}/reaction`, { reaction: "up" })).status).toBe(404);
    const leaver = await user(); await sql`INSERT INTO group_members (group_id, user_id) VALUES (${groupId}, ${leaver})`;
    await put(leaver, `/suggestions/${opt}/reaction`, { reaction: "up" });
    await sql`UPDATE group_members SET left_at = now() WHERE group_id = ${groupId} AND user_id = ${leaver}`;
    expect((await put(leaver, `/suggestions/${opt}/reaction`, { reaction: "down" })).status).toBe(404);
    expect((await get(friend, `/suggestion-sets/${set.id}`)).body.data.suggestions[0]).toMatchObject({ reactions: { up: 1, down: 1 }, my_reaction: "down" });
    expect((await put(friend, `/suggestions/${opt}/reaction`, { reaction: null })).body.data.reactions).toEqual({ up: 1, down: 0 });
  });

  it("lets only the creator refine, one run at a time, and updates the same card", async () => {
    expect((await post(friend, `/suggestion-sets/${set.id}/refine`, { prompt: "cheaper" })).body.error.code).toBe("suggestion_creator_only");
    expect((await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "y".repeat(301) })).body.error.code).toBe("invalid_body");
    const r = await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "Something cheaper please" });
    expect(r.status).toBe(202);
    expect(r.body.data).toMatchObject({ status: "shared", current_version: 1, generating_version: 2, refinements_left: 4 });
    expect((await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "again" })).body.error.code).toBe("suggestion_run_in_flight");
    await runJob(set.id, fakeFetch({ model: MODEL_OUTPUTS.over_budget!.raw }));
    expect(outbound.find((o) => o.url.includes("nebius"))!.body).toContain("Something cheaper please");
    const after = (await get(friend, `/suggestion-sets/${set.id}`)).body.data;
    expect(after).toMatchObject({ current_version: 2, generating_version: null, status: "shared" });
    expect(after.suggestions.map((s: { over_budget: boolean }) => s.over_budget)).toEqual([false, false]); // cap 3000 > 2500
    const messages = await sql`SELECT meta FROM dev_messages WHERE meta->>'set_id' = ${set.id}`;
    expect(messages).toHaveLength(1);
    expect(messages[0]!.meta).toMatchObject({ version: 2, option_count: 2 });
    set = after;
  });

  it("refuses to refine while AI is off for the group", async () => {
    await sql`UPDATE groups SET host_enabled = false WHERE id = ${groupId}`;
    expect((await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "x" })).body.error.code).toBe("group_ai_disabled");
    await sql`UPDATE groups SET host_enabled = true WHERE id = ${groupId}`;
  });

  it("turns one option into an ordinary plan with the creator voted in, as the composer does", async () => {
    const choice = set.suggestions[0]!;
    const body = { suggestion_id: choice.id, windows, headcount: 4, needs_booking: false };
    expect((await post(friend, `/suggestion-sets/${set.id}/choose`, body)).body.error.code).toBe("suggestion_creator_only");
    const r = await post(creator, `/suggestion-sets/${set.id}/choose`, body);
    expect(r.status).toBe(201);
    const plan = r.body.data.request;
    const [stored] = await sql`SELECT * FROM suggestions WHERE id = ${choice.id}`;
    expect(plan).toMatchObject({ title: stored!.title, activity_type: stored!.activity_type, venue_preference: stored!.venue_name,
      budget_per_head_cents: 3000, headcount_requested: 4, needs_booking: false, status: "draft", created_by: creator, organiser_id: creator });
    expect(plan.preferred_windows).toHaveLength(2);
    const votes = await sql`SELECT user_id, vote, window_prefs, plan_version FROM request_votes WHERE request_id = ${plan.id}`;
    expect(votes.map((v) => ({ ...v }))).toEqual([{ user_id: creator, vote: "in", window_prefs: [0, 1], plan_version: plan.version }]);
    expect(plan.headcount_confirmed).toBe(1);
    expect(r.body.data.set).toMatchObject({ status: "chosen", request_id: plan.id, chosen_suggestion_id: choice.id });
    // Retry-safe; a second, different choice and any refine are refused.
    expect((await post(creator, `/suggestion-sets/${set.id}/choose`, body)).body.data.request.id).toBe(plan.id);
    expect((await post(creator, `/suggestion-sets/${set.id}/choose`, { ...body, suggestion_id: set.suggestions[1]!.id })).body.error.code).toBe("suggestion_already_chosen");
    expect((await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "more" })).body.error.code).toBe("suggestion_already_chosen");
    expect(await sql`SELECT 1 FROM activity_requests WHERE group_id = ${groupId} AND venue_preference = ${stored!.venue_name}`).toHaveLength(1);
  });
});

describe("archived groups", () => {
  it("stay readable to members but accept no writes", async () => {
    const g = await groupOf(creator, friend); extraGroups.push(g);
    const set = await readySet(creator, g);
    await post(creator, `/suggestion-sets/${set.id}/share`);
    await sql`UPDATE groups SET archived_at = now() WHERE id = ${g}`;
    expect((await get(friend, `/suggestion-sets/${set.id}`)).status).toBe(200);
    expect((await post(creator, `/groups/${g}/suggestion-sets`, startBody())).body.error.code).toBe("group_archived");
    expect((await post(creator, `/suggestion-sets/${set.id}/refine`, { prompt: "x" })).body.error.code).toBe("group_archived");
    expect((await put(friend, `/suggestions/${set.suggestions[0].id}/reaction`, { reaction: "up" })).body.error.code).toBe("group_archived");
    expect((await post(creator, `/suggestion-sets/${set.id}/choose`, { suggestion_id: set.suggestions[0].id, windows, headcount: 2, needs_booking: false })).body.error.code).toBe("group_archived");
  });
});

describe("departure and account deletion", () => {
  it("deletes a departed member's unshared drafts and hides their shared sets from them", async () => {
    const leaver = await user(); await sql`INSERT INTO group_members (group_id, user_id) VALUES (${groupId}, ${leaver})`;
    const draft = await readySet(leaver);
    const shared = await readySet(leaver);
    await post(leaver, `/suggestion-sets/${shared.id}/share`);
    await sql`UPDATE group_members SET left_at = now() WHERE group_id = ${groupId} AND user_id = ${leaver}`;
    expect(await sql`SELECT 1 FROM suggestion_sets WHERE id = ${draft.id}`).toHaveLength(0);
    expect((await get(leaver, `/suggestion-sets/${shared.id}`)).status).toBe(404);
    expect((await get(friend, `/suggestion-sets/${shared.id}`)).body.data.suggestions.length).toBeGreaterThan(0);
  });

  it("removes the creator's words on account deletion and keeps the shared options", async () => {
    const doomed = await user();
    await sql`INSERT INTO group_members (group_id, user_id) VALUES (${groupId}, ${doomed})`;
    const draft = await readySet(doomed);
    const shared = await readySet(doomed);
    await post(doomed, `/suggestion-sets/${shared.id}/share`);
    await post(doomed, `/suggestion-sets/${shared.id}/refine`, { prompt: "Private follow-up words" });
    expect((await del(doomed, "/me")).status).toBe(200);
    expect(await sql`SELECT 1 FROM suggestion_sets WHERE id = ${draft.id}`).toHaveLength(0);
    const [row] = await sql`SELECT description, refine_prompt, generating_version FROM suggestion_sets WHERE id = ${shared.id}`;
    expect(row).toEqual({ description: null, refine_prompt: null, generating_version: null });
    expect((await get(friend, `/suggestion-sets/${shared.id}`)).body.data.suggestions.length).toBeGreaterThan(0);
    const queries = await sql`SELECT a.input->'queries' AS q FROM host_actions a JOIN host_runs r ON r.id = a.run_id WHERE r.requested_by = ${doomed} AND a.tool = 'web_search'`;
    expect(queries.length).toBeGreaterThan(0);
    for (const q of queries) expect(q.q).toBe("removed on account deletion");
    expect(await sql`SELECT 1 FROM durable_jobs WHERE kind = ${SUGGESTION_JOB} AND payload->>'user_id' = ${doomed}`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM host_runs WHERE requested_by = ${doomed} AND status IN ('queued','running')`).toHaveLength(0);
  });
});

describe("Firebase AI browser handoff", () => {
  it("lets a new group owner enable W, searches without Nebius, and gates Gemini output", async () => {
    vi.stubEnv("PLAN_SUGGESTIONS_PROVIDER", "firebase");
    vi.stubEnv("NEBIUS_API_KEY", "");
    const fresh = (await post(creator, "/groups", { name: "New owner booking test" })).body.data.id as string;
    extraGroups.push(fresh);
    expect((await post(creator, `/groups/${fresh}/suggestion-sets`, startBody())).body.error.code).toBe("group_ai_disabled");
    expect((await patch(creator, `/groups/${fresh}`, { host_enabled: true })).status).toBe(200);
    const started = await post(creator, `/groups/${fresh}/suggestion-sets`, startBody());
    expect(started.status).toBe(202);
    const id = started.body.data.id;
    await runJob(id);
    expect(outbound.every(o => o.url.startsWith("https://api.tavily.com/"))).toBe(true);
    expect((await post(stranger, `/suggestion-sets/${id}/generation`)).status).toBe(404);
    const claimed = await post(creator, `/suggestion-sets/${id}/generation`);
    expect(claimed.status).toBe(200);
    expect(claimed.body.data).toMatchObject({ version: 1, model: "gemini-3.5-flash-lite" });
    expect(claimed.body.data.prompt).not.toContain(SECRET_CHAT);
    expect((await post(creator, `/suggestion-sets/${id}/generation`)).body.data).toBeNull();
    expect((await post(creator, `/suggestion-sets/${id}/generation/output`, { version: 1, claim: randomUUID(), raw: MODEL_OUTPUTS.all_good!.raw })).status).toBe(409);
    const result = await post(creator, `/suggestion-sets/${id}/generation/output`, { version: 1, claim: claimed.body.data.claim, raw: MODEL_OUTPUTS.all_good!.raw });
    expect(result.status).toBe(200);
    expect(result.body.data.status).toBe("ready");
    expect(result.body.data.suggestions).toHaveLength(3);
    const [run] = await sql`SELECT result FROM host_runs WHERE group_id = ${fresh} AND idempotency_key = ${`plan-suggestions:${id}:1`}`;
    expect(run!.result.firebase).toBeUndefined();
  });
  it("fails safely when Firebase cannot run instead of publishing unchecked options", async () => {
    vi.stubEnv("PLAN_SUGGESTIONS_PROVIDER", "firebase");
    const started = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody());
    expect(started.status).toBe(202);
    const id = started.body.data.id;
    await runJob(id);
    const claim = (await post(creator, `/suggestion-sets/${id}/generation`)).body.data;
    const result = await post(creator, `/suggestion-sets/${id}/generation/output`, { version: 1, claim: claim.claim, failed: true });
    expect(result.body.data.status).toBe("failed");
    expect(result.body.data.failure_reason).toContain("App Check");
    expect(result.body.data.suggestions).toHaveLength(0);
  });
});

it("starts independent web searches together instead of stacking their latency", async () => {
  const started = await post(creator, `/groups/${groupId}/suggestion-sets`, startBody());
  expect(started.status).toBe(202);
  const job = await pendingJob(started.body.data.id);
  let count = 0;
  let release!: () => void;
  const bothStarted = new Promise<void>(resolve => { release = resolve; });
  const processing = processSuggestionJob(job, { fetch: fakeFetch(), search: { name: "tavily", search: async () => {
    count += 1;
    if (count >= 2) release();
    await bothStarted;
    return RESULTS;
  } } });
  try { await vi.waitFor(() => expect(count).toBeGreaterThanOrEqual(2), { timeout: 1000 }); }
  finally { release(); await processing; }
  expect((await get(creator, `/suggestion-sets/${started.body.data.id}`)).body.data.status).toBe("ready");
});
