import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { sql } from "../db";
import { cleanupUsers, get, makeUser, post } from "./helpers";

let owner: string, joiner: string, other: string;
const created: string[] = [];

beforeAll(async () => {
  owner = await makeUser();
  joiner = await makeUser();
  other = await makeUser();
  created.push(owner, joiner, other);
});

afterAll(async () => {
  await cleanupUsers(created);
  await sql.end();
});

async function groupWithInvite() {
  const r = await post(owner, "/groups", { name: "Invite Group" });
  return { group: r.body.data, token: r.body.data.invite.token as string };
}

describe("the public preview", () => {
  it("needs no account — this is the growth path's front door", async () => {
    const { token } = await groupWithInvite();
    const r = await get(null, `/invites/${token}`);
    expect(r.status).toBe(200);
    expect(r.body.data.valid).toBe(true);
    expect(r.body.data.group.name).toBe("Invite Group");
    expect(r.body.data.group.member_count).toBe(1);
  });

  it("leaks nothing beyond the group's public face", async () => {
    const { token } = await groupWithInvite();
    const r = await get(null, `/invites/${token}`);
    const keys = Object.keys(r.body.data.group).sort();
    expect(keys).toEqual(["avatar_url", "member_count", "name", "neighbourhood"]);
  });

  it("404s an unknown token", async () => {
    const r = await get(null, "/invites/definitely-not-a-token");
    expect(r.status).toBe(404);
    expect(r.body.error.code).toBe("invite_not_found");
  });

  it("reports why a dead link is dead instead of just failing", async () => {
    const { token } = await groupWithInvite();
    await sql`UPDATE group_invites SET revoked_at = NOW() WHERE token = ${token}`;
    const r = await get(null, `/invites/${token}`);
    expect(r.body.data.valid).toBe(false);
    expect(r.body.data.reason).toBe("invite_revoked");
  });
});

describe("accepting an invite", () => {
  it("adds the joiner as a member and burns one use", async () => {
    const { group, token } = await groupWithInvite();
    const r = await post(joiner, `/invites/${token}/accept`);
    expect(r.status).toBe(201);

    const members = await get(owner, `/groups/${group.id}/members`);
    expect(members.body.data).toHaveLength(2);
    const [inv] = await sql`SELECT use_count FROM group_invites WHERE token = ${token}`;
    expect(inv!.use_count).toBe(1);
  });

  it("requires an account — preview is public, joining is not", async () => {
    const { token } = await groupWithInvite();
    expect((await post(null, `/invites/${token}/accept`)).status).toBe(401);
  });

  it("rejects an expired link", async () => {
    const { token } = await groupWithInvite();
    await sql`UPDATE group_invites SET expires_at = NOW() - interval '1 hour'
              WHERE token = ${token}`;
    const r = await post(joiner, `/invites/${token}/accept`);
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("invite_expired");
  });

  it("rejects a revoked link", async () => {
    const { token } = await groupWithInvite();
    await sql`UPDATE group_invites SET revoked_at = NOW() WHERE token = ${token}`;
    expect((await post(joiner, `/invites/${token}/accept`)).body.error.code)
      .toBe("invite_revoked");
  });

  it("rejects a link that has been used up", async () => {
    const { token } = await groupWithInvite();
    await sql`UPDATE group_invites SET max_uses = 1, use_count = 1 WHERE token = ${token}`;
    expect((await post(joiner, `/invites/${token}/accept`)).body.error.code)
      .toBe("invite_exhausted");
  });

  it("rejects a link to an archived group", async () => {
    const { group, token } = await groupWithInvite();
    await post(owner, `/groups/${group.id}/archive`);
    expect((await post(joiner, `/invites/${token}/accept`)).body.error.code)
      .toBe("group_archived");
  });

  it("409s someone who is already in the group", async () => {
    const { token } = await groupWithInvite();
    await post(joiner, `/invites/${token}/accept`);
    const again = await post(joiner, `/invites/${token}/accept`);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe("already_a_member");
  });

  it("does not burn a use on a rejected join", async () => {
    const { token } = await groupWithInvite();
    await sql`UPDATE group_invites SET expires_at = NOW() - interval '1 hour'
              WHERE token = ${token}`;
    await post(joiner, `/invites/${token}/accept`);
    const [inv] = await sql`SELECT use_count FROM group_invites WHERE token = ${token}`;
    expect(inv!.use_count).toBe(0);
  });

  it("lets someone who left rejoin, reusing their old row", async () => {
    const { group, token } = await groupWithInvite();
    await post(other, `/invites/${token}/accept`);
    await sql`UPDATE group_members SET left_at = NOW()
              WHERE group_id = ${group.id} AND user_id = ${other}`;
    expect((await post(other, `/invites/${token}/accept`)).status).toBe(201);

    const [{ n }] = await sql`SELECT count(*)::int AS n FROM group_members
      WHERE group_id = ${group.id} AND user_id = ${other}`;
    expect(n).toBe(1);
  });
});

describe("managing invites", () => {
  it("only a group admin may mint or list them", async () => {
    const { group, token } = await groupWithInvite();
    await post(joiner, `/invites/${token}/accept`);
    expect((await get(joiner, `/groups/${group.id}/invites`)).status).toBe(403);
    expect((await post(joiner, `/groups/${group.id}/invites`, {})).status).toBe(403);
    expect((await get(owner, `/groups/${group.id}/invites`)).status).toBe(200);
  });

  it("honours a custom expiry and use cap", async () => {
    const { group } = await groupWithInvite();
    const r = await post(owner, `/groups/${group.id}/invites`, { ttl_days: 1, max_uses: 3 });
    expect(r.status).toBe(201);
    expect(r.body.data.max_uses).toBe(3);
    const hours = (new Date(r.body.data.expires_at).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23);
    expect(hours).toBeLessThan(25);
  });

  it("mints unguessable tokens", async () => {
    const { group } = await groupWithInvite();
    const tokens = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const r = await post(owner, `/groups/${group.id}/invites`, {});
      tokens.add(r.body.data.token);
      expect(r.body.data.token.length).toBeGreaterThanOrEqual(12);
    }
    expect(tokens.size).toBe(5);
  });

  it("revoking kills the link immediately", async () => {
    const { group, token } = await groupWithInvite();
    const [inv] = await sql`SELECT id FROM group_invites WHERE token = ${token}`;
    await post(owner, `/groups/${group.id}/invites/${inv!.id}/revoke`);
    expect((await get(null, `/invites/${token}`)).body.data.reason).toBe("invite_revoked");
  });

  it("404s revoking a link that is already revoked", async () => {
    const { group, token } = await groupWithInvite();
    const [inv] = await sql`SELECT id FROM group_invites WHERE token = ${token}`;
    await post(owner, `/groups/${group.id}/invites/${inv!.id}/revoke`);
    expect((await post(owner, `/groups/${group.id}/invites/${inv!.id}/revoke`)).status)
      .toBe(404);
  });
});
