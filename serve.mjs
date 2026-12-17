// Server untuk pengembangan lokal. Menangani berkas statis dan fungsi /api
// (branches, report, invoice, invoices, item-recap, daily, sync, autosync).
// Jalankan: node serve.mjs   lalu buka http://localhost:5173
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const root = process.cwd();
const port = Number(process.env.PORT ?? 5173);

// Muat .env.local jika ada dan variabel belum di-set
if (existsSync(join(root, '.env.local'))) {
  const envContent = readFileSync(join(root, '.env.local'), 'utf8');
  for (const line of envContent.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

let apiHandlers = null;
async function getApiHandlers() {
  if (!apiHandlers) {
    try {
      const branches = (await import('./api/branches.js')).default;
      const report = (await import('./api/report.js')).default;
      const invoice = (await import('./api/invoice.js')).default;
      const invoices = (await import('./api/invoices.js')).default;
      const itemRecap = (await import('./api/item-recap.js')).default;
      const daily = (await import('./api/daily.js')).default;
      const sync = (await import('./api/sync.js')).default;
      const autosync = (await import('./api/autosync.js')).default;
      const coa = (await import('./api/coa.js')).default;
      const login = (await import('./api/login.js')).default;
      const session = (await import('./api/session.js')).default;
      apiHandlers = {
        '/api/branches': branches,
        '/api/report': report,
        '/api/invoice': invoice,
        '/api/invoices': invoices,
        '/api/item-recap': itemRecap,
        '/api/daily': daily,
        '/api/sync': sync,
        '/api/autosync': autosync,
        '/api/coa': coa,
        '/api/login': login,
        '/api/logout': session,
        '/api/session': session,
        // Rewrite vercel.json: tarif khusus Bagi Hasil dan nomor Store Leader
        // WhatsApp memakai handler sesi.
        '/api/bagi-hasil-tarif': session,
        '/api/bagi-hasil-rekening': session,
        '/api/store-leader-wa': session
      };
    } catch (err) {
      console.warn('Handler API belum aktif:', err.message);
      apiHandlers = {};
    }
  }
  return apiHandlers;
}

// Sama seperti middleware.js di Vercel: kalau AUTH_PASSWORD diisi, halaman dan
// API harus punya cookie sesi. Tanpa AUTH_PASSWORD, server lokal terbuka.
// User kedua hanya boleh membuka halaman dan API yang diizinkan.
const PUBLIC_PATHS = new Set(['/login.html', '/api/login', '/api/logout', '/api/session', '/api/sync']);
const PUBLIC_PREFIXES = ['/css/', '/js/'];

function isPublicPath(pathname) {
  return PUBLIC_PATHS.has(pathname) || PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml'
};

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);

  const { isAuthEnabled, readSession, roleCanAccessPath, roleLandingPath } = await import('./lib/auth.js');
  const authEnabled = isAuthEnabled();
  const session = authEnabled
    ? await readSession(req.headers.cookie ?? '')
    : { authenticated: true, role: 'admin' };

  if (authEnabled && !isPublicPath(url.pathname) && !session.authenticated) {
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'UNAUTHORIZED', detail: 'Sesi tidak aktif. Masuk lewat halaman login.' }));
      return;
    }

    const next = `${url.pathname}${url.search}${url.hash}`;
    const target = next && next !== '/' ? `/login.html?next=${encodeURIComponent(next)}` : '/login.html';
    res.writeHead(302, { Location: target });
    res.end();
    return;
  }

  if (authEnabled && url.pathname === '/login.html' && session.authenticated) {
    res.writeHead(302, { Location: '/' });
    res.end();
    return;
  }

  if (authEnabled && session.authenticated && !roleCanAccessPath(session.role, url.pathname, url.searchParams)) {
    if (url.pathname.startsWith('/api/')) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'FORBIDDEN', detail: 'Akun ini tidak memiliki izin untuk membuka fitur tersebut.' }));
      return;
    }

    res.writeHead(302, { Location: roleLandingPath(session.role) });
    res.end();
    return;
  }

  const handlers = await getApiHandlers();
  const handler = handlers[url.pathname];
  if (handler) {
    const query = Object.fromEntries(url.searchParams);

    let body;
    if (req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      try {
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      } catch {
        body = null;
      }
    }

    const fakeRes = {
      statusCode: 200,
      setHeader(key, value) { res.setHeader(key, value); },
      status(code) { this.statusCode = code; return this; },
      json(body) {
        res.statusCode = this.statusCode;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify(body));
      }
    };
    try {
      await handler({ method: req.method, url: req.url, query, headers: req.headers, body }, fakeRes);
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({ error: 'INTERNAL_ERROR', detail: err.message }));
    }
    return;
  }

  const relative = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  const file = join(root, relative === '' ? 'index.html' : relative);

  if (!file.startsWith(root)) {
    res.writeHead(403).end('Forbidden');
    return;
  }

  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      // Server pengembangan: jangan biarkan browser memakai JS/CSS lama.
      'Cache-Control': 'no-cache'
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Tidak ditemukan');
  }
}).listen(port, () => {
  console.log(`Finance MGI berjalan di http://localhost:${port}`);
});
