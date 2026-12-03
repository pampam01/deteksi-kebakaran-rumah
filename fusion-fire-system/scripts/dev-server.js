import { loadLocalEnv } from './load-env.js';
loadLocalEnv();

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import accountsHandler from '../api/accounts.js';
import passwordHandler from '../api/password.js';
import cleanupHandler from '../api/cleanup.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const publicDir = path.join(rootDir, 'public');
const port = Number(process.env.PORT || 5173);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const CSP_HEADER =
  "default-src 'self'; script-src 'self' https://*.firebasedatabase.app https://*.firebaseio.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://*.firebaseio.com wss://*.firebaseio.com https://*.firebasedatabase.app wss://*.firebasedatabase.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com http://127.0.0.1:* ws://127.0.0.1:* http://localhost:* ws://localhost:*; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'";

function setSecurityHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP_HEADER);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

const server = http.createServer(async (req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  const pathname = parsedUrl.pathname;

  req.query = Object.fromEntries(parsedUrl.searchParams.entries());

  if (pathname === '/api/accounts') return accountsHandler(req, res);
  if (pathname === '/api/password') return passwordHandler(req, res);
  if (pathname === '/api/cleanup') return cleanupHandler(req, res);

  let targetPath = pathname === '/' ? '/index.html' : pathname;
  if (!path.extname(targetPath) && fs.existsSync(path.join(publicDir, `${targetPath}.html`))) {
    targetPath = `${targetPath}.html`;
  }

  const resolved = path.resolve(publicDir, `.${targetPath}`);
  if (!resolved.startsWith(publicDir) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    setSecurityHeaders(res);
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.end('404 Not Found');
    return;
  }

  const ext = path.extname(resolved).toLowerCase();
  setSecurityHeaders(res);
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  fs.createReadStream(resolved).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[FUSION DEV SERVER] http://127.0.0.1:${port}`);
});
