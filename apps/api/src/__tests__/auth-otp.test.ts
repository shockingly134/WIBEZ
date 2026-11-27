import { describe, it, expect, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { MAX_ATTEMPTS, MAX_REQUESTS_PER_WINDOW, MAX_REQUESTS_PER_IP } from "@wibez/core";
import { sql } from "../db";
import { checkCode, issueCode, readSignupTicket, issueSignupTicket, readTicket, createSession } from "../services/auth-session";
import { hashPassword, verifyPassword } from "../services/password";
import { app, cleanupUsers, makeUser } from "./helpers";

// Never deliver email during integration tests, regardless of local .env.
vi.mock("../services/mailer", async importOriginal => {
  const original = await importOriginal<typeof import("../services/mailer")>();
  return { ...original, mailer: () => ({ name: "test", send: vi.fn().mockResolvedValue(undefined) }) };
});
const created: string[] = [], emails: string[] = [];
const password = "a long test password 123";
const replacement = "a different test password 456";
function freshEmail() { const email = `auth-${randomUUID()}@wibez.test`; emails.push(email); return email; }
async function anon(path: string, body?: unknown, token?: string) {
  const res = await app.request(path, { method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Session ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() as any, res };
}
async function ticketFor(email: string, purpose: "registration" | "recovery" = "registration") {
  const code = await issueCode(email, null, new Date(), purpose);
  const result = await anon("/auth/otp/verify", { email, code, purpose });
  expect(result.status).toBe(200);
  return result.body.data[purpose === "registration" ? "signup_ticket" : "recovery_ticket"] as string;
}
async function register(email = freshEmail()) {
  const ticket = await ticketFor(email);
  const result = await anon("/auth/register", { signup_ticket: ticket, display_name: "New Person", password });
  expect(result.status).toBe(201);
  created.push(result.body.data.user.id);
  return { ...result.body.data, email, ticket };
}
afterAll(async () => {
  await cleanupUsers(created);
  if (emails.length) {
    await sql`DELETE FROM auth_codes WHERE email = ANY(${emails})`;
    await sql`DELETE FROM login_attempts WHERE email = ANY(${emails})`;
  }
  await sql.end();
});

describe("OTP requests and admission", () => {
  it("answers identically for known and unknown email, without exposing codes", async () => {
    const email = freshEmail(); const id = await makeUser(); created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;
    const known = await anon("/auth/otp/request", { email });
    const unknown = await anon("/auth/otp/request", { email: freshEmail() });
    expect(known.status).toBe(200); expect(unknown.body).toEqual(known.body);
    expect(JSON.stringify(known.body)).not.toMatch(/\d{6}/);
  });
  it("normalizes email and rejects malformed input", async () => {
    const email = freshEmail();
    expect((await anon("/auth/otp/request", { email: email.toUpperCase() })).status).toBe(200);
    expect(await sql`SELECT id FROM auth_codes WHERE email = ${email}`).toHaveLength(1);
    expect((await anon("/auth/otp/request", { email: "not an email" })).status).toBe(400);
    expect((await anon("/auth/otp/request", { email, purpose: "login" })).status).toBe(400);
  });
  it("enforces the address request limit under concurrency across purposes", async () => {
    const email = freshEmail();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => anon("/auth/otp/request",
      { email, purpose: i % 2 ? "recovery" : "registration" })));
    expect(results.filter(r => r.status === 200)).toHaveLength(MAX_REQUESTS_PER_WINDOW);
    expect(results.filter(r => r.status === 429)).toHaveLength(10 - MAX_REQUESTS_PER_WINDOW);
  });
  it("enforces the IP limit atomically across different addresses", async () => {
    const ip = `test-${randomUUID()}`.slice(0,45);
    const results = await Promise.allSettled(Array.from({ length: 16 }, () => issueCode(freshEmail(), ip)));
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(MAX_REQUESTS_PER_IP);
  });
  it("leaves one live code after concurrent resends and accepts that code", async () => {
    const email = freshEmail();
    const codes = await Promise.all(Array.from({ length: 3 }, () => issueCode(email, null)));
    const live = await sql`SELECT id FROM auth_codes WHERE email = ${email} AND consumed_at IS NULL`;
    expect(live).toHaveLength(1);
    // Only two failed guesses precede the winning code, below the guess cap.
    const results = [];
    for (const code of codes) results.push(await checkCode(email, code));
    expect(results.filter(r => r.ok)).toHaveLength(1);
  });
});

describe("verification and registration", () => {
  it("verification never creates an account or grants a session", async () => {
    const email = freshEmail(); await ticketFor(email);
    expect(await sql`SELECT id FROM users WHERE email = ${email}`).toHaveLength(0);
    const id = await makeUser(); created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;
    const code = await issueCode(email, null);
    const result = await anon("/auth/otp/verify", { email, code });
    expect(result.body.data.registration_required).toBe(true);
    expect(result.body.data.token).toBeUndefined();
    expect(result.res.headers.get("set-cookie")).toBeNull();
  });
  it("creates an email/password account without DOB and returns a private session cookie", async () => {
    const result = await register();
    const [row] = await sql`SELECT dob, password_hash, firebase_uid FROM users WHERE id = ${result.user.id}`;
    expect(row!.dob).toBeNull(); expect(row!.firebase_uid).toBeNull();
    expect(row!.password_hash).not.toContain(password);
    expect(await verifyPassword(password, row!.password_hash as string)).toBe(true);
    expect((await anon("/auth/me", undefined, result.token)).status).toBe(200);
  });
  it("rejects short passwords and requires email proof even with a dev/Firebase identity", async () => {
    const email = freshEmail(); const ticket = await ticketFor(email);
    expect((await anon("/auth/register", { signup_ticket: ticket, display_name: "New", password: "short" })).status).toBe(400);
    expect((await anon("/auth/register", { display_name: "New", password })).status).toBe(400);
    expect((await anon("/auth/register", { signup_ticket: "forged", display_name: "New", password })).status).toBe(401);
  });
  it("consumes registration tickets once and prevents concurrent duplicate accounts", async () => {
    const email = freshEmail(); const ticket = await ticketFor(email);
    const body = { signup_ticket: ticket, display_name: "New Person", password };
    const results = await Promise.all([anon("/auth/register", body), anon("/auth/register", body)]);
    const success = results.find(r => r.status === 201)!;
    expect(success).toBeDefined(); created.push(success.body.data.user.id);
    expect(results.filter(r => r.status === 201)).toHaveLength(1);
    expect(results.find(r => r !== success)!.status).toBe(401);
    expect(await sql`SELECT id FROM users WHERE email = ${email}`).toHaveLength(1);
  });
  it("registration cannot overwrite an existing password", async () => {
    const account = await register();
    const ticket = await ticketFor(account.email);
    expect((await anon("/auth/register", { signup_ticket: ticket, display_name: "Other", password: replacement })).status).toBe(409);
    expect((await anon("/auth/login", { email: account.email, password })).status).toBe(200);
  });
  it("accepts long valid addresses whose verification tickets exceed 400 characters", async () => {
    const email = `${"a".repeat(60)}@${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.test`;
    emails.push(email);
    const result = await register(email);
    expect(result.ticket.length).toBeGreaterThan(400);
  });
  it("rejects wrong, expired, reused and malformed codes", async () => {
    const email = freshEmail(); const code = await issueCode(email, null);
    const wrong = code === "000000" ? "111111" : "000000";
    expect((await anon("/auth/otp/verify", { email, code: wrong })).status).toBe(401);
    expect((await anon("/auth/otp/verify", { email, code: "12345" })).status).toBe(400);
    expect((await anon("/auth/otp/verify", { email, code })).status).toBe(200);
    expect((await anon("/auth/otp/verify", { email, code })).status).toBe(401);
    const next = await issueCode(email, null);
    await sql`UPDATE auth_codes SET expires_at = NOW() - interval '1 minute' WHERE email = ${email}`;
    expect((await anon("/auth/otp/verify", { email, code: next })).status).toBe(401);
  });
  it("enforces guess limits under concurrency", async () => {
    const email = freshEmail(); const code = await issueCode(email, null);
    const wrong = code === "000000" ? "111111" : "000000";
    await Promise.all(Array.from({ length: 12 }, () => checkCode(email, wrong)));
    const [row] = await sql`SELECT attempts FROM auth_codes WHERE email = ${email}`;
    expect(row!.attempts).toBe(MAX_ATTEMPTS);
    expect((await checkCode(email, code)).ok).toBe(false);
  });
  it("allows only one concurrent verification", async () => {
    const email = freshEmail(); const code = await issueCode(email, null);
    const results = await Promise.all(Array.from({ length: 8 }, () => checkCode(email, code)));
    expect(results.filter(r => r.ok)).toHaveLength(1);
  });
  it("keeps registration and recovery codes isolated", async () => {
    const email = freshEmail(); const code = await issueCode(email, null);
    expect((await checkCode(email, code, new Date(), "recovery")).ok).toBe(false);
    expect((await checkCode(email, code)).ok).toBe(true);
  });
});

describe("password sign-in and recovery", () => {
  it("signs in using password, normalizes email, sets cookie, and rejects wrong/unknown accounts identically", async () => {
    const account = await register();
    const signedIn = await anon("/auth/login", { email: account.email.toUpperCase(), password });
    expect(signedIn.status).toBe(200);
    expect(signedIn.res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
    expect(JSON.stringify(signedIn.body)).not.toContain("password_hash");
    const wrong = await anon("/auth/login", { email: account.email, password: replacement });
    const missing = await anon("/auth/login", { email: freshEmail(), password: replacement });
    expect(wrong.status).toBe(401); expect(missing.body).toEqual(wrong.body);
  });
  it("limits password attempts before hashing", async () => {
    const email = freshEmail();
    await sql`INSERT INTO login_attempts(email) SELECT ${email} FROM generate_series(1,12)`;
    expect((await anon("/auth/login", { email, password })).status).toBe(429);
  });
  it("recovers a legacy OTP-only account and revokes every session", async () => {
    const email = freshEmail(); const id = await makeUser(); created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;
    const oldSession = await createSession(id, "test");
    expect((await anon("/auth/login", { email, password })).status).toBe(401);
    const ticket = await ticketFor(email, "recovery");
    expect((await anon("/auth/password/reset", { recovery_ticket: ticket, password })).status).toBe(200);
    expect((await anon("/auth/me", undefined, oldSession.token)).status).toBe(401);
    expect((await anon("/auth/login", { email, password })).status).toBe(200);
    expect((await anon("/auth/password/reset", { recovery_ticket: ticket, password: replacement })).status).toBe(401);
  });
  it("reset changes password, invalidates existing sessions and outstanding recovery codes", async () => {
    const account = await register();
    const ticket = await ticketFor(account.email, "recovery");
    const laterCode = await issueCode(account.email, null, new Date(), "recovery");
    expect((await anon("/auth/password/reset", { recovery_ticket: ticket, password: replacement })).status).toBe(200);
    expect((await checkCode(account.email, laterCode, new Date(), "recovery")).ok).toBe(false);
    expect((await anon("/auth/me", undefined, account.token)).status).toBe(401);
    expect((await anon("/auth/login", { email: account.email, password })).status).toBe(401);
    expect((await anon("/auth/login", { email: account.email, password: replacement })).status).toBe(200);
  });
  it("rejects other previously issued recovery tickets after a reset", async () => {
    const email = freshEmail(); const id = await makeUser(); created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;
    const first = await ticketFor(email, "recovery"); const second = await ticketFor(email, "recovery");
    expect((await anon("/auth/password/reset", { recovery_ticket: first, password })).status).toBe(200);
    expect((await anon("/auth/password/reset", { recovery_ticket: second, password: replacement })).status).toBe(401);
  });
  it("rejects recovery proof issued before a reset even if the ticket is minted afterward", async () => {
    const account = await register();
    const code = await issueCode(account.email, null, new Date(), "recovery");
    const proof = await checkCode(account.email, code, new Date(), "recovery");
    expect(proof.ok).toBe(true);
    if (!proof.ok) throw new Error("expected verified proof");
    const resetTicket = await ticketFor(account.email, "recovery");
    expect((await anon("/auth/password/reset", { recovery_ticket: resetTicket, password: replacement })).status).toBe(200);
    const delayedTicket = issueSignupTicket(account.email, new Date(), "recovery", proof.issued_at);
    expect((await anon("/auth/password/reset", { recovery_ticket: delayedTicket, password })).status).toBe(401);
  });
  it("recovery never creates an account and gives a generic result", async () => {
    const email = freshEmail(); const ticket = await ticketFor(email, "recovery");
    expect((await anon("/auth/password/reset", { recovery_ticket: ticket, password })).status).toBe(200);
    expect(await sql`SELECT id FROM users WHERE email = ${email}`).toHaveLength(0);
  });
  it("rejects purpose substitution in both directions", async () => {
    const signup = issueSignupTicket(freshEmail());
    const recovery = issueSignupTicket(freshEmail(), new Date(), "recovery");
    expect((await anon("/auth/password/reset", { recovery_ticket: signup, password })).status).toBe(401);
    expect((await anon("/auth/register", { signup_ticket: recovery, display_name: "No", password })).status).toBe(401);
  });
  it("logout revokes sessions and a member session never grants admin", async () => {
    const account = await register();
    expect((await anon("/admin/users", undefined, account.token)).status).toBe(403);
    expect((await anon("/auth/logout", {}, account.token)).status).toBe(200);
    expect((await anon("/auth/me", undefined, account.token)).status).toBe(401);
  });
  it("logout revokes the explicit Session header when another session cookie is present", async () => {
    const id = await makeUser(); created.push(id);
    const explicit = await createSession(id, "explicit-session");
    const cookie = await createSession(id, "other-browser-session");
    const headers = { authorization: `sEsSiOn ${explicit.token}`, cookie: `wibez_session=${cookie.token}` };
    expect((await app.request("/auth/me", { headers })).status).toBe(200);
    expect((await app.request("/auth/logout", { method: "POST", headers })).status).toBe(200);
    expect((await anon("/auth/me", undefined, explicit.token)).status).toBe(401);
    expect((await anon("/auth/me", undefined, cookie.token)).status).toBe(200);
  });
  it("logout still revokes a cookie-only session", async () => {
    const id = await makeUser(); created.push(id);
    const session = await createSession(id, "cookie-only");
    const res = await app.request("/auth/logout", { method: "POST", headers: { cookie: `wibez_session=${session.token}` } });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("Max-Age=0");
    expect((await anon("/auth/me", undefined, session.token)).status).toBe(401);
  });
});

describe("password and ticket primitives", () => {
  it("uses unique salts and checks complete passwords without trimming", async () => {
    const a = await hashPassword(password), b = await hashPassword(password);
    expect(a).not.toBe(b); expect(await verifyPassword(password, a)).toBe(true);
    expect(await verifyPassword(password + " ", a)).toBe(false);
    expect(await verifyPassword(password, null)).toBe(false);
  });
  it("tickets are signed, expiring, purpose-bound and reject trailing components", () => {
    const ticket = issueSignupTicket("ray@example.com");
    expect(readSignupTicket(ticket)).toBe("ray@example.com");
    expect(readTicket(ticket, "recovery")).toBeNull();
    expect(readSignupTicket(ticket + ".extra")).toBeNull();
    expect(readSignupTicket("forged." + ticket.split(".")[1])).toBeNull();
    expect(readSignupTicket(issueSignupTicket("ray@example.com", new Date(0)))).toBeNull();
  });
});
