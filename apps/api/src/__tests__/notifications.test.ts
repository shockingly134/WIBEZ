import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_NOTIFICATION_SETTINGS } from "@wibez/core";
import { sql } from "../db";
import { enqueueNotification } from "../services/notification-delivery";
import { enqueueJob, registerJobHandler, runJobs } from "../services/jobs";
import { enqueueChatNotifications, schedulePlanReminders } from "../services/notification-reminders";
import { transitionRequest } from "../services/request-queue";
import { cleanupUsers, del, get, makeUser, post, put } from "./helpers";

let a: string, b: string;
const prefix = `notification-itest:${randomUUID()}`;
const kind = `test.${randomUUID()}`;
beforeAll(async () => { a = await makeUser(); b = await makeUser(); });
afterAll(async () => {
  await sql`DELETE FROM durable_jobs WHERE idempotency_key LIKE ${`${prefix}%`} OR kind=${kind} OR payload->>'notificationId' IN(SELECT id::text FROM notifications WHERE user_id=ANY(${[a, b]}::uuid[]))`;
  await cleanupUsers([a, b]); await sql.end();
});
describe("private inbox and push ownership", () => {
  it("requires authentication", async () => { expect((await get(null, "/me/notifications")).status).toBe(401); });
  it("isolates inbox, preferences, reads and push devices by actor", async () => {
    const id = await enqueueNotification({ userId: a, category: "expense", title: "Private update", body: "Only account A", dedupeKey: `${prefix}:private` });
    expect((await get(b, "/me/notifications")).body.data.items).toEqual([]);
    expect((await post(b, `/me/notifications/${id}/read`)).body.data.updated).toBe(0);
    expect((await get(a, "/me/notifications")).body.data.unread_count).toBe(1);
    const installation = randomUUID();
    expect((await post(a, "/me/notifications/devices", { installation_id: installation, token: `ExpoPushToken[${randomUUID()}]`, platform: "ios" })).status).toBe(200);
    const response = await get(a, "/me/notifications/settings");
    expect(JSON.stringify(response.body)).not.toContain("ExpoPushToken");
    await del(b, `/me/notifications/devices/${installation}`);
    expect((await get(a, "/me/notifications/settings")).body.data.devices).toHaveLength(1);
  });
  it("validates settings and persists only the actor's choices", async () => {
    expect((await put(a, "/me/notifications/settings", { ...DEFAULT_NOTIFICATION_SETTINGS, quiet_start: "25:00" })).status).toBe(400);
    expect((await put(a, "/me/notifications/settings", { ...DEFAULT_NOTIFICATION_SETTINGS, proactive_enabled: true, proactive_daily_cap: 1 })).status).toBe(200);
    expect((await get(b, "/me/notifications/settings")).body.data.settings.proactive_enabled).toBe(false);
  });
  it("caps concurrent proactive alerts and never counts a dedupe replay twice", async () => {
    const input = { userId: a, category: "assistant" as const, title: "Suggestion", body: "Try a walk", proactive: true, dedupeKey: `${prefix}:proactive` };
    const [first, second] = await Promise.all([enqueueNotification(input), enqueueNotification({ ...input, dedupeKey: `${prefix}:other` })]);
    expect([first, second].filter(Boolean)).toHaveLength(1);
    const existing = first ? input : { ...input, dedupeKey: `${prefix}:other` };
    expect(await enqueueNotification(existing)).toBe(first ?? second);
  });
  it("rechecks group membership and blocking before exposing old notifications", async () => {
    const group = (await post(a, "/groups", { name: "Notification permissions" })).body.data;
    await post(b, `/invites/${group.invite.token}/accept`);
    const id = await enqueueNotification({ userId: b, category: "plan", title: "Group update", body: "Private to members", groupId: group.id, dedupeKey: `${prefix}:group` });
    expect((await get(b, "/me/notifications")).body.data.items.some((item: { id: string }) => item.id === id)).toBe(true);
    await sql`UPDATE group_members SET left_at=now() WHERE group_id=${group.id} AND user_id=${b}`;
    expect((await get(b, "/me/notifications")).body.data.items.some((item: { id: string }) => item.id === id)).toBe(false);
    expect(await enqueueNotification({ userId: b, category: "plan", title: "Another update", body: "Unavailable", groupId: group.id, dedupeKey: `${prefix}:left` })).toBeNull();
    await sql`UPDATE group_members SET left_at=NULL WHERE group_id=${group.id} AND user_id=${b}`;
    const message = (await post(b, `/groups/${group.id}/messages`, { body: "Private message" })).body.data;
    await enqueueChatNotifications(message.id);
    const [notification] = await sql`SELECT id FROM notifications WHERE user_id=${a} AND dedupe_key=${`chat:${message.id}`}`;
    expect(notification).toBeTruthy();
    await sql`INSERT INTO blocks(blocker_id,blocked_id) VALUES(${a},${b}) ON CONFLICT DO NOTHING`;
    expect((await get(a, "/me/notifications")).body.data.items.some((item: { id: string }) => item.id === notification!.id)).toBe(false);
    await sql`DELETE FROM blocks WHERE blocker_id=${a} AND blocked_id=${b}`;
    await sql`DELETE FROM dev_messages WHERE id=${message.id}`;
  });
});
describe("durable jobs", () => {
  it("deduplicates enqueue and claims one job across concurrent workers", async () => {
    let count = 0; registerJobHandler(kind, async () => { count++; await new Promise(resolve => setTimeout(resolve, 10)); });
    const jobs = await Promise.all([enqueueJob(kind, {}, { key: `${prefix}:claim` }), enqueueJob(kind, {}, { key: `${prefix}:claim` })]);
    expect(jobs[0]!.id).toBe(jobs[1]!.id);
    await Promise.all([runJobs(1, [kind]), runJobs(1, [kind])]);
    expect(count).toBe(1);
    expect((await sql`SELECT status FROM durable_jobs WHERE id=${jobs[0]!.id}`)[0]!.status).toBe("done");
  });
  it("retries failures with a backoff and moves exhausted jobs to dead letter", async () => {
    registerJobHandler(kind, async () => { throw new Error("private provider response"); });
    const job = await enqueueJob(kind, {}, { key: `${prefix}:dead`, maxAttempts: 1 });
    await runJobs(1, [kind]);
    const [row] = await sql`SELECT status,last_error FROM durable_jobs WHERE id=${job.id}`;
    expect(row!.status).toBe("dead"); expect(row!.last_error).not.toContain("private");
  });
});
describe("canonical plan reminders", () => {
  it("uses yes voters only, replaces a reschedule, and cancels terminal plans", async () => {
    const group = (await post(a, "/groups", { name: "Reminder test" })).body.data;
    await post(b, `/invites/${group.invite.token}/accept`);
    const start = new Date(Date.now() + 3 * 86400000).toISOString();
    const end = new Date(Date.now() + 3 * 86400000 + 3600000).toISOString();
    // Seed one canonical state without bypassing an UPDATE transition. The
    // status guard and transition function are exercised by cancellation.
    const [plan] = await sql`INSERT INTO activity_requests(group_id,created_by,activity_type,title,preferred_windows,headcount_requested,needs_booking,status)
      VALUES(${group.id},${a},'food','Dinner',${JSON.stringify([{ start, end }])},2,false,'self_serve') RETURNING id`;
    await sql`INSERT INTO request_votes(request_id,user_id,vote) VALUES(${plan!.id},${a},'in')`;
    await schedulePlanReminders(plan!.id);
    let reminders = await sql`SELECT id,user_id FROM notifications WHERE request_id=${plan!.id}`;
    expect(reminders).toHaveLength(2); expect(reminders.every(row => row.user_id === a)).toBe(true);
    const oldIds = reminders.map(row => row.id);
    await sql`UPDATE activity_requests SET preferred_windows=${JSON.stringify([{ start: new Date(Date.now() + 4 * 86400000).toISOString(), end: new Date(Date.now() + 4 * 86400000 + 3600000).toISOString() }])} WHERE id=${plan!.id}`;
    await schedulePlanReminders(plan!.id);
    // Rescheduling supersedes consent; reminders resume only after a fresh yes.
    expect(await sql`SELECT id FROM notifications WHERE request_id=${plan!.id}`).toHaveLength(0);
    await sql`INSERT INTO request_votes(request_id,user_id,vote) VALUES(${plan!.id},${a},'in')`;
    await schedulePlanReminders(plan!.id);
    reminders = await sql`SELECT id,user_id FROM notifications WHERE request_id=${plan!.id}`;
    expect(reminders).toHaveLength(2); expect(reminders.every(row => !oldIds.includes(row.id))).toBe(true);
    const jobs = await sql`SELECT status FROM durable_jobs WHERE payload->>'notificationId'=ANY(${oldIds})`;
    expect(jobs.every(job => job.status === "cancelled")).toBe(true);
    await transitionRequest(plan!.id, "cancelled", { actorId: a });
    await schedulePlanReminders(plan!.id);
    expect(await sql`SELECT id FROM notifications WHERE request_id=${plan!.id}`).toHaveLength(0);
    await sql`DELETE FROM durable_jobs WHERE payload->>'notificationId'=ANY(${[...oldIds, ...reminders.map(row => row.id)]})`;
  });
});
