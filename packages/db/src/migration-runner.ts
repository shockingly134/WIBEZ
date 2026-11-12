import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";

const hash = (source: string) => createHash("sha256").update(source).digest("hex");
// be2dca4 -> c22c96b changed only the explanatory RLS comment in 0001.
// The SQL is identical; retain the original ledger entry rather than replay it.
const legacyQueueHash = "3302644d8b8613c93682b84f76c576e657c96e65b426859826cd1fcd70e59931";
const currentQueueHash = "924763aec0344d42c0caf8334103ed6aa5c759533fb7f942829fc74ecfb607fa";
const canonicalHash = (value: string) => value === legacyQueueHash ? currentQueueHash : value;

/** Keep released SQL immutable; reconcile the two independently shipped organiser columns. */
export function compatibleSql(tag: string, source: string): string {
  const replacements: [string, string][] = tag === "0016_plan_identity_and_votes" ? [
    ["ADD COLUMN organiser_id     UUID,", "ADD COLUMN IF NOT EXISTS organiser_id UUID,"],
    ["UPDATE activity_requests SET organiser_id = created_by;", "UPDATE activity_requests SET organiser_id = created_by WHERE organiser_id IS NULL;"],
  ] : tag === "0019_plan_organisers" ? [
    ["ADD COLUMN organiser_id uuid REFERENCES users(id)", "ADD COLUMN IF NOT EXISTS organiser_id uuid REFERENCES users(id)"],
  ] : [];
  for (const [before, after] of replacements) {
    if (source.split(before).length !== 2) throw new Error(`Unexpected historical SQL: ${tag}`);
    source = source.replace(before, after);
  }
  return source;
}

export async function migrateDatabase(url: string, directory: string) {
  const journal = JSON.parse(readFileSync(resolve(directory, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const migrations = journal.entries.map(entry => {
    const source = readFileSync(resolve(directory, `${entry.tag}.sql`), "utf8");
    return { ...entry, source, hash: hash(source) };
  });
  const db = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await db.begin(async tx => {
      await tx`SELECT pg_advisory_xact_lock(20261022, 1)`;
      await tx`CREATE SCHEMA IF NOT EXISTS drizzle`;
      await tx`CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (
        id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint
      )`;
      await tx`CREATE TABLE IF NOT EXISTS drizzle.wibez_migration_compatibility (
        tag text PRIMARY KEY, source_hash text NOT NULL, execution_hash text NOT NULL,
        reason text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )`;
      const applied = await tx<{ hash: string }[]>`SELECT hash FROM drizzle.__drizzle_migrations`;
      const known = new Set(migrations.map(m => m.hash));
      if (applied.some(row => !known.has(canonicalHash(row.hash)))) throw new Error("Unknown applied migration hash; reconcile migration history before continuing.");
      const done = new Set(applied.map(row => canonicalHash(row.hash)));
      for (const migration of migrations) {
        if (done.has(migration.hash)) continue;
        const execution = compatibleSql(migration.tag, migration.source);
        for (const statement of execution.split("--> statement-breakpoint")) {
          if (statement.trim()) await tx.unsafe(statement);
        }
        await tx`INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES (${migration.hash}, ${migration.when})`;
        if (execution !== migration.source) {
          await tx`INSERT INTO drizzle.wibez_migration_compatibility (tag, source_hash, execution_hash, reason)
            VALUES (${migration.tag}, ${migration.hash}, ${hash(execution)}, 'Reconcile independently released organiser columns; preserve transferred organiser')`;
        }
        console.log(`Applied ${migration.tag}`);
      }
    });
  } finally {
    await db.end();
  }
}
