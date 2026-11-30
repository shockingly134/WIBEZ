import { sql } from "../db";
import { transitionRequest } from "./request-queue";

/**
 * The cron that keeps promises honest.
 *
 * A quote nobody answered has to release the seat rather than sit in the queue
 * looking live, and a request whose window has passed is not something anyone
 * can still book. Both run as the system actor — `transition_request()` only
 * accepts a NULL actor on system-scope moves, so this cannot be used to force
 * anything else.
 */

export async function expireStaleQuotes(now = new Date()) {
  /**
   * Only the newest quote per request counts. An older quote left at 'sent'
   * used to expire the request out from under a live newer one — the group
   * would watch a price they were still deciding on vanish.
   */
  const rows = await sql`SELECT id FROM activity_requests WHERE status = 'quoted'`;
  const expired: string[] = [];
  for (const row of rows) {
    const changed = await sql.begin(async (tx) => {
      const [request] = await tx`SELECT status FROM activity_requests WHERE id = ${row.id} FOR UPDATE`;
      if (request?.status !== "quoted") return false;
      const [quote] = await tx`SELECT * FROM quotes WHERE request_id = ${row.id}
        ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`;
      if (!quote || quote.status !== "sent" || new Date(quote.expires_at as string).getTime() > now.getTime()) return false;
      // A change request waiting on the admin must not let the quote lapse under the organiser.
      const [open] = await tx`SELECT 1 FROM plan_change_suggestions WHERE request_id = ${row.id} AND status = 'awaiting_admin'`;
      if (open) return false;
      await tx`SELECT transition_request(${row.id}::uuid, 'expired'::request_status, NULL, NULL)`;
      await tx`UPDATE quotes SET status = 'expired' WHERE id = ${quote.id}`;
      return true;
    });
    if (changed) expired.push(row.id as string);
  }
  return expired;
}

/**
 * A queued request whose earliest window has passed. Left alone it would keep
 * accruing staleness and float to the top of a queue nobody can act on.
 */
export async function expirePastWindows(now = new Date()) {
  const rows = await sql`
    SELECT id FROM activity_requests
    WHERE status IN ('queued', 'voting', 'info_needed')
      AND jsonb_array_length(preferred_windows) > 0
      AND NOT EXISTS (SELECT 1 FROM plan_change_suggestions s
                      WHERE s.request_id = activity_requests.id AND s.status = 'awaiting_admin')
      AND (
        SELECT max((w->>'start')::timestamptz)
        FROM jsonb_array_elements(preferred_windows) w
      ) < ${now.toISOString()}`;

  const expired: string[] = [];
  for (const row of rows) {
    await transitionRequest(row.id as string, "expired", { actorId: null });
    expired.push(row.id as string);
  }
  return expired;
}
