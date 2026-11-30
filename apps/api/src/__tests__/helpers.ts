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
  // The splitter's rows, and the payments rows that were already being left
  // behind before it existed. Shares cascade from expenses, but a share row
  // pointing at somebody else's expense does not.
  await sql`DELETE FROM settlements WHERE from_user_id = ANY(${ids}::uuid[])
            OR to_user_id = ANY(${ids}::uuid[])`;
  // Expenses before shares, never the other way round: deleting a share on its
  // own leaves the rest of the expense unbalanced and the P0010 trigger rejects
  // it at COMMIT. Dropping the expense cascades every share with it.
  await sql`DELETE FROM expenses
            WHERE created_by = ANY(${ids}::uuid[])
               OR paid_by = ANY(${ids}::uuid[])
               OR group_id IN (SELECT id FROM groups WHERE created_by = ANY(${ids}::uuid[]))
               OR id IN (SELECT expense_id FROM expense_shares
                          WHERE user_id = ANY(${ids}::uuid[]))`;
  await sql`DELETE FROM payout_proxies WHERE user_id = ANY(${ids}::uuid[])`;
  // Refunds point at payments, so they go first.
  await sql`DELETE FROM refunds WHERE payment_id IN (SELECT id FROM payments WHERE user_id = ANY(${ids}::uuid[])
            OR request_id IN (SELECT id FROM activity_requests WHERE created_by = ANY(${ids}::uuid[])))`;
  await sql`DELETE FROM payments WHERE user_id = ANY(${ids}::uuid[])
            OR request_id IN (SELECT id FROM activity_requests
                              WHERE created_by = ANY(${ids}::uuid[]))`;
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

/**
 * The way a plan reaches Quote now: the organiser asks for a quote, then the
 * admin prices that request. AI drafting is off in tests (PLAN_SUGGESTIONS_ENABLED
 * unset), so the request goes straight to the admin. The plan must already be
 * confirmed (/decide) and have a venue. Returns the admin's quote response.
 */
export async function quotePlan(
  organiser: string, admin: string, id: string,
  body: { line_items: { label: string; qty: number; unit_cents: number }[]; ttl_hours?: number; deposit_per_head_cents?: number; chosen_window?: { start: string; end: string } },
) {
  const requested = await post(organiser, `/requests/${id}/quote-requests`, { idempotency_key: randomUUID() });
  if (requested.status !== 201 && requested.status !== 200) return requested;
  const window = body.chosen_window ?? requested.body.data.snapshot.chosen_window;
  return post(admin, `/admin/requests/${id}/quote`, { ...body, chosen_window: window, quote_request_id: requested.body.data.id });
}
