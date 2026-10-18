import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, patch, post, put } from "./helpers";
let owner: string, friend: string, outsider: string, admin: string;
const users: string[] = [];
beforeAll(async () => { owner = await makeUser(); friend = await makeUser(); outsider = await makeUser(); admin = await makeUser({ role: "admin" }); users.push(owner, friend, outsider, admin); });
afterAll(async () => { await cleanupUsers(users); await sql.end(); });
async function group() { const g = (await post(owner, "/groups", { name: "Regression group" })).body.data; await post(friend, `/invites/${g.invite.token}/accept`); return g; }
describe("groups and chat regression contracts", () => {
 it("serializes repeated joins and burns exactly one invite use", async () => {
  const g = (await post(owner, "/groups", { name: "Concurrent invite" })).body.data;
  const results = await Promise.all(Array.from({ length: 10 }, () => post(friend, `/invites/${g.invite.token}/accept`)));
  expect(results.every(r => r.status === 201)).toBe(true);
  const [invite] = await sql`SELECT use_count FROM group_invites WHERE token = ${g.invite.token}`; expect(invite!.use_count).toBe(1);
 });
 it("transfers ownership atomically and prevents member self promotion", async () => {
  const g = await group();
  expect((await patch(friend, `/groups/${g.id}/members/${friend}`, { role: "admin" })).status).toBe(403);
  expect((await post(owner, `/groups/${g.id}/transfer`, { user_id: friend })).status).toBe(200);
  expect((await post(owner, `/groups/${g.id}/transfer`, { user_id: owner })).status).toBe(400);
  const rows = await sql`SELECT user_id FROM group_members WHERE group_id = ${g.id} AND role = 'owner' AND left_at IS NULL`;
  expect(rows.map(r => r.user_id)).toEqual([friend]);
 });
 it("blocks platform admin impersonation and removed member access", async () => {
  const g = await group();
  expect((await post(admin, `/groups/${g.id}/messages`, { body: "Impersonated" })).status).toBe(403);
  expect((await patch(admin, `/groups/${g.id}`, { name: "Hijack" })).status).toBe(403);
  expect((await del(owner, `/groups/${g.id}/members/${friend}`)).status).toBe(200);
  expect((await get(friend, `/groups/${g.id}/messages`)).status).toBe(403);
 });
 it("deduplicates concurrent send retries and rejects nonce payload reuse", async () => {
  const g = await group(); const nonce = randomUUID();
  const replies = await Promise.all(Array.from({ length: 8 }, () => post(owner, `/groups/${g.id}/messages`, { body: "One intent", client_nonce: nonce })));
  expect(replies.every(r => r.status === 201)).toBe(true); expect(new Set(replies.map(r => r.body.data.id)).size).toBe(1);
  expect((await post(owner, `/groups/${g.id}/messages`, { body: "Different intent", client_nonce: nonce })).status).toBe(409);
 });
 it("hides deleted body from previews and removes attachment/meta on reads", async () => {
  const g = await group(); const m = (await post(owner, `/groups/${g.id}/messages`, { body: "Private deleted text", attachment_url: "https://example.com/image.png" })).body.data;
  await del(owner, `/messages/${m.id}`);
  const messages = (await get(friend, `/groups/${g.id}/messages`)).body.data;
  expect(messages[0].body).toBe(""); expect(messages[0].attachment_url).toBeNull(); expect(messages[0].meta).toEqual({});
  const summary = (await get(friend, "/groups")).body.data.find((x: any) => x.id === g.id); expect(summary.last_message).toBeNull(); expect(summary.unread_count).toBe(0);
 });
 it("paginates timestamp ties without omissions and rejects foreign cursors", async () => {
  const g = await group(); const thread = (await sql`SELECT id FROM threads WHERE group_id = ${g.id}`)[0]!;
  await sql`INSERT INTO dev_messages (thread_id, author_id, body, created_at) SELECT ${thread.id}, ${owner}, 'same time', '2026-01-01'::timestamptz FROM generate_series(1, 5)`;
  const recent = (await get(owner, `/groups/${g.id}/messages?limit=2`)).body.data;
  const older = (await get(owner, `/groups/${g.id}/messages?limit=3&before=${recent[0].id}`)).body.data;
  expect(new Set([...older, ...recent].map(m => m.id)).size).toBe(5);
  const other = await group(); expect((await get(owner, `/groups/${other.id}/messages?before=${recent[0].id}`)).status).toBe(400);
 });
 it("hides blocked content across history, previews, pins and direct actions", async () => {
  const g = await group(); const m = (await post(friend, `/groups/${g.id}/messages`, { body: "Blocked secret" })).body.data;
  await put(friend, `/messages/${m.id}/pin`, { pinned: true }); await post(owner, "/blocks", { user_id: friend });
  expect((await get(owner, `/groups/${g.id}/messages`)).body.data).toHaveLength(0);
  expect((await get(owner, `/groups/${g.id}/pinned`)).body.data).toHaveLength(0);
  expect((await put(owner, `/messages/${m.id}/reaction`, { emoji: "🔥" })).status).toBe(403);
  expect((await post(friend, `/invites/${(await post(owner, "/groups", { name: "Blocked invite" })).body.data.invite.token}/accept`)).status).toBe(403);
  await del(owner, `/blocks/${friend}`);
 });
 it("rechecks ownership after waiting for a concurrent transfer lock", async () => {
  const g = await group();
  let pending: ReturnType<typeof post> | undefined;
  await sql.begin(async tx => {
    await tx`SELECT id FROM groups WHERE id = ${g.id} FOR UPDATE`;
    pending = post(owner, `/groups/${g.id}/archive`);
    // The HTTP request reaches the locked group while transfer is in progress.
    await new Promise(resolve => setTimeout(resolve, 60));
    await tx`UPDATE group_members SET role = 'admin' WHERE group_id = ${g.id} AND user_id = ${owner}`;
    await tx`UPDATE group_members SET role = 'owner' WHERE group_id = ${g.id} AND user_id = ${friend}`;
  });
  expect((await pending!).status).toBe(403);
  const [row] = await sql`SELECT archived_at FROM groups WHERE id = ${g.id}`;
  expect(row!.archived_at).toBeNull();
 });
 it("archives content writes while retaining ownership handover and readable history", async () => {
  const g = await group(); const m = (await post(owner, `/groups/${g.id}/messages`, { body: "Retained history" })).body.data;
  await post(owner, `/groups/${g.id}/archive`);
  expect((await get(friend, `/groups/${g.id}/messages`)).status).toBe(200);
  expect((await post(owner, `/groups/${g.id}/messages`, { body: "New" })).status).toBe(403);
  expect((await patch(owner, `/messages/${m.id}`, { body: "Changed" })).status).toBe(403);
  expect((await put(friend, `/messages/${m.id}/reaction`, { emoji: "🔥" })).status).toBe(403);
  expect((await post(owner, `/groups/${g.id}/transfer`, { user_id: friend })).status).toBe(200);
  expect((await get(friend, "/groups?archived=true")).body.data.some((x: any) => x.id === g.id)).toBe(true);
 });
});
