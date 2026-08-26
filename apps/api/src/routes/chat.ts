import { Hono } from "hono";
import { SendMessageSchema } from "@wibez/core";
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

chatRoutes.use("*", async (c, next) => {
  if (!devAuthAllowed()) {
    throw forbidden(
      "dev_chat_disabled",
      "Chat runs on Firestore. This development transport is not available here.",
    );
  }
  await next();
});
chatRoutes.use("*", requireAuth);

async function threadFor(groupId: string) {
  const [thread] = await sql`
    SELECT id FROM threads WHERE group_id = ${groupId}::uuid`;
  if (!thread) throw notFound("thread_not_found", "That group has no thread");
  return thread.id as string;
}

const SELECT_MESSAGE = sql`
  SELECT m.id, m.thread_id, m.author_id, m.body, m.kind, m.meta, m.created_at,
         u.display_name AS author_name, u.avatar_url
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
    ${SELECT_MESSAGE}
    WHERE m.thread_id = ${threadId}::uuid
      ${before ? sql`AND m.created_at < (
          SELECT created_at FROM dev_messages WHERE id = ${before}::uuid)` : sql``}
    ORDER BY m.created_at DESC
    LIMIT ${limit}`;

  return ok(c, rows.reverse());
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

  const [row] = await sql`${SELECT_MESSAGE} WHERE m.id = ${inserted!.id}`;
  return ok(c, row, 201);
});
