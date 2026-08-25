import { describe, it, expect, beforeAll, afterAll } from "vitest";
import postgres from "postgres";

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(!DATABASE_URL)("booking_requests status guard", () => {
  let sql: ReturnType<typeof postgres>;
  let groupId: string;
  let memberId: string;
  let adminId: string;
  let requestId: string;

  beforeAll(async () => {
    sql = postgres(DATABASE_URL!);

    // Use a transaction-wrapped test schema to isolate
    await sql`SET search_path TO public`;

    // Insert test fixtures
    const [g] = await sql`
      INSERT INTO groups (name, kind, created_by)
      VALUES ('Test Group', 'invite', gen_random_uuid())
      RETURNING id
    `;
    groupId = g.id;

    const [m] = await sql`
      INSERT INTO group_members (group_id, user_id, role, verified_18)
      VALUES (${groupId}, gen_random_uuid(), 'member', true)
      RETURNING user_id
    `;
    memberId = m.user_id;

    const [a] = await sql`
      INSERT INTO group_members (group_id, user_id, role, verified_18)
      VALUES (${groupId}, gen_random_uuid(), 'admin', true)
      RETURNING user_id
    `;
    adminId = a.user_id;

    const [r] = await sql`
      INSERT INTO booking_requests (group_id, created_by)
      VALUES (${groupId}, ${memberId})
      RETURNING id
    `;
    requestId = r.id;
  });

  afterAll(async () => {
    // Clean up in reverse dependency order
    await sql`DELETE FROM booking_requests WHERE id = ${requestId}`;
    await sql`DELETE FROM group_members WHERE group_id = ${groupId}`;
    await sql`DELETE FROM groups WHERE id = ${groupId}`;
    await sql.end();
  });

  it("rejects direct UPDATE to status", async () => {
    await expect(
      sql`UPDATE booking_requests SET status = 'submitted' WHERE id = ${requestId}`
    ).rejects.toThrow("Direct update to booking_requests.status is forbidden");
  });

  it("allows draft→submitted via transition_request", async () => {
    const [row] = await sql`
      SELECT * FROM transition_request(${requestId}::uuid, 'submitted'::booking_request_status, ${memberId}::uuid)
    `;
    expect(row.status).toBe("submitted");
    expect(row.submitted_at).not.toBeNull();
  });

  it("rejects quoted→draft as illegal transition", async () => {
    // First move to quoted (need admin)
    await sql`
      SELECT transition_request(${requestId}::uuid, 'quoted'::booking_request_status, ${adminId}::uuid)
    `;
    // Now try illegal quoted→draft
    await expect(
      sql`SELECT transition_request(${requestId}::uuid, 'draft'::booking_request_status, ${adminId}::uuid)`
    ).rejects.toThrow("Illegal status transition");
  });

  it("rejects non-admin attempting submitted→quoted", async () => {
    // Reset: insert a fresh request
    const [r2] = await sql`
      INSERT INTO booking_requests (group_id, created_by) VALUES (${groupId}, ${memberId}) RETURNING id
    `;
    await sql`SELECT transition_request(${r2.id}::uuid, 'submitted'::booking_request_status, ${memberId}::uuid)`;
    await expect(
      sql`SELECT transition_request(${r2.id}::uuid, 'quoted'::booking_request_status, ${memberId}::uuid)`
    ).rejects.toThrow("Only group owner/admin");
    await sql`DELETE FROM booking_requests WHERE id = ${r2.id}`;
  });
});
