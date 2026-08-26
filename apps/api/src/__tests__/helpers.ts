import { createApp } from "../app";
import { sql } from "../db";

export const app = createApp();

/** Calls the real app as `userId`, through the dev account switcher. */
export async function call(
  userId: string | null,
  method: string,
  path: string,
  body?: unknown,
) {
  const res = await app.request(path, {
    method,
    headers: {
      "content-type": "application/json",
      ...(userId ? { "x-dev-user-id": userId } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

export const get = (u: string | null, p: string) => call(u, "GET", p);
export const post = (u: string | null, p: string, b?: unknown) => call(u, "POST", p, b);
export const put = (u: string | null, p: string, b?: unknown) => call(u, "PUT", p, b);
export const patch = (u: string | null, p: string, b?: unknown) => call(u, "PATCH", p, b);
export const del = (u: string | null, p: string) => call(u, "DELETE", p);

import { randomUUID } from "node:crypto";

export async function makeUser(
  opts: { role?: "member" | "admin"; dob?: string } = {},
): Promise<string> {
  const [u] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob, role)
    VALUES (${`itest-${randomUUID()}`}, ${"Test User"},
            ${opts.dob ?? "1995-01-01"}, ${opts.role ?? "member"})
    RETURNING id`;
  await sql`INSERT INTO wibez_scores (user_id) VALUES (${u!.id})`;
  return u!.id as string;
}

/** Deletes everything a test created, in dependency order. */
export async function cleanupUsers(ids: string[]) {
  if (ids.length === 0) return;
  await sql`DELETE FROM bookings WHERE booked_by = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM quotes WHERE admin_id = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM request_votes WHERE user_id = ANY(${ids}::uuid[])`;
  // attendance has no cascade on purpose — those rows outlive the user. Tests
  // still have to clear their own before the requests they point at.
  await sql`DELETE FROM attendance WHERE user_id = ANY(${ids}::uuid[])
            OR request_id IN (SELECT id FROM activity_requests
                              WHERE created_by = ANY(${ids}::uuid[]))`;
  await sql`DELETE FROM bookings WHERE request_id IN
            (SELECT id FROM activity_requests WHERE created_by = ANY(${ids}::uuid[]))`;
  await sql`DELETE FROM quotes WHERE request_id IN
            (SELECT id FROM activity_requests WHERE created_by = ANY(${ids}::uuid[]))`;
  await sql`DELETE FROM activity_requests WHERE created_by = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM group_invites WHERE created_by = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM threads WHERE group_id IN
            (SELECT id FROM groups WHERE created_by = ANY(${ids}::uuid[]))`;
  await sql`DELETE FROM group_members WHERE group_id IN
            (SELECT id FROM groups WHERE created_by = ANY(${ids}::uuid[]))`;
  await sql`DELETE FROM group_members WHERE user_id = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM reports WHERE reporter_id = ANY(${ids}::uuid[])
            OR reported_user_id = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM groups WHERE created_by = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM wibez_scores WHERE user_id = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${ids}::uuid[])`;
}

export const daysFromNow = (d: number) =>
  new Date(Date.now() + d * 86_400_000).toISOString();
