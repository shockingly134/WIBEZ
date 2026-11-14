import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "../db";
import { app, cleanupUsers, makeUser } from "./helpers";
import { createSession, revokeSession } from "../services/auth-session";
import * as authSession from "../services/auth-session";

/**
 * Six routers are mounted at "/" with `use("*", requireAuth)`, so one request
 * used to resolve the same session several times, each lookup rewriting
 * `last_seen_at`. These tests pin the fix: one lookup per request, a throttled
 * `last_seen_at`, and no loosening of who gets a 401.
 */
vi.mock("../services/auth-session", async (original) => {
  const real = await original<typeof import("../services/auth-session")>();
  return { ...real, userForSession: vi.fn(real.userForSession) };
});

const lookup = vi.mocked(authSession.userForSession);
let user: string;
let token: string;
let sessionId: string;

const asSession = (path: string, session = token) =>
  app.request(path, { headers: { authorization: `Session ${session}` } });

beforeAll(async () => {
  user = await makeUser();
  token = (await createSession(user, "once-per-request")).token;
  const [row] = await sql`SELECT id FROM sessions WHERE user_id = ${user}`;
  sessionId = row!.id as string;
});
beforeEach(() => {
  // Braces matter: returning the mock would make vitest call it as a teardown.
  lookup.mockClear();
});
afterAll(async () => {
  await sql`DELETE FROM sessions WHERE user_id = ${user}`;
  await cleanupUsers([user]);
  await sql.end();
});

const lastSeen = async () => {
  const [row] = await sql`SELECT last_seen_at FROM sessions WHERE id = ${sessionId}`;
  return new Date(row!.last_seen_at as string).getTime();
};

describe("requireAuth runs once per request", () => {
  it("looks the session up exactly once for a chat request", async () => {
    const res = await asSession(`/groups/${randomUUID()}/messages`);
    // Authenticated (the group simply does not exist), so not a 401.
    expect(res.status).not.toBe(401);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it("does not trust a client-supplied actor", async () => {
    // `actor` lives only in the server-side context; nothing in the request
    // can set it, so a forged header or cookie must not skip the lookup.
    const res = await app.request("/me/profile", {
      headers: { actor: JSON.stringify({ id: user, role: "admin" }), "x-actor": user },
    });
    expect(res.status).toBe(401);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe("authentication is still required on every router", () => {
  it.each([
    ["safety", "/reports/mine"],
    ["profile", "/me/profile"],
    ["feed", "/feed"],
    ["social", "/social/people"],
    ["search", "/search?q=test"],
    ["groups", "/groups"],
  ])("401s an unauthenticated request to %s", async (_router, path) => {
    expect((await app.request(path)).status).toBe(401);
  });

  it("401s a revoked session", async () => {
    const { token: doomed } = await createSession(user, "revoked");
    expect((await asSession("/me/profile", doomed)).status).toBe(200);
    await revokeSession(doomed);
    expect((await asSession("/me/profile", doomed)).status).toBe(401);
  });

  it("401s an expired session", async () => {
    const { token: stale } = await createSession(user, "expired");
    await sql`UPDATE sessions SET expires_at = NOW() - interval '1 minute'
              WHERE user_id = ${user} AND user_agent = 'expired'`;
    expect((await asSession("/me/profile", stale)).status).toBe(401);
  });
});

describe("last_seen_at is throttled", () => {
  it("is not rewritten inside the 60 second window", async () => {
    const recent = new Date(Date.now() - 10_000);
    await sql`UPDATE sessions SET last_seen_at = ${recent.toISOString()} WHERE id = ${sessionId}`;
    expect((await asSession("/me/profile")).status).toBe(200);
    expect(await lastSeen()).toBe(recent.getTime());
  });

  it("is refreshed once the window has passed", async () => {
    const old = new Date(Date.now() - 5 * 60_000);
    await sql`UPDATE sessions SET last_seen_at = ${old.toISOString()} WHERE id = ${sessionId}`;
    expect((await asSession("/me/profile")).status).toBe(200);
    expect(await lastSeen()).toBeGreaterThan(old.getTime() + 4 * 60_000);
  });
});
