import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, get, makeUser, post } from "./helpers";

let payee: string, payer: string, stranger: string, group: string;
const users: string[] = [];
const rateIds: string[] = [];
const paymentDate = "1987-08-19";
type RateFixture = {
  id: string; currency: string; numerator: string; denominator: string;
  minor_digits: number; requested_date: string; rate_date: string; source: string;
};
let usd: RateFixture, halfCent: RateFixture, jpy: RateFixture, kwd: RateFixture;

async function seedRate(currency: string, numerator: string, denominator: string, digits: number, day = paymentDate) {
  const id = randomUUID();
  const rateDate = "1987-08-18";
  const source = "Settlement FX integration fixture";
  await sql`INSERT INTO wallet_fx_rates(id,currency,requested_date,rate_date,numerator,denominator,minor_digits,source)
    VALUES(${id},${currency},${day},${rateDate},${numerator},${denominator},${digits},${source})`;
  rateIds.push(id);
  return { id, currency, numerator, denominator, minor_digits: digits, requested_date: day, rate_date: rateDate, source };
}

beforeAll(async () => {
  payee = await makeUser(); payer = await makeUser(); stranger = await makeUser();
  users.push(payee, payer, stranger);
  const created = await post(payee, "/groups", { name: "Foreign currency settlements" });
  expect(created.status).toBe(201);
  group = created.body.data.id;
  await post(payer, `/invites/${created.body.data.invite.token}/accept`);
  usd = await seedRate("USD", "13333", "10000", 2);
  halfCent = await seedRate("USD", "3", "2", 2, "1987-08-20");
  jpy = await seedRate("JPY", "9", "1000", 0);
  kwd = await seedRate("KWD", "4", "1", 3);
});

afterAll(async () => {
  await cleanupUsers(users);
  if (rateIds.length) await sql`DELETE FROM wallet_fx_rates WHERE id=ANY(${rateIds}::uuid[])`;
  await sql.end();
});

function payment(rate = usd, minor = 10001, cents = 13334) {
  return {
    to_user_id: payee, amount_cents: cents, method: "other", idempotency_key: randomUUID(),
    foreign: { currency: rate.currency, amount_minor: minor, rate_id: rate.id, payment_date: rate.requested_date },
  };
}

function snapshot(rate: RateFixture, amountMinor: number) {
  return {
    currency: rate.currency, amount_minor: amountMinor, rate_id: rate.id,
    payment_date: rate.requested_date, rate_date: rate.rate_date, numerator: rate.numerator,
    denominator: rate.denominator, minor_digits: rate.minor_digits, source: rate.source,
  };
}

describe("foreign-currency settlement provenance", () => {
  it("locks the trusted conversion and returns the original payment and dated rate", async () => {
    const saved = await post(payer, `/groups/${group}/settlements`, payment());
    expect(saved.status).toBe(201);
    expect(saved.body.data).toMatchObject({ amount_cents: 13334, status: "claimed", foreign_payment: snapshot(usd, 10001) });
    const list = await get(payee, `/groups/${group}/settlements`);
    expect(list.body.data.find((row: { id: string }) => row.id === saved.body.data.id).foreign_payment).toEqual(snapshot(usd, 10001));
  });

  it.each([
    ["half-cent rounding", () => halfCent, 1, 2],
    ["zero-decimal JPY", () => jpy, 1234, 1111],
    ["three-decimal KWD", () => kwd, 1234, 494],
  ] as const)("converts %s once using the currency's minor units", async (_name, rateFixture, minor, cents) => {
    const rate = rateFixture();
    const saved = await post(payer, `/groups/${group}/settlements`, payment(rate, minor, cents));
    expect(saved.status).toBe(201);
    expect(saved.body.data.amount_cents).toBe(cents);
    expect(saved.body.data.foreign_payment).toEqual(snapshot(rate, minor));
  });

  it("keeps legacy SGD claims compatible without foreign metadata", async () => {
    const saved = await post(payer, `/groups/${group}/settlements`, {
      to_user_id: payee, amount_cents: 100, method: "paynow", idempotency_key: randomUUID(),
    });
    expect(saved.status).toBe(201);
    expect(saved.body.data.foreign_payment).toBeNull();
  });

  it("rejects invented SGD equivalents, currencies, dates and absent rate IDs", async () => {
    const base = payment();
    const cases = [
      { ...base, amount_cents: 13335 },
      { ...base, foreign: { ...base.foreign, currency: "EUR" } },
      { ...base, foreign: { ...base.foreign, currency: "SGD" } },
      { ...base, foreign: { ...base.foreign, currency: "XXX" } },
      { ...base, foreign: { ...base.foreign, payment_date: "1987-08-20" } },
      { ...base, foreign: { ...base.foreign, payment_date: "1987-02-30" } },
      { ...base, foreign: { ...base.foreign, payment_date: "2999-01-01" } },
      { ...base, foreign: { ...base.foreign, rate_id: randomUUID() } },
      { ...base, foreign: { ...base.foreign, amount_minor: 1.5 } },
      { ...base, foreign: { ...base.foreign, amount_minor: 0 } },
    ];
    for (const body of cases) {
      const result = await post(payer, `/groups/${group}/settlements`, { ...body, idempotency_key: randomUUID() });
      expect(result.status).toBe(400);
    }
  });

  it("does not describe a foreign payment as a PayNow transfer", async () => {
    expect((await post(payer, `/groups/${group}/settlements`, { ...payment(), method: "paynow" })).status).toBe(400);
  });

  it("replays one payment and rejects changed provenance even when SGD cents match", async () => {
    const body = payment(halfCent, 1, 2);
    const first = await post(payer, `/groups/${group}/settlements`, body);
    const repeated = await post(payer, `/groups/${group}/settlements`, body);
    expect(first.status).toBe(201);
    expect(repeated.status).toBe(200);
    expect(repeated.body.data.id).toBe(first.body.data.id);
    expect(repeated.body.data.foreign_payment).toEqual(first.body.data.foreign_payment);
    // USD 0.01 at 1.5 and JPY 2 at 0.009 both round to SGD 0.02.
    const changed = await post(payer, `/groups/${group}/settlements`, {
      ...payment(jpy, 2, 2), idempotency_key: body.idempotency_key,
    });
    expect(changed.status).toBe(409);
    expect(changed.body.error.code).toBe("idempotency_conflict");
    const [count] = await sql`SELECT count(*)::int AS n FROM settlements WHERE group_id=${group} AND idempotency_key=${body.idempotency_key}`;
    expect(count!.n).toBe(1);
  });

  it("requires authentication and a ledger relationship for foreign claims", async () => {
    expect((await post(null, `/groups/${group}/settlements`, payment())).status).toBe(401);
    expect((await post(stranger, `/groups/${group}/settlements`, payment())).status).toBe(403);
  });

  it("deduplicates concurrent identical FX submissions", async () => {
    const body = payment();
    const results = await Promise.all([
      post(payer, `/groups/${group}/settlements`, body),
      post(payer, `/groups/${group}/settlements`, body),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 201]);
    expect(results[0]!.body.data.id).toBe(results[1]!.body.data.id);
    expect(results[0]!.body.data.foreign_payment).toEqual(snapshot(usd, 10001));
    const [count] = await sql`SELECT count(*)::int AS n FROM settlements WHERE group_id=${group} AND idempotency_key=${body.idempotency_key}`;
    expect(count!.n).toBe(1);
  });

  it("preserves the original snapshot and replay when the rate cache later changes", async () => {
    const rate = await seedRate("USD", "13333", "10000", 2, "1987-08-21");
    const body = payment(rate);
    const saved = await post(payer, `/groups/${group}/settlements`, body);
    expect(saved.status).toBe(201);
    await sql`UPDATE wallet_fx_rates SET numerator=20000 WHERE id=${rate.id}`;
    const [stored] = await sql`SELECT amount_cents,foreign_payment FROM settlements WHERE id=${saved.body.data.id}`;
    expect(stored).toMatchObject({ amount_cents: 13334, foreign_payment: snapshot(rate, 10001) });
    const replay = await post(payer, `/groups/${group}/settlements`, body);
    expect(replay.status).toBe(200);
    expect(replay.body.data.id).toBe(saved.body.data.id);
    expect(replay.body.data.amount_cents).toBe(13334);
    expect(replay.body.data.foreign_payment).toEqual(snapshot(rate, 10001));
  });

  it("keeps FX claims pending until the recipient confirms the saved SGD equivalent", async () => {
    const before = (await get(payer, `/groups/${group}/balances`)).body.data.you;
    const saved = await post(payer, `/groups/${group}/settlements`, payment(jpy, 1234, 1111));
    const id = saved.body.data.id;
    expect((await get(payer, `/groups/${group}/balances`)).body.data.you).toBe(before);
    expect((await post(payer, `/settlements/${id}/confirm`)).status).toBe(403);
    expect((await post(stranger, `/settlements/${id}/confirm`)).status).toBe(403);
    const confirmed = await post(payee, `/settlements/${id}/confirm`);
    expect(confirmed.body.data).toMatchObject({ status: "confirmed", amount_cents: 1111, foreign_payment: snapshot(jpy, 1234) });
    expect((await get(payer, `/groups/${group}/balances`)).body.data.you).toBe(before + 1111);
    expect((await post(payee, `/settlements/${id}/confirm`)).status).toBe(200);
    expect((await get(payer, `/groups/${group}/balances`)).body.data.you).toBe(before + 1111);
  });

  it("keeps cancelled foreign payments terminal with their original provenance", async () => {
    const saved = await post(payer, `/groups/${group}/settlements`, payment());
    const id = saved.body.data.id;
    expect((await post(payer, `/settlements/${id}/cancel`)).body.data.status).toBe("cancelled");
    expect((await post(payee, `/settlements/${id}/confirm`)).status).toBe(409);
    expect((await post(payee, `/settlements/${id}/dispute`, { reason: "Review" })).status).toBe(409);
    const [row] = await sql`SELECT status,foreign_payment FROM settlements WHERE id=${id}`;
    expect(row).toMatchObject({ status: "cancelled", foreign_payment: snapshot(usd, 10001) });
  });

  it("prevents direct SQL from replacing or removing the payment snapshot", async () => {
    const saved = await post(payer, `/groups/${group}/settlements`, payment());
    const id = saved.body.data.id;
    await post(payee, `/settlements/${id}/confirm`);
    await expect(sql`UPDATE settlements SET foreign_payment=${JSON.stringify(snapshot(usd, 10002))}::jsonb WHERE id=${id}`)
      .rejects.toThrow(/immutable/i);
    await expect(sql`UPDATE settlements SET foreign_payment=NULL WHERE id=${id}`).rejects.toThrow(/immutable/i);
    const [row] = await sql`SELECT foreign_payment FROM settlements WHERE id=${id}`;
    expect(row!.foreign_payment).toEqual(snapshot(usd, 10001));
  });
});
