/**
 * Group guards inside a caller's transaction (step 2 of the plan lifecycle
 * refactor). A check run inside a transaction must see that transaction's own
 * uncommitted writes, or a multi-step operation can act on a stale answer.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { requireGroupAdmin, requireGroupWritable } from "../services/groups";
import { cleanupUsers, makeUser, post } from "./helpers";

let owner: string, member: string, groupId: string;
const actor = (id: string) => ({ id, role: "member" as const, firebase_uid: "", display_name: "Test User" });
const rollback = new Error("roll back");

beforeAll(async () => {
  owner = await makeUser(); member = await makeUser();
  const g = await post(owner, "/groups", { name: "Guards in a transaction" });
  groupId = g.body.data.id;
  await post(member, `/invites/${g.body.data.invite.token}/accept`);
});

afterAll(async () => {
  await cleanupUsers([owner, member]);
  await sql.end();
});

describe("requireGroupWritable", () => {
  it("sees an archive made earlier in the same transaction", async () => {
    await expect(sql.begin(async (tx) => {
      await tx`UPDATE groups SET archived_at = NOW() WHERE id = ${groupId}::uuid`;
      await requireGroupWritable(groupId, actor(owner), tx);
    })).rejects.toMatchObject({ status: 403, code: "group_archived" });
    // The archive rolled back with the transaction.
    await expect(requireGroupWritable(groupId, actor(owner))).resolves.toBe("owner");
  });
});

describe("requireGroupAdmin", () => {
  it("sees a promotion made earlier in the same transaction", async () => {
    await expect(sql.begin(async (tx) => {
      await tx`UPDATE group_members SET role = 'admin' WHERE group_id = ${groupId}::uuid AND user_id = ${member}`;
      expect(await requireGroupAdmin(groupId, actor(member), tx)).toBe("admin");
      throw rollback;
    })).rejects.toBe(rollback);
    await expect(requireGroupAdmin(groupId, actor(member))).rejects.toMatchObject({ code: "group_admin_required" });
  });
});
