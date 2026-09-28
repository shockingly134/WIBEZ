import { Hono } from "hono";
import { z } from "zod";
import { text } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import {
  DEFAULT_INVITE_MAX_USES, DEFAULT_INVITE_TTL_DAYS,
  inviteToken, membershipOf, requireGroupAdmin, requireMember,
} from "../services/groups";

export const groupRoutes = new Hono();
groupRoutes.use("*", requireAuth);

const CreateGroup = z.object({
  name: text(100),
  neighbourhood: z.string().max(100).optional(),
  avatar_url: z.string().url().optional(),
});

const UpdateGroup = z.object({
  name: text(100).optional(),
  neighbourhood: z.string().max(100).nullable().optional(),
  avatar_url: z.string().url().nullable().optional(),
  host_enabled: z.boolean().optional(),
});

async function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): Promise<z.infer<T>> {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw badRequest("invalid_body", r.error.issues.map((i) => i.message).join("; "));
  }
  return r.data;
}

/**
 * Your groups — the home screen's payload.
 *
 * Ordered by the last thing that happened rather than when the group was made,
 * and carrying the last message and an unread count, because a list that shows
 * only a name and a member count is a directory. Every chat app people already
 * use answers "is there anything new in here" from the list itself.
 */
groupRoutes.get("/", async (c) => {
  const actor = c.get("actor");
  const rows = await sql`
    SELECT g.id, g.name, g.avatar_url, g.kind, g.neighbourhood, g.host_enabled,
           g.created_at, g.archived_at, gm.role AS my_role,
           gm.notifications_muted,
           (SELECT count(*)::int FROM group_members m
             WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count,
           (SELECT row_to_json(x) FROM (
              SELECT r.id, r.title, r.activity_type, r.status, r.priority_score
              FROM activity_requests r
              WHERE r.group_id = g.id
                AND r.status NOT IN ('declined','expired','cancelled','booked','self_serve')
              ORDER BY r.created_at DESC LIMIT 1
            ) x) AS live_request,
           (SELECT row_to_json(m) FROM (
              SELECT dm.body, dm.created_at, dm.kind, u.display_name AS author_name,
                     dm.author_id = ${actor.id} AS mine
              FROM dev_messages dm
              JOIN users u ON u.id = dm.author_id
              WHERE dm.thread_id = th.id
              ORDER BY dm.created_at DESC LIMIT 1
            ) m) AS last_message,
           (SELECT count(*)::int FROM dev_messages dm
             WHERE dm.thread_id = th.id
               AND dm.author_id <> ${actor.id}
               AND dm.created_at > coalesce(tr.last_read_at, gm.joined_at)) AS unread_count,
           greatest(
             coalesce((SELECT max(dm.created_at) FROM dev_messages dm
                        WHERE dm.thread_id = th.id), g.created_at),
             coalesce((SELECT max(r.updated_at) FROM activity_requests r
                        WHERE r.group_id = g.id), g.created_at)
           ) AS last_activity_at
    FROM groups g
    JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ${actor.id} AND gm.left_at IS NULL
    LEFT JOIN threads th ON th.group_id = g.id
    LEFT JOIN thread_reads tr ON tr.thread_id = th.id AND tr.user_id = ${actor.id}
    WHERE g.archived_at IS NULL
    ORDER BY last_activity_at DESC`;
  return ok(c, rows);
});

/** Creating a group also creates its thread and its first invite link. */
groupRoutes.post("/", async (c) => {
  const actor = c.get("actor");
  const body = await parse(CreateGroup, await c.req.json().catch(() => ({})));

  const [group] = await sql`
    INSERT INTO groups (name, kind, created_by, neighbourhood, avatar_url)
    VALUES (${body.name}, 'invite', ${actor.id},
            ${body.neighbourhood ?? null}, ${body.avatar_url ?? null})
    RETURNING *`;

  await sql`INSERT INTO group_members (group_id, user_id, role)
            VALUES (${group!.id}, ${actor.id}, 'owner')`;
  await sql`INSERT INTO threads (group_id, firestore_path)
            VALUES (${group!.id}, ${`groups/${group!.id}/messages`})`;

  const expires = new Date(Date.now() + DEFAULT_INVITE_TTL_DAYS * 86_400_000);
  const [invite] = await sql`
    INSERT INTO group_invites (group_id, token, created_by, expires_at, max_uses)
    VALUES (${group!.id}, ${inviteToken()}, ${actor.id}, ${expires.toISOString()}, ${DEFAULT_INVITE_MAX_USES})
    RETURNING token, expires_at, max_uses, use_count`;

  return ok(c, { ...group, my_role: "owner", member_count: 1, invite }, 201);
});

groupRoutes.get("/:id", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const role = await requireMember(id, actor);

  const [group] = await sql`
    SELECT g.*,
      (SELECT count(*)::int FROM group_members m
        WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count,
      (SELECT firestore_path FROM threads t WHERE t.group_id = g.id) AS firestore_path
    FROM groups g WHERE g.id = ${id}::uuid`;
  return ok(c, { ...group, my_role: role });
});

groupRoutes.patch("/:id", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  await requireGroupAdmin(id, actor);
  const body = await parse(UpdateGroup, await c.req.json().catch(() => ({})));
  if (Object.keys(body).length === 0) throw badRequest("empty_update", "Nothing to update");

  const [group] = await sql`
    UPDATE groups SET ${sql(body as Record<string, unknown>)} WHERE id = ${id}::uuid RETURNING *`;
  return ok(c, group);
});

groupRoutes.post("/:id/archive", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const role = await requireMember(id, actor);
  if (role !== "owner" && role !== "platform_admin") {
    throw forbidden("owner_required", "Only the group owner can archive it");
  }
  const [group] = await sql`
    UPDATE groups SET archived_at = NOW() WHERE id = ${id}::uuid RETURNING *`;
  return ok(c, group);
});

groupRoutes.get("/:id/members", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  await requireMember(id, actor);
  const rows = await sql`
    SELECT gm.user_id, gm.role, gm.joined_at, gm.notifications_muted,
           u.display_name, u.avatar_url,
           coalesce(w.score, 60) AS wibez_score
    FROM group_members gm
    JOIN users u ON u.id = gm.user_id
    LEFT JOIN wibez_scores w ON w.user_id = gm.user_id
    WHERE gm.group_id = ${id}::uuid AND gm.left_at IS NULL
    ORDER BY gm.joined_at`;
  return ok(c, rows);
});

/** Leaving is a soft departure — `left_at`, never a delete. */
groupRoutes.delete("/:id/members/me", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  const role = await membershipOf(id, actor.id);
  if (!role) throw notFound("not_a_member", "You are not in this group");

  if (role === "owner") {
    const [{ others }] = await sql`
      SELECT count(*)::int AS others FROM group_members
      WHERE group_id = ${id}::uuid AND left_at IS NULL AND user_id <> ${actor.id}::uuid`;
    if (others > 0) {
      throw conflict("owner_must_transfer", "Hand ownership to someone else before leaving");
    }
  }

  await sql`UPDATE group_members SET left_at = NOW()
            WHERE group_id = ${id}::uuid AND user_id = ${actor.id}::uuid`;
  return ok(c, { left: true });
});

groupRoutes.patch("/:id/members/me", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  await requireMember(id, actor);
  const body = await parse(
    z.object({ notifications_muted: z.boolean() }),
    await c.req.json().catch(() => ({})),
  );
  const [row] = await sql`
    UPDATE group_members SET notifications_muted = ${body.notifications_muted}
    WHERE group_id = ${id}::uuid AND user_id = ${actor.id}::uuid
    RETURNING user_id, role, notifications_muted`;
  return ok(c, row);
});

// ── invites ─────────────────────────────────────────────────────────────────

groupRoutes.get("/:id/invites", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  await requireGroupAdmin(id, actor);
  const rows = await sql`
    SELECT id, token, expires_at, max_uses, use_count, revoked_at, created_at
    FROM group_invites WHERE group_id = ${id}::uuid
    ORDER BY created_at DESC`;
  return ok(c, rows);
});

groupRoutes.post("/:id/invites", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  await requireGroupAdmin(id, actor);

  // An archived group is gone as far as everyone in it is concerned; handing
  // out a link into it is a dead end for whoever follows it.
  const [group] = await sql`SELECT archived_at FROM groups WHERE id = ${id}::uuid`;
  if (group?.archived_at) {
    throw forbidden("group_archived", "That group has been archived");
  }
  const body = await parse(
    z.object({
      ttl_days: z.number().int().min(1).max(90).optional(),
      max_uses: z.number().int().min(1).max(500).optional(),
    }),
    await c.req.json().catch(() => ({})),
  );

  const expires = new Date(Date.now() + (body.ttl_days ?? DEFAULT_INVITE_TTL_DAYS) * 86_400_000);
  const [invite] = await sql`
    INSERT INTO group_invites (group_id, token, created_by, expires_at, max_uses)
    VALUES (${id}::uuid, ${inviteToken()}, ${actor.id}, ${expires.toISOString()},
            ${body.max_uses ?? DEFAULT_INVITE_MAX_USES})
    RETURNING *`;
  return ok(c, invite, 201);
});

groupRoutes.post("/:id/invites/:inviteId/revoke", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");
  await requireGroupAdmin(id, actor);
  const [invite] = await sql`
    UPDATE group_invites SET revoked_at = NOW()
    WHERE id = ${c.req.param("inviteId")}::uuid AND group_id = ${id}::uuid
      AND revoked_at IS NULL
    RETURNING *`;
  if (!invite) throw notFound("invite_not_found", "No such active invite");
  return ok(c, invite);
});
