import { Hono } from "hono";
import { sql } from "../db";
import { conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { lockPlansForRecount, recountPlans, rescorePlans } from "../services/plan-headcount";

export const inviteRoutes = new Hono();

type InviteRow = {
  id: string; group_id: string; expires_at: Date;
  max_uses: number; use_count: number; revoked_at: Date | null;
  group_name: string; avatar_url: string | null;
  neighbourhood: string | null; archived_at: Date | null;
  member_count: number;
};

async function loadInvite(token: string): Promise<InviteRow> {
  const [row] = await sql`
    SELECT i.id, i.group_id, i.expires_at, i.max_uses, i.use_count, i.revoked_at,
           g.name AS group_name, g.avatar_url, g.neighbourhood, g.archived_at,
           (SELECT count(*)::int FROM group_members m
             WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count
    FROM group_invites i
    JOIN groups g ON g.id = i.group_id
    WHERE i.token = ${token}`;
  if (!row) throw notFound("invite_not_found", "That invite link is not valid");
  return row as unknown as InviteRow;
}

/**
 * Every reason an invite can fail, checked in one place so the preview and the
 * accept endpoint can never disagree about whether a link works.
 */
function inviteProblem(i: InviteRow): { code: string; message: string } | null {
  if (i.revoked_at) return { code: "invite_revoked", message: "This invite link was revoked" };
  if (i.archived_at) return { code: "group_archived", message: "That group is no longer active" };
  if (new Date(i.expires_at).getTime() <= Date.now()) {
    return { code: "invite_expired", message: "This invite link has expired" };
  }
  if (i.use_count >= i.max_uses) {
    return { code: "invite_exhausted", message: "This invite link has been used up" };
  }
  return null;
}

/**
 * Public preview — no auth. `/join/[token]` renders this before the visitor has
 * an account, so it must never leak more than the group's public face.
 */
inviteRoutes.get("/:token", async (c) => {
  const invite = await loadInvite(c.req.param("token"));
  const problem = inviteProblem(invite);
  return ok(c, {
    group: {
      name: invite.group_name,
      avatar_url: invite.avatar_url,
      neighbourhood: invite.neighbourhood,
      member_count: invite.member_count,
    },
    valid: problem === null,
    reason: problem?.code ?? null,
    expires_at: invite.expires_at,
    uses_left: Math.max(0, invite.max_uses - invite.use_count),
  });
});

inviteRoutes.post("/:token/accept", requireAuth, async (c) => {
  const actor = c.get("actor");
  const invite = await loadInvite(c.req.param("token"));

  // Lock the group before the invite, matching ownership/removal operations.
  // Membership is checked under the same lock; repeated accepts are idempotent.
  let recounted: string[] = [];
  const role = await sql.begin(async (tx) => {
    // Someone rejoining brings their kept answers back into the headcount.
    const plans = await lockPlansForRecount(tx, actor.id, invite.group_id);
    const [group] = await tx`SELECT archived_at FROM groups WHERE id = ${invite.group_id} FOR UPDATE`;
    const [locked] = await tx`SELECT * FROM group_invites WHERE id = ${invite.id} FOR UPDATE`;
    // A removed member needs to be asked back: only an invite made after the
    // removal admits them. Someone who left on their own can use any link (ADR06).
    // Compared in SQL, where the timestamps keep their microseconds.
    const [existing] = await tx`
      SELECT gm.role, gm.left_at, gm.removed_at IS NOT NULL AND gm.removed_at >= i.created_at AS removed_since_invite
      FROM group_members gm JOIN group_invites i ON i.id = ${invite.id}
      WHERE gm.group_id = ${invite.group_id} AND gm.user_id = ${actor.id}`;
    if (existing && !existing.left_at) return existing.role as string;
    const problem = inviteProblem({ ...invite, ...locked, archived_at: group!.archived_at } as InviteRow);
    if (problem) throw forbidden(problem.code, problem.message);
    if (existing?.removed_since_invite) {
      throw forbidden("removed_member_needs_new_invite", "You were removed from this group. Ask a member for a new invite link.");
    }
    const [blocked] = await tx`
      SELECT 1 FROM blocks b JOIN group_members gm ON gm.group_id = ${invite.group_id} AND gm.left_at IS NULL
      WHERE (b.blocker_id = ${actor.id} AND b.blocked_id = gm.user_id)
         OR (b.blocked_id = ${actor.id} AND b.blocker_id = gm.user_id) LIMIT 1`;
    if (blocked) throw forbidden("blocked_member", "This group contains someone you have a block with");
    await tx`INSERT INTO group_members (group_id, user_id, role) VALUES (${invite.group_id}, ${actor.id}, 'member')
      ON CONFLICT (group_id, user_id) DO UPDATE SET left_at = NULL, joined_at = NOW(), role = 'member',
        removed_at = NULL, removed_by = NULL`;
    await tx`UPDATE group_invites SET use_count = use_count + 1 WHERE id = ${invite.id}`;
    await recountPlans(tx, plans);
    recounted = plans;
    return "member";
  });
  await rescorePlans(recounted);

  const [group] = await sql`SELECT * FROM groups WHERE id = ${invite.group_id}`;
  return ok(c, { group, my_role: role }, 201);
});
