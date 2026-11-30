import { sgTime } from "@/lib/api";
import { CONTACT_FIELDS, CONTACT_FIELD_LABEL, CONTACT_REASON_MAX, type BookingContact } from "@wibez/core";

const BUTTON = "bg-neutral-800 hover:bg-neutral-700 transition text-white px-3 py-2 rounded-lg text-sm";
const FIELD = "w-full rounded-lg border border-neutral-800 bg-transparent p-2 text-sm";

/**
 * Venue contact details for one plan. Personal data: shown on this plan's page
 * only, never in the queue or a list. The API checks every action again.
 */
export function ContactSection({ id, status, needsBooking, contact }: {
  id: string; status: string; needsBooking: boolean; contact: BookingContact | null;
}) {
  const collecting = needsBooking && (status === "accepted" || status === "booked");
  if (!collecting && !contact) return null;
  const live = contact?.status === "requested" || contact?.status === "provided";
  const action = `/admin/requests/${id}/contact`;

  return (
    <section className="rounded-lg border border-neutral-800 p-4 space-y-3 text-sm">
      <h2 className="font-semibold text-base">Contact for venue</h2>
      {contact && (
        <p className="text-neutral-400">
          {contact.status === "requested" && `Waiting for the organiser. Asked ${sgTime(contact.requested_at)} for ${contact.venue_name}.`}
          {contact.status === "provided" && `Shared for ${contact.venue_name}. Give it to that venue for this booking only.`}
          {contact.status === "declined" && "The organiser refused. Book with the WIBEZ company email, or decline the plan for a full refund."}
          {contact.status === "company_email" && "Booking with the WIBEZ company email."}
          {contact.status === "deleted" && `Deleted ${contact.deleted_at ? sgTime(contact.deleted_at) : ""}.`}
        </p>
      )}
      {contact?.contact && (
        <dl className="space-y-1">
          {CONTACT_FIELDS.filter((f) => contact.contact![f]).map((f) => (
            <div key={f} className="flex justify-between gap-3">
              <dt className="text-neutral-500">{CONTACT_FIELD_LABEL[f]}</dt>
              <dd className="break-all text-right">{contact.contact![f]}</dd>
            </div>
          ))}
        </dl>
      )}
      {contact?.consent_text && contact.consented_at && (
        <p className="text-neutral-500">“{contact.consent_text}” Agreed {sgTime(contact.consented_at)}.</p>
      )}
      {contact?.status === "declined" && collecting && (
        <form action={action} method="post">
          <input type="hidden" name="action" value="company_email" />
          <button type="submit" className={BUTTON}>Use WIBEZ company email</button>
        </form>
      )}
      {collecting && !live && (
        <form action={action} method="post" className="space-y-2 border-t border-neutral-800/60 pt-3">
          <input type="hidden" name="action" value="request" />
          <p className="text-neutral-400">Ask only for what this booking needs. The organiser must agree first.</p>
          <div className="flex flex-wrap gap-4">
            {CONTACT_FIELDS.map((f) => (
              <label key={f} className="flex items-center gap-2"><input type="checkbox" name="field" value={f} />{CONTACT_FIELD_LABEL[f]}</label>
            ))}
          </div>
          <input name="reason" maxLength={CONTACT_REASON_MAX} aria-label="Why the venue needs them" placeholder="Why the venue needs them (the organiser sees this)" className={FIELD} />
          <button type="submit" className={BUTTON}>Ask the organiser</button>
        </form>
      )}
    </section>
  );
}
