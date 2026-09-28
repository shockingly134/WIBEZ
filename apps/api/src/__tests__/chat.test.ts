import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { dayLabel, groupMessages, type ChatMessage } from "@wibez/core";
import { sql } from "../db";
import { cleanupUsers, get, makeUser, post, put } from "./helpers";

let a: string, b: string, outsider: string, groupId: string;
const created: string[] = [];

beforeAll(async () => {
  a = await makeUser(); b = await makeUser(); outsider = await makeUser();
  created.push(a, b, outsider);
  const g = await post(a, "/groups", { name: "Chat Group" });
  groupId = g.body.data.id;
  await post(b, `/invites/${g.body.data.invite.token}/accept`);
});

beforeEach(async () => {
  await sql`DELETE FROM dev_messages WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id = ${groupId}::uuid)`;
});

afterAll(async () => {
  await sql`DELETE FROM dev_messages WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id = ${groupId}::uuid)`;
  await cleanupUsers(created);
  await sql.end();
});

describe("sending and reading messages", () => {
  it("returns the saved message with its author", async () => {
    const r = await post(a, `/groups/${groupId}/messages`, { body: "anyone free saturday?" });
    expect(r.status).toBe(201);
    expect(r.body.data.body).toBe("anyone free saturday?");
    expect(r.body.data.author_name).toBeTruthy();
    expect(r.body.data.kind).toBe("text");
  });

  it("returns history oldest first, the way a thread reads", async () => {
    await post(a, `/groups/${groupId}/messages`, { body: "first" });
    await post(b, `/groups/${groupId}/messages`, { body: "second" });
    const r = await get(a, `/groups/${groupId}/messages`);
    expect(r.body.data.map((m: ChatMessage) => m.body)).toEqual(["first", "second"]);
  });

  it("pages backwards from a message id", async () => {
    for (const body of ["one", "two", "three"]) {
      await post(a, `/groups/${groupId}/messages`, { body });
    }
    const all = (await get(a, `/groups/${groupId}/messages`)).body.data as ChatMessage[];
    const r = await get(a, `/groups/${groupId}/messages?before=${all[2]!.id}`);
    expect(r.body.data.map((m: ChatMessage) => m.body)).toEqual(["one", "two"]);
  });

  it("refuses a non-member, reading and writing", async () => {
    expect((await get(outsider, `/groups/${groupId}/messages`)).status).toBe(403);
    expect((await post(outsider, `/groups/${groupId}/messages`, { body: "hi" })).status)
      .toBe(403);
  });

  it("refuses an empty or whitespace-only message", async () => {
    expect((await post(a, `/groups/${groupId}/messages`, { body: "" })).status).toBe(400);
    expect((await post(a, `/groups/${groupId}/messages`, { body: "   " })).status).toBe(400);
  });

  it("refuses to post into an archived group", async () => {
    const g = await post(a, "/groups", { name: "Archived Chat" });
    await post(a, `/groups/${g.body.data.id}/archive`);
    const r = await post(a, `/groups/${g.body.data.id}/messages`, { body: "hello?" });
    expect(r.body.error.code).toBe("group_archived");
  });

  it("rejects a bad limit rather than failing on the query", async () => {
    expect((await get(a, `/groups/${groupId}/messages?limit=abc`)).status).toBe(400);
  });
});

/**
 * The grouping and day-label helpers are pure and shared, so the screen and any
 * future transport agree on how a thread reads.
 */
describe("message grouping", () => {
  const at = (mins: number, author = "u1", id = String(mins)): ChatMessage => ({
    id, thread_id: "t", author_id: author, author_name: "A",
    body: "x", kind: "text", meta: {}, reactions: [],
    reply_to: null, edited_at: null, deleted: false, pinned_at: null,
    attachment_url: null, mentions: [],
    created_at: new Date(Date.UTC(2026, 7, 20, 10, mins)).toISOString(),
  });

  it("starts a burst on the first message", () => {
    const [first] = groupMessages([at(0)]);
    expect(first!.firstOfBurst).toBe(true);
    expect(first!.lastOfBurst).toBe(true);
  });

  it("keeps consecutive messages from one author in one burst", () => {
    const rows = groupMessages([at(0, "u1", "1"), at(1, "u1", "2"), at(2, "u1", "3")]);
    expect(rows.map((r) => r.firstOfBurst)).toEqual([true, false, false]);
    expect(rows.map((r) => r.lastOfBurst)).toEqual([false, false, true]);
  });

  it("breaks the burst when the author changes", () => {
    const rows = groupMessages([at(0, "u1", "1"), at(1, "u2", "2")]);
    expect(rows[1]!.firstOfBurst).toBe(true);
  });

  it("breaks the burst after a gap", () => {
    const rows = groupMessages([at(0, "u1", "1"), at(30, "u1", "2")]);
    expect(rows[1]!.firstOfBurst).toBe(true);
  });

  it("never groups a system note into a burst", () => {
    const rows = groupMessages([
      at(0, "u1", "1"),
      { ...at(1, "u1", "2"), kind: "system" },
      at(2, "u1", "3"),
    ]);
    expect(rows[1]!.firstOfBurst).toBe(true);
    expect(rows[1]!.lastOfBurst).toBe(true);
    expect(rows[2]!.firstOfBurst).toBe(true);
  });

  it("marks a day break between calendar days", () => {
    const day1 = at(0, "u1", "1");
    const day2: ChatMessage = {
      ...at(0, "u1", "2"),
      created_at: new Date(Date.UTC(2026, 7, 21, 10, 0)).toISOString(),
    };
    const rows = groupMessages([day1, day2]);
    expect(rows[0]!.dayBreak).toBe(true);
    expect(rows[1]!.dayBreak).toBe(true);
  });
});

describe("dayLabel", () => {
  const now = new Date("2026-08-20T12:00:00+08:00");

  it("says Today and Yesterday", () => {
    expect(dayLabel("2026-08-20T09:00:00+08:00", now)).toBe("Today");
    expect(dayLabel("2026-08-19T09:00:00+08:00", now)).toBe("Yesterday");
  });

  it("names the weekday inside a week", () => {
    expect(dayLabel("2026-08-17T09:00:00+08:00", now)).toMatch(/day$/);
  });

  it("falls back to a date further out", () => {
    expect(dayLabel("2026-07-04T09:00:00+08:00", now)).toContain("Jul");
  });
});

describe("reactions", () => {
  async function aMessage() {
    const r = await post(a, `/groups/${groupId}/messages`, { body: "react to me" });
    return r.body.data.id as string;
  }

  it("tallies a reaction and marks whether it is yours", async () => {
    const id = await aMessage();
    const mine = await put(a, `/messages/${id}/reaction`, { emoji: "❤️" });
    expect(mine.body.data.reactions).toEqual([{ emoji: "❤️", count: 1, mine: true }]);

    const theirs = await put(b, `/messages/${id}/reaction`, { emoji: "❤️" });
    expect(theirs.body.data.reactions).toEqual([{ emoji: "❤️", count: 2, mine: true }]);

    // Read back as someone who has not reacted.
    const seen = await get(b, `/groups/${groupId}/messages`);
    const row = seen.body.data.find((m: any) => m.id === id);
    expect(row.reactions[0].count).toBe(2);
  });

  it("replaces rather than stacks when you pick a different emoji", async () => {
    const id = await aMessage();
    await put(a, `/messages/${id}/reaction`, { emoji: "❤️" });
    const r = await put(a, `/messages/${id}/reaction`, { emoji: "🔥" });
    expect(r.body.data.reactions).toEqual([{ emoji: "🔥", count: 1, mine: true }]);
  });

  it("clears when the emoji is null", async () => {
    const id = await aMessage();
    await put(a, `/messages/${id}/reaction`, { emoji: "❤️" });
    const r = await put(a, `/messages/${id}/reaction`, { emoji: null });
    expect(r.body.data.reactions).toEqual([]);
  });

  it("orders by count, so the popular one leads", async () => {
    const id = await aMessage();
    await put(a, `/messages/${id}/reaction`, { emoji: "🔥" });
    await put(b, `/messages/${id}/reaction`, { emoji: "🔥" });
    const third = await makeUser();
    created.push(third);
    await sql`INSERT INTO group_members (group_id, user_id, role)
              VALUES (${groupId}::uuid, ${third}, 'member')`;
    await put(third, `/messages/${id}/reaction`, { emoji: "❤️" });

    const r = await get(a, `/groups/${groupId}/messages`);
    const row = r.body.data.find((m: any) => m.id === id);
    expect(row.reactions.map((x: any) => x.emoji)).toEqual(["🔥", "❤️"]);
  });

  it("refuses an emoji outside the offered set", async () => {
    const id = await aMessage();
    const r = await put(a, `/messages/${id}/reaction`, { emoji: "🦆" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_reaction");
  });

  it("refuses a non-member", async () => {
    const id = await aMessage();
    expect((await put(outsider, `/messages/${id}/reaction`, { emoji: "❤️" })).status).toBe(403);
  });

  it("404s an unknown message", async () => {
    const r = await put(a, "/messages/00000000-0000-0000-0000-000000000000/reaction",
                        { emoji: "❤️" });
    expect(r.status).toBe(404);
  });
});
