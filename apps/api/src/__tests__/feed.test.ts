import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { sql } from "../db";
import { cleanupUsers, daysFromNow, del, get, makeUser, post, put } from "./helpers";

let host: string, joiner: string, other: string, blocked: string, admin: string;
let groupId: string;
const created: string[] = [];

beforeAll(async () => {
  host = await makeUser(); joiner = await makeUser(); other = await makeUser();
  blocked = await makeUser(); admin = await makeUser({ role: "admin" });
  created.push(host, joiner, other, blocked, admin);
  const g = await post(host, "/groups", { name: "Feed Group" });
  groupId = g.body.data.id;
});

beforeEach(async () => {
  await sql`DELETE FROM posts WHERE author_id = ANY(${created}::uuid[])`;
  await sql`DELETE FROM blocks WHERE blocker_id = ANY(${created}::uuid[])`;
});

afterAll(async () => {
  await sql`DELETE FROM posts WHERE author_id = ANY(${created}::uuid[])`;
  await cleanupUsers(created);
  await sql.end();
});

const recap = (extra: Record<string, unknown> = {}) =>
  post(host, "/posts", {
    kind: "recap", caption: "Good turnout, same time next week.",
    activity_type: "badminton", group_id: groupId, ...extra,
  });

const openEvent = (extra: Record<string, unknown> = {}) =>
  post(host, "/posts", {
    kind: "open_event", caption: "Two spots left", activity_type: "bowling",
    event_at: daysFromNow(5), capacity: 3, ...extra,
  });

describe("posting", () => {
  it("creates a recap with media", async () => {
    const r = await recap({ media: [{ url: "https://example.com/a.jpg", width: 800, height: 600 }] });
    expect(r.status).toBe(201);
    const detail = await get(host, `/posts/${r.body.data.id}`);
    expect(detail.body.data.media).toHaveLength(1);
  });

  it("requires a date and a capacity on an open event", async () => {
    const r = await post(host, "/posts", {
      kind: "open_event", caption: "Vague", activity_type: "bowling",
    });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("event_needs_details");
  });

  it("refuses to post on behalf of a group you are not in", async () => {
    const r = await post(other, "/posts", {
      kind: "recap", caption: "Not mine", group_id: groupId,
    });
    expect(r.status).toBe(403);
  });

  it("requires an account", async () => {
    expect((await post(null, "/posts", { kind: "recap" })).status).toBe(401);
  });
});

describe("the feed", () => {
  it("Explore includes joined history and host history, but excludes unrelated past events", async () => {
    const past = await openEvent({ event_at: daysFromNow(-3) });
    await sql`INSERT INTO event_interests (post_id, user_id, status)
      VALUES (${past.body.data.id}, ${joiner}, 'joined')`;
    const next = await openEvent();
    const mine = (await get(joiner, "/feed?scope=explore")).body.data;
    expect(mine.find((row: any) => row.id === past.body.data.id)?.viewer_joined).toBe(true);
    expect(mine.map((row: any) => row.id)).toContain(next.body.data.id);
    const strangers = (await get(other, "/feed?scope=explore")).body.data;
    expect(strangers.map((row: any) => row.id)).not.toContain(past.body.data.id);
    const hosted = (await get(host, "/feed?scope=explore")).body.data;
    expect(hosted.find((row: any) => row.id === past.body.data.id)?.viewer_host).toBe(true);
  });

  it("Explore excludes full new events and respects private visibility and blocks", async () => {
    const full = await openEvent({capacity:2});
    await put(joiner, `/posts/${full.body.data.id}/interest`, {status:"joined"});
    const privateEvent = await openEvent({group_id:groupId, visibility:"groups"});
    const rows = (await get(other,"/feed?scope=explore")).body.data;
    expect(rows.map((row:any) => row.id)).not.toContain(full.body.data.id);
    expect(rows.map((row:any) => row.id)).not.toContain(privateEvent.body.data.id);
    const joined = (await get(joiner,"/feed?scope=explore")).body.data;
    expect(joined.map((row:any) => row.id)).toContain(full.body.data.id);
    await post(joiner,"/blocks",{user_id:host});
    const blockedRows = (await get(joiner,"/feed?scope=explore")).body.data;
    expect(blockedRows.map((row:any) => row.id)).not.toContain(full.body.data.id);
  });

  it("paginates Explore without losing events with the same creation timestamp", async () => {
    const first = await openEvent(); const second = await openEvent();
    await sql`UPDATE posts SET created_at = '2090-01-01T00:00:00Z'
      WHERE id IN (${first.body.data.id}, ${second.body.data.id})`;
    const page = (await get(host,"/feed?scope=explore&limit=1")).body.data;
    const next = (await get(host,`/feed?scope=explore&limit=1&before=${encodeURIComponent(page[0].created_at)}&before_id=${page[0].id}`)).body.data;
    expect(new Set([page[0].id,next[0].id])).toEqual(new Set([first.body.data.id,second.body.data.id]));
  });

  it("returns public posts newest first, with counts", async () => {
    const r = await recap();
    await post(joiner, `/posts/${r.body.data.id}/like`);
    await post(joiner, `/posts/${r.body.data.id}/comments`, { body: "Nice one" });

    const feed = await get(other, "/feed");
    const row = feed.body.data.find((p: any) => p.id === r.body.data.id);
    expect(row.like_count).toBe(1);
    expect(row.comment_count).toBe(1);
    expect(row.author_name).toBeTruthy();
    expect(row.group_name).toBe("Feed Group");
  });

  it("marks whether the reader liked it", async () => {
    const r = await recap();
    await post(joiner, `/posts/${r.body.data.id}/like`);
    const mine = (await get(joiner, "/feed")).body.data
      .find((p: any) => p.id === r.body.data.id);
    const theirs = (await get(other, "/feed")).body.data
      .find((p: any) => p.id === r.body.data.id);
    expect(mine.liked_by_me).toBe(true);
    expect(theirs.liked_by_me).toBe(false);
  });

  it("hides posts from someone you blocked, and from someone who blocked you", async () => {
    const r = await recap();
    await post(blocked, "/blocks", { user_id: host });

    const feed = await get(blocked, "/feed");
    expect(feed.body.data.map((p: any) => p.id)).not.toContain(r.body.data.id);

    const hostFeed = await get(host, "/feed");
    expect(hostFeed.body.data.every((p: any) => p.author_id !== blocked)).toBe(true);
  });

  it("excludes group-only posts from the public feed", async () => {
    const r = await recap({ visibility: "groups" });
    const feed = await get(other, "/feed");
    expect(feed.body.data.map((p: any) => p.id)).not.toContain(r.body.data.id);
  });

  it("filters by kind", async () => {
    await recap();
    await openEvent();
    const events = await get(other, "/feed?kind=open_event");
    expect(events.body.data.every((p: any) => p.kind === "open_event")).toBe(true);
  });

  it("drops a soft-deleted post out of the feed", async () => {
    const r = await recap();
    await del(host, `/posts/${r.body.data.id}`);
    expect((await get(other, "/feed")).body.data.map((p: any) => p.id))
      .not.toContain(r.body.data.id);
  });
});

describe("likes and comments", () => {
  it("likes are idempotent and reversible", async () => {
    const r = await recap();
    const id = r.body.data.id;
    await post(joiner, `/posts/${id}/like`);
    const twice = await post(joiner, `/posts/${id}/like`);
    expect(twice.body.data.like_count).toBe(1);
    const off = await del(joiner, `/posts/${id}/like`);
    expect(off.body.data.like_count).toBe(0);
  });

  it("rejects an empty comment", async () => {
    const r = await recap();
    expect((await post(joiner, `/posts/${r.body.data.id}/comments`, { body: "" })).status)
      .toBe(400);
  });

  it("only the comment's author may delete it", async () => {
    const r = await recap();
    const cm = await post(joiner, `/posts/${r.body.data.id}/comments`, { body: "Mine" });
    expect((await del(other, `/posts/${r.body.data.id}/comments/${cm.body.data.id}`)).status)
      .toBe(403);
    expect((await del(joiner, `/posts/${r.body.data.id}/comments/${cm.body.data.id}`)).status)
      .toBe(200);
  });

  it("an admin can take down someone else's post", async () => {
    const r = await recap();
    expect((await del(admin, `/posts/${r.body.data.id}`)).status).toBe(200);
  });

  it("hides comments from someone you blocked", async () => {
    const r = await recap();
    await post(blocked, `/posts/${r.body.data.id}/comments`, { body: "Hidden" });
    await post(joiner, "/blocks", { user_id: blocked });
    const detail = await get(joiner, `/posts/${r.body.data.id}`);
    expect(detail.body.data.comments).toHaveLength(0);
  });
});

describe("open events", () => {
  it("feed and detail count joined guests only; interested people do not consume seats", async () => {
    const event = await openEvent({ capacity: 3 });
    const id = event.body.data.id;
    expect((await put(joiner, `/posts/${id}/interest`, { status: "interested" })).status).toBe(200);
    const feedBefore = (await get(host, "/feed?kind=open_event")).body.data.find((p: { id: string }) => p.id === id);
    const detailBefore = (await get(host, `/posts/${id}`)).body.data;
    expect(feedBefore.interest_count).toBe(0);
    expect(detailBefore.interest_count).toBe(0);
    expect(detailBefore.interests).toHaveLength(1);
    expect(feedBefore.capacity - feedBefore.interest_count - 1).toBe(2);

    expect((await put(other, `/posts/${id}/interest`, { status: "joined" })).status).toBe(200);
    expect((await put(blocked, `/posts/${id}/interest`, { status: "joined" })).status).toBe(200);
    const feedAfter = (await get(host, "/feed?kind=open_event")).body.data.find((p: { id: string }) => p.id === id);
    const detailAfter = (await get(host, `/posts/${id}`)).body.data;
    expect(feedAfter.interest_count).toBe(2);
    expect(detailAfter.interest_count).toBe(feedAfter.interest_count);
    expect(detailAfter.interests.filter((i: { status: string }) => i.status === "joined")).toHaveLength(2);
    expect(feedAfter.capacity - feedAfter.interest_count - 1).toBe(0);
    expect((await put(joiner, `/posts/${id}/interest`, { status: "joined" })).status).toBe(409);
  });

  it("records interest and counts those who joined", async () => {
    const e = await openEvent();
    const r = await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    expect(r.body.data.joined_count).toBe(1);
  });

  it("refuses interest once capacity is reached, counting the host", async () => {
    const e = await openEvent({ capacity: 2 });
    await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    const full = await put(other, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    expect(full.status).toBe(409);
    expect(full.body.error.code).toBe("event_full");
  });

  it("the host cannot join their own event", async () => {
    const e = await openEvent();
    expect((await put(host, `/posts/${e.body.data.id}/interest`, { status: "joined" })).status)
      .toBe(400);
  });

  it("refuses interest on a recap", async () => {
    const r = await recap();
    expect((await put(joiner, `/posts/${r.body.data.id}/interest`, {})).status).toBe(400);
  });

  it("interest can be withdrawn", async () => {
    const e = await openEvent();
    await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    await del(joiner, `/posts/${e.body.data.id}/interest`);
    const detail = await get(host, `/posts/${e.body.data.id}`);
    expect(detail.body.data.interests).toHaveLength(0);
  });
});

describe("converting an event into a group", () => {
  it("pulls in everyone who joined, with a thread and an invite link", async () => {
    const e = await openEvent();
    await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    await put(other, `/posts/${e.body.data.id}/interest`, { status: "joined" });

    const r = await post(host, `/posts/${e.body.data.id}/convert`);
    expect(r.status).toBe(201);
    expect(r.body.data.member_count).toBe(3);

    const detail = await get(host, `/groups/${r.body.data.group.id}`);
    expect(detail.body.data.firestore_path).toBeTruthy();

    const invites = await get(host, `/groups/${r.body.data.group.id}/invites`);
    expect(invites.body.data).toHaveLength(1);
    created.push(); // group cleanup is by created_by, which is the host
  });

  it("only the host may convert", async () => {
    const e = await openEvent();
    await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    expect((await post(joiner, `/posts/${e.body.data.id}/convert`)).status).toBe(403);
  });

  it("refuses when nobody has joined", async () => {
    const e = await openEvent();
    await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "interested" });
    const r = await post(host, `/posts/${e.body.data.id}/convert`);
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("nobody_joined");
  });

  it("refuses to convert the same event twice", async () => {
    const e = await openEvent();
    await put(joiner, `/posts/${e.body.data.id}/interest`, { status: "joined" });
    await post(host, `/posts/${e.body.data.id}/convert`);
    const again = await post(host, `/posts/${e.body.data.id}/convert`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("already_converted");
  });
});
