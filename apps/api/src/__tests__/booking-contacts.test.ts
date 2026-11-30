import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { cronTick } from "../services/cron";
import { purgeBookingContacts } from "../services/booking-contacts";
import { del, get, post } from "./helpers";
import { moneyFixture, type MoneyFixture } from "./money-helpers";

/**
 * Venue contact details (docs/PLAN-LIFECYCLE.md, Venue details). Personal data:
 * collected only when the admin asks for a booking, with consent naming the
 * venue, read only by the current organiser and a platform admin, and deleted.
 */
let f: MoneyFixture;
beforeAll(async () => { f = await moneyFixture("Contact"); });
afterAll(async () => {
  // Handover history has no cascade, so it goes before the plans it points at.
  await sql`DELETE FROM plan_organiser_transfers WHERE request_id IN (SELECT id FROM activity_requests WHERE group_id=${f.groupId}::uuid)`;
  await f.cleanup();
  await sql.end();
});

const VENUE = "Contact hall";
/** Values that must never turn up anywhere but the organiser's and the admin's contact views. */
const SECRET = { name: "Zebedee Quillfeather", phone: "+6598761234", email: "zq.secret@example.com" };
const typed = { name: SECRET.name, phone: "9876 1234", email: SECRET.email };
const LEAKS = ["Zebedee", "Quillfeather", "98761234", "9876 1234", "zq.secret"];
const leaked = (value: unknown) => LEAKS.filter((s) => JSON.stringify(value).includes(s));

const ask = (id: string, fields: unknown = ["name", "phone", "email"], extra: Record<string, unknown> = {}, as = f.admin) =>
  post(as, `/admin/requests/${id}/contact-request`, { fields, ...extra });
const read = (id: string, as: string) => get(as, `/requests/${id}/contact-request`);
const answer = (id: string, as: string, body: Record<string, unknown>) => post(as, `/requests/${id}/contact-request/respond`, body);
const share = async (id: string, as: string, contactId: string, values: Record<string, unknown> = typed) =>
  answer(id, as, { consent: true, contact_request_id: contactId, ...values });
const adminBlock = async (id: string) => (await get(f.admin, `/admin/requests/${id}`)).body.data.contact;
const rows = (id: string) => sql`SELECT * FROM booking_contacts WHERE request_id=${id}::uuid ORDER BY requested_at, id`;
const noDetails = async (id: string) => {
  for (const row of await rows(id)) {
    expect([row.contact_name, row.contact_phone, row.contact_email]).toEqual([null, null, null]);
  }
};
/** Moves a plan's time, as an accepted proposal does. */
const moveTo = (id: string, start: number, end: number | null) => sql`UPDATE activity_requests
  SET preferred_windows=${JSON.stringify([{ start: new Date(start).toISOString(), ...(end ? { end: new Date(end).toISOString() } : {}), preference: 0 }])},
      selected_window_index=0 WHERE id=${id}::uuid`;
const HOUR = 3_600_000;

/** An accepted plan whose organiser has shared all three details. */
async function shared() {
  const plan = await f.accepted();
  const asked = await ask(plan.id);
  expect(asked.status).toBe(201);
  const done = await share(plan.id, plan.organiser, asked.body.data.id);
  expect(done.status).toBe(200);
  return { ...plan, contactId: asked.body.data.id as string };
}

describe("asking for contact details", () => {
  it("is the admin's alone, and only once a booking needs them", async () => {
    const plan = await f.accepted();
    expect((await ask(plan.id, ["phone"], {}, plan.organiser)).body.error.code).toBe("admin_required");
    for (const fields of [[], ["nric"], ["phone", "phone"], undefined]) {
      expect((await ask(plan.id, fields ?? null)).body.error.code).toBe("invalid_body");
    }
    const early = await post(plan.organiser, `/groups/${f.groupId}/requests`, {
      activity_type: "badminton", title: "Contact too early", venue_preference: VENUE,
      preferred_windows: [{ start: new Date(Date.now() + 7 * 24 * HOUR).toISOString(), end: new Date(Date.now() + 7 * 24 * HOUR + HOUR).toISOString(), preference: 0 }],
      headcount_requested: 2, budget_per_head_cents: 9000,
    });
    expect((await ask(early.body.data.id)).body.error.code).toBe("contact_wrong_stage");
    expect(await rows(early.body.data.id)).toHaveLength(0);
  });

  it("names the plan's venue, holds nothing yet, and allows one live request", async () => {
    const plan = await f.accepted();
    const asked = await ask(plan.id, ["phone"], { reason: "The hall rings if a court floods." });
    expect(asked.body.data).toMatchObject({ venue_name: VENUE, fields: ["phone"], status: "requested", contact: null });
    expect((await ask(plan.id)).body.error.code).toBe("contact_in_progress");
    expect((await read(plan.id, plan.organiser)).body.data).toMatchObject({
      venue_name: VENUE, fields: ["phone"], reason: "The hall rings if a court floods.", status: "requested", contact: null,
      consent_text_preview: `I agree that WIBEZ may give my phone number to ${VENUE} for this booking only. WIBEZ deletes it after the event.`,
    });
  });

  it("tells only the organiser, privately, with nothing but the plan's title", async () => {
    const plan = await f.accepted();
    const asked = await ask(plan.id);
    const notes = await sql`SELECT user_id, title, body, group_id, url FROM notifications WHERE dedupe_key=${`contact:${asked.body.data.id}:asked`}`;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ user_id: plan.organiser, body: "Contact outing", group_id: null, url: `/requests/${plan.id}` });
  });

  it("works for a booked plan too, tied to its booking", async () => {
    const plan = await f.booked();
    const asked = await ask(plan.id, ["name"]);
    expect(asked.status).toBe(201);
    const [booking] = await sql`SELECT id FROM bookings WHERE request_id=${plan.id}::uuid`;
    expect((await rows(plan.id))[0]!.booking_id).toBe(booking!.id);
  });

  it("is tied to the booking made after it", async () => {
    const plan = await shared();
    await f.pay(plan.id);
    expect((await f.book(plan.id)).status).toBe(201);
    const [booking] = await sql`SELECT id FROM bookings WHERE request_id=${plan.id}::uuid`;
    expect((await rows(plan.id))[0]).toMatchObject({ booking_id: booking!.id, status: "provided", contact_phone: SECRET.phone });
  });
});

describe("who can see and answer", () => {
  it("is the current organiser: no member, group owner, stranger or admin on this route", async () => {
    const plan = await shared();
    for (const user of [f.member, f.owner, f.outsider, f.admin]) {
      const seen = await read(plan.id, user);
      expect(seen.status).toBe(403);
      expect(leaked(seen.body)).toEqual([]);
      expect((await share(plan.id, user, plan.contactId)).status).toBe(403);
    }
    expect((await read(plan.id, plan.organiser)).body.data.contact).toEqual(SECRET);
    expect((await adminBlock(plan.id)).contact).toEqual(SECRET);
    expect((await get(plan.organiser, `/admin/requests/${plan.id}`)).status).toBe(403);
  });

  it("is nothing when the admin never asked", async () => {
    const plan = await f.accepted();
    expect((await read(plan.id, plan.organiser)).body.data).toBeNull();
    expect(await adminBlock(plan.id)).toBeNull();
    expect((await answer(plan.id, plan.organiser, { consent: false, contact_request_id: "3f0f2a52-9a3c-4f0e-9a55-1f9a0f6b8c11" })).body.error.code).toBe("contact_not_open");
  });
});

describe("consent", () => {
  it("stores the sentence naming the venue, word for word, with the time", async () => {
    const plan = await shared();
    const [row] = await rows(plan.id);
    expect(row).toMatchObject({
      status: "provided", venue_name: VENUE, contact_name: SECRET.name, contact_phone: SECRET.phone, contact_email: SECRET.email,
      consent_text: `I agree that WIBEZ may give my name, my phone number and my email address to ${VENUE} for this booking only. WIBEZ deletes them after the event.`,
    });
    expect(row!.consented_at).not.toBeNull();
    expect((await read(plan.id, plan.organiser)).body.data.consent_text).toBe(row!.consent_text);
  });

  it("takes exactly the fields asked for, and never repeats a bad value back", async () => {
    const plan = await f.accepted();
    const id = (await ask(plan.id, ["phone"])).body.data.id as string;
    const cases: [Record<string, unknown>, string][] = [
      [{}, "contact_fields_required"],
      [{ phone: "9876 1234", name: SECRET.name }, "contact_field_not_requested"],
      [{ phone: "12345678" }, "invalid_phone"],
      [{ phone: "98761234 Quillfeather" }, "invalid_phone"],
      [{ phone: "98761234", nric: "S1234567D" }, "invalid_body"],
    ];
    for (const [values, code] of cases) {
      const done = await share(plan.id, plan.organiser, id, values);
      expect([done.status, done.body.error.code]).toEqual([400, code]);
      expect(leaked(done.body)).toEqual([]);
      expect(JSON.stringify(done.body)).not.toContain("12345678");
    }
    expect((await rows(plan.id))[0]).toMatchObject({ status: "requested", contact_phone: null, consent_text: null });

    const email = await f.accepted();
    const emailId = (await ask(email.id, ["email"])).body.data.id as string;
    expect((await share(email.id, email.organiser, emailId, { email: "zq.secret@" })).body.error.code).toBe("invalid_email");
  });

  it("answers only the request the organiser was shown, once", async () => {
    const plan = await f.accepted();
    const id = (await ask(plan.id)).body.data.id as string;
    expect((await share(plan.id, plan.organiser, "3f0f2a52-9a3c-4f0e-9a55-1f9a0f6b8c11")).body.error.code).toBe("contact_not_open");
    expect((await share(plan.id, plan.organiser, id)).status).toBe(200);
    expect((await share(plan.id, plan.organiser, id, { ...typed, phone: "91112222" })).body.error.code).toBe("contact_not_open");
    expect((await answer(plan.id, plan.organiser, { consent: false, contact_request_id: id })).body.error.code).toBe("contact_not_open");
    expect((await rows(plan.id))[0]!.contact_phone).toBe(SECRET.phone);
  });

  it("can be refused: nothing is stored, and the admin uses the company email", async () => {
    const plan = await f.accepted();
    await f.pay(plan.id);
    const id = (await ask(plan.id)).body.data.id as string;
    expect((await post(f.admin, `/admin/requests/${plan.id}/contact-request/company-email`, {})).body.error.code).toBe("contact_not_declined");
    const no = await answer(plan.id, plan.organiser, { consent: false, contact_request_id: id });
    expect(no.body.data).toMatchObject({ status: "declined", contact: null, consent_text: null });
    await noDetails(plan.id);
    const [told] = await sql`SELECT body FROM notifications WHERE user_id=${f.admin} AND dedupe_key=${`contact:${id}:declined`}`;
    expect(told!.body).toBe("Contact outing");
    expect((await post(plan.organiser, `/admin/requests/${plan.id}/contact-request/company-email`, {})).status).toBe(403);
    const used = await post(f.admin, `/admin/requests/${plan.id}/contact-request/company-email`, {});
    expect(used.body.data.status).toBe("company_email");
    expect((await read(plan.id, plan.organiser)).body.data.status).toBe("company_email");
  });

  it("can be refused and the plan cancelled by the admin, with a full refund", async () => {
    const plan = await f.accepted();
    await f.pay(plan.id);
    const id = (await ask(plan.id)).body.data.id as string;
    await answer(plan.id, plan.organiser, { consent: false, contact_request_id: id });
    expect((await post(f.admin, `/admin/requests/${plan.id}/transition`, { to: "declined", reason: "The venue needs a contact" })).status).toBe(200);
    expect(f.total(await f.refunds(plan.id))).toBe(plan.total);
  });
});

describe("never anywhere else", () => {
  it("stays out of group, queue, notification, conversation and export responses, and out of the logs", async () => {
    const said: string[] = [];
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { said.push(args.map((a) => a instanceof Error ? `${a.message} ${a.stack}` : JSON.stringify(a)).join(" ")); }));
    let plan: Awaited<ReturnType<typeof shared>>;
    try {
      plan = await shared();
      // A failing write with the details in it, to catch an error path that logs values.
      await share(plan.id, plan.organiser, plan.contactId);
      await read(plan.id, plan.organiser);
      await adminBlock(plan.id);
      await cronTick();
    } finally {
      spies.forEach((spy) => spy.mockRestore());
    }
    expect(said.length).toBeGreaterThan(0);
    expect(leaked(said)).toEqual([]);

    const views: [string, string][] = [
      [f.member, `/requests/${plan.id}`], [f.owner, `/requests/${plan.id}`], [plan.organiser, `/requests/${plan.id}`],
      [f.member, `/groups/${f.groupId}/requests`], [f.member, `/groups/${f.groupId}/plan-cards`],
      [f.member, `/me/upcoming-plans`], [f.member, `/me/export`], [f.owner, `/me/export`],
      [f.admin, `/admin/queue`], [f.admin, `/admin/queue?status=accepted,booked`], [f.admin, `/admin/users/${plan.organiser}`],
      [f.admin, `/admin/groups/${f.groupId}`], [f.admin, `/admin/bookings`], [f.admin, `/admin/payments?status=authorized`],
      [plan.organiser, `/requests/${plan.id}/conversation`],
    ];
    for (const [user, path] of views) {
      const seen = await get(user, path);
      expect(seen.status, path).toBe(200);
      expect(leaked(seen.body), path).toEqual([]);
    }
    expect(leaked(await sql`SELECT title, body, url, dedupe_key FROM notifications`)).toEqual([]);
    expect(leaked(await sql`SELECT payload, idempotency_key FROM durable_jobs`)).toEqual([]);
    expect(leaked(await sql`SELECT body FROM plan_messages WHERE request_id=${plan.id}::uuid`)).toEqual([]);
    expect(leaked(await sql`SELECT * FROM activity_requests WHERE id=${plan.id}::uuid`)).toEqual([]);
  });

  it("has its table queried by no code but the contact service and the database check", () => {
    // AI prompts, assistant tools, queue lists and group views are built from other
    // files. Naming the table anywhere new has to be a deliberate change here.
    const root = resolve(__dirname, "../../../..");
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        if (["node_modules", "__tests__", "dist", ".next", "migrations"].includes(entry)) continue;
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry) && !/\.test\./.test(entry) && /\b(from|join|update|into)\s+booking_contacts\b|\bbookingContacts\b/i.test(readFileSync(path, "utf8"))) found.push(relative(root, path));
      }
    };
    for (const dir of ["apps/api/src", "apps/web/src", "apps/mobile/src", "apps/mobile/app", "packages/ai/src", "packages/core/src", "packages/db/src"]) walk(join(root, dir));
    expect(found.sort()).toEqual([
      "apps/api/src/services/booking-contacts.ts",
      "packages/db/src/schema.ts",
      "packages/db/src/verify.ts",
    ]);
  });

  it("goes in the organiser's own data export, and nobody else's", async () => {
    const plan = await shared();
    const mine = (await get(plan.organiser, "/me/export")).body.data;
    expect(mine.booking_contacts).toEqual([expect.objectContaining({
      title: "Contact outing", venue_name: VENUE, status: "provided", contact_phone: SECRET.phone, contact_email: SECRET.email, contact_name: SECRET.name,
    })]);
    expect((await get(f.member, "/me/export")).body.data.booking_contacts).toEqual([]);
  });
});

describe("deletion", () => {
  it("happens after the event, using the two-hour default when the end is unknown", async () => {
    const done = await shared();
    const open = await shared();
    const ahead = await shared();
    const now = Date.now();
    await moveTo(done.id, now - 3 * HOUR, now - HOUR);
    await moveTo(open.id, now - HOUR, null);
    await purgeBookingContacts(new Date(now));
    await noDetails(done.id);
    expect((await rows(done.id))[0]).toMatchObject({ status: "deleted", reason: null });
    expect((await rows(done.id))[0]!.deleted_at).not.toBeNull();
    // The consent record stays: it names the venue and the fields, never the values.
    expect((await rows(done.id))[0]!.consent_text).toContain(VENUE);
    expect((await rows(open.id))[0]).toMatchObject({ status: "provided", contact_phone: SECRET.phone });
    expect((await rows(ahead.id))[0]).toMatchObject({ status: "provided", contact_phone: SECRET.phone });
    await purgeBookingContacts(new Date(now + HOUR + 1000));
    await noDetails(open.id);
  });

  it("is run by the cron, which says how many it deleted", async () => {
    const plan = await shared();
    await moveTo(plan.id, Date.now() - 5 * HOUR, Date.now() - 4 * HOUR);
    const tick = (await post(f.admin, "/admin/cron/tick")).body.data;
    expect(tick.contacts_deleted).toBeGreaterThanOrEqual(1);
    await noDetails(plan.id);
  });

  it("is never undone by a late read or answer, even before the cron runs", async () => {
    const seen = await shared();
    await moveTo(seen.id, Date.now() - 5 * HOUR, Date.now() - 4 * HOUR);
    expect((await adminBlock(seen.id)).contact).toBeNull();
    await noDetails(seen.id);
    const late = await f.accepted();
    const id = (await ask(late.id)).body.data.id as string;
    await moveTo(late.id, Date.now() - 5 * HOUR, Date.now() - 4 * HOUR);
    expect((await share(late.id, late.organiser, id)).body.error.code).toBe("contact_not_open");
    expect((await ask(late.id)).body.error.code).toBe("contact_event_passed");
    await noDetails(late.id);
  });

  it("is at once on every way of closing the plan", async () => {
    const cancelled = await shared();
    await post(cancelled.organiser, `/requests/${cancelled.id}/cancel`);
    const declined = await shared();
    await post(f.admin, `/admin/requests/${declined.id}/transition`, { to: "declined", reason: "No courts" });
    const direct = await shared();
    await sql`SELECT transition_request(${direct.id}::uuid, 'cancelled'::request_status, ${direct.organiser}::uuid, NULL)`;
    const booked = await shared();
    await f.pay(booked.id);
    await f.book(booked.id);
    expect((await post(f.admin, `/admin/requests/${booked.id}/cancel-booking`, { venue_fee_cents: 0 })).status).toBe(200);
    for (const plan of [cancelled, declined, direct, booked]) {
      expect((await rows(plan.id)).map((r) => r.status)).toEqual(["deleted"]);
      await noDetails(plan.id);
      expect((await adminBlock(plan.id)).contact).toBeNull();
      expect((await share(plan.id, plan.organiser, plan.contactId)).status).toBe(409);
    }
  });

  it("leaves nothing behind when an answer races a cancellation", async () => {
    for (let i = 0; i < 4; i++) {
      const plan = await f.accepted();
      const id = (await ask(plan.id)).body.data.id as string;
      await Promise.all([share(plan.id, plan.organiser, id), post(plan.organiser, `/requests/${plan.id}/cancel`)]);
      await noDetails(plan.id);
      expect((await rows(plan.id)).map((r) => r.status)).toEqual(["deleted"]);
    }
  });

  it("follows the organiser role: the old details go and the new organiser is asked afresh", async () => {
    const plan = await shared();
    const next = await f.join(await f.user());
    expect((await post(plan.organiser, `/requests/${plan.id}/organiser`, { user_id: next })).status).toBe(200);
    const [old, fresh] = await rows(plan.id);
    expect(old).toMatchObject({ user_id: plan.organiser, status: "deleted", contact_name: null, contact_phone: null, contact_email: null });
    expect(fresh).toMatchObject({ user_id: next, status: "requested", venue_name: VENUE, fields: ["name", "phone", "email"], consent_text: null, contact_phone: null });
    expect((await read(plan.id, plan.organiser)).status).toBe(403);
    expect((await read(plan.id, next)).body.data).toMatchObject({ status: "requested", contact: null });
    expect((await share(plan.id, next, plan.contactId)).body.error.code).toBe("contact_not_open");
    const told = await sql`SELECT user_id, body FROM notifications WHERE dedupe_key=${`contact:${fresh!.id}:asked`}`;
    expect(told).toEqual([expect.objectContaining({ user_id: next, body: "Contact outing" })]);
  });

  it("happens when the account is deleted", async () => {
    const plan = await shared();
    expect((await del(plan.organiser, "/me")).status).toBe(200);
    expect((await rows(plan.id)).map((r) => r.status)).toEqual(["deleted"]);
    await noDetails(plan.id);
    expect((await adminBlock(plan.id)).contact).toBeNull();
    expect((await ask(plan.id)).body.error.code).toBe("contact_organiser_unavailable");
  });
});

describe("what Postgres refuses (0046)", () => {
  const refused = (query: Promise<unknown>) => expect(query).rejects.toMatchObject({ code: "P0049" });

  it("keeps the consent, the venue and the details as they were given", async () => {
    const plan = await shared();
    await refused(sql`UPDATE booking_contacts SET consent_text='I agree to anything' WHERE id=${plan.contactId}::uuid`);
    await refused(sql`UPDATE booking_contacts SET venue_name='Another hall' WHERE id=${plan.contactId}::uuid`);
    await refused(sql`UPDATE booking_contacts SET fields=ARRAY['phone'] WHERE id=${plan.contactId}::uuid`);
    await refused(sql`UPDATE booking_contacts SET contact_phone='+6591112222' WHERE id=${plan.contactId}::uuid`);
    await refused(sql`UPDATE booking_contacts SET user_id=${f.member} WHERE id=${plan.contactId}::uuid`);
    await purgeBookingContacts(new Date(Date.now() + 365 * 24 * HOUR), plan.id);
    await refused(sql`UPDATE booking_contacts SET status='requested', deleted_at=NULL WHERE id=${plan.contactId}::uuid`);
  });

  it("holds no details without consent, or on a closed plan", async () => {
    const plan = await f.accepted();
    const id = (await ask(plan.id, ["phone"])).body.data.id as string;
    await expect(sql`UPDATE booking_contacts SET status='provided', contact_phone='+6591112222' WHERE id=${id}::uuid`).rejects.toMatchObject({ code: "23514" });
    await expect(sql`UPDATE booking_contacts SET status='provided', consent_text='yes', consented_at=now(), contact_phone='+6591112222', contact_name='Extra' WHERE id=${id}::uuid`)
      .rejects.toMatchObject({ code: "23514" });
    await refused(sql`INSERT INTO booking_contacts(request_id,user_id,venue_name,fields,requested_by,status,consent_text,consented_at,contact_phone)
      VALUES(${plan.id}::uuid,${plan.organiser},'Hall',ARRAY['phone'],${f.admin},'provided','yes',now(),'+6591112222')`);
    await post(plan.organiser, `/requests/${plan.id}/cancel`);
    await refused(sql`INSERT INTO booking_contacts(request_id,user_id,venue_name,fields,requested_by)
      VALUES(${plan.id}::uuid,${plan.organiser},'Hall',ARRAY['phone'],${f.admin})`);
  });
});
