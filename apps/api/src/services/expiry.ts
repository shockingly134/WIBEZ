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
  const rows = await sql`
    SELECT DISTINCT ON (q.request_id) q.id AS quote_id, q.request_id, q.expires_at
    FROM quotes q
    JOIN activity_requests r ON r.id = q.request_id
    WHERE q.status = 'sent' AND r.status = 'quoted'
    ORDER BY q.request_id, q.created_at DESC`;

  const expired: string[] = [];
  for (const row of rows) {
    if (new Date(row.expires_at as string).getTime() > now.getTime()) continue;
    await sql`UPDATE quotes SET status = 'expired' WHERE id = ${row.quote_id}`;
    await transitionRequest(row.request_id as string, "expired", { actorId: null });
    expired.push(row.request_id as string);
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
