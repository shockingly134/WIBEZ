import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as environment from "../env";
import { sql } from "../db";
import { cleanupUsers, makeUser, post, app } from "./helpers";
import { hashPassword } from "../services/password";
import { createSession } from "../services/auth-session";

// Exercise the marker rule without touching the team's actual local admin row.
vi.mock("@wibez/core", async (original) => ({
  ...await original<typeof import("@wibez/core")>(),
  LOCAL_ADMIN_UID: "itest-local-admin-marker",
}));
const password = "LocalRegression!2026";
const email = `local-admin-${crypto.randomUUID()}@wibez.test`;
let admin: string;
let token: string;
beforeAll(async () => {
  admin = await makeUser({ role: "admin" });
  await sql`UPDATE users SET firebase_uid='itest-local-admin-marker',email=${email},password_hash=${await hashPassword(password)} WHERE id=${admin}`;
  token = (await createSession(admin, "local-admin-test")).token;
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { await cleanupUsers([admin]); await sql.end(); });
describe("local test admin credentials", () => {
  it("uses normal password login while development auth is enabled", async () => {
    vi.spyOn(environment, "devAuthAllowed").mockReturnValue(true);
    const result = await post(null, "/auth/login", { email, password });
    expect(result.status).toBe(200);
    expect(result.body.data.user.role).toBe("admin");
    expect(result.body.data.token).toBeTruthy();
  });
  it("rejects password login when development auth is disabled", async () => {
    vi.spyOn(environment, "devAuthAllowed").mockReturnValue(false);
    expect((await post(null, "/auth/login", { email, password })).status).toBe(401);
  });
  it("also rejects a previously issued local admin session when disabled", async () => {
    vi.spyOn(environment, "devAuthAllowed").mockReturnValue(false);
    const response = await app.request("/auth/me", { headers: { authorization: `Session ${token}` } });
    expect(response.status).toBe(401);
  });
});
