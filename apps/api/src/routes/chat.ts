import { Hono } from "hono";
import { z } from "zod";
import {
  EDIT_WINDOW_MINUTES, REACTIONS, SendMessageSchema, findMentions,
} from "@wibez/core";
import { sql } from "../db";
import { badRequest, forbidden, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { requireMember } from "../services/groups";
import { devAuthAllowed } from "../env";

/**
 * DEVELOPMENT CHAT TRANSPORT.
 *
 * Firestore owns messages (ARCHITECTURE §1). These routes read and write
 * `dev_messages`, which exists only so the chat screen can be built and used
 * before a Firebase project is available.
 *
 * Gated on the same two-part check as the dev account switcher, so they cannot
 * respond in production even if the router is mounted. Deleted in Sprint 1
 * alongside the table.
 */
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
  chatRoutes.use(path, async (c, next) => {
    if (!devAuthAllowed()) {
      throw forbidden(
        "dev_chat_disabled",
        "Chat runs on Firestore. This development transport is not available here.",
      );
    }
    await next();
  });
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
         m.kind, m.meta, m.created_at,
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
         m.attachment_url, m.mentions,
         CASE WHEN m.reply_to IS NULL THEN NULL ELSE (
           SELECT json_build_object(
             'id', p.id,
             'author_name', pu.display_name,
             'body', CASE WHEN p.deleted_at IS NOT NULL THEN '' ELSE p.body END,
             'deleted', p.deleted_at IS NOT NULL)
           FROM dev_messages p JOIN users pu ON pu.id = p.author_id
           WHERE p.id = m.reply_to
         ) END AS reply_to
  FROM dev_messages m JOIN users u ON u.id = m.author_id`;

chatRoutes.get("/groups/:groupId/messages", async (c) => {
  const actor = c.get("actor");
  const groupId = c.req.param("groupId");
  await requireMember(groupId, actor);
  const threadId = await threadFor(groupId);

  const limit = Math.min(Number(c.req.query("limit") ?? 60), 200);
  if (!Number.isFinite(limit) || limit < 1) {
    throw badRequest("invalid_limit", "limit must be a positive number");
  }
  const before = c.req.query("before");

  // Newest-first for the page, then reversed: the screen wants oldest at top.
  const rows = await sql`
    ${selectMessages(actor.id)}
    WHERE m.thread_id = ${threadId}::uuid
      ${before ? sql`AND m.created_at < (
          SELECT created_at FROM dev_messages WHERE id = ${before}::uuid)` : sql``}
    ORDER BY m.created_at DESC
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
  await requireMember(groupId, actor);

  const [group] = await sql`SELECT archived_at FROM groups WHERE id = ${groupId}::uuid`;
  if (group?.archived_at) throw forbidden("group_archived", "That group has been archived");

  const parsed = SendMessageSchema.extend({
    reply_to: z.string().uuid().nullable().optional(),
    attachment_url: z.string().url().nullable().optional(),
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
      WHERE id = ${parsed.data.reply_to}::uuid AND thread_id = ${threadId}::uuid`;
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

  const [inserted] = await sql`
    INSERT INTO dev_messages (thread_id, author_id, body, reply_to, attachment_url, mentions)
    VALUES (${threadId}::uuid, ${actor.id}, ${parsed.data.body},
            ${parsed.data.reply_to ?? null}, ${parsed.data.attachment_url ?? null},
            ${mentions}::uuid[])
    RETURNING id`;

  // Sending is the clearest possible signal that you have stopped typing.
  await sql`DELETE FROM dev_typing
            WHERE thread_id = ${threadId}::uuid AND user_id = ${actor.id}`;

  const [row] = await sql`${selectMessages(actor.id)} WHERE m.id = ${inserted!.id}`;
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
    SELECT m.id, th.group_id
    FROM dev_messages m JOIN threads th ON th.id = m.thread_id
    WHERE m.id = ${id}::uuid`;
  if (!message) throw notFound("message_not_found", "No such message");
  await requireMember(message.group_id as string, actor);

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
  await requireMember(message.group_id as string, actor);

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

  await sql`
    UPDATE dev_messages SET body = ${parsed.data.body}, edited_at = NOW()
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
  const role = await requireMember(message.group_id as string, actor);

  const canDelete =
    message.author_id === actor.id || role === "owner" || role === "platform_admin";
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
  await requireMember(message.group_id as string, actor);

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
  await requireMember(groupId, actor);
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
      AND t.started_at > now() - ${`${TYPING_WINDOW_SECONDS} seconds`}::interval`;
  return ok(c, rows);
});
