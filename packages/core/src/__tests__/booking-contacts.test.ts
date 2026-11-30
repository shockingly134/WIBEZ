import { describe, expect, it } from "vitest";
import {
  ContactRequestSchema, ContactResponseSchema, contactConsentText, readContact,
} from "../booking-contacts";

const ID = "3f0f2a52-9a3c-4f0e-9a55-1f9a0f6b8c11";

describe("what the admin may ask for", () => {
  it("takes a non-empty list of known fields, in a fixed order, without repeats", () => {
    expect(ContactRequestSchema.parse({ fields: ["email", "name"] }).fields).toEqual(["name", "email"]);
    for (const fields of [[], ["nric"], ["name", "name"]]) {
      expect(ContactRequestSchema.safeParse({ fields }).success).toBe(false);
    }
    expect(ContactRequestSchema.safeParse({ fields: ["name"], venue_name: "Elsewhere" }).success).toBe(false);
    expect(ContactRequestSchema.safeParse({ fields: ["name"], reason: "x".repeat(201) }).success).toBe(false);
  });
});

describe("the consent sentence", () => {
  it("names the venue and only the fields asked for", () => {
    expect(contactConsentText("Sports Hub", ["phone"]))
      .toBe("I agree that WIBEZ may give my phone number to Sports Hub for this booking only. WIBEZ deletes it after the event.");
    expect(contactConsentText("Sports Hub", ["name", "phone"]))
      .toBe("I agree that WIBEZ may give my name and my phone number to Sports Hub for this booking only. WIBEZ deletes them after the event.");
    expect(contactConsentText("Sports Hub", ["name", "phone", "email"]))
      .toContain("my name, my phone number and my email address to Sports Hub");
  });
});

describe("the organiser's answer", () => {
  it("is a yes with details or a bare no", () => {
    expect(ContactResponseSchema.safeParse({ consent: true, contact_request_id: ID, name: "Mei" }).success).toBe(true);
    expect(ContactResponseSchema.safeParse({ consent: false, contact_request_id: ID }).success).toBe(true);
    // A refusal carries no details, so none can be kept by accident.
    expect(ContactResponseSchema.safeParse({ consent: false, contact_request_id: ID, phone: "91234567" }).success).toBe(false);
    expect(ContactResponseSchema.safeParse({ consent: "yes", contact_request_id: ID }).success).toBe(false);
    expect(ContactResponseSchema.safeParse({ consent: true, name: "Mei" }).success).toBe(false);
  });

  it("needs every field asked for and refuses any that was not", () => {
    expect(readContact(["name", "phone"], { name: " Mei Lin ", phone: "9123 4567" }))
      .toEqual({ values: { name: "Mei Lin", phone: "+6591234567", email: null } });
    expect(readContact(["name", "phone"], { name: "Mei" })).toEqual({ problem: "contact_fields_required" });
    expect(readContact(["name"], { name: "   " })).toEqual({ problem: "contact_fields_required" });
    expect(readContact(["name"], { name: "Mei", phone: "91234567" })).toEqual({ problem: "contact_field_not_requested" });
  });

  it("checks the phone number, email address and name", () => {
    for (const phone of ["12345678", "9123456", "call me", "+65 9123 4567 ext 2"]) {
      expect(readContact(["phone"], { phone })).toEqual({ problem: "invalid_phone" });
    }
    expect(readContact(["email"], { email: "mei@" })).toEqual({ problem: "invalid_email" });
    expect(readContact(["email"], { email: " Mei@Example.com " })).toEqual({ values: { name: null, phone: null, email: "Mei@Example.com" } });
    expect(readContact(["name"], { name: "Mei\nLin" })).toEqual({ problem: "invalid_name" });
    expect(readContact(["name"], { name: "x".repeat(101) })).toEqual({ problem: "invalid_name" });
  });
});
