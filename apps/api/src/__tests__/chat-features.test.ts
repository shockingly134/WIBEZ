import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { EDIT_WINDOW_MINUTES } from "@wibez/core";
import { sql } from "../db";
import { call, cleanupUsers, del, get, makeUser, post, put } from "./helpers";

const patch = (u: string | null, p: string, b?: unknown) => call(u, "PATCH", p, b);

let a: string, b: string, outsider: string, groupId: string, otherGroup: string;
const created: string[] = [];

beforeAll(async () => {
  a = await makeUser(); b = await makeUser(); outsider = await makeUser();
  created.push(a, b, outsider);
  const g = await post(a, "/groups", { name: "Chat Features" });
  groupId = g.body.data.id;
  await post(b, `/invites/${g.body.data.invite.token}/accept`);
  const g2 = await post(outsider, "/groups", { name: "Somewhere Else" });
  otherGroup = g2.body.data.id;
});

beforeEach(async () => {
  await sql`DELETE FROM dev_typing`;
  await sql`DELETE FROM dev_messages WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id IN (${groupId}::uuid, ${otherGroup}::uuid))`;
});

afterAll(async () => {
  await sql`DELETE FROM dev_typing`;
  await sql`DELETE FROM dev_messages WHERE thread_id IN
            (SELECT id FROM threads WHERE group_id IN (${groupId}::uuid, ${otherGroup}::uuid))`;
  await cleanupUsers(created);
  await sql.end();
});

const say = async (who: string, body: string, opts = {}) =>
  (await post(who, `/groups/${groupId}/messages`, { body, ...opts })).body.data;

describe("replies", () => {
  it("carries a flattened preview, so the screen needs no lookup", async () => {
    const first = await say(a, "anyone free saturday?");
    const reply = await say(b, "im down", { reply_to: first.id });
    expect(reply.reply_to.id).toBe(first.id);
    expect(reply.reply_to.body).toBe("anyone free saturday?");
    expect(reply.reply_to.author_name).toBeTruthy();
  });

  it("refuses a reply to a message in another chat", async () => {
    // Otherwise an id from a group you are not in could be quoted into one you are.
    const elsewhere = await post(outsider, `/groups/${otherGroup}/messages`, { body: "secret" });
    const r = await post(a, `/groups/${groupId}/messages`, {
      body: "quoting", reply_to: elsewhere.body.data.id,
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("reply_not_in_thread");
  });

  it("shows a deleted parent as deleted rather than blank", async () => {
    const first = await say(a, "gone soon");
    await say(b, "answering", { reply_to: first.id });
    await del(a, `/messages/${first.id}`);

    const thread = (await get(b, `/groups/${groupId}/messages`)).body.data;
    const reply = thread.find((m: any) => m.reply_to);
    expect(reply.reply_to.deleted).toBe(true);
    expect(reply.reply_to.body).toBe("");
  });
});

describe("editing", () => {
  it("changes the body and marks it edited", async () => {
    const m = await say(a, "badmintn");
    const edited = await patch(a, `/messages/${m.id}`, { body: "badminton" });
    expect(edited.body.data.body).toBe("badminton");
    expect(edited.body.data.edited_at).not.toBeNull();
  });

  it("is only the author's to do", async () => {
    const m = await say(a, "mine");
    const r = await patch(b, `/messages/${m.id}`, { body: "not yours" });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("not_the_author");
  });

  it("closes after the window", async () => {
    // Long enough to fix a typo, short enough that nobody rewrites what a group
    // has already replied to.
    const m = await say(a, "old message");
    await sql`UPDATE dev_messages
              SET created_at = now() - ${`${EDIT_WINDOW_MINUTES + 1} minutes`}::interval
              WHERE id = ${m.id}`;
    const r = await patch(a, `/messages/${m.id}`, { body: "sneaky rewrite" });
    expect(r.body.error.code).toBe("edit_window_closed");
  });

  it("refuses a blank edit", async () => {
    const m = await say(a, "something");
    expect((await patch(a, `/messages/${m.id}`, { body: "   " })).status).toBe(400);
  });
});

describe("deleting", () => {
  it("leaves a tombstone rather than a hole", async () => {
    const m = await say(a, "regrettable");
    const gone = await del(a, `/messages/${m.id}`);
    expect(gone.body.data.deleted).toBe(true);
    expect(gone.body.data.body).toBe("");

    const thread = (await get(b, `/groups/${groupId}/messages`)).body.data;
    expect(thread.map((x: any) => x.id)).toContain(m.id);
  });

  it("never leaks the body once deleted", async () => {
    const m = await say(a, "delete me please");
    await del(a, `/messages/${m.id}`);
    const thread = (await get(b, `/groups/${groupId}/messages`)).body.data;
    expect(JSON.stringify(thread)).not.toContain("delete me please");
  });

  it("lets the group owner take down someone else's message", async () => {
    const m = await say(b, "off topic");
    expect((await del(a, `/messages/${m.id}`)).status).toBe(200);
  });

  it("stops a plain member deleting someone else's", async () => {
    const m = await say(a, "not yours to remove");
    expect((await del(b, `/messages/${m.id}`)).status).toBe(403);
  });

  it("unpins whatever it removes", async () => {
    const m = await say(a, "pinned then deleted");
    await put(a, `/messages/${m.id}/pin`, { pinned: true });
    await del(a, `/messages/${m.id}`);
    expect((await get(a, `/groups/${groupId}/pinned`)).body.data).toHaveLength(0);
  });
});

describe("pinning", () => {
  it("puts a message on the group's notice board", async () => {
    const m = await say(a, "court 3, 7pm, bring water");
    await put(a, `/messages/${m.id}/pin`, { pinned: true });
    const pins = (await get(b, `/groups/${groupId}/pinned`)).body.data;
    expect(pins).toHaveLength(1);
    expect(pins[0].body).toContain("court 3");
  });

  it("unpins", async () => {
    const m = await say(a, "temporary");
    await put(a, `/messages/${m.id}/pin`, { pinned: true });
    await put(b, `/messages/${m.id}/pin`, { pinned: false });
    expect((await get(a, `/groups/${groupId}/pinned`)).body.data).toHaveLength(0);
  });

  it("is not open to someone outside the group", async () => {
    const m = await say(a, "ours");
    expect((await put(outsider, `/messages/${m.id}/pin`, { pinned: true })).status).toBe(403);
  });

  it("shows the newest pin first", async () => {
    const first = await say(a, "older notice");
    const second = await say(a, "newer notice");
    await put(a, `/messages/${first.id}/pin`, { pinned: true });
    await put(a, `/messages/${second.id}/pin`, { pinned: true });
    expect((await get(a, `/groups/${groupId}/pinned`)).body.data[0].body).toBe("newer notice");
  });
});

describe("mentions", () => {
  it("records who was named", async () => {
    const [name] = await sql`SELECT display_name FROM users WHERE id = ${b}`;
    const m = await say(a, `@${name!.display_name} you coming?`);
    expect(m.mentions).toContain(b);
  });

  it("does not record someone merely talked about", async () => {
    const [name] = await sql`SELECT display_name FROM users WHERE id = ${b}`;
    const m = await say(a, `${name!.display_name} said he might come`);
    expect(m.mentions).toHaveLength(0);
  });

  it("ignores a name that is not in the group", async () => {
    const m = await say(a, "@Nobody At All are you in?");
    expect(m.mentions).toHaveLength(0);
  });
});

describe("typing", () => {
  it("shows who is typing, excluding the reader", async () => {
    await put(a, `/groups/${groupId}/typing`, { typing: true });
    expect((await get(b, `/groups/${groupId}/typing`)).body.data.map((x: any) => x.user_id))
      .toEqual([a]);
    expect((await get(a, `/groups/${groupId}/typing`)).body.data).toHaveLength(0);
  });

  it("expires on its own, so a crashed client is not typing forever", async () => {
    await put(a, `/groups/${groupId}/typing`, { typing: true });
    await sql`UPDATE dev_typing SET started_at = now() - interval '1 minute'`;
    expect((await get(b, `/groups/${groupId}/typing`)).body.data).toHaveLength(0);
  });

  it("clears when the message is sent", async () => {
    await put(a, `/groups/${groupId}/typing`, { typing: true });
    await say(a, "there we go");
    expect((await get(b, `/groups/${groupId}/typing`)).body.data).toHaveLength(0);
  });

  it("clears on request", async () => {
    await put(a, `/groups/${groupId}/typing`, { typing: true });
    await put(a, `/groups/${groupId}/typing`, { typing: false });
    expect((await get(b, `/groups/${groupId}/typing`)).body.data).toHaveLength(0);
  });

  it("is not readable from outside the group", async () => {
    expect((await get(outsider, `/groups/${groupId}/typing`)).status).toBe(403);
  });
});
