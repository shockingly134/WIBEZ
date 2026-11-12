import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export function loadTestEnvironment() {
  const file = resolve(root, '.env');
  if (existsSync(file)) for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  if (!process.env.DATABASE_URL && !process.env.TEST_DATABASE_URL) throw Error('Tests need local Postgres. Run ./dev setup first.');
  const target = new URL(process.env.TEST_DATABASE_URL || process.env.DATABASE_URL);
  if (!target.pathname.endsWith('_test')) {
    if (process.env.TEST_DATABASE_URL || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)) throw Error('Tests require a separate TEST_DATABASE_URL with a database name ending in _test.');
    target.pathname = target.pathname.replace(/_(dev|development)$/, '') + '_test';
  }
  process.env.DATABASE_URL = target.toString();
  process.env.NODE_ENV = 'test';
  return target;
}
