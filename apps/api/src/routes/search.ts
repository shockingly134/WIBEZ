import { Hono } from "hono";
import { sql } from "../db";
import { badRequest, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { blockedUserIds } from "../services/blocks";

/**
 * One search box across everything a member can reach.
 *
 * Split endpoints would mean the app decides what kind of thing you meant
 * before you have finished typing. Groups first because that is where you
 * usually are, then people, then what has been posted.
 */
export const searchRoutes = new Hono();
searchRoutes.use("*", requireAuth);

searchRoutes.get("/search", async (c) => {
  const actor = c.get("actor");
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 2) {
    throw badRequest("query_too_short", "Type at least two characters");
  }
  // Escape the LIKE wildcards so a literal % does not match everything.
  const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const blocked = await blockedUserIds(actor.id);

  const groups = await sql`
    SELECT g.id, g.name, g.avatar_url, g.neighbourhood,
           (SELECT count(*)::int FROM group_members m
             WHERE m.group_id = g.id AND m.left_at IS NULL) AS member_count
    FROM groups g
    JOIN group_members gm ON gm.group_id = g.id
      AND gm.user_id = ${actor.id} AND gm.left_at IS NULL
    WHERE g.archived_at IS NULL AND g.name ILIKE ${like}
    ORDER BY g.name LIMIT 10`;

  /** Only people you share a group with. Search is not a directory of strangers. */
  const people = await sql`
    SELECT DISTINCT u.id, u.display_name, u.avatar_url,
           coalesce(w.score, 60) AS wibez_score
    FROM users u
    JOIN group_members them ON them.user_id = u.id AND them.left_at IS NULL
    JOIN group_members mine ON mine.group_id = them.group_id
      AND mine.user_id = ${actor.id} AND mine.left_at IS NULL
    LEFT JOIN wibez_scores w ON w.user_id = u.id
    WHERE u.deleted_at IS NULL
      AND u.id <> ${actor.id}
      AND u.display_name ILIKE ${like}
      ${blocked.length > 0 ? sql`AND u.id <> ALL(${blocked}::uuid[])` : sql``}
    ORDER BY u.display_name LIMIT 10`;

  const posts = await sql`
    SELECT p.id, p.kind, p.caption, p.activity_type, p.event_at, p.created_at,
           u.display_name AS author_name, g.name AS group_name
    FROM posts p
    JOIN users u ON u.id = p.author_id
    LEFT JOIN groups g ON g.id = p.group_id
    WHERE p.deleted_at IS NULL AND p.visibility = 'public' AND u.deleted_at IS NULL
      AND (p.caption ILIKE ${like} OR p.activity_type ILIKE ${like})
      ${blocked.length > 0 ? sql`AND p.author_id <> ALL(${blocked}::uuid[])` : sql``}
    ORDER BY p.created_at DESC LIMIT 10`;

  /** Your own groups' plans, so "badminton" finds the thing you already asked for. */
  const requests = await sql`
    SELECT r.id, r.title, r.activity_type, r.status, g.name AS group_name
    FROM activity_requests r
    JOIN groups g ON g.id = r.group_id
    JOIN group_members gm ON gm.group_id = g.id
      AND gm.user_id = ${actor.id} AND gm.left_at IS NULL
    WHERE r.title ILIKE ${like} OR r.activity_type ILIKE ${like}
    ORDER BY r.created_at DESC LIMIT 10`;

  return ok(c, { groups, people, posts, requests });
});
