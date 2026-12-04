// Gerbang login untuk seluruh aplikasi. Berjalan sebelum file statis dan /api
// disentuh, jadi tanpa cookie sesi yang sah halaman dialihkan ke /login.html
// dan permintaan API dijawab 401.
//
// Dua peran: user utama (AUTH_PASSWORD) membuka semua laporan; user kedua
// (AUTH_PASSWORD_GROSS_PROFIT) hanya boleh membuka laporan yang diizinkan.
//
// Aset (css/js) sengaja tidak ikut dijaga supaya halaman login bisa tampil dan
// tidak menambah beban pada setiap permintaan gambar/gaya.

import { next } from '@vercel/functions';
import { isAuthEnabled, readSession, roleCanAccessPath, roleLandingPath } from './lib/auth.js';

export const config = {
  matcher: ['/', '/index.html', '/login.html', '/calculator.html', '/api/:path*']
};

const json = (body, status) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });

export default async function middleware(request) {
  const url = new URL(request.url);
  const path = url.pathname;

  // Tanpa AUTH_PASSWORD aplikasi tetap seperti sebelumnya; login baru aktif
  // setelah environment diisi dan di-deploy ulang.
  if (!isAuthEnabled()) return next();

  // Endpoint yang memang harus bisa dipanggil tanpa sesi: login, status sesi,
  // logout (POST /api/session), dan /api/sync yang punya rahasia sendiri
  // (SYNC_SECRET/CRON_SECRET). /api/logout lama tetap dibuka untuk rewrite.
  if (path === '/api/login' || path === '/api/logout' || path === '/api/session' || path === '/api/sync') {
    return next();
  }

  const session = await readSession(request.headers.get('cookie') ?? '');

  if (path === '/login.html') {
    return session.authenticated ? Response.redirect(new URL('/', url), 302) : next();
  }

  if (!session.authenticated) {
    if (path.startsWith('/api/')) {
      return json({ error: 'UNAUTHORIZED', detail: 'Sesi tidak aktif. Masuk lewat halaman login.' }, 401);
    }

    const login = new URL('/login.html', url);
    const target = `${path}${url.search}${url.hash}`;
    if (target && target !== '/') login.searchParams.set('next', target);
    return Response.redirect(login.toString(), 302);
  }

  if (!roleCanAccessPath(session.role, path, url.searchParams)) {
    if (path.startsWith('/api/')) {
      return json(
        { error: 'FORBIDDEN', detail: 'Akun ini tidak memiliki izin untuk membuka fitur tersebut.' },
        403
      );
    }

    return Response.redirect(new URL(roleLandingPath(session.role), url), 302);
  }

  return next();
}
