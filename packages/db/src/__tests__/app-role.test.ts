import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { APP_ROLE as APP, NO_GRANTS_ROLE as NOBODY, ROLE_PASSWORD as PASSWORD } from "./global-setup";

/**
 * The least-privilege application role — migration 0018, grant_app_role().
 *
 * The other suites connect as the owner, which can do anything, so they prove
 * the rules hold for code that follows them. These connect as the role the API
 * is meant to use and prove the rules hold for code that does not: the
 * scaffold audit's B05 (anyone could call transition_request as anyone) and
 * B06 (setting wibez.transition_in_progress skipped the status guard).
 *
 * The roles are created and granted by global-setup.ts, which needs a
 * connection that may CREATE ROLE — true locally and in CI, where the Postgres
 * service runs as its superuser.
 */
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error("DATABASE_URL is required.");


const owner = postgres(DATABASE_URL, { max: 2, onnotice: () => {} });
const as = (role: string) => {
  const url = new URL(DATABASE_URL);
  url.username = role;
  url.password = PASSWORD;
  return postgres(url.toString(), { max: 2 });
};
let app: postgres.Sql;
let nobody: postgres.Sql;

let memberId: string, adminId: string, groupId: string;

beforeAll(async () => {
  app = as(APP);
  nobody = as(NOBODY);

  const [m] = await owner`INSERT INTO users (firebase_uid, display_name)
    VALUES (${`role-m-${randomUUID()}`}, 'Member') RETURNING id`;
  const [a] = await owner`INSERT INTO users (firebase_uid, display_name, role)
    VALUES (${`role-a-${randomUUID()}`}, 'Admin', 'admin') RETURNING id`;
  memberId = m!.id; adminId = a!.id;
  const [g] = await owner`INSERT INTO groups (name, created_by) VALUES ('Role Group', ${memberId}) RETURNING id`;
  groupId = g!.id;
  await owner`INSERT INTO group_members (group_id, user_id, role) VALUES (${groupId}, ${memberId}, 'owner')`;
});

afterAll(async () => {
  await app?.end();
  await nobody?.end();
  if (groupId) {
    await owner`DELETE FROM activity_requests WHERE group_id = ${groupId}`;
    await owner`DELETE FROM group_members WHERE group_id = ${groupId}`;
    await owner`DELETE FROM groups WHERE id = ${groupId}`;
    await owner`DELETE FROM users WHERE id IN (${memberId}, ${adminId})`;
  }
  await owner.end();
});

const newPlan = async () => (await app`
  INSERT INTO activity_requests (group_id, created_by, activity_type, title, headcount_requested, headcount_confirmed)
  VALUES (${groupId}, ${memberId}, 'badminton', 'Role plan', 4, 4) RETURNING id`)[0]!.id as string;

describe("the application role", () => {
  it("does the API's ordinary work: create, edit, vote", async () => {
    const id = await newPlan();
    await app`UPDATE activity_requests SET title = 'Edited', budget_per_head_cents = 900 WHERE id = ${id}`;
    await app`INSERT INTO request_votes (request_id, user_id, vote) VALUES (${id}, ${memberId}, 'in')`;
    const history = await app`SELECT action FROM request_vote_history WHERE request_id = ${id}`;
    expect(history.map((h) => h.action)).toEqual(["cast"]);
  });

  it("moves status through transition_request()", async () => {
    const id = await newPlan();
    const [row] = await app`SELECT status FROM transition_request(${id}::uuid, 'queued'::request_status, ${memberId}::uuid)`;
    expect(row!.status).toBe("queued");
  });

  it("cannot write status directly, even after setting the guard's flag (B06)", async () => {
    const id = await newPlan();
    await expect(app.begin(async (tx) => {
      await tx`SELECT set_config('wibez.transition_in_progress', 'true', true)`;
      await tx`UPDATE activity_requests SET status = 'booked' WHERE id = ${id}`;
    })).rejects.toMatchObject({ code: "42501" });
    await expect(app`
      INSERT INTO activity_requests (group_id, created_by, activity_type, title, headcount_requested, status)
      VALUES (${groupId}, ${memberId}, 'badminton', 'Born booked', 4, 'booked')`)
      .rejects.toMatchObject({ code: "42501" });
    const [row] = await owner`SELECT status FROM activity_requests WHERE id = ${id}`;
    expect(row!.status).toBe("draft");
  });

  it("cannot switch off a guard", async () => {
    await expect(app`ALTER TABLE activity_requests DISABLE TRIGGER activity_request_status_guard`)
      .rejects.toMatchObject({ code: "42501" });
    await expect(app`ALTER TABLE expenses DISABLE TRIGGER USER`).rejects.toMatchObject({ code: "42501" });
  });

  it("cannot forge or rewrite history", async () => {
    const id = await newPlan();
    await expect(app`
      INSERT INTO request_vote_history (request_id, user_id, plan_version, vote, action)
      VALUES (${id}, ${memberId}, 1, 'in', 'cast')`).rejects.toMatchObject({ code: "42501" });
    await expect(app`DELETE FROM plan_revisions WHERE request_id = ${id}`)
      .rejects.toMatchObject({ code: "42501" });
    await expect(app`UPDATE request_transitions SET actor_scope = 'member'`)
      .rejects.toMatchObject({ code: "42501" });
  });

  it("cannot read the migration journal or grant itself more", async () => {
    await expect(app`SELECT * FROM drizzle.__drizzle_migrations`).rejects.toMatchObject({ code: "42501" });
    await expect(app`SELECT grant_app_role(${APP})`).rejects.toMatchObject({ code: "42501" });
  });
});

describe("a role with no grants", () => {
  it("cannot call transition_request as anybody (B05)", async () => {
    const id = await newPlan();
    await expect(nobody`SELECT transition_request(${id}::uuid, 'queued'::request_status, ${adminId}::uuid)`)
      .rejects.toMatchObject({ code: "42501" });
  });
});

describe("grant_app_role", () => {
  // Re-running is what global-setup does on every test run against the same
  // database, so by now this role has been granted more than once.
  it("converges when re-run", async () => {
    const id = await newPlan();
    await expect(app`UPDATE activity_requests SET status = 'queued' WHERE id = ${id}`)
      .rejects.toMatchObject({ code: "42501" });
  });

  it("refuses a role that would not be constrained", async () => {
    const [{ me }] = await owner`SELECT current_user AS me`;
    await expect(owner`SELECT grant_app_role(${me})`).rejects.toThrow();
  });
});
