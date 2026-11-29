// Local server for ChoZen Tech Pack Studio: serves public/ and mounts the functions in api/.
//   node techpack/server.js [--port 4173] [--host 127.0.0.1]
// Listening on this computer only (the default), AI works without a passcode. With
// --host set to anything else, TECHPACK_PASSCODE must be set or the AI routes refuse.
import http from 'node:http';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { stat, realpath } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import config from './api/config.js';
import flat from './api/flat.js';
import task from './api/task.js';
import analyze from './api/analyze.js';
import measure from './api/measure.js';
import points from './api/points.js';
import { defaultDeps } from './api/_kie.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API = { config, flat, task, analyze, measure, points };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function plain(res, status, message, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(message);
}

function inside(root, target) {
  return target === root || target.startsWith(root + path.sep);
}

async function serveStatic(req, res, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return plain(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
  let pathname;
  try {
    pathname = decodeURIComponent(String(req.url).split('?')[0].split('#')[0]);
  } catch {
    return plain(res, 400, 'Bad request');
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return plain(res, 403, 'Forbidden');
  const target = path.resolve(root, '.' + path.posix.sep + pathname);
  if (!inside(root, target)) return plain(res, 403, 'Forbidden');
  if (pathname.split('/').some((part) => part.startsWith('.') && part !== '.')) return plain(res, 404, 'Not found');
  let file = target;
  try {
    let info = await stat(file);
    if (info.isDirectory()) {
      file = path.join(file, 'index.html');
      info = await stat(file);
    }
    if (!info.isFile()) return plain(res, 404, 'Not found');
    // A link inside public/ must not lead out of it.
    if (!inside(await realpath(root), await realpath(file))) return plain(res, 403, 'Forbidden');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    const stream = createReadStream(file);
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  } catch {
    return plain(res, 404, 'Not found');
  }
}

// True for a host that only this computer can reach.
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const h = host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');
  return h === '127.0.0.1' || h === '::1' || h === 'localhost';
}

// The deps for one api call. TECHPACK_LOCAL is decided here and nowhere else: "1" when
// the address this server is actually listening on is loopback, absent otherwise,
// whatever the environment handed in says.
function apiDeps(server, deps) {
  const base = deps || defaultDeps();
  const env = { ...base.env };
  const bound = server.address();
  if (bound && typeof bound === 'object' && isLoopbackHost(bound.address)) env.TECHPACK_LOCAL = '1';
  else delete env.TECHPACK_LOCAL;
  return { ...base, env };
}

// publicDir: folder to serve (default ./public). deps: {fetch, env} for the api
// functions; left out, they use the real fetch and the process environment.
export function createServer({ publicDir, deps } = {}) {
  const root = path.resolve(publicDir || path.join(HERE, 'public'));
  const server = http.createServer((req, res) => {
    const pathname = String(req.url || '/').split('?')[0];
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const name = pathname.slice(5);
      const handler = Object.hasOwn(API, name) ? API[name] : null;
      if (!handler) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ error: 'Not found.' }));
      }
      return handler(req, res, apiDeps(server, deps));
    }
    serveStatic(req, res, root).catch(() => {
      if (!res.headersSent) plain(res, 500, 'Server error');
      else res.destroy();
    });
  });
  return server;
}

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(arg('port', 4173));
  const host = arg('host', '127.0.0.1');
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('Port must be a number between 0 and 65535.');
    process.exit(1);
  }
  const server = createServer();
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try --port with another number.` : `Could not start the server (${err.code || 'error'}).`);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const shown = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`ChoZen Tech Pack Studio: http://${shown}:${server.address().port}`);
    if (!isLoopbackHost(server.address().address) && process.env.KIE_API_KEY && !process.env.TECHPACK_PASSCODE) {
      console.log('Other computers can reach this server, so AI is off until a passcode is set (TECHPACK_PASSCODE).');
    }
  });
}
