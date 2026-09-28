import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, get, makeUser, post, put } from "./helpers";

/**
 * The home screen and the search box — the two places a member decides whether
 * there is anything worth opening.
 */
let a: string, b: string, outsider: string;
let g1: string, g2: string;
const created: string[] = [];

beforeAll(async () => {
  a = await makeUser(); b = await makeUser(); outsider = await makeUser();
  created.push(a, b, outsider);

  const one = await post(a, "/groups", { name: "Badminton Kakis", neighbourhood: "Tampines" });
  g1 = one.body.data.id;
  await post(b, `/invites/${one.body.data.invite.token}/accept`);

  const two = await post(a, "/groups", { name: "Sunday Brunch Club" });
  g2 = two.body.data.id;
});

beforeEach(async () => {
  await sql`DELETE FROM dev_messages WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id IN (${g1}::uuid, ${g2}::uuid))`;
  await sql`DELETE FROM thread_reads WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id IN (${g1}::uuid, ${g2}::uuid))`;
});

afterAll(async () => {
  await sql`DELETE FROM dev_messages WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id IN (${g1}::uuid, ${g2}::uuid))`;
  await sql`DELETE FROM posts WHERE author_id = ANY(${created}::uuid[])`;
  await cleanupUsers(created);
  await sql.end();
});

const listOf = async (u: string) => (await get(u, "/groups")).body.data;
const find = (rows: any[], id: string) => rows.find((r: any) => r.id === id);

describe("the groups list reads like a chat list", () => {
  it("carries the last message and who said it", async () => {
    await post(b, `/groups/${g1}/messages`, { body: "anyone free saturday?" });
    const row = find(await listOf(a), g1);
    expect(row.last_message.body).toBe("anyone free saturday?");
    expect(row.last_message.author_name).toBeTruthy();
    expect(row.last_message.mine).toBe(false);
  });

  it("marks your own message as yours, so the list can say 'You:'", async () => {
    await post(a, `/groups/${g1}/messages`, { body: "on it" });
    expect(find(await listOf(a), g1).last_message.mine).toBe(true);
  });

  it("counts what you have not read", async () => {
    for (const body of ["one", "two", "three"]) {
      await post(b, `/groups/${g1}/messages`, { body });
    }
    expect(find(await listOf(a), g1).unread_count).toBe(3);
  });

  it("never counts your own messages as unread", async () => {
    await post(a, `/groups/${g1}/messages`, { body: "mine" });
    expect(find(await listOf(a), g1).unread_count).toBe(0);
  });

  it("clears once the thread is marked read", async () => {
    await post(b, `/groups/${g1}/messages`, { body: "unread" });
    expect(find(await listOf(a), g1).unread_count).toBe(1);

    await put(a, `/groups/${g1}/read`, {});
    expect(find(await listOf(a), g1).unread_count).toBe(0);
  });

  it("counts again after reading, when something new arrives", async () => {
    await post(b, `/groups/${g1}/messages`, { body: "first" });
    await put(a, `/groups/${g1}/read`, {});
    await post(b, `/groups/${g1}/messages`, { body: "second" });
    expect(find(await listOf(a), g1).unread_count).toBe(1);
  });

  it("orders by the last thing that happened, not by when the group was made", async () => {
    // g2 was created after g1, so creation order would put it first.
    await post(b, `/groups/${g1}/messages`, { body: "bump" });
    const rows = await listOf(a);
    expect(rows[0].id).toBe(g1);
  });

  it("shows nothing rather than a stale message for a silent group", async () => {
    const row = find(await listOf(a), g2);
    expect(row.last_message).toBeNull();
    expect(row.unread_count).toBe(0);
  });

  it("refuses to mark a group you are not in", async () => {
    expect((await put(outsider, `/groups/${g1}/read`, {})).status).toBe(403);
  });
});

describe("search", () => {
  it("finds a group you are in by name", async () => {
    const r = await get(a, "/search?q=badminton");
    expect(r.body.data.groups.map((g: any) => g.id)).toContain(g1);
  });

  it("does not find a group you are not in", async () => {
    const r = await get(outsider, "/search?q=badminton");
    expect(r.body.data.groups).toHaveLength(0);
  });

  it("finds people you share a group with, and nobody else", async () => {
    const [name] = await sql`SELECT display_name FROM users WHERE id = ${b}`;
    const mine = await get(a, `/search?q=${encodeURIComponent(name!.display_name)}`);
    expect(mine.body.data.people.map((p: any) => p.id)).toContain(b);

    const theirs = await get(outsider, `/search?q=${encodeURIComponent(name!.display_name)}`);
    expect(theirs.body.data.people.map((p: any) => p.id)).not.toContain(b);
  });

  it("never returns you to yourself", async () => {
    const [me] = await sql`SELECT display_name FROM users WHERE id = ${a}`;
    const r = await get(a, `/search?q=${encodeURIComponent(me!.display_name)}`);
    expect(r.body.data.people.map((p: any) => p.id)).not.toContain(a);
  });

  it("finds a public post by its caption", async () => {
    const p = await post(a, "/posts", {
      kind: "recap", caption: "unmistakable caption about pickleball",
    });
    const r = await get(b, "/search?q=pickleball");
    expect(r.body.data.posts.map((x: any) => x.id)).toContain(p.body.data.id);
  });

  it("finds your own group's plans", async () => {
    const req = await post(a, `/groups/${g1}/requests`, {
      activity_type: "badminton", title: "Unmistakable plan title",
      preferred_windows: [{ start: daysFromNow(7), end: daysFromNow(7.1), preference: 0 }],
      headcount_requested: 2,
    });
    const r = await get(a, "/search?q=Unmistakable plan");
    expect(r.body.data.requests.map((x: any) => x.id)).toContain(req.body.data.id);
    await sql`DELETE FROM activity_requests WHERE id = ${req.body.data.id}`;
  });

  it("hides a blocked person and their posts", async () => {
    const p = await post(b, "/posts", { kind: "recap", caption: "blocked person's zebra post" });
    await post(a, "/blocks", { user_id: b });
    const r = await get(a, "/search?q=zebra");
    expect(r.body.data.posts.map((x: any) => x.id)).not.toContain(p.body.data.id);
    await sql`DELETE FROM blocks WHERE blocker_id = ${a}`;
  });

  it("refuses a one-character query rather than returning everything", async () => {
    const r = await get(a, "/search?q=b");
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("query_too_short");
  });

  it("treats a wildcard as a literal, not as a match-all", async () => {
    const r = await get(a, "/search?q=%25%25");
    expect(r.body.data.groups).toHaveLength(0);
  });
});
