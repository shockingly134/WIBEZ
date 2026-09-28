import { describe, it, expect } from "vitest";
import { devAuthAllowed } from "../dev-auth";

/**
 * The dev account switcher must be impossible to ship. This is the shared rule
 * behind both the API's guard and the Expo app's; `apps/api` has its own test
 * over the env wiring, and this covers the decision itself.
 */
describe("devAuthAllowed", () => {
  it("is off in a production build even with the flag set", () => {
    expect(devAuthAllowed({ isDevBuild: false, flag: "true" })).toBe(false);
  });

  it("is off in a development build without the flag", () => {
    expect(devAuthAllowed({ isDevBuild: true, flag: undefined })).toBe(false);
  });

  it("is off when both are absent", () => {
    expect(devAuthAllowed({ isDevBuild: false, flag: undefined })).toBe(false);
  });

  it("rejects every near-miss value of the flag", () => {
    for (const flag of ["1", "yes", "TRUE", "True", "on", "", " true"]) {
      expect(devAuthAllowed({ isDevBuild: true, flag })).toBe(false);
    }
  });

  it("is on only for a development build with the exact flag", () => {
    expect(devAuthAllowed({ isDevBuild: true, flag: "true" })).toBe(true);
  });
});
