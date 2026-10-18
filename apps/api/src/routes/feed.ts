import { Hono } from "hono";
import { z } from "zod";
import { text } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { requireOwnedUploads } from "../services/social-media";
import { blockedUserIds } from "../services/blocks";
import { DEFAULT_INVITE_MAX_USES, DEFAULT_INVITE_TTL_DAYS, inviteToken } from "../services/groups";

/**
 * The feed — recaps from groups that did something, and open events other
 * people can join. This is how a stranger's first contact with WIBEZ happens.
 */
export const feedRoutes = new Hono();
feedRoutes.use("*", requireAuth);

const CreatePost = z.object({
  kind: z.enum(["recap", "open_event"]),
  caption: z.string().max(2000).optional(),
  group_id: z.string().uuid().optional(),
  activity_type: z.string().max(50).optional(),
  event_at: z.string().datetime({ offset: true }).optional(),
  venue_id: z.string().uuid().optional(),
  capacity: z.number().int().min(2).max(50).optional(),
  visibility: z.enum(["public", "groups"]).default("public"),
  media: z.array(z.object({
    url: z.string().url(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
  })).max(10).default([]),
});

async function loadPost(id: string) {
  const [post] = await sql`
    SELECT p.*, u.display_name AS author_name, u.avatar_url AS author_avatar,
           g.name AS group_name, v.name AS venue_name, v.neighbourhood,
           (SELECT count(*)::int FROM post_likes WHERE post_id = p.id) AS like_count,
           (SELECT count(*)::int FROM post_comments WHERE post_id = p.id AND deleted_at IS NULL) AS comment_count,
           (SELECT count(*)::int FROM event_interests WHERE post_id = p.id AND status = 'joined') AS interest_count
    FROM posts p JOIN users u ON u.id = p.author_id
    LEFT JOIN groups g ON g.id = p.group_id LEFT JOIN venues v ON v.id = p.venue_id
    WHERE p.id = ${id}::uuid AND p.deleted_at IS NULL AND u.deleted_at IS NULL`;
  if (!post) throw notFound("post_not_found", "No such post");
  return post;
}

/**
 * A post the actor is allowed to see at all.
 *
 * Every read and every write goes through this. Filtering the feed query alone
 * was not enough — a blocked person could still like, comment on and register
 * interest in a post by its id, which is exactly the contact blocking exists to
 * stop. Blocked posts 404 rather than 403: confirming the post exists tells the
 * blocked person something they should not learn.
 */
async function loadVisiblePost(actorId: string, id: string) {
  const post = await loadPost(id);
  const blocked = await blockedUserIds(actorId);
  if (blocked.includes(post.author_id as string)) {
    throw notFound("post_not_found", "No such post");
  }
  if (post.visibility !== "public" && post.author_id !== actorId) {
    const [member] = await sql`SELECT 1 FROM group_members
      WHERE group_id = ${post.group_id} AND user_id = ${actorId} AND left_at IS NULL`;
    if (!member) throw notFound("post_not_found", "No such post");
  }
  return post;
}

feedRoutes.post("/posts", async (c) => {
  const actor = c.get("actor");
  const parsed = CreatePost.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }
  const b = parsed.data;
  await requireOwnedUploads(actor.id,b.media.map(m=>m.url));

  if (b.kind === "open_event" && (!b.event_at || !b.capacity)) {
    throw badRequest("event_needs_details", "An open event needs a date and a capacity");
  }
  if (b.group_id) {
    const [member] = await sql`
      SELECT g.archived_at FROM group_members gm
      JOIN groups g ON g.id = gm.group_id
      WHERE gm.group_id = ${b.group_id}::uuid AND gm.user_id = ${actor.id}
        AND gm.left_at IS NULL`;
    if (!member) throw forbidden("not_a_member", "You can only post on behalf of your own group");
    if (member.archived_at) {
      throw forbidden("group_archived", "That group has been archived");
    }
  }

  const [post] = await sql`
    INSERT INTO posts (author_id, group_id, kind, caption, activity_type,
                       event_at, venue_id, capacity, visibility)
    VALUES (${actor.id}, ${b.group_id ?? null}, ${b.kind}, ${b.caption ?? null},
            ${b.activity_type ?? null}, ${b.event_at ?? null}, ${b.venue_id ?? null},
            ${b.capacity ?? null}, ${b.visibility})
    RETURNING *`;

  if (b.media.length > 0) {
    await sql`INSERT INTO post_media ${sql(
      b.media.map((m, i) => ({
        post_id: post!.id, url: m.url,
        width: m.width ?? null, height: m.height ?? null, ordinal: i,
      })),
    )}`;
  }
  return ok(c, post, 201);
});

/**
 * The feed itself. Blocks are filtered in both directions — a person you
 * blocked should not be able to watch you either.
 */
feedRoutes.get("/feed", async (c) => {
  const actor = c.get("actor");
  const blocked = await blockedUserIds(actor.id);
  const rawLimit = Number(c.req.query("limit") ?? 30);
  if (!Number.isFinite(rawLimit) || rawLimit < 1) {
    throw badRequest("invalid_limit", "limit must be a positive number");
  }
  const limit = Math.min(rawLimit, 100);

  const before = c.req.query("before");
  if (before !== undefined && Number.isNaN(Date.parse(before))) {
    throw badRequest("invalid_cursor", "before must be an ISO 8601 timestamp");
  }

  const beforeId = c.req.query("before_id");
  if (beforeId !== undefined && (!before || !z.string().uuid().safeParse(beforeId).success)) {
    throw badRequest("invalid_cursor", "before_id must be a UUID paired with before");
  }
  const kind = c.req.query("kind");
  if (kind !== undefined && kind !== "recap" && kind !== "open_event") {
    throw badRequest("invalid_kind", "kind must be recap or open_event");
  }

  const scope = c.req.query("scope");
  if (scope !== undefined && scope !== "explore") {
    throw badRequest("invalid_scope", "scope must be explore");
  }

  const rows = await sql`
    SELECT p.id, p.kind, p.caption, p.activity_type, p.event_at, p.capacity,
           p.created_at, p.group_id,
           u.id AS author_id, u.display_name AS author_name, u.avatar_url AS author_avatar,
           g.name AS group_name,
           v.name AS venue_name, v.neighbourhood,
           (SELECT count(*)::int FROM post_likes l WHERE l.post_id = p.id) AS like_count,
           (SELECT count(*)::int FROM post_comments cm
             WHERE cm.post_id = p.id AND cm.deleted_at IS NULL) AS comment_count,
           (SELECT count(*)::int FROM event_interests e WHERE e.post_id = p.id AND e.status = 'joined') AS interest_count,
           EXISTS (SELECT 1 FROM event_interests e WHERE e.post_id = p.id
                     AND e.user_id = ${actor.id} AND e.status = 'joined') AS viewer_joined,
           (p.author_id = ${actor.id}) AS viewer_host,
           EXISTS (SELECT 1 FROM post_likes l
                    WHERE l.post_id = p.id AND l.user_id = ${actor.id}) AS liked_by_me,
           coalesce((SELECT json_agg(json_build_object('url', m.url, 'width', m.width,
                                                       'height', m.height) ORDER BY m.ordinal)
                       FROM post_media m WHERE m.post_id = p.id), '[]'::json) AS media
    FROM posts p
    JOIN users u ON u.id = p.author_id
    LEFT JOIN groups g ON g.id = p.group_id
    LEFT JOIN venues v ON v.id = p.venue_id
    WHERE p.deleted_at IS NULL
      AND (p.visibility = 'public' ${scope === "explore" ? sql`OR p.author_id = ${actor.id}
        OR EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id = p.group_id
                    AND gm.user_id = ${actor.id} AND gm.left_at IS NULL)` : sql``})
      ${scope === "explore" ? sql`AND p.kind = 'open_event' AND (
        p.author_id = ${actor.id}
        OR EXISTS (SELECT 1 FROM event_interests e WHERE e.post_id = p.id
                    AND e.user_id = ${actor.id} AND e.status = 'joined')
        OR (p.event_at >= now() AND p.group_id IS NULL AND (p.capacity IS NULL OR
          (SELECT count(*) FROM event_interests e WHERE e.post_id = p.id AND e.status = 'joined') + 1 < p.capacity))
      )` : sql``}
      AND u.deleted_at IS NULL
      ${blocked.length > 0 ? sql`AND p.author_id <> ALL(${blocked}::uuid[])` : sql``}
      ${kind ? sql`AND p.kind = ${kind}::post_kind` : sql``}
      ${before && beforeId ? sql`AND (p.created_at, p.id) < (${before}::timestamptz, ${beforeId}::uuid)` : before ? sql`AND p.created_at < ${before}` : sql``}
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT ${limit}`;

  return ok(c, rows);
});

feedRoutes.get("/posts/:id", async (c) => {
  const actor = c.get("actor");
  const post = await loadVisiblePost(c.get("actor").id, c.req.param("id"));
  const blocked = await blockedUserIds(actor.id);

  const media = await sql`
    SELECT url, width, height FROM post_media WHERE post_id = ${post.id} ORDER BY ordinal`;
  const comments = await sql`
    SELECT cm.id, cm.body, cm.created_at, u.id AS user_id, u.display_name, u.avatar_url
    FROM post_comments cm JOIN users u ON u.id = cm.user_id
    WHERE cm.post_id = ${post.id} AND cm.deleted_at IS NULL
      ${blocked.length > 0 ? sql`AND cm.user_id <> ALL(${blocked}::uuid[])` : sql``}
    ORDER BY cm.created_at`;
  const interests = await sql`
    SELECT e.user_id, e.status, u.display_name FROM event_interests e
    JOIN users u ON u.id = e.user_id WHERE e.post_id = ${post.id}`;

  const [liked] = await sql`SELECT 1 FROM post_likes WHERE post_id = ${post.id} AND user_id = ${actor.id}`;
  return ok(c, { ...post, liked_by_me: !!liked, media, comments, interests });
});

feedRoutes.delete("/posts/:id", async (c) => {
  const actor = c.get("actor");
  const post = await loadPost(c.req.param("id"));
  if (post.author_id !== actor.id && actor.role !== "admin") {
    throw forbidden("not_the_author", "You can only delete your own posts");
  }
  // Soft delete — CLAUDE.md rule 12.
  await sql`UPDATE posts SET deleted_at = NOW() WHERE id = ${post.id}`;
  return ok(c, { deleted: true });
});

feedRoutes.post("/posts/:id/like", async (c) => {
  const actor = c.get("actor");
  const post = await loadVisiblePost(actor.id, c.req.param("id"));
  await sql`INSERT INTO post_likes (post_id, user_id) VALUES (${post.id}, ${actor.id})
            ON CONFLICT DO NOTHING`;
  const [{ count }] = await sql`
    SELECT count(*)::int FROM post_likes WHERE post_id = ${post.id}`;
  return ok(c, { liked: true, like_count: count });
});

feedRoutes.delete("/posts/:id/like", async (c) => {
  const actor = c.get("actor");
  const post = await loadVisiblePost(actor.id, c.req.param("id"));
  await sql`DELETE FROM post_likes WHERE post_id = ${post.id} AND user_id = ${actor.id}`;
  const [{ count }] = await sql`
    SELECT count(*)::int FROM post_likes WHERE post_id = ${post.id}`;
  return ok(c, { liked: false, like_count: count });
});

feedRoutes.post("/posts/:id/comments", async (c) => {
  const actor = c.get("actor");
  const post = await loadVisiblePost(actor.id, c.req.param("id"));
  const parsed = z.object({ body: text(2000) })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "A comment needs a body");

  const [comment] = await sql`
    INSERT INTO post_comments (post_id, user_id, body)
    VALUES (${post.id}, ${actor.id}, ${parsed.data.body}) RETURNING *`;
  return ok(c, comment, 201);
});

feedRoutes.delete("/posts/:postId/comments/:id", async (c) => {
  const actor = c.get("actor");
  // Scoped to the post in the path: an id alone was enough to reach a comment
  // on any other post, which makes the route's shape a lie.
  const [comment] = await sql`
    SELECT * FROM post_comments
    WHERE id = ${c.req.param("id")}::uuid
      AND post_id = ${c.req.param("postId")}::uuid
      AND deleted_at IS NULL`;
  if (!comment) throw notFound("comment_not_found", "No such comment");
  if (comment.user_id !== actor.id && actor.role !== "admin") {
    throw forbidden("not_the_author", "You can only delete your own comments");
  }
  await sql`UPDATE post_comments SET deleted_at = NOW() WHERE id = ${comment.id}`;
  return ok(c, { deleted: true });
});

/** Registering interest in an open event. */
feedRoutes.put("/posts/:id/interest", async (c) => {
  const actor = c.get("actor");
  const post = await loadVisiblePost(actor.id, c.req.param("id"));
  if (post.kind !== "open_event") {
    throw badRequest("not_an_event", "Only an open event takes interest");
  }
  if (post.author_id === actor.id) {
    throw badRequest("own_event", "You are already hosting this one");
  }

  const parsed = z.object({ status: z.enum(["interested", "joined"]).default("interested") })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "status must be interested or joined");

  /**
   * Counting and then inserting in two statements let three people take the
   * last two seats at once. Locking the post row first serialises everyone
   * joining the same event, which is the only place it matters.
   */
  const count = await sql.begin(async (tx) => {
    const [locked] = await tx`SELECT group_id, deleted_at FROM posts WHERE id = ${post.id} FOR UPDATE`;
    if (locked?.deleted_at) throw notFound("post_not_found", "No such post");
    if (locked?.group_id) throw conflict("already_converted", "Manage attendance in the event group");

    const [{ joined }] = await tx`
      SELECT count(*)::int AS joined FROM event_interests
      WHERE post_id = ${post.id} AND status = 'joined' AND user_id <> ${actor.id}`;
    // +1 for the host, who never appears in event_interests.
    if (parsed.data.status === "joined" && joined + 1 >= (post.capacity as number)) {
      throw conflict("event_full", "This event is full");
    }

    await tx`
      INSERT INTO event_interests (post_id, user_id, status)
      VALUES (${post.id}, ${actor.id}, ${parsed.data.status})
      ON CONFLICT (post_id, user_id) DO UPDATE SET status = EXCLUDED.status`;

    const [{ count }] = await tx`
      SELECT count(*)::int FROM event_interests
      WHERE post_id = ${post.id} AND status = 'joined'`;
    return count as number;
  });

  return ok(c, { status: parsed.data.status, joined_count: count });
});

feedRoutes.delete("/posts/:id/interest", async (c) => {
  const actor = c.get("actor");
  const post = await loadVisiblePost(actor.id, c.req.param("id"));
  await sql.begin(async (tx) => {
    const [locked] = await tx`SELECT group_id FROM posts WHERE id = ${post.id} FOR UPDATE`;
    if (locked?.group_id) throw conflict("already_converted", "Manage attendance in the event group");
    await tx`DELETE FROM event_interests WHERE post_id = ${post.id} AND user_id = ${actor.id}`;
  });
  return ok(c, { status: null });
});

/**
 * An open event that fills becomes a group — PRODUCT §3. The host converts it,
 * everyone who joined is pulled in, and from then on it behaves like any other
 * group: it has a thread, an invite link and an AI host.
 */
feedRoutes.post("/posts/:id/convert", async (c) => {
  const actor = c.get("actor");
  const post = await loadPost(c.req.param("id"));

  if (post.kind !== "open_event") {
    throw badRequest("not_an_event", "Only an open event converts into a group");
  }
  if (post.author_id !== actor.id) {
    throw forbidden("not_the_host", "Only the person who posted the event can convert it");
  }
  if (post.group_id) {
    throw conflict("already_converted", "This event already has a group");
  }

  const created = await sql.begin(async (tx) => {
    const [locked] = await tx`SELECT * FROM posts WHERE id = ${post.id} FOR UPDATE`;
    if (!locked || locked.deleted_at) throw notFound("post_not_found", "No such post");
    if (locked.group_id) throw conflict("already_converted", "This event already has a group");
    const joined = await tx`SELECT user_id FROM event_interests
      WHERE post_id = ${post.id} AND status = 'joined'`;
    if (joined.length === 0) throw badRequest("nobody_joined", "Nobody has joined this event yet");
    const [group] = await tx`
      INSERT INTO groups (name, kind, created_by, neighbourhood)
      VALUES (${(post.caption as string | null)?.slice(0, 60) || `${post.activity_type} group`},
              'invite', ${actor.id},
              ${(await tx`SELECT neighbourhood FROM venues WHERE id = ${post.venue_id}`)[0]
                ?.neighbourhood ?? null})
      RETURNING *`;

    await tx`INSERT INTO group_members ${tx([
      { group_id: group!.id, user_id: actor.id, role: "owner" },
      ...joined.map((j) => ({ group_id: group!.id, user_id: j.user_id, role: "member" })),
    ] as Record<string, unknown>[])}`;

    await tx`INSERT INTO threads (group_id, firestore_path)
             VALUES (${group!.id}, ${`groups/${group!.id}/messages`})`;
    await tx`INSERT INTO group_invites (group_id, token, created_by, expires_at, max_uses)
             VALUES (${group!.id}, ${inviteToken()}, ${actor.id},
                     ${new Date(Date.now() + DEFAULT_INVITE_TTL_DAYS * 86_400_000).toISOString()},
                     ${DEFAULT_INVITE_MAX_USES})`;
    await tx`UPDATE posts SET group_id = ${group!.id} WHERE id = ${post.id}`;
    return { group: group!, member_count: joined.length + 1 };
  });

  return ok(c, created, 201);
});
