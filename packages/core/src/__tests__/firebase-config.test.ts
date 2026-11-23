import { describe, expect, it } from "vitest";
import { firebaseEmailError } from "../firebase-config";

describe("Firebase email setup errors", () => {
  it("distinguishes missing project configuration from disabled providers", () => {
    const missing = firebaseEmailError({ code: "auth/configuration-not-found" }, "test-project");
    expect(missing).toContain("test-project");
    expect(missing).toContain("Get started");
    expect(missing).toContain(".env file cannot enable");
    const disabled = firebaseEmailError({ code: "auth/operation-not-allowed" }, "test-project");
    expect(disabled).toContain("Email/Password and Email link");
  });
  it("explains callback domain failures", () => {
    for (const code of ["auth/unauthorized-domain", "auth/unauthorized-continue-uri"]) {
      expect(firebaseEmailError({ code }, "test-project")).toContain("Authorized domains");
    }
  });
  it("preserves other failures rather than blaming Firebase configuration", () => {
    expect(firebaseEmailError(new Error("Network request failed"), "test-project")).toBe("Network request failed");
    expect(firebaseEmailError(null, "test-project")).toContain("Try again");
  });
});
