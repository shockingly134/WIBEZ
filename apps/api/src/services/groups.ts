import { randomBytes } from "node:crypto";
import { sql } from "../db";
import { forbidden, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import type { DatabaseSql } from "@wibez/db";

export type GroupRole = "owner" | "admin" | "member";

/** Active membership row, or null. A platform admin is not implicitly a member. */
export async function membershipOf(groupId: string, userId: string, connection: DatabaseSql = sql) {
  const [row] = await connection`
    SELECT role FROM group_members
    WHERE group_id = ${groupId}::uuid AND user_id = ${userId}::uuid AND left_at IS NULL`;
  return (row?.role as GroupRole | undefined) ?? null;
}

/**
 * Authorisation for member routes. Platform roles never impersonate group members.
 */
export async function requireMember(groupId: string, actor: Actor, connection: DatabaseSql = sql): Promise<GroupRole> {
  const [group] = await connection`SELECT id FROM groups WHERE id = ${groupId}::uuid`;
  if (!group) throw notFound("group_not_found", "No such group");

  const role = await membershipOf(groupId, actor.id, connection);
  if (role) return role;

  throw forbidden("not_a_member", "You are not a member of this group");
}

export async function requireGroupAdmin(groupId: string, actor: Actor, connection: DatabaseSql = sql) {
  const role = await requireMember(groupId, actor, connection);
  if (role !== "owner" && role !== "admin") {
    throw forbidden("group_admin_required", "Only the group owner or an admin can do that");
  }
  return role;
}

/** Short, URL-safe, and unguessable — this is the growth path's front door. */
export function inviteToken(): string {
  return randomBytes(9).toString("base64url");
}

export const DEFAULT_INVITE_TTL_DAYS = 14;
export const DEFAULT_INVITE_MAX_USES = 20;

/** Archived groups preserve history and debt records, but accept no new content. */
export async function requireGroupWritable(groupId: string, actor: Actor, connection: DatabaseSql = sql) {
  const role = await requireMember(groupId, actor, connection);
  const [group] = await connection`SELECT archived_at FROM groups WHERE id = ${groupId}::uuid`;
  if (group?.archived_at) throw forbidden("group_archived", "This group is archived and read-only");
  return role;
}
