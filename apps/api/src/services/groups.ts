import { randomBytes } from "node:crypto";
import { sql } from "../db";
import { forbidden, notFound } from "../http";
import type { Actor } from "../middleware/auth";

export type GroupRole = "owner" | "admin" | "member";

/** Active membership row, or null. A platform admin is not implicitly a member. */
export async function membershipOf(groupId: string, userId: string) {
  const [row] = await sql`
    SELECT role FROM group_members
    WHERE group_id = ${groupId}::uuid AND user_id = ${userId}::uuid AND left_at IS NULL`;
  return (row?.role as GroupRole | undefined) ?? null;
}

/**
 * Authorisation for every group route. A platform admin may read any group —
 * they work the queue — but membership is still what grants write access.
 */
export async function requireMember(groupId: string, actor: Actor): Promise<GroupRole | "platform_admin"> {
  const [group] = await sql`SELECT id FROM groups WHERE id = ${groupId}::uuid`;
  if (!group) throw notFound("group_not_found", "No such group");

  const role = await membershipOf(groupId, actor.id);
  if (role) return role;
  if (actor.role === "admin") return "platform_admin";
  throw forbidden("not_a_member", "You are not a member of this group");
}

export async function requireGroupAdmin(groupId: string, actor: Actor) {
  const role = await requireMember(groupId, actor);
  if (role === "member") {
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
