/**
 * Plan lifecycle baseline (step 1 of the plan lifecycle refactor).
 *
 * These tests pin what plan operations do TODAY, including behaviour that has
 * already been decided to change, so every later step shows exactly what moved.
 * A test marked "Decided to change" will be flipped in its own commit, together
 * with the code change, citing docs/DECISIONS.md (27 Nov 2026).
 *
 * Everything goes through the HTTP API, the same seam the app uses.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, patch, post, put } from "./helpers";

let owner: string, m2: string, m3: string;
const created: string[] = [];

const windows = (days: number) => [{ start: daysFromNow(days), end: daysFromNow(days + 0.1), preference: 0 }];

async function groupOf(...members: string[]) {
  const g = await post(owner, "/groups", { name: "Lifecycle baseline" });
  const token = g.body.data.invite.token;
  for (const u of members) await post(u, `/invites/${token}/accept`);
  return g.body.data.id as string;
}

async function plan(groupId: string, overrides: Record<string, unknown> = {}) {
  const r = await post(owner, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Baseline plan", preferred_windows: windows(7),
    headcount_requested: 3, budget_per_head_cents: 1500, needs_booking: true, venue_preference: "Baseline Court", ...overrides,
  });
  expect(r.status).toBe(201);
  return r.body.data as { id: string; version: number };
}

const outcome = (r: { status: number; body: any }) => ({ status: r.status, code: r.body.error?.code ?? null });

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser();
  created.push(owner, m2, m3);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

describe("headcount when a member leaves", () => {
  it("today: a leaver's 'in' vote keeps counting until finalise, which recounts current members only", async () => {
    // Decided to change: headcount counts current members only, everywhere (DECISIONS.md, 27 Nov 2026).
    const groupId = await groupOf(m2, m3);
    const p = await plan(groupId);
    await put(owner, `/requests/${p.id}/vote`, { vote: "in" });
    await put(m2, `/requests/${p.id}/vote`, { vote: "in" });

    expect((await del(m2, `/groups/${groupId}/members/me`)).status).toBe(200);
    // Leaving does not recount.
    expect((await get(owner, `/requests/${p.id}`)).body.data.headcount_confirmed).toBe(2);
    // The next vote recounts with syncHeadcount, which still includes the leaver.
    const after = await put(m3, `/requests/${p.id}/vote`, { vote: "in" });
    expect(after.body.data.request.headcount_confirmed).toBe(3);
    // Finalising recounts current members only.
    const decided = await post(owner, `/requests/${p.id}/decide`, { window_index: 0, headcount: 3 });
    expect(decided.status).toBe(200);
    expect(decided.body.data.request.headcount_confirmed).toBe(2);
  });
});

describe("rebook", () => {
  it("today: rebooks a plan that is still a draft", async () => {
    // Decided to change: rebook only from a finished plan (DECISIONS.md, 27 Nov 2026).
    const groupId = await groupOf(m2);
    const p = await plan(groupId);
    const r = await post(owner, `/requests/${p.id}/rebook`);
    expect(r.status).toBe(201);
    expect(r.body.data.rebooked_from).toBe(p.id);
    // The rebooker is recorded as 'in' on the copy.
    expect(r.body.data.request.headcount_confirmed).toBe(1);
  });
});

describe("writes on a plan in an archived group", () => {
  // Finding (27 Nov 2026): cancel is still accepted in an archived group while vote,
  // edit and rebook are refused. Needs a decision before plan policy owns archive rules.
  it("today: which plan operations an archived group still accepts", async () => {
    const groupId = await groupOf(m2);
    const p = await plan(groupId);
    expect((await post(owner, `/groups/${groupId}/archive`)).status).toBe(200);

    const results = {
      vote: outcome(await put(m2, `/requests/${p.id}/vote`, { vote: "in" })),
      edit: outcome(await patch(owner, `/requests/${p.id}`, { title: "Edited after archive", expected_version: p.version })),
      rebook: outcome(await post(owner, `/requests/${p.id}/rebook`)),
      cancel: outcome(await post(owner, `/requests/${p.id}/cancel`)),
    };
    expect(results).toMatchInlineSnapshot(`
      {
        "cancel": {
          "code": null,
          "status": 200,
        },
        "edit": {
          "code": "group_archived",
          "status": 403,
        },
        "rebook": {
          "code": "group_archived",
          "status": 403,
        },
        "vote": {
          "code": "group_archived",
          "status": 403,
        },
      }
    `);
  });
});

describe("plans made by the W Assistant", () => {
  // Finding (27 Nov 2026): the assistant's own INSERT (services/assistant.ts) never calls
  // recomputePriority, so its plans carry no priority score and sort last in the queue.
  // Fixed when the assistant goes through the lifecycle module's create (step 5).
  it("today: an approved assistant plan_create and its priority, compared with a manual create", async () => {
    const groupId = await groupOf(m2);
    expect((await patch(owner, `/groups/${groupId}`, { host_enabled: true })).status).toBe(200);
    const draft = await post(owner, "/assistant/actions", {
      kind: "plan_create",
      payload: { group_id: groupId, plan: {
        activity_type: "badminton", title: "Assistant plan", headcount_requested: 3, needs_booking: true,
        preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 1 }],
      } },
    });
    expect(draft.status).toBe(201);
    const applied = await post(owner, `/assistant/actions/${draft.body.data.id}/approve`, { revision: 1 });
    expect(applied.status).toBe(200);
    const viaAssistant = (await get(owner, `/requests/${applied.body.data.result.request_id}`)).body.data;
    const manual = (await get(owner, `/requests/${(await plan(groupId)).id}`)).body.data;

    expect({
      assistant: { status: viaAssistant.status, source: viaAssistant.source, has_priority: Number(viaAssistant.priority_score) > 0 },
      manual: { status: manual.status, source: manual.source, has_priority: Number(manual.priority_score) > 0 },
    }).toMatchInlineSnapshot(`
      {
        "assistant": {
          "has_priority": false,
          "source": "host",
          "status": "draft",
        },
        "manual": {
          "has_priority": true,
          "source": "manual",
          "status": "draft",
        },
      }
    `);
  });
});

describe("future guarantees (written in steps 2 and 3, once operations share one transaction)", () => {
  it.todo("create: a failure after the INSERT leaves no plan and no stale priority");
  it.todo("vote: a failure after the vote leaves the headcount and priority unchanged");
  it.todo("rebook: a failure partway leaves no new plan and no orphan vote");
  it.todo("choose a suggestion: a failure after creating the plan leaves no plan without the chooser's vote");
  it.todo("submit and finalise: headcount, priority and status change commit together or not at all");
  it.todo("assistant plan actions: the host_actions record commits in the same transaction as the change");
});
