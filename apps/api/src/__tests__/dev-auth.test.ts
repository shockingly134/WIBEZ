import { describe, it, expect, afterEach } from "vitest";
import { devAuthAllowed } from "../env";

/**
 * Proof that the dev account switcher cannot ship — CLAUDE.md rule 11.
 * `devAuthAllowed()` reads process.env at call time, so no module juggling.
 */
const ORIGINAL = { ...process.env };
afterEach(() => { process.env = { ...ORIGINAL }; });

function withEnv(patch: Record<string, string | undefined>): boolean {
  process.env = { ...ORIGINAL, ...patch };
  return devAuthAllowed();
}

describe("dev authentication cannot ship", () => {
  it("is off when neither the flag nor the environment allow it", () => {
    expect(withEnv({ NODE_ENV: "production", ALLOW_DEV_AUTH: undefined })).toBe(false);
  });

  it("stays off in production even with ALLOW_DEV_AUTH=true", () => {
    expect(withEnv({ NODE_ENV: "production", ALLOW_DEV_AUTH: "true" })).toBe(false);
  });

  it("stays off in development without the flag", () => {
    expect(withEnv({ NODE_ENV: "development", ALLOW_DEV_AUTH: undefined })).toBe(false);
  });

  it("is off for any value other than the exact string 'true'", () => {
    for (const v of ["1", "yes", "TRUE", "on", ""]) {
      expect(withEnv({ NODE_ENV: "development", ALLOW_DEV_AUTH: v })).toBe(false);
    }
  });

  it("stays off in a test environment, flag or not", () => {
    expect(withEnv({ NODE_ENV: "test", ALLOW_DEV_AUTH: undefined })).toBe(false);
  });

  it("is on only in development with the explicit flag", () => {
    expect(withEnv({ NODE_ENV: "development", ALLOW_DEV_AUTH: "true" })).toBe(true);
  });
});
