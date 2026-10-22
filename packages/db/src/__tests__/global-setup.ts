import postgres from "postgres";

/** Shared with app-role.test.ts. */
export const APP_ROLE = "wibez_app_test";
export const NO_GRANTS_ROLE = "wibez_nobody_test";
export const ROLE_PASSWORD = "app-role-test-only";

/**
 * Creates the test roles and grants the application role before any test file
 * starts. grant_app_role() takes table locks (CREATE POLICY is ACCESS
 * EXCLUSIVE), so running it alongside the other suites deadlocks them.
 */
export default async function setup() {
  const url = process.env.DATABASE_URL;
  if (!url) return; // each suite reports the missing database itself
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    for (const role of [APP_ROLE, NO_GRANTS_ROLE]) {
      const [exists] = await sql`SELECT 1 FROM pg_roles WHERE rolname = ${role}`;
      if (!exists) await sql.unsafe(`CREATE ROLE ${role} LOGIN PASSWORD '${ROLE_PASSWORD}'`);
    }
    await sql`SELECT grant_app_role(${APP_ROLE})`;
  } finally {
    await sql.end();
  }
}
