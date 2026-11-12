import { LOCAL_ADMIN_UID, PasswordSchema, looksLikeEmail, normaliseEmail } from "@wibez/core";
import { env, devAuthAllowed } from "../env";
import { sql } from "../db";
import { hashPassword, verifyPassword } from "../services/password";

async function main() {
  const host = new URL(env.DATABASE_URL).hostname;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host) || process.env.NODE_ENV !== 'development')
    throw new Error('Local admin setup only runs in development against local Postgres.');
  try { await sql`SELECT 1`; }
  catch { throw new Error('Cannot connect to local Postgres. Start PostgreSQL, create wibez_dev with createdb wibez_dev if missing, and check DATABASE_URL in the root .env.'); }
  if (process.argv.includes('--database-only')) { console.log('Local Postgres connected.'); return; }
  const [schema] = await sql`SELECT to_regclass('public.users') IS NOT NULL AND to_regclass('public.user_stories') IS NOT NULL AS ready`;
  if (!schema?.ready) throw new Error('Database schema is missing/outdated. Run ./dev setup to apply migrations without resetting data.');
  if (!devAuthAllowed()) throw new Error('Set ALLOW_DEV_AUTH=true for local development, or run ./dev setup.');
  const email = normaliseEmail(process.env.LOCAL_ADMIN_EMAIL ?? '');
  const password = process.env.LOCAL_ADMIN_PASSWORD ?? '';
  if (!looksLikeEmail(email) || !PasswordSchema.safeParse(password).success)
    throw new Error('Configure LOCAL_ADMIN_EMAIL and LOCAL_ADMIN_PASSWORD (at least 12 characters) in the root .env; ./dev setup supplies local defaults.');
  const reset = process.argv.includes('--reset');
  const [existing] = await sql`SELECT id,email,password_hash,role FROM users WHERE firebase_uid=${LOCAL_ADMIN_UID} AND deleted_at IS NULL`;
  if (process.argv.includes('--check')) {
    if (!existing || existing.role !== 'admin' || existing.email !== email || !await verifyPassword(password, existing.password_hash as string | null))
      throw new Error('Local admin is missing or its configured credentials changed. Run ./dev setup.');
    console.log('Postgres connected; schema ready; local admin credentials ready.');
    return;
  }
  if (!reset) throw new Error('Use ./dev setup to provision the local test account.');
  const encoded = await hashPassword(password);
  await sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${LOCAL_ADMIN_UID},0))`;
    const [collision] = await tx`SELECT id FROM users WHERE lower(email)=${email} AND firebase_uid IS DISTINCT FROM ${LOCAL_ADMIN_UID}`;
    if (collision) throw new Error('LOCAL_ADMIN_EMAIL already belongs to another account. Choose a different local test email.');
    const [user] = await tx`INSERT INTO users(firebase_uid,email,display_name,role,password_hash,password_changed_at)
      VALUES(${LOCAL_ADMIN_UID},${email},'WIBEZ Local Admin','admin',${encoded},clock_timestamp())
      ON CONFLICT(firebase_uid) DO UPDATE SET email=EXCLUDED.email, password_hash=EXCLUDED.password_hash,
        password_changed_at=clock_timestamp(),role='admin',deleted_at=NULL
      RETURNING id`;
    await tx`INSERT INTO profiles(user_id) VALUES(${user!.id}) ON CONFLICT DO NOTHING`;
    await tx`INSERT INTO wibez_scores(user_id) VALUES(${user!.id}) ON CONFLICT DO NOTHING`;
    await tx`UPDATE sessions SET revoked_at=now() WHERE user_id=${user!.id} AND revoked_at IS NULL`;
    await tx`DELETE FROM login_attempts WHERE email=${email}`;
  });
  console.log(`Local admin ready: ${email}. Password is in your ignored root .env. Existing groups and chats were preserved.`);
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Local setup failed'); process.exitCode = 1; })
  .finally(() => sql.end());
