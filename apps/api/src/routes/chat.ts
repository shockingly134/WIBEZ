import { Hono } from "hono";
import { z } from "zod";
import { REACTIONS, SendMessageSchema } from "@wibez/core";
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
  "/messages/:id/reaction",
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
  SELECT m.id, m.thread_id, m.author_id, m.body, m.kind, m.meta, m.created_at,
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
         ), '[]'::json) AS reactions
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

  const parsed = SendMessageSchema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) {
    throw badRequest("invalid_body", parsed.error.issues.map((i) => i.message).join("; "));
  }

  const threadId = await threadFor(groupId);
  const [inserted] = await sql`
    INSERT INTO dev_messages (thread_id, author_id, body)
    VALUES (${threadId}::uuid, ${actor.id}, ${parsed.data.body})
    RETURNING id`;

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
