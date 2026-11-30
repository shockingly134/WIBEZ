import { describe, expect, it } from "vitest";
import type { BookingContact } from "@wibez/core";
import { contactAnswer, contactCard, contactFormProblem, declineMessage } from "./booking-contact";

const request: BookingContact = {
  id: "3f0f2a52-9a3c-4f0e-9a55-1f9a0f6b8c11", venue_name: "Sports Hub", fields: ["name", "phone"], reason: null, status: "requested",
  consent_text_preview: "I agree that WIBEZ may give my name and my phone number to Sports Hub for this booking only. WIBEZ deletes them after the event.",
  contact: null, consent_text: null, consented_at: null, declined_at: null, deleted_at: null, requested_at: "2026-12-01T00:00:00.000Z",
};

describe("the form", () => {
  it("says what is wrong in plain words", () => {
    expect(contactFormProblem(["name", "phone"], { name: "Mei", phone: "" })).toBe("Fill in each detail the venue needs");
    expect(contactFormProblem(["phone"], { phone: "123" })).toBe("Enter a Singapore mobile number");
    expect(contactFormProblem(["phone"], { phone: "9123 4567" })).toBeNull();
  });

  it("sends only the details asked for, with the request they answer", () => {
    expect(contactAnswer(request, { name: " Mei ", phone: "9123 4567", email: "left over@x.com" }))
      .toEqual({ consent: true, contact_request_id: request.id, name: "Mei", phone: "9123 4567" });
  });
});

describe("what the organiser reads", () => {
  it("names the venue before asking, and shows the sentence they agree to", () => {
    expect(contactCard(request)).toEqual({ title: "Sports Hub needs your contact details for this booking", line: request.consent_text_preview });
  });

  it("says where each answered request stands", () => {
    expect(contactCard({ ...request, status: "provided" })?.line).toMatch(/Shared.*Sports Hub.*deletes.*after the event/);
    expect(contactCard({ ...request, status: "declined" })?.line).toMatch(/didn't share.*company email.*cancel.*full refund/i);
    expect(contactCard({ ...request, status: "company_email" })?.line).toMatch(/company email/);
    expect(contactCard({ ...request, status: "deleted" })).toBeNull();
    expect(contactCard(null)).toBeNull();
  });

  it("warns before refusing", () => {
    expect(declineMessage("Sports Hub")).toBe("WIBEZ will try its company email with Sports Hub instead, or may need to cancel with a full refund.");
  });
});
