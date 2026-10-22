import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { sql } from "../db";
import { badRequest, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { requireOwnedUploads } from "../services/social-media";
import { blockedUserIds, isBlockedBetween } from "../services/blocks";

export const socialRoutes = new Hono();
export const socialImageRoutes = new Hono();
// Published photo URLs are public media, never authentication tokens. Unpublished
// uploads and expired/deleted stories do not make their media publicly readable.
socialImageRoutes.get("/social/images/:id", async (c) => {
  const id = c.req.param("id");
  if (!z.string().uuid().safeParse(id).success)
    throw notFound("image_not_found", "Photo unavailable");
  const [image] =
    await sql`SELECT i.mime,i.base64 FROM social_images i JOIN users owner ON owner.id=i.owner_id WHERE i.id=${id}::uuid AND owner.deleted_at IS NULL
    AND (EXISTS (SELECT 1 FROM post_media m JOIN posts p ON p.id=m.post_id
      WHERE m.url LIKE ${`%/social/images/${id}`} AND p.deleted_at IS NULL AND p.visibility='public')
    OR EXISTS (SELECT 1 FROM user_stories s WHERE s.image_url LIKE ${`%/social/images/${id}`}
      AND s.deleted_at IS NULL AND s.expires_at > now()))`;
  if (!image) throw notFound("image_not_found", "Photo unavailable");
  c.header("content-type", image.mime as string);
  c.header("cache-control", "no-store");
  c.header("x-content-type-options", "nosniff");
  return c.body(new Uint8Array(Buffer.from(image.base64 as string, "base64")));
});
socialRoutes.use("*", requireAuth);
socialRoutes.use("/social/images", bodyLimit({ maxSize: 1_450_000 }));
socialRoutes.post("/social/images", async (c) => {
  const actor = c.get("actor");
  const b = z
    .object({
      mime: z.enum(["image/jpeg", "image/png", "image/webp"]),
      base64: z
        .string()
        .min(8)
        .max(1398104)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!b.success)
    throw badRequest(
      "invalid_photo",
      "Use a JPEG, PNG or WebP photo up to 1 MB",
    );
  const bytes = Buffer.from(b.data.base64, "base64");
  const actual =
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
      ? "image/jpeg"
      : bytes
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : bytes.subarray(0, 4).toString() === "RIFF" &&
            bytes.subarray(8, 12).toString() === "WEBP"
          ? "image/webp"
          : null;
  if (bytes.length > 1048576 || actual !== b.data.mime)
    throw badRequest("invalid_photo", "Photo format or size is invalid");
  const [row] =
    await sql`INSERT INTO social_images(owner_id,mime,base64) VALUES(${actor.id},${actual},${b.data.base64}) RETURNING id`;
  return ok(
    c,
    { url: `${new URL(c.req.url).origin}/social/images/${row!.id}` },
    201,
  );
});
async function visiblePerson(actor: string, id: string) {
  if (!z.string().uuid().safeParse(id).success)
    throw notFound("user_not_found", "No such person");
  if (await isBlockedBetween(actor, id))
    throw notFound("user_not_found", "No such person");
  const [person] =
    await sql`SELECT id FROM users WHERE id=${id}::uuid AND deleted_at IS NULL`;
  if (!person) throw notFound("user_not_found", "No such person");
}
socialRoutes.put("/social/follow/:id", async (c) => {
  const actor = c.get("actor").id,
    id = c.req.param("id");
  if (actor === id)
    throw badRequest("cannot_follow_self", "You cannot follow yourself");
  await visiblePerson(actor, id);
  await sql`INSERT INTO user_follows(follower_id,followed_id) VALUES(${actor},${id}) ON CONFLICT DO NOTHING`;
  return ok(c, { following: true });
});
socialRoutes.delete("/social/follow/:id", async (c) => {
  await sql`DELETE FROM user_follows WHERE follower_id=${c.get("actor").id} AND followed_id=${c.req.param("id")}::uuid`;
  return ok(c, { following: false });
});
socialRoutes.get("/social/people", async (c) => {
  const actor = c.get("actor").id,
    blocked = await blockedUserIds(actor);
  const query = (c.req.query("q") ?? "").trim().slice(0, 80),
    mode = c.req.query("mode") ?? "suggested";
  if (!["suggested", "followers", "following"].includes(mode))
    throw badRequest("invalid_mode", "Invalid people filter");
  const rows =
    await sql`SELECT u.id,u.display_name,u.avatar_url,p.bio,p.neighbourhood,
    EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=${actor} AND f.followed_id=u.id) AS following,
    EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=u.id AND f.followed_id=${actor}) AS follows_you,
    (SELECT count(*)::int FROM group_members a JOIN group_members b ON a.group_id=b.group_id
     WHERE a.user_id=${actor} AND b.user_id=u.id AND a.left_at IS NULL AND b.left_at IS NULL) AS shared_groups
    FROM users u LEFT JOIN profiles p ON p.user_id=u.id WHERE u.deleted_at IS NULL AND u.id<>${actor}
    ${blocked.length ? sql`AND u.id<>ALL(${blocked}::uuid[])` : sql``}
    ${query ? sql`AND position(lower(${query}) in lower(u.display_name)) > 0` : sql``}
    ${mode === "followers" ? sql`AND EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=u.id AND f.followed_id=${actor})` : mode === "following" ? sql`AND EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=${actor} AND f.followed_id=u.id)` : sql`AND NOT EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=${actor} AND f.followed_id=u.id)`}
    ORDER BY shared_groups DESC,u.display_name,u.id LIMIT 60`;
  return ok(c, rows);
});
socialRoutes.get("/social/profile/:id", async (c) => {
  const actor = c.get("actor").id,
    id = c.req.param("id");
  await visiblePerson(actor, id);
  const blocked = await blockedUserIds(actor);
  const [counts] = await sql`SELECT
    (SELECT count(*)::int FROM posts p WHERE p.author_id=${id} AND p.deleted_at IS NULL AND (p.visibility='public' OR p.author_id=${actor} OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=p.group_id AND gm.user_id=${actor} AND gm.left_at IS NULL))) AS post_count,
    (SELECT count(*)::int FROM user_follows f JOIN users u ON u.id=f.follower_id WHERE f.followed_id=${id} AND u.deleted_at IS NULL ${blocked.length ? sql`AND u.id<>ALL(${blocked}::uuid[])` : sql``}) AS followers,
    (SELECT count(*)::int FROM user_follows f JOIN users u ON u.id=f.followed_id WHERE f.follower_id=${id} AND u.deleted_at IS NULL ${blocked.length ? sql`AND u.id<>ALL(${blocked}::uuid[])` : sql``}) AS following_count,
    EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=${actor} AND f.followed_id=${id}) AS following,
    EXISTS(SELECT 1 FROM user_follows f WHERE f.follower_id=${id} AND f.followed_id=${actor}) AS follows_you`;
  const posts =
    await sql`SELECT p.id,p.caption,p.created_at,(SELECT m.url FROM post_media m WHERE m.post_id=p.id ORDER BY m.ordinal LIMIT 1) AS image_url
    FROM posts p WHERE p.author_id=${id} AND p.deleted_at IS NULL AND (p.visibility='public' OR p.author_id=${actor}
      OR EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=p.group_id AND gm.user_id=${actor} AND gm.left_at IS NULL)) ORDER BY p.created_at DESC LIMIT 60`;
  return ok(c, { ...counts, posts });
});
socialRoutes.get("/social/stories", async (c) => {
  const actor = c.get("actor").id,
    blocked = await blockedUserIds(actor);
  return ok(
    c,
    await sql`SELECT s.id,s.author_id,s.image_url,s.caption,s.created_at,s.expires_at,u.display_name,u.avatar_url
    FROM user_stories s JOIN users u ON u.id=s.author_id WHERE s.deleted_at IS NULL AND s.expires_at>now() AND u.deleted_at IS NULL
    ${blocked.length ? sql`AND s.author_id<>ALL(${blocked}::uuid[])` : sql``}
    ORDER BY (s.author_id=${actor}) DESC,s.created_at DESC LIMIT 100`,
  );
});
socialRoutes.post("/social/stories", async (c) => {
  const b = z
    .object({
      image_url: z
        .string()
        .url()
        .max(2000)
        .refine(
          (v) =>
            v.startsWith("https://") ||
            v.startsWith(`${new URL(c.req.url).origin}/social/images/`),
        ),
      caption: z.string().max(500).default(""),
    })
    .safeParse(await c.req.json().catch(() => ({})));
  if (!b.success)
    throw badRequest(
      "invalid_story",
      "Add a photo URL and a caption of up to 500 characters",
    );
  await requireOwnedUploads(c.get("actor").id, [b.data.image_url]);
  const [row] =
    await sql`INSERT INTO user_stories(author_id,image_url,caption) VALUES(${c.get("actor").id},${b.data.image_url},${b.data.caption}) RETURNING *`;
  return ok(c, row, 201);
});
socialRoutes.delete("/social/stories/:id", async (c) => {
  const [row] =
    await sql`UPDATE user_stories SET deleted_at=now() WHERE id=${c.req.param("id")}::uuid AND author_id=${c.get("actor").id} AND deleted_at IS NULL RETURNING id`;
  if (!row) throw notFound("story_not_found", "No such story");
  return ok(c, { deleted: true });
});

socialRoutes.get("/social/connections", async (c) => {
  const actor = c.get("actor").id,
    blocked = await blockedUserIds(actor);
  return ok(
    c,
    await sql`SELECT r.requester_id,r.recipient_id,r.status,u.id,u.display_name,u.avatar_url,
    (r.recipient_id=${actor}) AS incoming FROM user_connections r JOIN users u
    ON u.id=CASE WHEN r.requester_id=${actor} THEN r.recipient_id ELSE r.requester_id END
    WHERE (r.requester_id=${actor} OR r.recipient_id=${actor}) AND u.deleted_at IS NULL
    ${blocked.length ? sql`AND u.id<>ALL(${blocked}::uuid[])` : sql``} ORDER BY r.created_at DESC`,
  );
});
socialRoutes.put("/social/connections/:id", async (c) => {
  const actor = c.get("actor").id,
    id = c.req.param("id");
  if (actor === id)
    throw badRequest("cannot_request_self", "Choose another person");
  await visiblePerson(actor, id);
  // One row per unordered pair. Advisory lock also prevents crossed requests.
  await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${[actor, id].sort().join(":")},0))`;
    const existing =
      await tx`SELECT 1 FROM user_connections WHERE (requester_id=${actor} AND recipient_id=${id}) OR (requester_id=${id} AND recipient_id=${actor})`;
    if (!existing.length)
      await tx`INSERT INTO user_connections(requester_id,recipient_id) VALUES(${actor},${id})`;
  });
  return ok(c, { requested: true });
});
socialRoutes.post("/social/connections/:id/accept", async (c) => {
  const actor = c.get("actor").id,
    id = c.req.param("id");
  await visiblePerson(actor, id);
  const [row] =
    await sql`UPDATE user_connections SET status='accepted' WHERE requester_id=${id}::uuid AND recipient_id=${actor} AND status='pending' RETURNING status`;
  if (!row) throw notFound("request_not_found", "No incoming request");
  return ok(c, { accepted: true });
});
socialRoutes.delete("/social/connections/:id", async (c) => {
  const actor = c.get("actor").id,
    id = c.req.param("id");
  await sql`DELETE FROM user_connections WHERE (requester_id=${actor} AND recipient_id=${id}::uuid) OR (requester_id=${id}::uuid AND recipient_id=${actor})`;
  return ok(c, { removed: true });
});
