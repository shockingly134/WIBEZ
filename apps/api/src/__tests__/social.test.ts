import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "../db";
import { cleanupUsers, get, post, put, del, makeUser, app } from "./helpers";
let a: string, b: string, other: string;
const ids: string[] = [];
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
beforeAll(async () => {
  a = await makeUser();
  b = await makeUser();
  other = await makeUser();
  ids.push(a, b, other);
});
afterAll(async () => {
  await sql`DELETE FROM posts WHERE author_id=ANY(${ids}::uuid[])`;
  await cleanupUsers(ids);
  await sql.end();
});
describe("social follows and requests", () => {
  it("requires auth and rejects self follows", async () => {
    expect((await get(null, "/social/people")).status).toBe(401);
    expect((await put(a, `/social/follow/${a}`)).status).toBe(400);
  });
  it("persists idempotent follows, counts and unfollows", async () => {
    expect((await put(a, `/social/follow/${b}`)).status).toBe(200);
    await put(a, `/social/follow/${b}`);
    const counts = (await get(a, `/social/profile/${b}`)).body.data;
    expect(counts.following).toBe(true);
    expect(counts.followers).toBe(1);
    expect(
      (await get(a, "/social/people?mode=following")).body.data.map(
        (p: any) => p.id,
      ),
    ).toContain(b);
    await del(a, `/social/follow/${b}`);
    expect((await get(a, `/social/profile/${b}`)).body.data.following).toBe(
      false,
    );
  });
  it("requires recipient approval for connections and supports cancellation", async () => {
    await put(a, `/social/connections/${b}`);
    expect((await post(other, `/social/connections/${a}/accept`)).status).toBe(
      404,
    );
    expect(
      (await get(b, "/social/connections")).body.data.find(
        (p: any) => p.id === a,
      ),
    ).toMatchObject({ incoming: true, status: "pending" });
    await post(b, `/social/connections/${a}/accept`);
    expect(
      (await get(a, "/social/connections")).body.data.find(
        (p: any) => p.id === b,
      ).status,
    ).toBe("accepted");
    await del(a, `/social/connections/${b}`);
    expect((await get(b, "/social/connections")).body.data).toHaveLength(0);
  });
  it("does not make duplicate rows for crossed requests", async () => {
    await Promise.all([
      put(a, `/social/connections/${b}`),
      put(b, `/social/connections/${a}`),
    ]);
    expect((await get(a, "/social/connections")).body.data).toHaveLength(1);
    await del(a, `/social/connections/${b}`);
  });
});
describe("photos and stories", () => {
  it("does not let someone republish another person's uploaded photo", async () => {
    const uploaded=await post(a,"/social/images",{mime:"image/png",base64:png});
    expect((await post(b,"/social/stories",{image_url:uploaded.body.data.url})).status).toBe(400);
    expect((await post(b,"/posts",{kind:"recap",media:[{url:uploaded.body.data.url}]})).status).toBe(400);
  });

  it("rejects invalid photos and validates image bytes", async () => {
    expect((await get(null, "/social/images/not-an-id")).status).toBe(404);
    expect(
      (await post(a, "/social/images", { mime: "image/svg+xml", base64: png }))
        .status,
    ).toBe(400);
    expect(
      (await post(a, "/social/images", { mime: "image/jpeg", base64: png }))
        .status,
    ).toBe(400);
  });
  it("publishes photo stories for 24 hours, hides expired images and enforces ownership", async () => {
    const upload = await post(a, "/social/images", {
      mime: "image/png",
      base64: png,
    });
    expect(upload.status).toBe(201);
    const url = upload.body.data.url;
    const imagePath = new URL(url).pathname;
    expect((await app.request(imagePath)).status).toBe(404);
    const story = await post(a, "/social/stories", {
      image_url: url,
      caption: "Integration test story",
    });
    expect(story.status).toBe(201);
    const s = story.body.data;
    expect(Date.parse(s.expires_at) - Date.parse(s.created_at)).toBe(
      24 * 60 * 60 * 1000,
    );
    const image = await app.request(imagePath);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(
      (await get(b, "/social/stories")).body.data.map((v: any) => v.id),
    ).toContain(s.id);
    expect((await del(b, `/social/stories/${s.id}`)).status).toBe(404);
    await sql`UPDATE user_stories SET expires_at=now()-interval '1 minute' WHERE id=${s.id}`;
    expect(
      (await get(b, "/social/stories")).body.data.map((v: any) => v.id),
    ).not.toContain(s.id);
    expect((await app.request(imagePath)).status).toBe(404);
  });
  it("keeps a published post photo available independently of an expired story", async () => {
    const upload = await post(a, "/social/images", {
      mime: "image/png",
      base64: png,
    });
    const url = upload.body.data.url;
    const created = await post(a, "/posts", {
      kind: "recap",
      caption: "Photo test",
      media: [{ url }],
    });
    expect(created.status).toBe(201);
    expect((await app.request(new URL(url).pathname)).status).toBe(200);
    await del(a, `/posts/${created.body.data.id}`);
    expect((await app.request(new URL(url).pathname)).status).toBe(404);
  });
  it("filters blocked people from stories, suggestions, counts and connections", async () => {
    await put(a, `/social/follow/${b}`);
    await put(a, `/social/connections/${b}`);
    const story = await post(b, "/social/stories", {
      image_url: "https://example.com/test.jpg",
    });
    await post(a, "/blocks", { user_id: b });
    expect(
      (await get(a, "/social/people")).body.data.map((p: any) => p.id),
    ).not.toContain(b);
    expect(
      (await get(a, "/social/stories")).body.data.map((p: any) => p.id),
    ).not.toContain(story.body.data.id);
    expect((await get(a, "/social/connections")).body.data).toHaveLength(0);
    expect((await put(a, `/social/follow/${b}`)).status).toBe(404);
    expect((await get(a, `/social/profile/${b}`)).status).toBe(404);
  });
});
