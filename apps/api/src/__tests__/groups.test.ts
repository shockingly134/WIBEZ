import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, del, get, makeUser, patch, post } from "./helpers";

let owner: string, friend: string, stranger: string, platformAdmin: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser();
  friend = await makeUser();
  stranger = await makeUser();
  platformAdmin = await makeUser({ role: "admin" });
  created.push(owner, friend, stranger, platformAdmin);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

async function newGroup(name = "Test Group") {
  const r = await post(owner, "/groups", { name, neighbourhood: "Tampines" });
  return r.body.data;
}

describe("creating a group", () => {
  it("makes the creator the owner and returns an invite in one shot", async () => {
    const r = await post(owner, "/groups", { name: "The Crew" });
    expect(r.status).toBe(201);
    expect(r.body.data.my_role).toBe("owner");
    expect(r.body.data.member_count).toBe(1);
    expect(r.body.data.invite.token).toBeTruthy();
  });

  it("creates the Firestore thread anchor alongside the group", async () => {
    const g = await newGroup("Thread Group");
    const detail = await get(owner, `/groups/${g.id}`);
    expect(detail.body.data.firestore_path).toBe(`groups/${g.id}/messages`);
  });

  it("rejects an empty name", async () => {
    const r = await post(owner, "/groups", { name: "" });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_body");
  });

  it("rejects an unauthenticated caller", async () => {
    const r = await post(null, "/groups", { name: "Nope" });
    expect(r.status).toBe(401);
  });
});

describe("reading groups", () => {
  it("lists only groups you are in", async () => {
    const g = await newGroup("Mine Only");
    const mine = await get(owner, "/groups");
    const theirs = await get(stranger, "/groups");
    expect(mine.body.data.map((x: any) => x.id)).toContain(g.id);
    expect(theirs.body.data.map((x: any) => x.id)).not.toContain(g.id);
  });

  it("403s a non-member reading a group detail", async () => {
    const g = await newGroup();
    const r = await get(stranger, `/groups/${g.id}`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("not_a_member");
  });

  it("404s an unknown group rather than leaking that it exists", async () => {
    const r = await get(owner, "/groups/00000000-0000-0000-0000-000000000000");
    expect(r.status).toBe(404);
  });

  it("requires membership even for platform admins", async () => {
    const g = await newGroup();
    const r = await get(platformAdmin, `/groups/${g.id}`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("not_a_member");
  });

  it("returns members with their Wibez scores", async () => {
    const g = await newGroup();
    const r = await get(owner, `/groups/${g.id}/members`);
    expect(r.body.data).toHaveLength(1);
    expect(r.body.data[0].wibez_score).toBeTypeOf("number");
  });
});

describe("updating a group", () => {
  it("lets the owner rename it", async () => {
    const g = await newGroup();
    const r = await patch(owner, `/groups/${g.id}`, { name: "Renamed" });
    expect(r.body.data.name).toBe("Renamed");
  });

  it("blocks a plain member from renaming it", async () => {
    const g = await newGroup();
    await sql`INSERT INTO group_members (group_id, user_id, role)
              VALUES (${g.id}, ${friend}, 'member')`;
    const r = await patch(friend, `/groups/${g.id}`, { name: "Hijacked" });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("group_admin_required");
  });

  it("can toggle the AI host per group", async () => {
    const g = await newGroup();
    const on = await patch(owner, `/groups/${g.id}`, { host_enabled: true });
    expect(on.body.data.host_enabled).toBe(true);
    const r = await patch(owner, `/groups/${g.id}`, { host_enabled: false });
    expect(r.body.data.host_enabled).toBe(false);
  });

  it("starts a new group with the AI host off (0029)", async () => {
    const g = await newGroup();
    expect(g.host_enabled).toBe(false);
    expect((await get(owner, `/groups/${g.id}`)).body.data.host_enabled).toBe(false);
  });

  it("lets a group admin turn the AI host on", async () => {
    const g = await newGroup();
    await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${g.id}, ${friend}, 'admin')`;
    const r = await patch(friend, `/groups/${g.id}`, { host_enabled: true });
    expect(r.status).toBe(200);
    expect(r.body.data.host_enabled).toBe(true);
  });

  it("refuses the AI host switch to a plain member, an outsider and a platform admin", async () => {
    const g = await newGroup();
    await sql`INSERT INTO group_members (group_id, user_id, role) VALUES (${g.id}, ${friend}, 'member')`;
    const asMember = await patch(friend, `/groups/${g.id}`, { host_enabled: true });
    expect(asMember.status).toBe(403);
    expect(asMember.body.error.code).toBe("group_admin_required");
    const asStranger = await patch(stranger, `/groups/${g.id}`, { host_enabled: true });
    expect(asStranger.status).toBe(403);
    expect(asStranger.body.error.code).toBe("not_a_member");
    const asPlatformAdmin = await patch(platformAdmin, `/groups/${g.id}`, { host_enabled: true });
    expect(asPlatformAdmin.status).toBe(403);
    const [row] = await sql`SELECT host_enabled FROM groups WHERE id = ${g.id}`;
    expect(row!.host_enabled).toBe(false);
  });

  it("refuses a non-boolean host switch", async () => {
    const g = await newGroup();
    const r = await patch(owner, `/groups/${g.id}`, { host_enabled: "yes" });
    expect(r.status).toBe(400);
  });

  it("rejects an empty update rather than silently doing nothing", async () => {
    const g = await newGroup();
    const r = await patch(owner, `/groups/${g.id}`, {});
    expect(r.status).toBe(400);
  });
});

describe("leaving and archiving", () => {
  it("soft-deletes membership rather than deleting the row", async () => {
    const g = await newGroup();
    await sql`INSERT INTO group_members (group_id, user_id, role)
              VALUES (${g.id}, ${friend}, 'member')`;
    const r = await del(friend, `/groups/${g.id}/members/me`);
    expect(r.status).toBe(200);
    const [row] = await sql`SELECT left_at FROM group_members
      WHERE group_id = ${g.id} AND user_id = ${friend}`;
    expect(row!.left_at).not.toBeNull();
  });

  it("stops an owner abandoning a group with other people in it", async () => {
    const g = await newGroup();
    await sql`INSERT INTO group_members (group_id, user_id, role)
              VALUES (${g.id}, ${stranger}, 'member')`;
    const r = await del(owner, `/groups/${g.id}/members/me`);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe("owner_must_transfer");
  });

  it("lets a lone owner leave", async () => {
    const g = await newGroup();
    expect((await del(owner, `/groups/${g.id}/members/me`)).status).toBe(200);
  });

  it("only the owner may archive", async () => {
    const g = await newGroup();
    await sql`INSERT INTO group_members (group_id, user_id, role)
              VALUES (${g.id}, ${friend}, 'admin')`;
    expect((await post(friend, `/groups/${g.id}/archive`)).status).toBe(403);
    expect((await post(owner, `/groups/${g.id}/archive`)).status).toBe(200);
  });

  it("drops archived groups out of the list", async () => {
    const g = await newGroup("To Archive");
    await post(owner, `/groups/${g.id}/archive`);
    const list = await get(owner, "/groups");
    expect(list.body.data.map((x: any) => x.id)).not.toContain(g.id);
  });
});
