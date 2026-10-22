import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync, mkdirSync, rmSync, chmodSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { userInfo } from 'node:os';
import { createServer } from 'node:net';

const root = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
process.chdir(root);
const command = process.argv[2] ?? 'start';
const stateFile = resolve(root, '.local/dev-processes.json');
function readState() {
  try { return JSON.parse(readFileSync(stateFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
const services = [
  { name: 'API', port: 3001, args: ['--filter', '@wibez/api', 'dev'] },
  { name: 'Background worker', port: 3002, args: ['--filter', '@wibez/api', 'dev:worker'] },
  { name: 'Web / admin console', port: 3000, args: ['--filter', '@wibez/web', 'dev'] },
  { name: 'Mobile preview', port: 8081, args: ['--filter', '@wibez/mobile', 'exec', 'expo', 'start', '--web', '--port', '8081'] },
];
function loadEnv() {
  const path = resolve(root, '.env');
  if (!existsSync(path)) return false;
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return true;
}
function checkNode() {
  if (Number(process.versions.node.split('.')[0]) < 20) throw Error('Node.js 20 or newer is required.');
}
function pnpm(args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('corepack', ['pnpm@9.14.4', ...args], { cwd: root, stdio: 'inherit', env: process.env, ...options });
    child.on('error', () => reject(Error('Corepack is missing. Install Node.js with Corepack, or run npm install -g corepack.')));
    child.on('exit', (code) => code === 0 ? resolvePromise() : reject(Error(`Command failed (${code}): corepack pnpm@9.14.4 ${args.join(' ')}`)));
  });
}
function assertLocalDatabase() {
  if (!process.env.DATABASE_URL) throw Error('Missing DATABASE_URL. Run ./dev setup, or configure the root .env.');
  const host = new URL(process.env.DATABASE_URL).hostname;
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host))
    throw Error('This launcher provisions a local test admin, so DATABASE_URL must point to local Postgres. Use pnpm dev:raw for other databases.');
  if (process.env.NODE_ENV && process.env.NODE_ENV !== 'development') throw Error('Local setup requires NODE_ENV=development.');
  process.env.NODE_ENV = 'development';
}
function configureLocalEnv() {
  const path = resolve(root, '.env');
  if (!existsSync(path)) {
    const local = readFileSync(resolve(root, '.env.example'), 'utf8').replace(
      /^DATABASE_URL=.*$/m, `DATABASE_URL=postgresql://${encodeURIComponent(userInfo().username)}@localhost:5432/wibez_dev`);
    writeFileSync(path, local, { mode: 0o600 });
    console.log('Created ignored root .env for local Postgres.');
  }
  loadEnv();
  assertLocalDatabase();
  let text = readFileSync(path, 'utf8');
  for (const [key, value] of Object.entries({ ALLOW_DEV_AUTH: 'true', EXPO_PUBLIC_ALLOW_DEV_AUTH: 'true',
    EXPO_PUBLIC_API_URL: 'http://localhost:3001', NEXT_PUBLIC_API_URL: 'http://localhost:3001',
    LOCAL_ADMIN_EMAIL: process.env.LOCAL_ADMIN_EMAIL || 'admin@wibez.test',
    LOCAL_ADMIN_PASSWORD: process.env.LOCAL_ADMIN_PASSWORD || 'WibezLocal!2026' })) {
    text = text.split('\n').filter(line => !new RegExp(`^\\s*${key}\\s*=`).test(line)).join('\n');
    text += `\n${key}=${value}\n`;
    process.env[key] = value;
  }
  writeFileSync(path, text, { mode: 0o600 });
  chmodSync(path, 0o600);
}
function listener(port) {
  const result = spawnSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' });
  const pids = [...new Set((result.stdout ?? '').trim().split('\n').filter(Boolean).map(Number))];
  if (!pids.length) return null;
  const owned = pids.every(pid => {
    const cwd = spawnSync('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], { encoding: 'utf8' });
    const path = (cwd.stdout ?? '').split('\n').find(line => line.startsWith('n'))?.slice(1);
    return path && (path === root || path.startsWith(`${root}/`));
  });
  return { pids, owned };
}
function launcherFor(pid) {
  // Old pnpm/tsx watchers can restart a killed API child. Stop the owning
  // launcher too, but never cross into an interactive shell or another repo.
  let target = pid;
  let current = pid;
  for (let i = 0; i < 6; i++) {
    const row = spawnSync('ps', ['-p', String(current), '-o', 'ppid='], { encoding: 'utf8' });
    const parent = Number(row.stdout?.trim());
    if (!parent || parent <= 1 || parent === process.pid) break;
    const metadata = spawnSync('ps', ['-p', String(parent), '-o', 'command='], { encoding: 'utf8' }).stdout ?? '';
    if (!/(tsx.*\bwatch\b|expo.*\bstart\b|next.*\bdev\b|(?:pnpm|turbo).*\bdev\b)/.test(metadata) || /(?:^|\s)(?:\/[^ ]*\/)?(?:ba|z|fi)?sh\s/.test(metadata)) break;
    const cwd = spawnSync('lsof', ['-a', '-p', String(parent), '-d', 'cwd', '-Fn'], { encoding: 'utf8' }).stdout ?? '';
    const path = cwd.split('\n').find(line => line.startsWith('n'))?.slice(1);
    if (!path || !(path === root || path.startsWith(`${root}/`))) break;
    target = parent;
    current = parent;
  }
  return target;
}
async function portFree(port) {
  // macOS can allow a wildcard IPv6 probe beside an IPv4 loopback listener.
  // Check all existing listeners first so the worker is reused rather than
  // incorrectly reported as stopped or launched twice.
  if (listener(port)) return false;
  return new Promise(resolvePromise => {
    const server = createServer();
    server.on('error', () => resolvePromise(false));
    server.listen(port, () => server.close(() => resolvePromise(true)));
  });
}
async function ready(service, timeout = 90000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const path = [3001, 3002].includes(service.port) ? '/health' : service.port === 8081 ? '/status' : '/';
      const response = await fetch(`http://localhost:${service.port}${path}`, { signal: AbortSignal.timeout(service.port === 3000 ? 30000 : 4000) });
      if (response.ok) {
        if (service.port === 3001 && (await response.json()).data?.status !== 'ok') continue;
        if (service.port === 8081 && !(await response.text()).includes('packager-status:running')) continue;
        return;
      }
    } catch { /* Wait for the bundler/server to become ready. */ }
    await new Promise(resolvePromise => setTimeout(resolvePromise, 500));
  }
  throw Error(`${service.name} did not become ready on port ${service.port}. Read the startup output above; run ./dev doctor.`);
}
async function databaseCheck() {
  await pnpm(['--filter', '@wibez/api', 'exec', 'tsx', 'src/scripts/local-admin.ts', '--check']);
}
async function stop() {
  if (existsSync(stateFile)) {
    const entries = readState();
    for (const entry of entries) {
      // Only stop a tracked group if it still owns a WIBEZ listening port.
      const current = listener(entry.port);
      if (current?.owned && current.pids.some(pid => entry.listenerPids?.includes(pid))) {
        try { process.kill(process.platform === 'win32' ? entry.pid : -entry.pid, 'SIGTERM'); } catch { /* Already stopped. */ }
      }
    }
    rmSync(stateFile, { force: true });
  }
  for (const service of services) {
    const found = listener(service.port);
    if (found?.owned) for (const pid of found.pids) {
      const launcher = launcherFor(pid);
      if (launcher !== pid) {
        try { process.kill(launcher, 'SIGTERM'); } catch { /* Already stopped. */ }
      }
      try { process.kill(pid, 'SIGTERM'); } catch { /* Already stopped. */ }
    }
    if (found && !found.owned) console.log(`Left port ${service.port} alone: it belongs to another checkout/app.`);
  }
  console.log('Stopped WIBEZ servers from this checkout.');
}
async function main() {
  checkNode();
  if (command === 'stop') return stop();
  if (command === 'setup') {
    configureLocalEnv();
    await pnpm(['install', '--frozen-lockfile']);
    await pnpm(['--filter', '@wibez/api', 'exec', 'tsx', 'src/scripts/local-admin.ts', '--database-only']);
    await pnpm(['--filter', '@wibez/db', 'db:migrate']);
    await pnpm(['--filter', '@wibez/api', 'exec', 'tsx', 'src/scripts/local-admin.ts', '--reset']);
    console.log('Setup complete. Run ./dev to open WIBEZ. No existing groups or messages were reset.');
    return;
  }
  if (!loadEnv()) throw Error('No root .env. Run ./dev setup first.');
  assertLocalDatabase();
  if (!existsSync(resolve(root, 'node_modules/.pnpm'))) throw Error('Dependencies are missing. Run ./dev setup.');
  if (command === 'doctor') {
    await databaseCheck();
    for (const service of services) {
      const found = listener(service.port);
      if (await portFree(service.port)) console.log(`${service.name}: port ${service.port} available`);
      else if (found?.owned) { await ready(service, 10000); console.log(`${service.name}: healthy, already running`); }
      else throw Error(`Port ${service.port} belongs to another app/checkout. Close that server before running ./dev.`);
    }
    return;
  }
  if (command !== 'start') throw Error('Usage: ./dev [start|setup|doctor|stop]');
  await databaseCheck();
  if (process.env.ALLOW_DEV_AUTH !== 'true' || process.env.EXPO_PUBLIC_ALLOW_DEV_AUTH !== 'true')
    throw Error('Local development sign-in is not configured. Run ./dev setup once.');
  const children = [];
  let stopping = false;
  const cleanup = () => {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
      try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, 'SIGTERM'); } catch { /* Already stopped. */ }
    }
    if (existsSync(stateFile)) {
      const remaining = readState().filter(entry => !children.some(child => child.pid === entry.pid));
      if (remaining.length) writeFileSync(stateFile, JSON.stringify(remaining));
      else rmSync(stateFile, { force: true });
    }
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  try {
    // Check every port before launching anything to avoid partial starts.
    for (const service of services) {
      if (!(await portFree(service.port)) && !listener(service.port)?.owned)
        throw Error(`Port ${service.port} is occupied by another app/checkout. Stop it first; WIBEZ will not kill it.`);
    }
    for (const service of services) {
      if (!(await portFree(service.port))) { await ready(service); console.log(`Reusing ${service.name} on ${service.port}.`); continue; }
      const child = spawn('corepack', ['pnpm@9.14.4', ...service.args], {
        cwd: root, env: { ...process.env, PORT: String(service.port), ...(service.port === 3002 ? { WORKER_HEALTH_PORT: '3002' } : {}), BROWSER: 'none' },
        stdio: 'inherit', detached: process.platform !== 'win32',
      });
      children.push(child);
      child.on('error', error => { console.error(error.message); cleanup(); });
      child.on('exit', code => { if (!stopping) { console.error(`${service.name} stopped (${code}). Run ./dev doctor.`); process.exitCode = code || 1; cleanup(); } });
      await ready(service);
      mkdirSync(dirname(stateFile), { recursive: true });
      let entries = [];
      if (existsSync(stateFile)) entries = readState();
      entries = entries.filter(entry => entry.port !== service.port);
      entries.push({ port: service.port, pid: child.pid, listenerPids: listener(service.port)?.pids ?? [] });
      writeFileSync(stateFile, JSON.stringify(entries));
    }
    console.log('\nWIBEZ ready: http://localhost:8081\nAdmin console: http://localhost:3000/admin\nKeep this Terminal open. Ctrl+C stops servers launched here.\nStop all WIBEZ servers: ./dev stop');
    console.log('Local admin email: ' + (process.env.LOCAL_ADMIN_EMAIL || 'admin@wibez.test') + '\nPassword: use LOCAL_ADMIN_PASSWORD from the root .env (see docs/LOCAL-DEVELOPMENT.md).');
    if (!process.argv.includes('--no-open')) {
      const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
      const opened = spawn(opener, ['http://localhost:8081'], { stdio: 'ignore' });
      opened.on('error', () => console.log('Open http://localhost:8081 in your browser.'));
      opened.unref();
    }
  } catch (error) { cleanup(); throw error; }
}
main().catch(error => { console.error(`\nWIBEZ: ${error.message}\nTroubleshooting: docs/LOCAL-DEVELOPMENT.md`); process.exitCode = 1; });
