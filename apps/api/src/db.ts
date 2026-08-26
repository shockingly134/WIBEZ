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
 * Runs `fn` with the RLS session variables set for this actor. `SET LOCAL`
 * only lives for the transaction, so the settings cannot leak between pooled
 * requests.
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
