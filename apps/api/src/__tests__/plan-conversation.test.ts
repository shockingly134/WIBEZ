/**
 * The private organiser and admin conversation (docs/PLAN-LIFECYCLE.md, "Venue
 * details and admin questions"): the admin opens it, only the organiser and the
 * admin read it, entries are append-only, and the booking note is never
 * overwritten after Review.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { purgeAccountPrivateData } from "../services/account-privacy";
import { cleanupUsers, daysFromNow, get, makeUser, post, put } from "./helpers";

let owner: string, m2: string, m3: string, admin: string, groupId: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser(); m2 = await makeUser(); m3 = await makeUser(); admin = await makeUser({ role: "admin" });
  const g = await post(owner, "/groups", { name: "Plan conversation" });
  groupId = g.body.data.id;
  for (const u of [m2, m3]) await post(u, `/invites/${g.body.data.invite.token}/accept`);
  await sql`UPDATE group_members SET role='admin' WHERE group_id=${groupId} AND user_id=${m3}`;
});

afterAll(async () => {
  await sql`DELETE FROM plan_organiser_transfers WHERE request_id IN (SELECT id FROM activity_requests WHERE group_id=${groupId})`;
  await cleanupUsers([owner, m2, m3, admin, ...created]);
  await sql.end();
});

/** m2 organises, so the group owner and a group admin are both "other members". */
async function plan(opts: { decide?: boolean; note?: string } = {}) {
  const r = await post(m2, `/groups/${groupId}/requests`, {
    activity_type: "badminton", title: "Talk plan", headcount_requested: 4, venue_preference: "Talk Court",
    preferred_windows: [{ start: daysFromNow(6), end: daysFromNow(6.1), preference: 0 }],
  });
  const id = r.body.data.id as string;
  await put(m2, `/requests/${id}/vote`, { vote: "in" });
  if (opts.decide !== false) {
    expect((await post(m2, `/requests/${id}/decide`, { window_index: 0, headcount: 4, note: opts.note })).status).toBe(200);
  }
  return id;
}
const read = (user: string, id: string) => get(user, `/requests/${id}/conversation`);
const say = (user: string, id: string, body: string) => post(user, `/requests/${id}/conversation/messages`, { body });
const adminSay = (id: string, body: string) => post(admin, `/admin/requests/${id}/conversation/messages`, { body });

describe("opening and closing", () => {
  it("lets the organiser reply only while the admin has the conversation open", async () => {
    const id = await plan();
    expect((await say(m2, id, "Hello?")).body.error.code).toBe("conversation_not_open");
    await expect(sql`INSERT INTO plan_messages(request_id,author_id,author_role,kind,body)
      VALUES(${id},${m2},'organiser','message','direct')`).rejects.toMatchObject({ code: "P0043" });

    expect((await adminSay(id, "Which court?")).status).toBe(201);
    expect((await say(m2, id, "Court 3, please")).status).toBe(201);
    const open = (await read(m2, id)).body.data;
    expect(open.conversation.status).toBe("open");
    expect(open.can_message).toBe(true);
    expect(open.messages.map((m: { body: string }) => m.body)).toEqual(["Which court?", "Court 3, please"]);
    expect(open.messages[0].created_at).toEqual(expect.any(String));

    expect((await post(admin, `/admin/requests/${id}/conversation/close`, {})).body.data.status).toBe("closed");
    expect((await post(admin, `/admin/requests/${id}/conversation/close`, {})).status).toBe(200);
    expect((await say(m2, id, "One more")).body.error.code).toBe("conversation_not_open");
    expect((await post(admin, `/admin/requests/${id}/conversation/open`, {})).body.data.status).toBe("open");
    expect((await say(m2, id, "Thanks")).status).toBe(201);
    expect((await say(m2, id, "   ")).body.error.code).toBe("invalid_message");
  });

  it("is not for a plan the group is still deciding", async () => {
    const id = await plan({ decide: false });
    expect((await adminSay(id, "Hi")).body.error.code).toBe("conversation_stage");
    expect((await post(admin, `/admin/requests/${id}/conversation/open`, {})).body.error.code).toBe("conversation_stage");
    expect((await post(m2, `/admin/requests/${id}/conversation/messages`, { body: "Hi" })).status).toBe(403);
  });
});

describe("privacy", () => {
  it("is read by the organiser and the platform admin only", async () => {
    const id = await plan();
    await adminSay(id, "Private question");
    for (const other of [owner, m3]) {
      expect((await read(other, id)).body.error.code).toBe("plan_organiser_required");
      expect((await say(other, id, "Peeking")).body.error.code).toBe("plan_organiser_required");
    }
    expect((await read(null as unknown as string, id)).status).toBe(401);
    expect((await read(admin, id)).status).toBe(200);
    expect((await read(m2, id)).status).toBe(200);
  });

  it("moves to the new organiser on handover, and the old one loses it", async () => {
    const id = await plan();
    await adminSay(id, "Before handover");
    await say(m2, id, "From the first organiser");
    expect((await post(m2, `/requests/${id}/organiser`, { user_id: m3 })).status).toBe(200);
    const now = await read(m3, id);
    expect(now.body.data.messages.map((m: { body: string }) => m.body)).toEqual(["Before handover", "From the first organiser"]);
    expect((await say(m3, id, "Taking over")).status).toBe(201);
    expect((await read(m2, id)).body.error.code).toBe("plan_organiser_required");
    expect((await say(m2, id, "Still me?")).body.error.code).toBe("plan_organiser_required");
  });

  it("notifies only the organiser, without the message text", async () => {
    const id = await plan();
    await adminSay(id, "SECRET-ADMIN-TEXT about your booking");
    const rows = await sql`SELECT user_id, title, body, group_id, url FROM notifications WHERE request_id=${id}`;
    expect(rows.map((r) => r.user_id)).toEqual([m2]);
    expect(rows[0]!.group_id).toBeNull();
    expect(rows[0]!.url).toBe(`/requests/${id}`);
    expect(`${rows[0]!.title} ${rows[0]!.body}`).not.toContain("SECRET-ADMIN-TEXT");
  });

  it("refuses the organiser in an archived group", async () => {
    const solo = await makeUser(); created.push(solo);
    const g = await post(solo, "/groups", { name: "Archived talk" });
    const r = await post(solo, `/groups/${g.body.data.id}/requests`, {
      activity_type: "badminton", title: "Old plan", headcount_requested: 2, venue_preference: "Talk Court",
      preferred_windows: [{ start: daysFromNow(6), end: daysFromNow(6.1), preference: 0 }],
    });
    const id = r.body.data.id as string;
    await put(solo, `/requests/${id}/vote`, { vote: "in" });
    await post(solo, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
    await adminSay(id, "Hello");
    await sql`UPDATE groups SET archived_at=now() WHERE id=${g.body.data.id}`;
    expect((await say(solo, id, "Reply")).body.error.code).toBe("group_archived");
  });
});

describe("append-only", () => {
  it("refuses an edit, allows a redaction, and account deletion redacts the author's words", async () => {
    const author = await makeUser(); created.push(author);
    const g = await post(author, "/groups", { name: "Redaction" });
    const r = await post(author, `/groups/${g.body.data.id}/requests`, {
      activity_type: "badminton", title: "Redact plan", headcount_requested: 2, venue_preference: "Talk Court",
      preferred_windows: [{ start: daysFromNow(6), end: daysFromNow(6.1), preference: 0 }],
    });
    const id = r.body.data.id as string;
    await put(author, `/requests/${id}/vote`, { vote: "in" });
    await post(author, `/requests/${id}/decide`, { window_index: 0, headcount: 2 });
    await adminSay(id, "Admin words stay");
    const mine = await say(author, id, "My private words");
    expect((await post(author, `/requests/${id}/change-suggestions`, { idempotency_key: randomUUID(), note: "Private request note" })).status).toBe(201);

    await expect(sql`UPDATE plan_messages SET body='rewritten' WHERE id=${mine.body.data.id}`).rejects.toMatchObject({ code: "P0045" });
    await expect(sql`UPDATE plan_change_suggestions SET note='rewritten' WHERE request_id=${id}`).rejects.toMatchObject({ code: "P0044" });

    const exported = (await get(author, "/me/export")).body.data;
    expect(exported.plan_messages.map((m: { body: string }) => m.body)).toContain("My private words");
    expect(exported.plan_change_suggestions.map((s: { note: string }) => s.note)).toEqual(["Private request note"]);

    await sql.begin((tx) => purgeAccountPrivateData(tx, author));
    const rows = await sql`SELECT body, redacted_at, author_role FROM plan_messages WHERE request_id=${id} ORDER BY created_at`;
    expect(rows.filter((m) => m.author_role === "organiser").every((m) => m.body === "" && m.redacted_at)).toBe(true);
    expect(rows.find((m) => m.author_role === "admin")!.body).toBe("Admin words stay");
    const [suggestion] = await sql`SELECT note, status FROM plan_change_suggestions WHERE request_id=${id}`;
    expect(suggestion).toMatchObject({ note: "", status: "withdrawn" });
  });
});

describe("the booking note is never overwritten after Review", () => {
  const notes = async (id: string) => (await sql`SELECT notes FROM activity_requests WHERE id=${id}`)[0]!.notes;

  it("survives a direct write, an approved change request and the old revision path", async () => {
    const id = await plan({ note: "Original booking note" });
    await expect(sql`UPDATE activity_requests SET notes='rewritten' WHERE id=${id}`).rejects.toMatchObject({ code: "P0026" });
    await expect(sql`UPDATE activity_requests SET notes=NULL WHERE id=${id}`).rejects.toMatchObject({ code: "P0026" });

    const sent = await post(m2, `/requests/${id}/change-suggestions`, { idempotency_key: randomUUID(), headcount: 6, note: "Two more coming" });
    expect((await post(admin, `/admin/change-suggestions/${sent.body.data.id}/approve`, {})).status).toBe(200);
    expect(await notes(id)).toBe("Original booking note");

    const old = await post(m2, `/requests/${id}/quote-requests`, {
      idempotency_key: randomUUID(), revision: { chosen_window: { start: daysFromNow(9), end: daysFromNow(9.1) }, headcount: 4, note: "Replace it" },
    });
    expect(old.body.error.code).toBe("change_suggestion_required");
    expect(await notes(id)).toBe("Original booking note");

    // The later text is an added, timestamped entry that other members never see.
    const history = (await read(m2, id)).body.data.messages;
    expect(history.some((m: { body: string; kind: string }) => m.kind === "suggestion" && m.body.includes("Two more coming"))).toBe(true);
    expect((await read(owner, id)).status).toBe(403);
  });

  it("is added to, not replaced, when an older queued plan is confirmed", async () => {
    const id = await plan({ decide: false });
    await sql`UPDATE activity_requests SET notes='Written at creation' WHERE id=${id}`;
    await post(m2, `/requests/${id}/submit`);
    await sql`SELECT transition_request(${id}::uuid,'queued'::request_status,${m2}::uuid,NULL)
      WHERE (SELECT status FROM activity_requests WHERE id=${id}) = 'voting'`;
    const confirmed = await post(m2, `/requests/${id}/decide`, { window_index: 0, headcount: 4, note: "Added at confirmation" });
    expect(confirmed.status).toBe(200);
    expect(await notes(id)).toBe("Written at creation");
    const messages = (await read(m2, id)).body.data.messages;
    expect(messages.map((m: { body: string }) => m.body).join(" ")).toContain("Added at confirmation");
  });
});
