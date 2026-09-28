import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";

let a: string, b: string, admin: string, groupId: string;
const created: string[] = [];

beforeAll(async () => {
  a = await makeUser(); b = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(a, b, admin);
  const g = await post(a, "/groups", { name: "Safety Group" });
  groupId = g.body.data.id;
  await post(b, `/invites/${g.body.data.invite.token}/accept`);
});

beforeEach(async () => {
  await sql`DELETE FROM reports WHERE reporter_id = ANY(${[a, b, admin]}::uuid[])`;
  await sql`DELETE FROM blocks WHERE blocker_id = ANY(${[a, b, admin]}::uuid[])`;
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

describe("reporting", () => {
  it("files a report and states the 24h promise back to the reporter", async () => {
    const r = await post(a, "/reports", {
      reported_user_id: b, reason: "conduct", detail: "Rude in the group chat.", group_id: groupId,
    });
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe("open");
    expect(r.body.data.sla_hours).toBe(24);
  });

  it("refuses a self-report", async () => {
    const r = await post(a, "/reports", { reported_user_id: a, reason: "conduct" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("cannot_report_self");
  });

  it("refuses a report about a user who does not exist", async () => {
    const r = await post(a, "/reports", {
      reported_user_id: "00000000-0000-0000-0000-000000000000", reason: "safety",
    });
    expect(r.status).toBe(404);
  });

  it("refuses a reason outside the published list", async () => {
    expect((await post(a, "/reports", { reported_user_id: b, reason: "vibes" })).status)
      .toBe(400);
  });

  it("stops the same reporter piling on the same person", async () => {
    await post(a, "/reports", { reported_user_id: b, reason: "conduct" });
    const again = await post(a, "/reports", { reported_user_id: b, reason: "harassment" });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("report_already_open");
  });

  it("lets a different reporter report the same person", async () => {
    await post(a, "/reports", { reported_user_id: b, reason: "conduct" });
    expect((await post(admin, "/reports", { reported_user_id: b, reason: "conduct" })).status)
      .toBe(201);
  });

  it("shows the reporter their own reports and nobody else's", async () => {
    await post(a, "/reports", { reported_user_id: b, reason: "conduct" });
    expect((await get(a, "/reports/mine")).body.data).toHaveLength(1);
    expect((await get(b, "/reports/mine")).body.data).toHaveLength(0);
  });

  it("requires an account", async () => {
    expect((await post(null, "/reports", { reported_user_id: b, reason: "conduct" })).status)
      .toBe(401);
  });
});

describe("an open report holds the queue", () => {
  it("blocks submission while a report against a member is open", async () => {
    const req = await post(a, `/groups/${groupId}/requests`, {
      activity_type: "badminton", title: "Held request",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 2,
    });
    const id = req.body.data.id;
    await put(a, `/requests/${id}/vote`, { vote: "in" });
    await put(b, `/requests/${id}/vote`, { vote: "in" });

    await post(a, "/reports", { reported_user_id: b, reason: "safety", group_id: groupId });
    const r = await post(a, `/requests/${id}/submit`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("request_unresolved_report");
  });
});

describe("blocking", () => {
  it("records a block and lists it", async () => {
    expect((await post(a, "/blocks", { user_id: b })).status).toBe(201);
    const list = await get(a, "/blocks");
    expect(list.body.data.map((x: any) => x.user_id)).toContain(b);
  });

  it("is idempotent — blocking twice is not an error", async () => {
    await post(a, "/blocks", { user_id: b });
    expect((await post(a, "/blocks", { user_id: b })).status).toBe(201);
  });

  it("refuses a self-block", async () => {
    expect((await post(a, "/blocks", { user_id: a })).body.error.code).toBe("cannot_block_self");
  });

  it("takes effect in both directions", async () => {
    await post(a, "/blocks", { user_id: b });
    expect((await get(a, "/blocks/effective")).body.data).toContain(b);
    expect((await get(b, "/blocks/effective")).body.data).toContain(a);
  });

  it("does not show the blocked person that they were blocked", async () => {
    await post(a, "/blocks", { user_id: b });
    expect((await get(b, "/blocks")).body.data).toHaveLength(0);
  });

  it("hides the other person's profile, both ways", async () => {
    await post(a, "/blocks", { user_id: b });
    expect((await get(a, `/users/${b}`)).status).toBe(404);
    expect((await get(b, `/users/${a}`)).status).toBe(404);
  });

  it("unblocking restores visibility", async () => {
    await post(a, "/blocks", { user_id: b });
    await del(a, `/blocks/${b}`);
    expect((await get(a, `/users/${b}`)).status).toBe(200);
  });
});
