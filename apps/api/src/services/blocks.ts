import { sql } from "../db";

/**
 * Blocking is symmetric in effect: neither party sees the other, whichever way
 * round the block was made. A one-way block that still lets the blocked person
 * watch is not what anyone means by "block".
 */
export async function blockedUserIds(userId: string): Promise<string[]> {
  const rows = await sql`
    SELECT blocked_id AS id FROM blocks WHERE blocker_id = ${userId}::uuid
    UNION
    SELECT blocker_id AS id FROM blocks WHERE blocked_id = ${userId}::uuid`;
  return rows.map((r) => r.id as string);
}

export async function isBlockedBetween(a: string, b: string): Promise<boolean> {
  const [row] = await sql`
    SELECT 1 FROM blocks
    WHERE (blocker_id = ${a}::uuid AND blocked_id = ${b}::uuid)
       OR (blocker_id = ${b}::uuid AND blocked_id = ${a}::uuid)
    LIMIT 1`;
  return Boolean(row);
}

/** Anyone in `groupId` that `userId` has a block with, either direction. */
export async function blockedGroupMembers(userId: string, groupId: string) {
  return sql`
    SELECT u.id, u.display_name FROM users u
    JOIN group_members gm ON gm.user_id = u.id AND gm.group_id = ${groupId}::uuid
      AND gm.left_at IS NULL
    WHERE u.id <> ${userId}::uuid AND EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = ${userId}::uuid AND b.blocked_id = u.id)
         OR (b.blocked_id = ${userId}::uuid AND b.blocker_id = u.id))`;
}
