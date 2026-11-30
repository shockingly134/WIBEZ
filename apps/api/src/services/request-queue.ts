import type { RequestStatus } from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { HttpError, badRequest, forbidden, notFound } from "../http";

/**
 * Thin wrapper over the Postgres state machine.
 *
 * Postgres is authoritative (DECISIONS.md, 2026-08-25): `transition_request()`
 * owns the legal-transition table and the actor rules. This file adds no rules
 * of its own — it only maps the plpgsql error codes onto API errors. If you
 * find yourself writing an `if` about which transition is legal, it belongs in
 * a migration, not here.
 */

/** Error codes raised by `transition_request()`. */
const CODES = {
  DIRECT_WRITE:  "P0001",
  NOT_FOUND:     "P0002",
  ACTOR:         "P0003",
  ILLEGAL:       "P0004",
  ADMIN:         "P0005",
} as const;

/**
 * Maps the plpgsql error codes onto API errors. Exported because routes that
 * call `transition_request()` inside their own transaction — quoting and
 * booking, where the row and the status move have to stand or fall together —
 * need the same mapping.
 */
export function toQueueError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  const code = (err as { code?: string })?.code;
  const message = (err as { message?: string })?.message ?? "Queue transition failed";
  switch (code) {
    case "22P02": return badRequest("invalid_id", "That is not a valid id");
    case "P0041": return new HttpError(409, "quote_confirmation_required", message);
    case "P0042": return new HttpError(409, "payment_required", message);
    case "P0043": return new HttpError(409, "conversation_not_open", message);
    case "P0044": return new HttpError(409, "suggestion_not_open", message);
    case "P0045": return new HttpError(409, "messages_append_only", message);
    case "P0046": return new HttpError(409, "refund_exceeds_payment", message);
    case "P0047": return new HttpError(409, "refund_not_editable", message);
    case "P0048": return new HttpError(409, "cancellation_fee_required", message);
    case "P0049": return new HttpError(409, "contact_not_editable", message);
    case "P0026": return new HttpError(409, "booking_note_frozen", message);
    case CODES.NOT_FOUND: return notFound("request_not_found", message);
    case CODES.ACTOR:     return forbidden("actor_not_permitted", message);
    case CODES.ADMIN:     return forbidden("admin_required", message);
    case CODES.ILLEGAL:   return badRequest("illegal_transition", message);
    case CODES.DIRECT_WRITE:
      return new HttpError(500, "direct_status_write", message);
    default: return new HttpError(500, "queue_error", message);
  }
}

export type TransitionOptions = {
  /** null means the system (cron). Only system-scope moves accept it. */
  actorId: string | null;
  /** stored as decline_reason or held_reason where the target status uses one */
  reason?: string | null;
};

/**
 * Pass the caller's transaction as `connection` when the status move must
 * stand or fall with the caller's other writes (votes, headcount, priority,
 * audit). Without one it commits on its own, as before.
 */
export async function transitionRequest(
  requestId: string,
  to: RequestStatus,
  { actorId, reason = null }: TransitionOptions,
  connection: DatabaseSql = sql,
) {
  try {
    const [row] = await connection`
      SELECT * FROM transition_request(
        ${requestId}::uuid, ${to}::request_status, ${actorId}::uuid, ${reason})`;
    return row!;
  } catch (err) {
    throw toQueueError(err);
  }
}

/** The moves available from `from`, for rendering console actions. */
export async function legalTransitions(from: RequestStatus) {
  return sql`
    SELECT to_status::text AS to_status, actor_scope, note
    FROM request_transitions WHERE from_status = ${from}::request_status
    ORDER BY to_status`;
}
