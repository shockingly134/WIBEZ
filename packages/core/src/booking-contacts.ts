import { z } from "zod";
import { normaliseMobile } from "./paynow";

/**
 * Venue contact details (docs/PLAN-LIFECYCLE.md, Venue details): the organiser's
 * personal data, asked for only when a booking needs it, shared only with
 * consent naming the venue. Shared by the API and the app. Nothing here may put
 * a value the organiser typed into an error message.
 */
export const CONTACT_FIELDS = ["name", "phone", "email"] as const;
export type ContactField = (typeof CONTACT_FIELDS)[number];
export type ContactStatus = "requested" | "provided" | "declined" | "company_email" | "deleted";
export type ContactValues = { name: string | null; phone: string | null; email: string | null };

export const CONTACT_FIELD_LABEL: Record<ContactField, string> = { name: "Name", phone: "Phone number", email: "Email address" };
const CONSENT_WORDS: Record<ContactField, string> = { name: "my name", phone: "my phone number", email: "my email address" };
export const CONTACT_REASON_MAX = 200;
export const CONTACT_NAME_MAX = 100;

const inOrder = (fields: readonly ContactField[]) => CONTACT_FIELDS.filter((f) => fields.includes(f));

/** The one consent sentence. The app shows it; the server builds and stores the same one. */
export function contactConsentText(venue: string, fields: readonly ContactField[]): string {
  const words = inOrder(fields).map((f) => CONSENT_WORDS[f]);
  const list = words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words[0];
  return `I agree that WIBEZ may give ${list} to ${venue} for this booking only. WIBEZ deletes ${words.length > 1 ? "them" : "it"} after the event.`;
}

export const ContactRequestSchema = z.object({
  fields: z.array(z.enum(CONTACT_FIELDS)).min(1)
    .refine((fields) => new Set(fields).size === fields.length, "Ask for each detail once")
    .transform(inOrder),
  reason: z.string().trim().max(CONTACT_REASON_MAX).optional(),
}).strict();
export type ContactRequestInput = { fields: ContactField[]; reason?: string };

/** `contact_request_id` ties the answer to the exact sentence the organiser was shown. */
export const ContactResponseSchema = z.discriminatedUnion("consent", [
  z.object({
    consent: z.literal(true), contact_request_id: z.string().uuid(),
    name: z.string().max(500).optional(), phone: z.string().max(40).optional(), email: z.string().max(254).optional(),
  }).strict(),
  z.object({ consent: z.literal(false), contact_request_id: z.string().uuid() }).strict(),
]);
export type ContactResponseInput = z.infer<typeof ContactResponseSchema>;

export type ContactProblem =
  | "contact_fields_required" | "contact_field_not_requested" | "invalid_name" | "invalid_phone" | "invalid_email";

export const CONTACT_PROBLEM_COPY: Record<ContactProblem, string> = {
  contact_fields_required: "Fill in each detail the venue needs",
  contact_field_not_requested: "Send only the details that were asked for",
  invalid_name: "Enter your name on one line, up to 100 characters",
  invalid_phone: "Enter a Singapore mobile number",
  invalid_email: "Enter a valid email address",
};

/** Exactly the fields asked for, checked and tidied. Nothing extra is ever kept. */
export function readContact(
  asked: readonly ContactField[], input: Partial<Record<ContactField, string>>,
): { values: ContactValues; problem?: never } | { problem: ContactProblem; values?: never } {
  const given = Object.fromEntries(CONTACT_FIELDS.map((f) => [f, input[f]?.trim() ?? ""])) as Record<ContactField, string>;
  if (CONTACT_FIELDS.some((f) => !asked.includes(f) && given[f])) return { problem: "contact_field_not_requested" };
  if (asked.some((f) => !given[f])) return { problem: "contact_fields_required" };

  const values: ContactValues = { name: null, phone: null, email: null };
  if (given.name) {
    if (given.name.length > CONTACT_NAME_MAX || /[\u0000-\u001f\u007f]/.test(given.name)) return { problem: "invalid_name" };
    values.name = given.name;
  }
  if (given.phone) {
    // normaliseMobile drops letters and echoes its input when it refuses: check the characters first.
    if (!/^\+?[\d\s()-]+$/.test(given.phone)) return { problem: "invalid_phone" };
    try { values.phone = normaliseMobile(given.phone); } catch { return { problem: "invalid_phone" }; }
  }
  if (given.email) {
    if (!z.string().email().max(254).safeParse(given.email).success) return { problem: "invalid_email" };
    values.email = given.email;
  }
  return { values };
}

/** One request as the current organiser and the platform admin see it. Nobody else is sent this. */
export type BookingContact = {
  id: string; venue_name: string; fields: ContactField[]; reason: string | null; status: ContactStatus;
  /** What agreeing will record, shown before the organiser answers. */
  consent_text_preview: string;
  /** Present only while the details are held. */
  contact: ContactValues | null;
  consent_text: string | null; consented_at: string | null; declined_at: string | null; deleted_at: string | null;
  requested_at: string;
};
