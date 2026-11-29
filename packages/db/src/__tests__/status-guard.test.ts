import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import postgres from "postgres";

/**
 * The request state machine lives in Postgres (DECISIONS.md, 2026-08-25), so
 * these are the only tests protecting the queue. They must never be skipped —
 * a skipped guard test is worse than no guard test.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is required. The queue state machine is enforced in Postgres, " +
      "so these tests cannot run without a database.",
  );
}

const sql = postgres(DATABASE_URL);

let memberId: string;
let outsiderId: string;
let adminId: string;
let groupId: string;

/** A fresh request in `status`, created by walking the real transitions. */
async function makeRequest(status = "draft"): Promise<string> {
  const [r] = await sql`
    INSERT INTO activity_requests
      (group_id, created_by, activity_type, title, headcount_requested, headcount_confirmed)
    VALUES (${groupId}, ${memberId}, 'badminton', 'Test request', 6, 6)
    RETURNING id
  `;
  const id = r!.id as string;
  if (status === "draft") return id;

  const path: Record<string, [string, string | null][]> = {
    voting:       [["voting", memberId]],
    queued:       [["queued", memberId]],
    under_review: [["queued", memberId], ["under_review", adminId]],
    info_needed:  [["queued", memberId], ["under_review", adminId], ["info_needed", adminId]],
    quoted:       [["queued", memberId], ["under_review", adminId], ["quoted", adminId]],
    accepted:     [["queued", memberId], ["under_review", adminId], ["quoted", adminId],
                   ["accepted", memberId]],
    held:         [["queued", memberId], ["held", adminId]],
  };
  const steps = path[status];
  if (!steps) throw new Error(`no fixture path to ${status}`);
  if (steps.some(([to]) => to === "quoted")) await meetQuoteAndBookingPrerequisites(id);
  for (const [to, actor] of steps) {
    await sql`SELECT transition_request(${id}::uuid, ${to}::request_status, ${actor}::uuid)`;
  }
  return id;
}

/**
 * Migration 0041's stage guard: a plan may only become `quoted` with confirmed
 * details and an admin-approved quote request, and only `booked` once the
 * accepted quote is paid in full. This fixture meets both, so the tests below
 * keep testing the transition table itself.
 */
async function meetQuoteAndBookingPrerequisites(id: string) {
  const start = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const end = new Date(Date.now() + 7 * 86_400_000 + 7_200_000).toISOString();
  await sql`UPDATE activity_requests SET venue_preference = 'Guard Court', decided_at = now(), decided_by = ${memberId},
    preferred_windows = ${sql.json([{ start, end, preference: 0 }])}, selected_window_index = 0
    WHERE id = ${id}`;
  const snapshot = { venue_name: "Guard Court", activity_type: "badminton", chosen_window: { start, end }, headcount: 6, source_url: null };
  const [qr] = await sql`INSERT INTO quote_requests (request_id, requested_by, idempotency_key, revision_number, status, snapshot)
    VALUES (${id}, ${memberId}, gen_random_uuid(), 0, 'approved', ${sql.json(snapshot)}) RETURNING id`;
  const [q] = await sql`INSERT INTO quotes (request_id, admin_id, quote_request_id, line_items, venue_total_cents, platform_fee_cents,
      total_cents, per_head_cents, chosen_window, expires_at)
    VALUES (${id}, ${adminId}, ${qr!.id}, '[]'::jsonb, 6000, 1200, 7200, 1200, ${sql.json({ start, end })}, now() + interval '2 days')
    RETURNING id`;
  await sql`UPDATE quote_requests SET quote_id = ${q!.id} WHERE id = ${qr!.id}`;
  return q!.id as string;
}

/** What the API does on acceptance and capture, so `booked` is allowed. */
async function payInFull(id: string) {
  await sql`UPDATE quotes SET status = 'accepted' WHERE request_id = ${id} AND status = 'sent'`;
  await sql`INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status)
    VALUES (${memberId}, ${id}, 'activity', 'paynow', 7200, 'captured')`;
}

const statusOf = async (id: string) =>
  (await sql`SELECT status FROM activity_requests WHERE id = ${id}`)[0]!.status;

beforeAll(async () => {
  const [m] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob, role)
    VALUES (${"test-member-" + Date.now()}, 'Member', '1995-01-01', 'member') RETURNING id`;
  memberId = m!.id;

  const [o] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob, role)
    VALUES (${"test-outsider-" + Date.now()}, 'Outsider', '1994-01-01', 'member') RETURNING id`;
  outsiderId = o!.id;

  const [a] = await sql`
    INSERT INTO users (firebase_uid, display_name, dob, role)
    VALUES (${"test-admin-" + Date.now()}, 'Admin', '1990-01-01', 'admin') RETURNING id`;
  adminId = a!.id;

  const [g] = await sql`
    INSERT INTO groups (name, kind, created_by) VALUES ('Test Group', 'invite', ${memberId})
    RETURNING id`;
  groupId = g!.id;

  await sql`INSERT INTO group_members (group_id, user_id, role)
            VALUES (${groupId}, ${memberId}, 'owner')`;
});

beforeEach(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id = ${groupId}`;
});

afterAll(async () => {
  await sql`DELETE FROM activity_requests WHERE group_id = ${groupId}`;
  await sql`DELETE FROM group_members WHERE group_id = ${groupId}`;
  await sql`DELETE FROM groups WHERE id = ${groupId}`;
  await sql`DELETE FROM users WHERE id IN (${memberId}, ${outsiderId}, ${adminId})`;
  await sql.end();
});

describe("the guard trigger", () => {
  it("rejects a direct UPDATE to status", async () => {
    const id = await makeRequest();
    await expect(
      sql`UPDATE activity_requests SET status = 'queued' WHERE id = ${id}`,
    ).rejects.toThrow("Direct update to activity_requests.status is forbidden");
  });

  it("allows a direct UPDATE that does not touch status", async () => {
    const id = await makeRequest();
    await sql`UPDATE activity_requests SET notes = 'edited' WHERE id = ${id}`;
    const [row] = await sql`SELECT notes FROM activity_requests WHERE id = ${id}`;
    expect(row!.notes).toBe("edited");
  });

  it("leaves the status unchanged after a rejected direct write", async () => {
    const id = await makeRequest();
    await expect(
      sql`UPDATE activity_requests SET status = 'booked' WHERE id = ${id}`,
    ).rejects.toThrow();
    expect(await statusOf(id)).toBe("draft");
  });
});

describe("the legal-transition table", () => {
  it("covers all 13 statuses as either a source or a target", async () => {
    const rows = await sql`
      SELECT unnest(enum_range(NULL::request_status))::text AS s`;
    const all = rows.map((r) => r.s as string);
    const used = await sql`
      SELECT DISTINCT s FROM (
        SELECT from_status::text AS s FROM request_transitions
        UNION SELECT to_status::text FROM request_transitions
      ) t`;
    const covered = new Set(used.map((r) => r.s as string));
    expect(all.length).toBe(13);
    expect(all.filter((s) => !covered.has(s))).toEqual([]);
  });

  it("has no duplicate or self-referencing moves", async () => {
    const [row] = await sql`
      SELECT count(*) FILTER (WHERE from_status = to_status) AS selfrefs
      FROM request_transitions`;
    expect(Number(row!.selfrefs)).toBe(0);
  });

  it("makes declined, expired and cancelled terminal", async () => {
    const rows = await sql`
      SELECT from_status::text AS s FROM request_transitions
      WHERE from_status IN ('declined', 'expired', 'cancelled')`;
    expect(rows).toEqual([]);
  });
});

describe("member transitions", () => {
  it("draft -> voting is allowed for a member", async () => {
    const id = await makeRequest();
    await sql`SELECT transition_request(${id}::uuid, 'voting'::request_status, ${memberId}::uuid)`;
    expect(await statusOf(id)).toBe("voting");
  });

  it("draft -> queued stamps queued_at", async () => {
    const id = await makeRequest();
    await sql`SELECT transition_request(${id}::uuid, 'queued'::request_status, ${memberId}::uuid)`;
    const [row] = await sql`SELECT status, queued_at FROM activity_requests WHERE id = ${id}`;
    expect(row!.status).toBe("queued");
    expect(row!.queued_at).not.toBeNull();
  });

  it("quoted -> accepted is the group's call, not the admin's", async () => {
    const id = await makeRequest("quoted");
    await sql`SELECT transition_request(${id}::uuid, 'accepted'::request_status, ${memberId}::uuid)`;
    expect(await statusOf(id)).toBe("accepted");
  });

  it("rejects a non-member entirely", async () => {
    const id = await makeRequest();
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'voting'::request_status, ${outsiderId}::uuid)`,
    ).rejects.toThrow("not an active member");
  });

  it("rejects a member who has left the group", async () => {
    const id = await makeRequest();
    await sql`UPDATE group_members SET left_at = NOW()
              WHERE group_id = ${groupId} AND user_id = ${memberId}`;
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'voting'::request_status, ${memberId}::uuid)`,
    ).rejects.toThrow("not an active member");
    await sql`UPDATE group_members SET left_at = NULL
              WHERE group_id = ${groupId} AND user_id = ${memberId}`;
  });
});

describe("admin transitions", () => {
  it("queued -> under_review stamps first_touched_at and records the admin", async () => {
    const id = await makeRequest("queued");
    await sql`SELECT transition_request(${id}::uuid, 'under_review'::request_status, ${adminId}::uuid)`;
    const [row] = await sql`
      SELECT status, first_touched_at, admin_id FROM activity_requests WHERE id = ${id}`;
    expect(row!.status).toBe("under_review");
    expect(row!.first_touched_at).not.toBeNull();
    expect(row!.admin_id).toBe(adminId);
  });

  it("rejects a plain member attempting queued -> under_review", async () => {
    const id = await makeRequest("queued");
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'under_review'::request_status, ${memberId}::uuid)`,
    ).rejects.toThrow("requires a platform admin");
  });

  it("records the decline reason and resolves the request", async () => {
    const id = await makeRequest("under_review");
    await sql`SELECT transition_request(${id}::uuid, 'declined'::request_status,
              ${adminId}::uuid, 'No court free that weekend.')`;
    const [row] = await sql`
      SELECT status, decline_reason, resolved_at FROM activity_requests WHERE id = ${id}`;
    expect(row!.status).toBe("declined");
    expect(row!.decline_reason).toBe("No court free that weekend.");
    expect(row!.resolved_at).not.toBeNull();
  });

  it("records the held reason", async () => {
    const id = await makeRequest("queued");
    await sql`SELECT transition_request(${id}::uuid, 'held'::request_status,
              ${adminId}::uuid, 'Open report against a member.')`;
    const [row] = await sql`SELECT status, held_reason FROM activity_requests WHERE id = ${id}`;
    expect(row!.status).toBe("held");
    expect(row!.held_reason).toBe("Open report against a member.");
  });

  it("lets an admin act on a group they are not a member of", async () => {
    const id = await makeRequest("queued");
    await sql`SELECT transition_request(${id}::uuid, 'under_review'::request_status, ${adminId}::uuid)`;
    expect(await statusOf(id)).toBe("under_review");
  });
});

describe("system transitions", () => {
  it("the cron may expire a quote with a NULL actor", async () => {
    const id = await makeRequest("quoted");
    await sql`SELECT transition_request(${id}::uuid, 'expired'::request_status, NULL)`;
    expect(await statusOf(id)).toBe("expired");
  });

  it("an admin may force a system move from the console", async () => {
    const id = await makeRequest("queued");
    await sql`SELECT transition_request(${id}::uuid, 'expired'::request_status, ${adminId}::uuid)`;
    expect(await statusOf(id)).toBe("expired");
  });

  it("a member may not force a system move", async () => {
    const id = await makeRequest("quoted");
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'expired'::request_status, ${memberId}::uuid)`,
    ).rejects.toThrow("system-only");
  });

  it("a NULL actor may not perform a member move", async () => {
    const id = await makeRequest();
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'voting'::request_status, NULL)`,
    ).rejects.toThrow("requires an actor");
  });

  it("a NULL actor may not perform an admin move", async () => {
    const id = await makeRequest("queued");
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'under_review'::request_status, NULL)`,
    ).rejects.toThrow("requires an actor");
  });
});

describe("illegal transitions", () => {
  it("rejects quoted -> draft", async () => {
    const id = await makeRequest("quoted");
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'draft'::request_status, ${adminId}::uuid)`,
    ).rejects.toThrow("Illegal status transition");
  });

  it("rejects draft -> booked, skipping the whole machine", async () => {
    const id = await makeRequest();
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'booked'::request_status, ${adminId}::uuid)`,
    ).rejects.toThrow("Illegal status transition");
  });

  it("rejects any move out of a terminal status", async () => {
    const id = await makeRequest("queued");
    await sql`SELECT transition_request(${id}::uuid, 'declined'::request_status, ${adminId}::uuid)`;
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'queued'::request_status, ${adminId}::uuid)`,
    ).rejects.toThrow("Illegal status transition");
  });

  it("reports a missing request rather than silently doing nothing", async () => {
    await expect(
      sql`SELECT transition_request(gen_random_uuid(), 'queued'::request_status, ${memberId}::uuid)`,
    ).rejects.toThrow("not found");
  });

  it("rejects an unknown actor", async () => {
    const id = await makeRequest();
    await expect(
      sql`SELECT transition_request(${id}::uuid, 'voting'::request_status, gen_random_uuid())`,
    ).rejects.toThrow("not found");
  });
});

describe("the quote and booking stage guard (0041)", () => {
  it("refuses quoted without an admin-approved quote request", async () => {
    const id = await makeRequest("under_review");
    await expect(sql`SELECT transition_request(${id}::uuid, 'quoted'::request_status, ${adminId}::uuid)`)
      .rejects.toMatchObject({ code: "P0041" });
  });

  it("refuses quoted when the approved request no longer matches the confirmed details", async () => {
    const id = await makeRequest("under_review");
    await meetQuoteAndBookingPrerequisites(id);
    await sql`UPDATE activity_requests SET headcount_requested = 5 WHERE id = ${id}`;
    await expect(sql`SELECT transition_request(${id}::uuid, 'quoted'::request_status, ${adminId}::uuid)`)
      .rejects.toMatchObject({ code: "P0041" });
  });

  it("refuses booked until the accepted quote is paid in full", async () => {
    const id = await makeRequest("accepted");
    await sql`UPDATE quotes SET status = 'accepted' WHERE request_id = ${id} AND status = 'sent'`;
    await sql`INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status)
      VALUES (${memberId}, ${id}, 'activity', 'paynow', 7199, 'captured')`;
    await expect(sql`SELECT transition_request(${id}::uuid, 'booked'::request_status, ${adminId}::uuid)`)
      .rejects.toMatchObject({ code: "P0042" });
    await sql`INSERT INTO payments (user_id, request_id, kind, rail, amount_cents, status)
      VALUES (${memberId}, ${id}, 'activity', 'paynow', 1, 'captured')`;
    await sql`SELECT transition_request(${id}::uuid, 'booked'::request_status, ${adminId}::uuid)`;
    expect(await statusOf(id)).toBe("booked");
  });
});

describe("the full happy path", () => {
  it("walks draft -> voting -> queued -> under_review -> quoted -> accepted -> booked", async () => {
    const id = await makeRequest();
    const steps: [string, string | null][] = [
      ["voting", memberId], ["queued", memberId], ["under_review", adminId],
      ["quoted", adminId], ["accepted", memberId], ["booked", adminId],
    ];
    await meetQuoteAndBookingPrerequisites(id);
    for (const [to, actor] of steps) {
      if (to === "booked") await payInFull(id);
      await sql`SELECT transition_request(${id}::uuid, ${to}::request_status, ${actor}::uuid)`;
      expect(await statusOf(id)).toBe(to);
    }
    const [row] = await sql`
      SELECT queued_at, first_touched_at, resolved_at FROM activity_requests WHERE id = ${id}`;
    expect(row!.queued_at).not.toBeNull();
    expect(row!.first_touched_at).not.toBeNull();
    expect(row!.resolved_at).not.toBeNull();
  });

  it("does not move queued_at when a request re-enters the queue", async () => {
    const id = await makeRequest("under_review");
    const [before] = await sql`SELECT queued_at FROM activity_requests WHERE id = ${id}`;
    await sql`SELECT transition_request(${id}::uuid, 'queued'::request_status, ${adminId}::uuid)`;
    const [after] = await sql`SELECT queued_at FROM activity_requests WHERE id = ${id}`;
    expect(after!.queued_at).toEqual(before!.queued_at);
  });
});
