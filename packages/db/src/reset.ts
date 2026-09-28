/**
 * Drop everything and rebuild.
 *
 * `pnpm db:reset` has been in CLAUDE.md since the beginning and never existed,
 * so running the documented command did nothing at all and said nothing about
 * it. This is the command.
 *
 * It destroys data, so it is deliberately hard to point at anything that is not
 * a local development database:
 *
 *   * it refuses outright when NODE_ENV is production;
 *   * it refuses a host that is not localhost unless --force is passed, because
 *     the one that matters is the Neon URL somebody pasted in to debug
 *     something and forgot to take out again.
 */
import postgres from "postgres";
import { requireRootEnv } from "@wibez/core/node";

requireRootEnv("DATABASE_URL");

const url = process.env.DATABASE_URL!;
const force = process.argv.includes("--force");

function refuse(why: string): never {
  console.error(`\nRefusing to reset: ${why}\n`);
  process.exit(1);
}

if (process.env.NODE_ENV === "production") {
  refuse("NODE_ENV is production.");
}

const host = (() => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
})();

const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "";
if (!isLocal && !force) {
  refuse(
    `DATABASE_URL points at ${host}, which is not local.\n` +
    `If you genuinely mean to wipe that database, pass --force.`,
  );
}

/**
 * `DROP SCHEMA public CASCADE` rather than dropping tables one by one: the
 * queue's plpgsql functions, the expense triggers and the enums are not tables,
 * and a reset that leaves them behind is the reason the next migration fails
 * with "type already exists".
 */
async function main() {
  const sql = postgres(url);
  try {
    await sql`DROP SCHEMA public CASCADE`;
    await sql`CREATE SCHEMA public`;
  } finally {
    await sql.end();
  }
  console.log(`Dropped and recreated the public schema on ${host || "the configured database"}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
