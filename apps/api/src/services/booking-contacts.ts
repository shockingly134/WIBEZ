/**
 * Venue contact details (docs/PLAN-LIFECYCLE.md, Venue details). The organiser's
 * personal data. Rules for this file:
 * - Only the current organiser and a platform admin are ever given a value, and
 *   only through the functions below (plus the account's own data export).
 * - No value goes into a log line, an error message, a notification, a plan
 *   message or anything an AI reads. No other file reads the table (a test says so).
 * - Postgres deletes the details when the plan closes or the organiser changes
 *   (0046); the event ending and account deletion are handled here.
 */
import {
  CONTACT_PROBLEM_COPY, ContactRequestSchema, ContactResponseSchema, chosenTime, contactConsentText, readContact,
  withDefaultEnd, type BookingContact, type PlanFacts,
} from "@wibez/core";
import type { DatabaseSql } from "@wibez/db";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { enqueueNotification } from "./notification-delivery";
import { organiserWrite, conversationAccess } from "./plan-conversation";
import { tellAdmins } from "./refunds";
import { toQueueError } from "./request-queue";

type Row = Record<string, any>;
const COLLECTING = ["accepted", "booked"];
const iso = (value: string | Date | null) => (value === null ? null : new Date(value).toISOString());
const organiserOf = (plan: Row): string => plan.organiser_id ?? plan.created_by;

function eventEnded(plan: Row, now: number): boolean {
  const time = chosenTime(plan as unknown as PlanFacts);
  return !!time && withDefaultEnd(time).end <= now;
}

function contactDto(row: Row): BookingContact {
  return {
    id: row.id, venue_name: row.venue_name, fields: row.fields, reason: row.reason, status: row.status,
    consent_text_preview: contactConsentText(row.venue_name, row.fields),
    contact: row.status === "provided" ? { name: row.contact_name, phone: row.contact_phone, email: row.contact_email } : null,
    consent_text: row.consent_text, consented_at: iso(row.consented_at), declined_at: iso(row.declined_at),
    deleted_at: iso(row.deleted_at), requested_at: iso(row.requested_at)!,
  };
}

/** The live request if there is one, else the newest. */
async function latest(db: DatabaseSql, planId: string): Promise<Row | undefined> {
  const [row] = await db`SELECT * FROM booking_contacts WHERE request_id=${planId}::uuid
    ORDER BY (status IN ('requested','provided')) DESC, requested_at DESC, id DESC LIMIT 1`;
  return row;
}

/**
 * Deletes the details of every finished or closed plan (or of one plan). Run by
 * the cron, and before any read or write, so a late tick never shows them.
 */
export async function purgeBookingContacts(now = new Date(), planId?: string): Promise<number> {
  const rows = await sql`SELECT c.id AS contact_id, r.status, r.decided_at, r.preferred_windows, r.selected_window_index
    FROM booking_contacts c JOIN activity_requests r ON r.id = c.request_id
    WHERE c.status IN ('requested','provided') ${planId ? sql`AND c.request_id=${planId}::uuid` : sql``}`;
  const due = rows.filter((row) => ["cancelled", "declined", "expired"].includes(row.status as string) || eventEnded(row, now.getTime()));
  for (const row of due) await sql`SELECT purge_booking_contact(${row.contact_id}::uuid)`;
  return due.length;
}

/** Account deletion, inside its transaction. */
export async function purgeContactsForUser(tx: DatabaseSql, userId: string) {
  await tx`SELECT purge_booking_contact(id) FROM booking_contacts WHERE user_id=${userId} AND status IN ('requested','provided')`;
}

/** The booking made for this plan takes the open request with it. */
export async function linkContactToBooking(tx: DatabaseSql, planId: string, bookingId: string) {
  await tx`UPDATE booking_contacts SET booking_id=${bookingId}::uuid
    WHERE request_id=${planId}::uuid AND status IN ('requested','provided') AND booking_id IS NULL`;
}

/** What `/me/export` gives the account about itself. */
export function ownBookingContacts(userId: string) {
  return sql`SELECT r.title, c.venue_name, c.fields, c.status, c.contact_name, c.contact_phone, c.contact_email,
      c.consent_text, c.requested_at, c.consented_at, c.declined_at, c.deleted_at
    FROM booking_contacts c JOIN activity_requests r ON r.id = c.request_id
    WHERE c.user_id=${userId} ORDER BY c.requested_at`;
}

/** Private, to the organiser alone: the plan's title and nothing else. */
async function askOrganiser(plan: Row, userId: string, contactId: string) {
  await enqueueNotification({
    userId, category: "plan", title: "WIBEZ needs your contact details", body: String(plan.title),
    requestId: plan.id, dedupeKey: `contact:${contactId}:asked`, data: { url: `/requests/${plan.id}` },
  }).catch(() => console.error("[booking-contacts] notification failed"));
}

/** After a handover, Postgres has already deleted the old details and opened a fresh request. */
export async function notifyContactHandover(planId: string) {
  const [row] = await sql`SELECT c.id, c.user_id, r.title FROM booking_contacts c JOIN activity_requests r ON r.id=c.request_id
    WHERE c.request_id=${planId}::uuid AND c.status='requested'`;
  if (row) await askOrganiser({ id: planId, title: row.title }, row.user_id as string, row.id as string);
}

/* ── the organiser ──────────────────────────────────────────────────────── */

export async function organiserContact(actor: Actor, id: string): Promise<BookingContact | null> {
  const plan = await conversationAccess(actor, id);
  // This route is the organiser's own; the admin reads it with the rest of the plan.
  if (organiserOf(plan) !== actor.id) throw forbidden("plan_organiser_required", "Only this plan's organiser can see this");
  await purgeBookingContacts(new Date(), id);
  const row = await latest(sql, id);
  // A new organiser is never shown what the previous one was sent or answered.
  return row && row.user_id === actor.id ? contactDto(row) : null;
}

const notOpen = () => conflict("contact_not_open", "That request for contact details is no longer open. Reload the plan.");

export async function respondContact(actor: Actor, id: string, raw: unknown): Promise<BookingContact> {
  await organiserWrite(actor, id);
  const parsed = ContactResponseSchema.safeParse(raw);
  // Never echo the parser's issues: they can repeat what was typed.
  if (!parsed.success) throw badRequest("invalid_body", "Share the details asked for, or refuse");
  const input = parsed.data;
  await purgeBookingContacts(new Date(), id);

  const { plan, row } = await sql.begin(async (tx) => {
    await tx`SELECT id FROM users WHERE id=${actor.id} FOR UPDATE`;
    const [plan] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if (!plan || organiserOf(plan) !== actor.id) throw notOpen();
    const [open] = await tx`SELECT * FROM booking_contacts WHERE id=${input.contact_request_id}::uuid AND request_id=${id}::uuid FOR UPDATE`;
    if (!open || open.status !== "requested" || open.user_id !== actor.id || !COLLECTING.includes(plan.status) || eventEnded(plan, Date.now())) throw notOpen();

    if (!input.consent) {
      const [row] = await tx`UPDATE booking_contacts SET status='declined', declined_at=now() WHERE id=${open.id} RETURNING *`;
      return { plan, row: row! };
    }
    const read = readContact(open.fields, input);
    if (read.problem) throw badRequest(read.problem, CONTACT_PROBLEM_COPY[read.problem]);
    const { values } = read;
    const [row] = await tx`UPDATE booking_contacts SET status='provided',
        contact_name=${values.name}, contact_phone=${values.phone}, contact_email=${values.email},
        consent_text=${contactConsentText(open.venue_name, open.fields)}, consented_at=now()
      WHERE id=${open.id} RETURNING *`;
    return { plan, row: row! };
  }).catch((error) => { throw toQueueError(error); });

  await tellAdmins(input.consent ? "Contact details shared for a booking" : "Contact details refused for a booking",
    plan, `contact:${row.id}:${row.status}`);
  return contactDto(row);
}

/* ── the admin ──────────────────────────────────────────────────────────── */

export async function adminContact(id: string): Promise<BookingContact | null> {
  await purgeBookingContacts(new Date(), id);
  const row = await latest(sql, id);
  return row ? contactDto(row) : null;
}

export async function requestContact(actor: Actor, id: string, raw: unknown): Promise<BookingContact> {
  const parsed = ContactRequestSchema.safeParse(raw);
  if (!parsed.success) throw badRequest("invalid_body", "Choose name, phone and/or email, with an optional reason of up to 200 characters");
  const input = parsed.data;
  await purgeBookingContacts(new Date(), id);

  const { plan, row } = await sql.begin(async (tx) => {
    const [plan] = await tx`SELECT * FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if (!plan) throw notFound("request_not_found", "No such plan");
    if (!COLLECTING.includes(plan.status) || !plan.needs_booking) {
      throw conflict("contact_wrong_stage", "Contact details are asked for only once the quote is accepted and a booking needs them");
    }
    if (eventEnded(plan, Date.now())) throw conflict("contact_event_passed", "This plan's time has passed");
    const venue = String(plan.venue_preference ?? "").trim();
    if (!venue) throw conflict("contact_venue_missing", "This plan names no venue");
    const userId = organiserOf(plan);
    const [member] = await tx`SELECT 1 FROM group_members m JOIN users u ON u.id=m.user_id
      WHERE m.group_id=${plan.group_id} AND m.user_id=${userId} AND m.left_at IS NULL AND u.deleted_at IS NULL`;
    if (!member) throw conflict("contact_organiser_unavailable", "This plan's organiser is no longer in the group");
    const [live] = await tx`SELECT 1 FROM booking_contacts WHERE request_id=${id}::uuid AND status IN ('requested','provided')`;
    if (live) throw conflict("contact_in_progress", "This plan already has a request for contact details");
    const [booking] = await tx`SELECT id FROM bookings WHERE request_id=${id}::uuid AND status='confirmed' ORDER BY created_at DESC LIMIT 1`;
    const [row] = await tx`INSERT INTO booking_contacts(request_id,booking_id,user_id,venue_name,fields,reason,requested_by)
      VALUES(${id}::uuid,${booking?.id ?? null},${userId},${venue},${input.fields},${input.reason || null},${actor.id}) RETURNING *`;
    return { plan, row: row! };
  }).catch((error) => { throw toQueueError(error); });

  await askOrganiser(plan, row.user_id as string, row.id as string);
  return contactDto(row);
}

/** After a refusal the admin books with WIBEZ's own email; this records that choice. */
export async function useCompanyEmail(id: string): Promise<BookingContact> {
  return sql.begin(async (tx) => {
    const [plan] = await tx`SELECT status FROM activity_requests WHERE id=${id}::uuid FOR UPDATE`;
    if (!plan) throw notFound("request_not_found", "No such plan");
    const row = await latest(tx, id);
    if (!row || row.status !== "declined" || !COLLECTING.includes(plan.status as string)) {
      throw conflict("contact_not_declined", "The company email is used after the organiser refuses");
    }
    const [updated] = await tx`UPDATE booking_contacts SET status='company_email' WHERE id=${row.id} RETURNING *`;
    return contactDto(updated!);
  }).catch((error) => { throw toQueueError(error); });
}
