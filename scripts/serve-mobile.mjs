import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../apps/mobile/dist');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.ico': 'image/x-icon' };
const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
  let path;
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (pathname.split('/').some(part => (part.startsWith('.') && part !== '.pnpm') || part.includes('\\'))) { response.writeHead(404).end(); return; }
    path = resolve(root, '.' + pathname);
    if (path !== root && !path.startsWith(root + sep)) { response.writeHead(404).end(); return; }
    const candidate = await stat(path).catch(() => null);
    if (!candidate?.isFile()) {
      if (extname(path)) { response.writeHead(404).end(); return; }
      path = resolve(root, 'index.html');
    }
    const info = await stat(path);
    response.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream');
    response.setHeader('Content-Length', info.size);
    response.setHeader('Cache-Control', path.endsWith('.html') ? 'no-store' : path.includes('/_expo/static/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
    if (request.method === 'HEAD') { response.end(); return; }
    const stream = createReadStream(path);
    stream.on('error', () => response.destroy()); stream.pipe(response);
  } catch { response.writeHead(500).end('Build the mobile web app before starting this service.'); }
});
server.listen(Number(process.env.PORT ?? 8081), '0.0.0.0', () => console.info('WIBEZ mobile web server ready'));
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => server.close());
