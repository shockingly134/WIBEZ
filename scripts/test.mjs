import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { loadTestEnvironment, root } from './test-environment.mjs';
const target = loadTestEnvironment();
const run = args => new Promise((resolve, reject) => {
  const child = spawn('corepack', ['pnpm@9.14.4', ...args], { cwd: root, stdio: 'inherit', env: process.env });
  child.on('error', reject); child.on('exit', code => code === 0 ? resolve() : reject(Error(`Test command failed (${code})`)));
});
try {
  if (process.env.WIBEZ_TEST_PREPARED !== 'true') {
    if (['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) {
      const require = createRequire(new URL('../apps/api/package.json', import.meta.url));
      const postgres = require('postgres');
      const admin = new URL(target); admin.pathname = '/postgres';
      const sql = postgres(admin.toString(), { max: 1 });
      try {
        const name = decodeURIComponent(target.pathname.slice(1));
        const [existing] = await sql`SELECT 1 FROM pg_database WHERE datname=${name}`;
        if (!existing) await sql.unsafe(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
      } finally { await sql.end(); }
    }
    await run(['--filter', '@wibez/db', 'db:migrate']);
    process.env.WIBEZ_TEST_PREPARED = 'true';
  }
  console.info('Running against a separate test database; application data is untouched.');
  const flag = process.argv[2];
  if (flag === '--api' || flag === '--db') await run(['--filter', flag === '--api' ? '@wibez/api' : '@wibez/db', 'exec', 'vitest', 'run', ...process.argv.slice(3)]);
  else await run(['-r', '--if-present', 'run', 'test']);
} catch (error) { console.error(error.message); process.exitCode = 1; }
