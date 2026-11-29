import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "../db";
import { transitionRequest, legalTransitions } from "../services/request-queue";
import { HttpError } from "../http";

/**
 * The wrapper holds no rules — these tests check only that Postgres's error
 * codes surface as the right API errors.
 */
let memberId: string, adminId: string, outsiderId: string, groupId: string;

const newRequest = async () => {
  const [r] = await sql`
    INSERT INTO activity_requests
      (group_id, created_by, activity_type, title, headcount_requested, headcount_confirmed)
    VALUES (${groupId}, ${memberId}, 'badminton', 'Service test', 4, 4)
    RETURNING id`;
  return r!.id as string;
};

beforeAll(async () => {
  const stamp = Date.now();
  const [m] = await sql`INSERT INTO users (firebase_uid, display_name, dob)
    VALUES (${"svc-member-" + stamp}, 'Member', '1995-01-01') RETURNING id`;
  const [a] = await sql`INSERT INTO users (firebase_uid, display_name, dob, role)
    VALUES (${"svc-admin-" + stamp}, 'Admin', '1990-01-01', 'admin') RETURNING id`;
  const [o] = await sql`INSERT INTO users (firebase_uid, display_name, dob)
    VALUES (${"svc-outsider-" + stamp}, 'Outsider', '1993-01-01') RETURNING id`;
  memberId = m!.id; adminId = a!.id; outsiderId = o!.id;

  const [g] = await sql`INSERT INTO groups (name, kind, created_by)
    VALUES ('Service Test Group', 'invite', ${memberId}) RETURNING id`;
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
  await sql`DELETE FROM users WHERE id IN (${memberId}, ${adminId}, ${outsiderId})`;
  await sql.end();
});

describe("transitionRequest", () => {
  it("returns the updated row on a legal move", async () => {
    const id = await newRequest();
    const row = await transitionRequest(id, "queued", { actorId: memberId });
    expect(row.status).toBe("queued");
    expect(row.queued_at).not.toBeNull();
  });

  it("maps an illegal transition to a 400", async () => {
    const id = await newRequest();
    await expect(transitionRequest(id, "booked", { actorId: adminId }))
      .rejects.toMatchObject({ status: 400, code: "illegal_transition" });
  });

  it("maps a missing request to a 404", async () => {
    await expect(
      transitionRequest("00000000-0000-0000-0000-000000000000", "queued", { actorId: memberId }),
    ).rejects.toMatchObject({ status: 404, code: "request_not_found" });
  });

  it("maps a non-member to a 403", async () => {
    const id = await newRequest();
    await expect(transitionRequest(id, "voting", { actorId: outsiderId }))
      .rejects.toMatchObject({ status: 403, code: "actor_not_permitted" });
  });

  it("maps a member attempting an admin move to a 403", async () => {
    const id = await newRequest();
    await transitionRequest(id, "queued", { actorId: memberId });
    await expect(transitionRequest(id, "under_review", { actorId: memberId }))
      .rejects.toMatchObject({ status: 403, code: "admin_required" });
  });

  it("throws HttpError, never a raw driver error", async () => {
    const id = await newRequest();
    await expect(transitionRequest(id, "booked", { actorId: adminId }))
      .rejects.toBeInstanceOf(HttpError);
  });

  it("stores the decline reason passed by the console", async () => {
    const id = await newRequest();
    await transitionRequest(id, "queued", { actorId: memberId });
    await transitionRequest(id, "under_review", { actorId: adminId });
    const row = await transitionRequest(id, "declined", {
      actorId: adminId, reason: "No courts free.",
    });
    expect(row.decline_reason).toBe("No courts free.");
  });
});

describe("transitionRequest inside a caller's transaction", () => {
  const rollback = new Error("roll back");

  it("rolls back with the caller, so a status move and the caller's writes stand or fall together", async () => {
    const id = await newRequest();
    await expect(sql.begin(async (tx) => {
      const row = await transitionRequest(id, "queued", { actorId: memberId }, tx);
      expect(row.status).toBe("queued");
      throw rollback;
    })).rejects.toBe(rollback);
    const [after] = await sql`SELECT status, queued_at FROM activity_requests WHERE id = ${id}`;
    expect(after).toMatchObject({ status: "draft", queued_at: null });
  });

  it("commits with the caller", async () => {
    const id = await newRequest();
    await sql.begin((tx) => transitionRequest(id, "queued", { actorId: memberId }, tx));
    const [after] = await sql`SELECT status FROM activity_requests WHERE id = ${id}`;
    expect(after!.status).toBe("queued");
  });

  it("still maps queue errors inside a transaction", async () => {
    const id = await newRequest();
    await expect(sql.begin((tx) => transitionRequest(id, "booked", { actorId: adminId }, tx)))
      .rejects.toMatchObject({ status: 400, code: "illegal_transition" });
  });
});

describe("legalTransitions", () => {
  it("lists what the console may offer from a status", async () => {
    const moves = await legalTransitions("under_review");
    const targets = moves.map((m) => m.to_status);
    expect(targets).toContain("quoted");
    expect(targets).toContain("declined");
    expect(targets).not.toContain("booked");
  });

  it("returns nothing for a terminal status", async () => {
    expect(await legalTransitions("declined")).toEqual([]);
  });
});
