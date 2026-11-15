/** Integration check: isolated temporary local databases, never the app database. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";
import { requireRootEnv } from "@wibez/core/node";
import { migrateDatabase } from "./migration-runner";

requireRootEnv("DATABASE_URL");
const base = new URL(process.env.DATABASE_URL!);
if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) throw Error("Upgrade checks require local Postgres");
const directory = resolve(__dirname, "../migrations");
// Every entry in the current journal, so a new migration does not need this
// file edited to keep passing.
const expected = (JSON.parse(readFileSync(resolve(directory, "meta/_journal.json"), "utf8")).entries as unknown[]).length;
const show = (ref: string, path: string) => execFileSync("git", ["show", `${ref}:${path}`], { encoding: "utf8" });

async function check() {
  const admin = postgres(base.toString(), { max: 1, onnotice: () => {} });
  try {
    for (const ref of [null, "e5f4b8e", "44e9c99"]) {
      const name = `wibez_merge_${process.pid}_${ref ?? "fresh"}_test`;
      await admin.unsafe(`CREATE DATABASE "${name}"`);
      const target = new URL(base); target.pathname = `/${name}`;
      const db = postgres(target.toString(), { max: 1, onnotice: () => {} });
      try {
        let preservedPlan: string | undefined;
        let preservedOrganiser: string | undefined;
        if (ref) {
          const journal = JSON.parse(show(ref, "packages/db/migrations/meta/_journal.json"));
          await db`CREATE SCHEMA drizzle`;
          await db`CREATE TABLE drizzle.__drizzle_migrations (id serial PRIMARY KEY, hash text NOT NULL, created_at bigint)`;
          for (const entry of journal.entries) {
            const source = show(ref === "44e9c99" && entry.tag === "0001_queue_guard" ? "be2dca4" : ref, `packages/db/migrations/${entry.tag}.sql`);
            await db.begin(async tx => {
              for (const statement of source.split("--> statement-breakpoint")) if (statement.trim()) await tx.unsafe(statement);
              await tx`INSERT INTO drizzle.__drizzle_migrations (hash, created_at)
                VALUES (${createHash("sha256").update(source).digest("hex")}, ${entry.when})`;
            });
          }
        }
        if (ref === "44e9c99") {
          const [owner] = await db`INSERT INTO users(firebase_uid,display_name) VALUES ('merge-owner','Owner') RETURNING id`;
          const [member] = await db`INSERT INTO users(firebase_uid,display_name) VALUES ('merge-member','Member') RETURNING id`;
          const [group] = await db`INSERT INTO groups(name,kind,created_by) VALUES ('Keep me','invite',${owner!.id}) RETURNING id`;
          await db`INSERT INTO group_members(group_id,user_id,role) VALUES (${group!.id},${owner!.id},'owner'),(${group!.id},${member!.id},'member')`;
          const [plan] = await db`INSERT INTO activity_requests(group_id,created_by,organiser_id,activity_type,title,headcount_requested)
            VALUES (${group!.id},${owner!.id},${member!.id},'bowling','Transferred plan',2) RETURNING id`;
          preservedPlan = plan!.id; preservedOrganiser = member!.id;
        }
        await migrateDatabase(target.toString(), directory);
        if (preservedPlan) {
          assert.equal((await db`SELECT organiser_id FROM activity_requests WHERE id=${preservedPlan}`)[0].organiser_id, preservedOrganiser);
        }
        const first = await db`SELECT hash FROM drizzle.__drizzle_migrations`;
        assert.equal(first.length, expected);
        await Promise.all([migrateDatabase(target.toString(), directory), migrateDatabase(target.toString(), directory)]);
        assert.equal((await db`SELECT hash FROM drizzle.__drizzle_migrations`).length, expected);
        assert.equal((await db`SELECT to_regclass('public.host_runs') AS name`)[0].name, "host_runs");
        assert.equal((await db`SELECT to_regclass('public.plan_organiser_transfers') AS name`)[0].name, "plan_organiser_transfers");
        console.log(`PASS ${ref ?? "fresh"}: ${expected} migrations, repeat and concurrent runs`);
      } finally {
        await db.end();
        await admin.unsafe(`DROP DATABASE "${name}"`);
      }
    }
  } finally { await admin.end(); }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
