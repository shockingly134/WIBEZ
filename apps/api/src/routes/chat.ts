import { Hono } from "hono";
import { z } from "zod";
import {
  EDIT_WINDOW_MINUTES, REACTIONS, SendMessageSchema, findMentions,
} from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, forbidden, notFound, ok } from "../http";
import { isBlockedBetween } from "../services/blocks";
import { requireAuth } from "../middleware/auth";
import { requireMember, requireGroupWritable } from "../services/groups";
import { enqueueChatNotifications } from "../services/notification-reminders";


/** Authenticated PostgreSQL chat. Polling clients receive a complete recent snapshot;
 * historical pages use a stable timestamp/id cursor. No dev-auth dependency. */
export const chatRoutes = new Hono();

/**
 * Scoped to this router's own paths, NOT `*`. This router is mounted at "/", so
 * `use("*")` attaches to every path in the application — in production, where
 * the development transport is off, that gate would have closed the whole API.
 * It went unnoticed because the tests run with the flag on.
 */
const CHAT_PATHS = [
  "/groups/:groupId/messages",
  "/groups/:groupId/read",
  "/groups/:groupId/typing",
  "/groups/:groupId/pinned",
  "/messages/:id",
  "/messages/:id/reaction",
  "/messages/:id/pin",
] as const;

for (const path of CHAT_PATHS) {
  chatRoutes.use(path, requireAuth);
}

async function threadFor(groupId: string) {
  const [thread] = await sql`
    SELECT id FROM threads WHERE group_id = ${groupId}::uuid`;
  if (!thread) throw notFound("thread_not_found", "That group has no thread");
  return thread.id as string;
}

/**
 * Reactions are tallied in the query rather than fetched per message: a thread
 * of eighty messages should be one round trip, not eighty-one.
 */
const selectMessages = (actorId: string) => sql`
  SELECT m.id, m.thread_id, m.author_id,
         CASE WHEN m.deleted_at IS NOT NULL THEN '' ELSE m.body END AS body,
         m.kind, CASE WHEN m.deleted_at IS NOT NULL THEN '{}'::jsonb ELSE m.meta END AS meta, m.created_at, m.client_nonce,
         u.display_name AS author_name, u.avatar_url,
         coalesce((
           SELECT json_agg(json_build_object(
                    'emoji', x.emoji, 'count', x.count, 'mine', x.mine)
                  ORDER BY x.count DESC, x.emoji)
           FROM (
             SELECT r.emoji,
                    count(*)::int AS count,
                    bool_or(r.user_id = ${actorId}::uuid) AS mine
             FROM dev_message_reactions r
             WHERE r.message_id = m.id
             GROUP BY r.emoji
           ) x
         ), '[]'::json) AS reactions,
         m.edited_at, m.deleted_at IS NOT NULL AS deleted, m.pinned_at,
         CASE WHEN m.deleted_at IS NOT NULL THEN NULL ELSE m.attachment_url END AS attachment_url,
         CASE WHEN m.deleted_at IS NOT NULL THEN '{}'::uuid[] ELSE m.mentions END AS mentions,
         CASE WHEN m.reply_to IS NULL THEN NULL ELSE (
           SELECT json_build_object(
             'id', p.id,
             'author_name', pu.display_name,
             'body', CASE WHEN p.deleted_at IS NOT NULL OR EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actorId} AND b.blocked_id = p.author_id) OR (b.blocked_id = ${actorId} AND b.blocker_id = p.author_id)) THEN '' ELSE p.body END,
             'deleted', p.deleted_at IS NOT NULL OR EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actorId} AND b.blocked_id = p.author_id) OR (b.blocked_id = ${actorId} AND b.blocker_id = p.author_id)))
           FROM dev_messages p JOIN users pu ON pu.id = p.author_id
           WHERE p.id = m.reply_to
         ) END AS reply_to
  FROM dev_messages m JOIN users u ON u.id = m.author_id`;

chatRoutes.get("/groups/:groupId/messages", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);
  const threadId = await threadFor(groupId);

  const ids = c.req.query("ids");
  if (ids !== undefined) {
    const selected = z.array(z.string().uuid()).min(1).max(200).safeParse(ids.split(","));
    if (!selected.success) throw badRequest("invalid_ids", "Choose between 1 and 200 message ids");
    const rows = await sql`${selectMessages(actor.id)} WHERE m.thread_id = ${threadId}::uuid AND m.id = ANY(${selected.data}::uuid[])
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actor.id} AND b.blocked_id = m.author_id) OR (b.blocked_id = ${actor.id} AND b.blocker_id = m.author_id))
      ORDER BY m.created_at, m.id`;
    return ok(c, rows);
  }
  const limit = Number(c.req.query("limit") ?? 60);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw badRequest("invalid_limit", "limit must be a positive number");
  }
  const before = c.req.query("before");

  if (before && !z.string().uuid().safeParse(before).success) throw badRequest("invalid_cursor", "Invalid message cursor");
  if (before) {
    const [cursor] = await sql`SELECT 1 FROM dev_messages WHERE id = ${before}::uuid AND thread_id = ${threadId}::uuid`;
    if (!cursor) throw badRequest("invalid_cursor", "Cursor does not belong to this chat");
  }
  // Newest-first for the page, then reversed: the screen wants oldest at top.
  const rows = await sql`
    ${selectMessages(actor.id)}
    WHERE m.thread_id = ${threadId}::uuid
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actor.id} AND b.blocked_id = m.author_id) OR (b.blocked_id = ${actor.id} AND b.blocker_id = m.author_id))
      ${before ? sql`AND (m.created_at, m.id) < (
          SELECT created_at, id FROM dev_messages WHERE id = ${before}::uuid AND thread_id = ${threadId}::uuid)` : sql``}
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ${limit}`;

  return ok(c, rows.reverse());
});

/**
 * Marks the thread read up to now. Called when the chat screen opens and when
 * it receives while focused — the unread badge on the home screen is only
 * honest if this is.
 */
chatRoutes.put("/groups/:groupId/read", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);
  const threadId = await threadFor(groupId);

  const [row] = await sql`
    INSERT INTO thread_reads (thread_id, user_id, last_read_at)
    VALUES (${threadId}::uuid, ${actor.id}, NOW())
    ON CONFLICT (thread_id, user_id) DO UPDATE SET last_read_at = NOW()
    RETURNING last_read_at`;
  return ok(c, { last_read_at: row!.last_read_at });
});

chatRoutes.post("/groups/:groupId/messages", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireGroupWritable(groupId, actor);

  const [group] = await sql`SELECT archived_at FROM groups WHERE id = ${groupId}::uuid`;
  if (group?.archived_at) throw forbidden("group_archived", "That group has been archived");

  const parsed = SendMessageSchema.extend({
    reply_to: z.string().uuid().nullable().optional(),
    attachment_url: z.string().url().nullable().optional(),
    client_nonce: z.string().uuid().optional(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }

  const threadId = await threadFor(groupId);

  // A reply has to be to something in this thread. Otherwise a message id from
  // another group could be quoted into one you are not in.
  if (parsed.data.reply_to) {
    const [target] = await sql`
      SELECT 1 FROM dev_messages
      WHERE id = ${parsed.data.reply_to}::uuid AND thread_id = ${threadId}::uuid
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actor.id} AND b.blocked_id = dev_messages.author_id) OR (b.blocked_id = ${actor.id} AND b.blocker_id = dev_messages.author_id))`;
    if (!target) throw badRequest("reply_not_in_thread", "That message is not in this chat");
  }

  const members = await sql`
    SELECT u.id, u.display_name FROM group_members gm
    JOIN users u ON u.id = gm.user_id
    WHERE gm.group_id = ${groupId}::uuid AND gm.left_at IS NULL`;
  const mentions = findMentions(
    parsed.data.body,
    members.map((m) => ({ id: m.id as string, display_name: m.display_name as string })),
  );

  if (parsed.data.client_nonce) {
    const [existing] = await sql`SELECT body, reply_to, attachment_url FROM dev_messages WHERE thread_id = ${threadId}::uuid AND author_id = ${actor.id} AND client_nonce = ${parsed.data.client_nonce}::uuid`;
    if (existing && (existing.body !== parsed.data.body || existing.reply_to !== (parsed.data.reply_to ?? null) || existing.attachment_url !== (parsed.data.attachment_url ?? null))) {
      throw conflict("nonce_reused", "This send identifier belongs to another message");
    }
  }
  const [inserted] = await sql`
    INSERT INTO dev_messages (thread_id, author_id, body, reply_to, attachment_url, mentions, client_nonce)
    VALUES (${threadId}::uuid, ${actor.id}, ${parsed.data.body},
            ${parsed.data.reply_to ?? null}, ${parsed.data.attachment_url ?? null},
            ${mentions}::uuid[], ${parsed.data.client_nonce ?? null})
    ON CONFLICT (thread_id, author_id, client_nonce) WHERE client_nonce IS NOT NULL DO UPDATE SET client_nonce = EXCLUDED.client_nonce
    WHERE dev_messages.body = EXCLUDED.body AND dev_messages.reply_to IS NOT DISTINCT FROM EXCLUDED.reply_to AND dev_messages.attachment_url IS NOT DISTINCT FROM EXCLUDED.attachment_url
    RETURNING id`;

  if (!inserted) throw conflict("nonce_reused", "This send identifier belongs to another message");

  // Sending is the clearest possible signal that you have stopped typing.
  await sql`DELETE FROM dev_typing
            WHERE thread_id = ${threadId}::uuid AND user_id = ${actor.id}`;

  const [row] = await sql`${selectMessages(actor.id)} WHERE m.id = ${inserted!.id}`;
  // Delivery also has a worker scan fallback. A temporary alert outage must not
  // make a successfully stored chat message look as though it failed to send.
  await enqueueChatNotifications(inserted!.id as string).catch(() => undefined);
  return ok(c, row, 201);
});

/**
 * A tap is a toggle, and one reaction per person per message: tapping a
 * different emoji replaces the old one rather than stacking, which is what
 * every chat app does and what people expect.
 */
chatRoutes.put("/messages/:id/reaction", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  const [message] = await sql`
    SELECT m.id, m.deleted_at, m.author_id, th.group_id
    FROM dev_messages m JOIN threads th ON th.id = m.thread_id
    WHERE m.id = ${id}::uuid`;
  if (!message || message.deleted_at) throw notFound("message_not_found", "No such message");
  await requireGroupWritable(message.group_id as string, actor);
  if (await isBlockedBetween(actor.id, message.author_id as string)) throw forbidden("blocked_content", "This message is unavailable");

  const parsed = z.object({
    emoji: z.enum(REACTIONS).nullable(),
  }).safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_reaction", "That is not one of the reactions");

  if (parsed.data.emoji === null) {
    await sql`DELETE FROM dev_message_reactions
              WHERE message_id = ${id}::uuid AND user_id = ${actor.id}`;
  } else {
    await sql`
      INSERT INTO dev_message_reactions (message_id, user_id, emoji)
      VALUES (${id}::uuid, ${actor.id}, ${parsed.data.emoji})
      ON CONFLICT (message_id, user_id) DO UPDATE
        SET emoji = EXCLUDED.emoji, created_at = NOW()`;
  }

  const [row] = await sql`${selectMessages(actor.id)} WHERE m.id = ${id}::uuid`;
  return ok(c, row);
});

/**
 * Editing your own message, inside a short window.
 *
 * Long enough to fix a typo, short enough that nobody rewrites what a group has
 * already replied to. The edit is marked, because a silently changed message is
 * a way to win an argument that never happened.
 */
chatRoutes.patch("/messages/:id", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  const [message] = await sql`
    SELECT m.*, th.group_id FROM dev_messages m
    JOIN threads th ON th.id = m.thread_id WHERE m.id = ${id}::uuid`;
  if (!message || message.deleted_at) throw notFound("message_not_found", "No such message");
  await requireGroupWritable(message.group_id as string, actor);
  if (await isBlockedBetween(actor.id, message.author_id as string)) throw forbidden("blocked_content", "This message is unavailable");

  if (message.author_id !== actor.id) {
    throw forbidden("not_the_author", "You can only edit your own messages");
  }
  const age = Date.now() - new Date(message.created_at as string).getTime();
  if (age > EDIT_WINDOW_MINUTES * 60_000) {
    throw forbidden(
      "edit_window_closed",
      `Messages can be edited for ${EDIT_WINDOW_MINUTES} minutes after sending.`,
    );
  }

  const parsed = SendMessageSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "A message needs a body");

  const members = await sql`SELECT u.id, u.display_name FROM group_members gm JOIN users u ON u.id = gm.user_id WHERE gm.group_id = ${message.group_id} AND gm.left_at IS NULL`;
  const mentions = findMentions(parsed.data.body, members.map(m => ({ id: m.id as string, display_name: m.display_name as string })));
  await sql`
    UPDATE dev_messages SET body = ${parsed.data.body}, mentions = ${mentions}::uuid[], edited_at = NOW()
    WHERE id = ${id}::uuid`;
  const [row] = await sql`${selectMessages(actor.id)} WHERE m.id = ${id}::uuid`;
  return ok(c, row);
});

/**
 * Deleting leaves a tombstone rather than removing the row.
 *
 * A thread that silently reshapes itself is disorienting, and replies pointing
 * at a vanished message would dangle. The body is blanked everywhere it is
 * read, so the content is gone even though the gap remains.
 */
chatRoutes.delete("/messages/:id", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  const [message] = await sql`
    SELECT m.*, th.group_id FROM dev_messages m
    JOIN threads th ON th.id = m.thread_id WHERE m.id = ${id}::uuid`;
  if (!message) throw notFound("message_not_found", "No such message");
  const role = await requireGroupWritable(message.group_id as string, actor);
  if (await isBlockedBetween(actor.id, message.author_id as string)) throw forbidden("blocked_content", "This message is unavailable");

  const canDelete =
    message.author_id === actor.id || role === "owner" || role === "admin";
  if (!canDelete) throw forbidden("not_the_author", "You can only delete your own messages");

  await sql`
    UPDATE dev_messages SET deleted_at = NOW(), pinned_at = NULL, pinned_by = NULL
    WHERE id = ${id}::uuid AND deleted_at IS NULL`;
  const [row] = await sql`${selectMessages(actor.id)} WHERE m.id = ${id}::uuid`;
  return ok(c, row);
});

/**
 * Pinning. The group's notice board: where it is, what time, who is bringing
 * what. A pinned message survives the scrollback that buries everything else.
 */
chatRoutes.put("/messages/:id/pin", async (c) => {
  const actor = c.get("actor");
  const id = c.req.param("id");

  const [message] = await sql`
    SELECT m.*, th.group_id FROM dev_messages m
    JOIN threads th ON th.id = m.thread_id WHERE m.id = ${id}::uuid`;
  if (!message || message.deleted_at) throw notFound("message_not_found", "No such message");
  await requireGroupWritable(message.group_id as string, actor);
  if (await isBlockedBetween(actor.id, message.author_id as string)) throw forbidden("blocked_content", "This message is unavailable");

  const parsed = z.object({ pinned: z.boolean() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "pinned is a boolean");

  await sql`
    UPDATE dev_messages
    SET pinned_at = ${parsed.data.pinned ? new Date().toISOString() : null},
        pinned_by = ${parsed.data.pinned ? actor.id : null}
    WHERE id = ${id}::uuid`;
  const [row] = await sql`${selectMessages(actor.id)} WHERE m.id = ${id}::uuid`;
  return ok(c, row);
});

chatRoutes.get("/groups/:groupId/pinned", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);
  const threadId = await threadFor(groupId);

  const rows = await sql`
    ${selectMessages(actor.id)}
    WHERE m.thread_id = ${threadId}::uuid
      AND m.pinned_at IS NOT NULL AND m.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actor.id} AND b.blocked_id = m.author_id) OR (b.blocked_id = ${actor.id} AND b.blocker_id = m.author_id))
    ORDER BY m.pinned_at DESC`;
  return ok(c, rows);
});

/**
 * Typing.
 *
 * A heartbeat rather than a start/stop pair: a client that crashes mid-sentence
 * would otherwise leave someone permanently "typing". Anything older than the
 * window is simply not read, so nothing has to clean it up on a schedule.
 */
const TYPING_WINDOW_SECONDS = 8;

chatRoutes.put("/groups/:groupId/typing", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireGroupWritable(groupId, actor);
  const threadId = await threadFor(groupId);

  const parsed = z.object({ typing: z.boolean() })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw badRequest("invalid_body", "typing is a boolean");

  if (parsed.data.typing) {
    await sql`
      INSERT INTO dev_typing (thread_id, user_id, started_at)
      VALUES (${threadId}::uuid, ${actor.id}, NOW())
      ON CONFLICT (thread_id, user_id) DO UPDATE SET started_at = NOW()`;
  } else {
    await sql`DELETE FROM dev_typing
              WHERE thread_id = ${threadId}::uuid AND user_id = ${actor.id}`;
  }
  return ok(c, { typing: parsed.data.typing });
});

chatRoutes.get("/groups/:groupId/typing", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);
  const threadId = await threadFor(groupId);

  const rows = await sql`
    SELECT t.user_id, u.display_name FROM dev_typing t
    JOIN users u ON u.id = t.user_id
    WHERE t.thread_id = ${threadId}::uuid
      AND t.user_id <> ${actor.id}
      AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${actor.id} AND b.blocked_id = t.user_id) OR (b.blocked_id = ${actor.id} AND b.blocker_id = t.user_id))
      AND t.started_at > now() - ${`${TYPING_WINDOW_SECONDS} seconds`}::interval`;
  return ok(c, rows);
});
