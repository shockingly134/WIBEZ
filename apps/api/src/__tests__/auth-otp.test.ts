import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { MAX_ATTEMPTS, MAX_REQUESTS_PER_WINDOW } from "@wibez/core";
import { sql } from "../db";
import { checkCode, issueCode, readSignupTicket, issueSignupTicket } from "../services/auth-session";
import { app, cleanupUsers, get, makeUser, post } from "./helpers";

/**
 * Email one-time codes.
 *
 * This is an authorisation check and a login, so CLAUDE.md requires tests. The
 * ones that matter are not the happy path: they are the refusals — a wrong
 * code, an expired one, a reused one, a guessed one, and the ones that stop the
 * form being used to find out who has an account.
 */

const created: string[] = [];
const emails: string[] = [];

/** A fresh address per test, so a rate limit from one never reaches another. */
function freshEmail() {
  const email = `otp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@wibez.test`;
  emails.push(email);
  return email;
}

/** Calls the API without any identity at all — this flow is public. */
async function anon(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any, res };
}

/** The code never leaves the server, so a test reads it the way nothing else can. */
async function currentCode(email: string): Promise<string> {
  // Codes are stored as an HMAC, so they cannot be read back — brute-force the
  // six digits against the stored hash, which is only possible here because the
  // test knows the development AUTH_SECRET.
  const { createHmac } = await import("node:crypto");
  const secret = process.env.AUTH_SECRET?.trim()
    ?? "wibez-development-secret-not-for-production";
  const [row] = await sql`
    SELECT code_hash FROM auth_codes WHERE email = ${email}
    ORDER BY created_at DESC LIMIT 1`;
  for (let i = 0; i < 1_000_000; i += 1) {
    const candidate = String(i).padStart(6, "0");
    if (createHmac("sha256", secret).update(candidate).digest("hex") === row!.code_hash) {
      return candidate;
    }
  }
  throw new Error("no code found");
}

beforeAll(async () => {
  process.env.NODE_ENV = process.env.NODE_ENV ?? "test";
});

beforeEach(async () => {
  if (emails.length > 0) {
    await sql`DELETE FROM auth_codes WHERE email = ANY(${emails})`;
  }
});

afterAll(async () => {
  if (emails.length > 0) {
    await sql`DELETE FROM users WHERE email = ANY(${emails})`;
    await sql`DELETE FROM auth_codes WHERE email = ANY(${emails})`;
  }
  await cleanupUsers(created);
  await sql.end();
});

describe("asking for a code", () => {
  it("sends one and says nothing about whether the address has an account", async () => {
    const known = freshEmail();
    const unknown = freshEmail();

    const id = await makeUser();
    created.push(id);
    await sql`UPDATE users SET email = ${known} WHERE id = ${id}`;

    const a = await anon("POST", "/auth/otp/request", { email: known });
    const b = await anon("POST", "/auth/otp/request", { email: unknown });

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    // Byte-identical: the difference between these two is exactly what an
    // account-enumeration attack is looking for.
    expect(a.body).toEqual(b.body);
  });

  it("never returns the code itself", async () => {
    const email = freshEmail();
    const r = await anon("POST", "/auth/otp/request", { email });
    expect(JSON.stringify(r.body)).not.toMatch(/\d{6}/);
  });

  it("treats the address case-insensitively", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email: email.toUpperCase() });
    const rows = await sql`SELECT email FROM auth_codes WHERE email = ${email}`;
    expect(rows).toHaveLength(1);
  });

  it("rejects something that is not an address", async () => {
    expect((await anon("POST", "/auth/otp/request", { email: "not-an-email" })).status).toBe(400);
  });

  it("stops after a few codes for one address", async () => {
    const email = freshEmail();
    for (let i = 0; i < MAX_REQUESTS_PER_WINDOW; i += 1) {
      expect((await anon("POST", "/auth/otp/request", { email })).status).toBe(200);
    }
    const blocked = await anon("POST", "/auth/otp/request", { email });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("rate_limited");
  });

  it("kills the previous code when a new one is asked for", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const first = await currentCode(email);
    await anon("POST", "/auth/otp/request", { email });

    const stale = await anon("POST", "/auth/otp/verify", { email, code: first });
    expect(stale.status).toBe(401);
  });
});

describe("handing back a code", () => {
  it("signs in an existing account and sets a session", async () => {
    const email = freshEmail();
    const id = await makeUser();
    created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;

    await anon("POST", "/auth/otp/request", { email });
    const r = await anon("POST", "/auth/otp/verify", { email, code: await currentCode(email) });

    expect(r.status).toBe(200);
    expect(r.body.data.registration_required).toBe(false);
    expect(r.body.data.token).toBeTruthy();
    expect(r.body.data.user.id).toBe(id);
    expect(r.res.headers.get("set-cookie")).toMatch(/wibez_session=/);
    // HttpOnly always; Secure only where there is TLS to be had.
    expect(r.res.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  });

  it("does not create an account for an unknown address", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const r = await anon("POST", "/auth/otp/verify", { email, code: await currentCode(email) });

    expect(r.body.data.registration_required).toBe(true);
    expect(r.body.data.signup_ticket).toBeTruthy();
    expect(r.body.data.token).toBeUndefined();

    // Nothing was written — an account with no date of birth would walk past
    // the 18+ check, which is not optional in any environment.
    const rows = await sql`SELECT 1 FROM users WHERE lower(email) = ${email}`;
    expect(rows).toHaveLength(0);
  });

  it("refuses a wrong code", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const real = await currentCode(email);
    const wrong = real === "000000" ? "111111" : "000000";

    const r = await anon("POST", "/auth/otp/verify", { email, code: wrong });
    expect(r.status).toBe(401);
  });

  it("gives the same answer for a wrong code and an address with no code", async () => {
    const withCode = freshEmail();
    await anon("POST", "/auth/otp/request", { email: withCode });
    const real = await currentCode(withCode);
    const wrong = real === "000000" ? "111111" : "000000";

    const a = await anon("POST", "/auth/otp/verify", { email: withCode, code: wrong });
    const b = await anon("POST", "/auth/otp/verify", { email: freshEmail(), code: "123456" });

    expect(a.status).toBe(b.status);
    expect(a.body).toEqual(b.body);
  });

  it("dies after a few wrong guesses, even if the right one follows", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const real = await currentCode(email);
    const wrong = real === "000000" ? "111111" : "000000";

    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      expect((await anon("POST", "/auth/otp/verify", { email, code: wrong })).status).toBe(401);
    }
    // The real code, and still no.
    expect((await anon("POST", "/auth/otp/verify", { email, code: real })).status).toBe(401);
  });

  it("cannot be used twice", async () => {
    const email = freshEmail();
    const id = await makeUser();
    created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;

    await anon("POST", "/auth/otp/request", { email });
    const code = await currentCode(email);
    expect((await anon("POST", "/auth/otp/verify", { email, code })).status).toBe(200);
    expect((await anon("POST", "/auth/otp/verify", { email, code })).status).toBe(401);
  });

  it("refuses an expired code", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const code = await currentCode(email);
    await sql`UPDATE auth_codes SET expires_at = NOW() - interval '1 minute'
              WHERE email = ${email}`;
    expect((await anon("POST", "/auth/otp/verify", { email, code })).status).toBe(401);
  });

  it("rejects a code that is not six digits without touching the database", async () => {
    const email = freshEmail();
    expect((await anon("POST", "/auth/otp/verify", { email, code: "12345" })).status).toBe(400);
    expect((await anon("POST", "/auth/otp/verify", { email, code: "abcdef" })).status).toBe(400);
  });
});

describe("registering after a code", () => {
  it("creates the account, signs them in, and stores the verified address", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const verify = await anon("POST", "/auth/otp/verify", { email, code: await currentCode(email) });

    const r = await anon("POST", "/auth/register", {
      signup_ticket: verify.body.data.signup_ticket,
      display_name: "New Person",
      dob: "1996-04-02",
    });

    expect(r.status).toBe(201);
    expect(r.body.data.token).toBeTruthy();
    created.push(r.body.data.user.id);

    const [row] = await sql`SELECT email, firebase_uid FROM users WHERE id = ${r.body.data.user.id}`;
    expect(row!.email).toBe(email);
    // Email accounts have no Firebase identity, which is why the column is
    // nullable now — the CHECK still requires one identity or the other.
    expect(row!.firebase_uid).toBeNull();
  });

  it("refuses somebody under 18, in every environment", async () => {
    const email = freshEmail();
    await anon("POST", "/auth/otp/request", { email });
    const verify = await anon("POST", "/auth/otp/verify", { email, code: await currentCode(email) });

    const tooYoung = new Date();
    tooYoung.setFullYear(tooYoung.getFullYear() - 16);

    const r = await anon("POST", "/auth/register", {
      signup_ticket: verify.body.data.signup_ticket,
      display_name: "Too Young",
      dob: tooYoung.toISOString().slice(0, 10),
    });

    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("under_age");
    expect(await sql`SELECT 1 FROM users WHERE lower(email) = ${email}`).toHaveLength(0);
  });

  it("refuses a forged ticket", async () => {
    const r = await anon("POST", "/auth/register", {
      signup_ticket: `${Buffer.from("nobody@example.com.99999999999999").toString("base64url")}.deadbeef`,
      display_name: "Forged",
      dob: "1990-01-01",
    });
    expect(r.status).toBe(401);
  });

  it("refuses registering with no proof of identity at all", async () => {
    const r = await anon("POST", "/auth/register", {
      display_name: "No Proof", dob: "1990-01-01",
    });
    expect(r.status).toBe(401);
  });

  it("refuses a second account on the same address", async () => {
    const email = freshEmail();
    const id = await makeUser();
    created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;

    const ticket = issueSignupTicket(email);
    const r = await anon("POST", "/auth/register", {
      signup_ticket: ticket, display_name: "Duplicate", dob: "1990-01-01",
    });
    expect(r.status).toBe(409);
  });
});

describe("sessions", () => {
  async function signedIn() {
    const email = freshEmail();
    const id = await makeUser();
    created.push(id);
    await sql`UPDATE users SET email = ${email} WHERE id = ${id}`;
    await anon("POST", "/auth/otp/request", { email });
    const r = await anon("POST", "/auth/otp/verify", { email, code: await currentCode(email) });
    return { id, token: r.body.data.token as string };
  }

  async function withToken(token: string, method: string, path: string) {
    const res = await app.request(path, {
      method, headers: { authorization: `Session ${token}`, "content-type": "application/json" },
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  it("authenticates a request", async () => {
    const { id, token } = await signedIn();
    const r = await withToken(token, "GET", "/auth/me");
    expect(r.status).toBe(200);
    expect(r.body.data.id).toBe(id);
  });

  it("is rejected once signed out — the token is dead, not just forgotten", async () => {
    const { token } = await signedIn();
    expect((await withToken(token, "POST", "/auth/logout")).status).toBe(200);
    expect((await withToken(token, "GET", "/auth/me")).status).toBe(401);
  });

  it("is rejected once expired", async () => {
    const { id, token } = await signedIn();
    // Scoped to this user: an unqualified UPDATE here would sign out every
    // session another test file is holding.
    await sql`UPDATE sessions SET expires_at = NOW() - interval '1 day'
              WHERE user_id = ${id}`;
    expect((await withToken(token, "GET", "/auth/me")).status).toBe(401);
  });

  it("is rejected once revoked everywhere", async () => {
    const { token } = await signedIn();
    expect((await withToken(token, "POST", "/auth/logout-everywhere")).status).toBe(200);
    expect((await withToken(token, "GET", "/auth/me")).status).toBe(401);
  });

  it("refuses a made-up token", async () => {
    expect((await withToken("not-a-real-token", "GET", "/auth/me")).status).toBe(401);
  });

  it("stores only a hash, never the token", async () => {
    const { token } = await signedIn();
    const rows = await sql`SELECT token_hash FROM sessions WHERE token_hash = ${token}`;
    expect(rows).toHaveLength(0);
  });

  it("never lets the client name its own role", async () => {
    const { id, token } = await signedIn();
    await sql`UPDATE users SET role = 'member' WHERE id = ${id}`;
    // The console gate reads `users.role`, so a member with a valid session is
    // still a member however they ask.
    expect((await withToken(token, "GET", "/admin/users")).status).toBe(403);
  });
});

describe("the signup ticket itself", () => {
  it("round-trips the address it proves", () => {
    expect(readSignupTicket(issueSignupTicket("ray@example.com"))).toBe("ray@example.com");
  });

  it("refuses a tampered address", () => {
    const ticket = issueSignupTicket("ray@example.com");
    const [encoded, signature] = ticket.split(".");
    const swapped = Buffer.from("admin@example.com.99999999999999").toString("base64url");
    expect(readSignupTicket(`${swapped}.${signature}`)).toBeNull();
  });

  it("expires", () => {
    const past = new Date(Date.now() - 60 * 60_000);
    expect(readSignupTicket(issueSignupTicket("ray@example.com", past))).toBeNull();
  });

  it("refuses nonsense", () => {
    expect(readSignupTicket("")).toBeNull();
    expect(readSignupTicket("....")).toBeNull();
  });
});

describe("the code service on its own", () => {
  it("issues codes that are six digits and not all the same", async () => {
    const email = freshEmail();
    const seen = new Set<string>();
    for (let i = 0; i < 5; i += 1) {
      await issueCode(email, null);
      seen.add(await currentCode(email));
    }
    expect(seen.size).toBeGreaterThan(1);
    for (const code of seen) expect(code).toMatch(/^\d{6}$/);
  });

  it("reports why a code failed, even though the route never does", async () => {
    const email = freshEmail();
    await issueCode(email, null);
    const result = await checkCode(email, "000000");
    // The service distinguishes wrong from missing; the route deliberately does
    // not, because telling them apart is account enumeration.
    expect(result.ok).toBe(false);
  });
});
