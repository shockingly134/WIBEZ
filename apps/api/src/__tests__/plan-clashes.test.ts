import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, get, makeUser, post } from "./helpers";
import { transitionRequest } from "../services/request-queue";
import { PlanClashResultSchema } from "@wibez/core";

let member: string, other: string, admin: string;
let group: string;
const ids: string[] = [];
const start = "2099-03-20T10:00:00Z", end = "2099-03-20T11:00:00Z";
const path = (query: Record<string, string> = { start, end }) => `/me/plan-clashes?${new URLSearchParams(query)}`;
async function plan(windows: unknown[] = [{ start, end, preference: 1 }], owner = member, groupId = group) {
  const result = await post(owner, `/groups/${groupId}/requests`, { title: "PRIVATE TITLE", activity_type: "walk", headcount_requested: 1, needs_booking: false,
    preferred_windows: windows });
  expect(result.status).toBe(201);
  const id = result.body.data.id; ids.push(id);
  if (result.body.data.status === "draft") await transitionRequest(id, "voting", { actorId: owner });
  expect((await post(owner, `/requests/${id}/votes`, { vote: "in" })).status).toBe(200);
  return id as string;
}
beforeAll(async () => {
  member = await makeUser(); other = await makeUser(); admin = await makeUser({ role: "admin" });
  group = (await post(member, "/groups", { name: "SECRET GROUP NAME" })).body.data.id;
});
beforeEach(async () => { await sql`DELETE FROM activity_requests WHERE id=ANY(${ids.splice(0)}::uuid[])`; });
afterAll(async () => { await cleanupUsers([member, other, admin]); });

describe("private plan clashes", () => {
  it("requires a signed-in user", async () => { expect((await get(null, path())).status).toBe(401); });
  it("returns only the caller's own times and an identifier, with no group or title", async () => {
    const id = await plan();
    const response = await get(member, path());
    expect(response.status).toBe(200);
    expect(PlanClashResultSchema.safeParse(response.body.data).success).toBe(true);
    expect(response.body.data.clashes).toEqual([{ request_id: id, start: "2099-03-20T10:00:00.000Z", end: "2099-03-20T11:00:00.000Z", state: "pending" }]);
    expect(JSON.stringify(response.body)).not.toMatch(/SECRET GROUP|PRIVATE TITLE|group_id|display_name/);
    expect((await get(other, path())).body.data.clashes).toEqual([]);
    expect((await get(admin, path())).body.data.clashes).toEqual([]);
  });
  it("checks commitments in multiple groups privately", async () => {
    await plan();
    const second = (await post(member, "/groups", { name: "OTHER SECRET GROUP" })).body.data.id;
    await plan(undefined, member, second);
    const response = await get(member, path()); expect(response.body.data.clashes).toHaveLength(2);
    expect(JSON.stringify(response.body)).not.toContain("SECRET GROUP");
  });
  it("uses a 30 minute buffer once, with touching edges excluded", async () => {
    await plan([{ start: "2099-03-20T11:29:59Z", end: "2099-03-20T12:30:00Z", preference: 1 }]);
    await plan([{ start: "2099-03-20T11:30:00Z", end: "2099-03-20T12:30:00Z", preference: 1 }]);
    await plan([{ start: "2099-03-20T08:00:00Z", end: "2099-03-20T09:30:00Z", preference: 1 }]);
    expect((await get(member, path())).body.data.clashes).toHaveLength(1);
  });
  it("defaults the proposed duration to the shared two hours and handles timezone offsets", async () => {
    // 18:00 SGT is 10:00Z; two hours plus the 30-minute buffer reaches 12:30Z.
    await plan([{ start: "2099-03-20T12:15:00Z", end: "2099-03-20T13:00:00Z", preference: 1 }]);
    expect((await get(member, path({ start: "2099-03-20T18:00:00+08:00" }))).body.data.clashes).toHaveLength(1);
    // The old three-hour default would have reached a plan at 13:00Z; two hours does not.
    expect((await get(member, path({ start: "2099-03-20T17:00:00+08:00" }))).body.data.clashes).toEqual([]);
  });
  it("ignores maybe/out votes and silence, including an organiser who voted out", async () => {
    const id = await plan();
    for (const vote of ["maybe", "out"]) {
      await post(member, `/requests/${id}/votes`, { vote });
      expect((await get(member, path())).body.data.clashes).toEqual([]);
    }
    await sql`DELETE FROM request_votes WHERE request_id=${id}`;
    expect((await get(member, path())).body.data.clashes).toEqual([]);
  });
  it("ignores cancelled plans", async () => {
    const id = await plan(); await transitionRequest(id, "cancelled", { actorId: member });
    expect((await get(member, path())).body.data.clashes).toEqual([]);
  });
  it("drops plans after leaving a group or archiving it", async () => {
    const id = await plan();
    const ownGroup = (await post(other, "/groups", { name: "Left group" })).body.data.id;
    await sql`INSERT INTO group_members(group_id,user_id,role) VALUES (${ownGroup},${member},'member')`;
    await plan(undefined, other, ownGroup);
    const otherPlan = ids[ids.length - 1]!;
    await post(member, `/requests/${otherPlan}/votes`, { vote: "in" });
    await sql`UPDATE group_members SET left_at=now() WHERE group_id=${ownGroup} AND user_id=${member}`;
    expect((await get(member, path())).body.data.clashes.map((r: {request_id:string}) => r.request_id)).toEqual([id]);
    await sql`UPDATE groups SET archived_at=now() WHERE id=${group}`;
    expect((await get(member, path())).body.data.clashes).toEqual([]);
    await sql`UPDATE groups SET archived_at=NULL WHERE id=${group}`;
  });
  it("uses only the chosen time after finalisation", async () => {
    const id = await plan([{ start, end, preference: 1 }, { start: "2099-03-22T10:00:00Z", end: "2099-03-22T11:00:00Z", preference: 2 }]);
    expect((await get(member, path())).body.data.clashes).toHaveLength(1);
    const decision = await post(member, `/requests/${id}/decide`, { window_index: 1, headcount: 3 });
    expect(decision.status).toBe(200);
    expect((await get(member, path())).body.data.clashes).toEqual([]);
    const selected = await get(member, path({ start: "2099-03-22T10:00:00Z", end: "2099-03-22T11:00:00Z" }));
    expect(selected.body.data.clashes[0].state).toBe("confirmed");
  });
  it("supports excluding the edited plan without revealing other identities", async () => {
    const id = await plan();
    expect((await get(member, path() + `&exclude_request_id=${id}`)).body.data.clashes).toEqual([]);
    expect((await get(other, path() + `&exclude_request_id=${id}`)).body.data.clashes).toEqual([]);
  });
  it("rejects invalid, ambiguous, reversed, overlong or other-user queries", async () => {
    for (const query of ["", "start=bad", "start=2099-03-20", `start=${start}&end=${start}`, `start=${end}&end=${start}`, `start=${start}&end=2100-01-01T00:00:00Z`, `start=${start}&user_id=${other}`, `start=${start}&start=${end}`, `start=${start}&exclude_request_id=bad`]) {
      expect((await get(member, `/me/plan-clashes?${query}`)).status).toBe(400);
    }
  });
  it("uses the shared two-hour duration for legacy stored windows with no end", async () => {
    const id = await plan();
    await sql`UPDATE activity_requests SET preferred_windows=${JSON.stringify([{ start, preference: 1 }])}::jsonb WHERE id=${id}`;
    expect((await post(member, `/requests/${id}/votes`, { vote: "in" })).status).toBe(200);
    const result = await get(member, path({ start: "2099-03-20T11:30:00Z", end: "2099-03-20T12:30:00Z" }));
    expect(result.body.data.clashes[0].end).toBe("2099-03-20T12:00:00.000Z");
  });
  it("does not count old consent after a material plan edit", async () => {
    const id = await plan();
    expect((await get(member, path())).body.data.clashes).toHaveLength(1);
    await sql`UPDATE activity_requests SET preferred_windows=${JSON.stringify([{ start, end: "2099-03-20T12:00:00Z", preference: 1 }])}::jsonb WHERE id=${id}`;
    expect((await get(member, path())).body.data.clashes).toEqual([]);
  });

  it("reports unknown times instead of claiming every plan has been checked", async () => {
    await plan([]);
    expect((await get(member, path())).body.data).toMatchObject({ clashes: [], unknown_time_count: 1, has_more: false });
  });
});
