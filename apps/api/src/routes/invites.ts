import { Hono } from "hono";
import { sql } from "../db";
import { conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";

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

  const problem = inviteProblem(invite);
  if (problem) throw forbidden(problem.code, problem.message);

  const [existing] = await sql`
    SELECT role, left_at FROM group_members
    WHERE group_id = ${invite.group_id} AND user_id = ${actor.id}`;
  if (existing && !existing.left_at) {
    throw conflict("already_a_member", "You are already in this group");
  }

  /**
   * The cap is re-checked inside the transaction, against a locked row.
   *
   * Checking it on the copy read above was enough right up until two people
   * opened the link at the same moment, at which point a one-use invite let
   * both of them in. The read above stays for the friendly error message; this
   * is the one that actually holds.
   */
  await sql.begin(async (tx) => {
    const [locked] = await tx`
      SELECT use_count, max_uses, revoked_at, expires_at
      FROM group_invites WHERE id = ${invite.id} FOR UPDATE`;

    if (locked!.revoked_at) {
      throw forbidden("invite_revoked", "This invite link was revoked");
    }
    if (new Date(locked!.expires_at as string).getTime() <= Date.now()) {
      throw forbidden("invite_expired", "This invite link has expired");
    }
    if ((locked!.use_count as number) >= (locked!.max_uses as number)) {
      throw forbidden("invite_exhausted", "This invite link has been used up");
    }

    if (existing) {
      await tx`UPDATE group_members SET left_at = NULL, joined_at = NOW()
               WHERE group_id = ${invite.group_id} AND user_id = ${actor.id}`;
    } else {
      await tx`INSERT INTO group_members (group_id, user_id, role)
               VALUES (${invite.group_id}, ${actor.id}, 'member')`;
    }
    await tx`UPDATE group_invites SET use_count = use_count + 1 WHERE id = ${invite.id}`;
  });

  const [group] = await sql`SELECT * FROM groups WHERE id = ${invite.group_id}`;
  return ok(c, { group, my_role: "member" }, 201);
});
