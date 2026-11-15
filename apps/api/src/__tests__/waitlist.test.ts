import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { app, post } from "./helpers";
import { WAITLIST_MAX_PER_IP } from "../routes/waitlist";

/** POST /waitlist (migration 0028): public, consent-gated, no enumeration. */

const domain = `${randomUUID().slice(0, 8)}.waitlist-test.wibez.test`;
const testIps: string[] = [];

afterEach(() => { vi.unstubAllEnvs(); });
afterAll(async () => {
  await sql`DELETE FROM waitlist_signups WHERE email LIKE ${`%@${domain}`}`;
  if (testIps.length) await sql`DELETE FROM waitlist_attempts WHERE request_ip = ANY(${testIps})`;
  await sql.end();
});

/** Sends from a given client IP, as a trusted proxy would report it. */
async function postFrom(ip: string, body: unknown) {
  vi.stubEnv("TRUST_PROXY", "true");
  const res = await app.request("/waitlist", {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
}

describe("POST /waitlist", () => {
  it("works with no authentication at all", async () => {
    const r = await post(null, "/waitlist", { email: `first@${domain}`, consent: true, source: "landing" });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ data: { ok: true } });
    const [row] = await sql`SELECT email, source, consent_at FROM waitlist_signups WHERE email = ${`first@${domain}`}`;
    expect(row).toMatchObject({ email: `first@${domain}`, source: "landing" });
    expect(row!.consent_at).toBeTruthy();
  });

  it("answers a duplicate exactly as it answered the first, and keeps one row", async () => {
    const address = `dupe@${domain}`;
    const first = await post(null, "/waitlist", { email: address, consent: true });
    const again = await post(null, "/waitlist", { email: `  DUPE@${domain.toUpperCase()} `, consent: true });
    expect(again.status).toBe(first.status);
    expect(again.body).toEqual(first.body);
    const rows = await sql`SELECT email FROM waitlist_signups WHERE email = ${address}`;
    expect(rows).toHaveLength(1);
  });

  it.each([
    ["missing", {}],
    ["false", { consent: false }],
    ["the string true", { consent: "true" }],
  ])("rejects consent that is %s, and stores nothing", async (_label, extra) => {
    const address = `noconsent-${randomUUID().slice(0, 6)}@${domain}`;
    const r = await post(null, "/waitlist", { email: address, ...extra });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("consent_required");
    expect(await sql`SELECT 1 FROM waitlist_signups WHERE email = ${address}`).toHaveLength(0);
  });

  it("rejects a malformed address", async () => {
    const r = await post(null, "/waitlist", { email: "not-an-address", consent: true });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_body");
  });

  it("rate-limits one IP without affecting another, and stores no IP with an address", async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 250) + 1}`;
    const otherIp = `203.0.113.${Math.floor(Math.random() * 250) + 1}`;
    testIps.push(ip, otherIp);
    await sql`DELETE FROM waitlist_attempts WHERE request_ip = ANY(${[ip, otherIp]})`;
    for (let i = 0; i < WAITLIST_MAX_PER_IP; i++) {
      expect((await postFrom(ip, { email: `rate-${i}@${domain}`, consent: true })).status).toBe(200);
    }
    const limited = await postFrom(ip, { email: `rate-over@${domain}`, consent: true });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe("rate_limited");
    expect(await sql`SELECT 1 FROM waitlist_signups WHERE email = ${`rate-over@${domain}`}`).toHaveLength(0);
    expect((await postFrom(otherIp, { email: `rate-other@${domain}`, consent: true })).status).toBe(200);
    const columns = await sql`SELECT column_name FROM information_schema.columns WHERE table_name = 'waitlist_signups'`;
    expect(columns.map((c) => c.column_name).sort()).toEqual(["consent_at", "created_at", "email", "id", "source"]);
  });
});
