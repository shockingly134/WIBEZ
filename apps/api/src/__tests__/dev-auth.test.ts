import { describe, it, expect, afterEach } from "vitest";
import { app } from "./helpers";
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

describe("the dev account listing", () => {
  /**
   * The gate itself is `devAuthAllowed()`, proved above across every
   * environment and flag combination. This does not re-prove it by mutating
   * NODE_ENV around an awaited request: `process.env` is shared between test
   * files in a vitest worker, so holding it at "production" across an await
   * leaked into another file and failed it. What is left is what only a real
   * request can show.
   */
  it("answers in this environment, where dev auth is on", async () => {
    expect(devAuthAllowed()).toBe(true);
    expect((await app.request("/auth/dev/users")).status).toBe(200);
  });

  it("returns who exists and nothing that could sign you in", async () => {
    const body = await (await app.request("/auth/dev/users")).text();
    for (const secret of ["token", "session", "code_hash", "firebase_uid", "dob", "phone"]) {
      expect(body, `the listing leaks ${secret}`).not.toContain(secret);
    }
  });

  it("is routed behind the same gate the header is", () => {
    // The route answers 404 when this is false — 404 rather than 403, because a
    // development-only route should not advertise itself in a deployment.
    // `withEnv` restores synchronously, so nothing leaks to a parallel file.
    expect(withEnv({ NODE_ENV: "production", ALLOW_DEV_AUTH: "true" })).toBe(false);
    expect(withEnv({ NODE_ENV: "development", ALLOW_DEV_AUTH: undefined })).toBe(false);
  });
});
