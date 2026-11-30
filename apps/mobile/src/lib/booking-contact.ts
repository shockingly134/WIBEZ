import {
  CONTACT_PROBLEM_COPY, readContact, type BookingContact, type ContactField, type ContactResponseInput,
} from "@wibez/core";

/**
 * Words and checks for the venue contact card. No network, no React, and no
 * storage: what the organiser types stays in the form until they share it.
 */
export type ContactForm = Partial<Record<ContactField, string>>;

const asked = (fields: readonly ContactField[], form: ContactForm): ContactForm =>
  Object.fromEntries(fields.map((f) => [f, form[f]?.trim() ?? ""]));

export function contactFormProblem(fields: readonly ContactField[], form: ContactForm): string | null {
  const { problem } = readContact(fields, asked(fields, form));
  return problem ? CONTACT_PROBLEM_COPY[problem] : null;
}

export function contactAnswer(request: BookingContact, form: ContactForm): ContactResponseInput {
  return { consent: true, contact_request_id: request.id, ...asked(request.fields, form) };
}

export const declineMessage = (venue: string) =>
  `WIBEZ will try its company email with ${venue} instead, or may need to cancel with a full refund.`;

export function contactCard(request: BookingContact | null): { title: string; line: string } | null {
  if (!request) return null;
  const venue = request.venue_name;
  switch (request.status) {
    case "requested": return { title: `${venue} needs your contact details for this booking`, line: request.consent_text_preview };
    case "provided": return { title: "Contact details shared", line: `Shared with WIBEZ for ${venue}, for this booking only. WIBEZ deletes them after the event.` };
    case "declined": return { title: "Contact details not shared", line: `You didn't share your details. ${declineMessage(venue)}` };
    case "company_email": return { title: "Contact details not shared", line: `WIBEZ is using its company email with ${venue} for this booking.` };
    default: return null;
  }
}
