import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "@wibez/db";
import { env } from "./env";

/**
 * `apps/api` is the only thing that talks to Postgres — CLAUDE.md rule 4.
 */
export const sql = postgres(env.DATABASE_URL, { max: 10 });
export const db = drizzle(sql, { schema });

/**
 * Runs `fn` with the RLS session variables set for this actor. `SET LOCAL` only
 * lives for the transaction, so the settings cannot leak between pooled
 * requests.
 *
 * NOT YET USED, and RLS is therefore not yet doing anything: the API connects
 * as the tables' owner, and a table owner bypasses its own row-level policies
 * unless `FORCE ROW LEVEL SECURITY` is set. Authorisation today is entirely in
 * application code — every route checks membership or `users.role` explicitly,
 * and that is what the tests cover.
 *
 * Turning RLS into a real second line of defence needs three things together,
 * and doing any one of them alone breaks every write:
 *   1. a non-owner database role for the API, with table grants but no BYPASSRLS
 *   2. `ALTER TABLE ... FORCE ROW LEVEL SECURITY` on the policied tables
 *   3. every query routed through this helper so the session variables are set
 *
 * Tracked as Sprint 6 hardening. Until then the honest description is: the
 * policies exist and are correct, but nothing is relying on them.
 */
export async function asUser<T>(
  userId: string | null,
  isAdmin: boolean,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('app.current_user_id', ${userId ?? ""}, true)`;
    await tx`SELECT set_config('app.is_admin', ${isAdmin ? "true" : "false"}, true)`;
    return fn(tx);
  }) as Promise<T>;
}
