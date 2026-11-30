import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DecodedIdToken } from "firebase-admin/auth";
const { verify } = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock("firebase-admin/auth", () => ({ getAuth: () => ({ verifyIdToken: verify }) }));
vi.mock("firebase-admin/app", () => ({ getApps: () => [], applicationDefault: () => ({}), cert: () => ({}), initializeApp: () => ({ name: "wibez-api-auth" }) }));
vi.mock("../env", async original => {
  const actual = await original<typeof import("../env")>();
  return { ...actual, firebaseConfigured: () => true, env: { ...actual.env,
    FIREBASE_PROJECT_ID: "wibezhackathon", FIREBASE_AUTH_CREDENTIAL_MODE: "certificate",
    FIREBASE_CLIENT_EMAIL: "synthetic@wibezhackathon.iam.gserviceaccount.com", FIREBASE_PRIVATE_KEY: "mock-sdk-key" } };
});
import { app, cleanupUsers, makeUser, post } from "./helpers";
import { sql } from "../db";
import { createSession } from "../services/auth-session";

let identity: DecodedIdToken;
const users: string[] = [];
const emails: string[] = [];
const uids: string[] = [];
const token = "test-only-firebase-id-token";
const request = (path = "/groups", extra: Record<string, string> = {}) => app.request(path, { headers: { authorization: `Bearer ${token}`, ...extra } });
beforeEach(() => {
  const suffix = randomUUID();
  const uid = `firebase-test-${suffix}`;
  const now = Math.floor(Date.now() / 1000);
  identity = { uid, sub: uid, aud: "wibezhackathon", iss: "https://securetoken.google.com/wibezhackathon",
    auth_time: now, iat: now, exp: now + 3600, firebase: { identities: {}, sign_in_provider: "google.com" },
    email: `firebase-${suffix}@example.com`, email_verified: true, name: "Firebase Member" };
  emails.push(identity.email!); uids.push(identity.uid);
  vi.stubEnv("NODE_ENV", "test"); vi.stubEnv("ALLOW_DEV_AUTH", "true");
  verify.mockReset().mockImplementation(async () => ({ ...identity }));
});
afterEach(async () => {
  const rows = await sql`SELECT id FROM users WHERE email=ANY(${emails.splice(0)}::text[]) OR firebase_uid=ANY(${uids.splice(0)}::text[])`;
  await cleanupUsers([...new Set([...users.splice(0), ...rows.map(row => row.id as string)])]);
  vi.unstubAllEnvs();
});

describe("Firebase API identity", () => {
  it("requires authentication and never verifies a missing token", async () => {
    expect((await app.request("/groups")).status).toBe(401); expect(verify).not.toHaveBeenCalled();
  });
  it.each(["auth/id-token-expired", "auth/id-token-revoked", "auth/user-disabled", "auth/argument-error", "auth/invalid-audience"])("rejects SDK failure %s", async code => {
    verify.mockRejectedValueOnce(Object.assign(new Error("private SDK response"), { code }));
    const res = await request(); expect(res.status).toBe(401);
    expect(await res.text()).not.toContain("private SDK response");
    expect(verify).toHaveBeenCalledWith(token, true);
  });
  it.each([false, undefined])("rejects an unverified email (%s)", async email_verified => {
    identity.email_verified = email_verified;
    const res = await request(); expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "email_not_verified" } });
    expect(await sql`SELECT id FROM users WHERE firebase_uid=${identity.uid}`).toHaveLength(0);
  });
  it("rejects anonymous/missing-email identities", async () => {
    delete identity.email; expect((await request()).status).toBe(403);
  });
  it("creates a member with a score row, ignores token admin claims, and verifies once per request", async () => {
    (identity as unknown as Record<string, unknown>).role = "admin";
    const res = await request(); expect(res.status).toBe(200); expect(verify).toHaveBeenCalledTimes(1);
    const [row] = await sql`SELECT u.id,u.role,u.email_verified_at,s.user_id FROM users u JOIN wibez_scores s ON s.user_id=u.id WHERE u.firebase_uid=${identity.uid}`;
    expect(row!.role).toBe("member"); expect(row!.email_verified_at).not.toBeNull();
    expect((await request("/admin/queue")).status).toBe(403);
  });
  it("links a verified email without changing the existing user's role or id", async () => {
    const id = await makeUser({ role: "admin" }); users.push(id);
    await sql`UPDATE users SET email=${identity.email!},firebase_uid=NULL WHERE id=${id}`;
    expect((await request("/admin/queue")).status).toBe(200);
    const [row] = await sql`SELECT id,firebase_uid,role FROM users WHERE id=${id}`;
    expect(row).toMatchObject({ id, firebase_uid: identity.uid, role: "admin" });
  });
  it("never overwrites another Firebase uid even when emails match", async () => {
    const id = await makeUser(); users.push(id);
    const [before] = await sql`UPDATE users SET email=${identity.email!} WHERE id=${id} RETURNING firebase_uid`;
    const res = await request(); expect(res.status).toBe(409);
    const [after] = await sql`SELECT firebase_uid FROM users WHERE id=${id}`;
    expect(after!.firebase_uid).toBe(before!.firebase_uid);
  });
  it("does not revive a deleted linked account", async () => {
    const id = await makeUser(); users.push(id);
    await sql`UPDATE users SET firebase_uid=${identity.uid},deleted_at=now() WHERE id=${id}`;
    expect((await request()).status).toBe(403);
  });
  it("handles concurrent first sign-ins without duplicate accounts or score rows", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => request()));
    expect(results.map(res => res.status)).toEqual(Array(8).fill(200));
    const rows = await sql`SELECT u.id FROM users u JOIN wibez_scores s ON s.user_id=u.id WHERE u.firebase_uid=${identity.uid}`;
    expect(rows).toHaveLength(1);
  });
  it("retains server membership checks for a valid Firebase user", async () => {
    const owner = await makeUser(); users.push(owner);
    const group = await post(owner, "/groups", { name: "Other members only" });
    const res = await request(`/groups/${group.body.data.id}/messages`);
    expect(res.status).toBe(403);
  });
  it("rejects an invalid explicit Bearer token even when a valid session cookie exists", async () => {
    const id = await makeUser(); users.push(id);
    const session = await createSession(id, "firebase-cookie-precedence");
    verify.mockRejectedValueOnce(new Error("revoked"));
    const res = await request("/groups", { cookie: `wibez_session=${session.token}` });
    expect(res.status).toBe(401);
  });
});
