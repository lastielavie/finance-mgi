// Status login untuk halaman: apakah gerbang aktif dan apakah sesi ini sah.
// Tidak memuat data apa pun, jadi boleh dipanggil tanpa sesi.
//
// POST dipakai tombol Keluar: menghapus cookie sesi. Digabung di sini supaya
// jumlah Serverless Function di paket Hobby tidak melewati batas 12.

import { isAuthEnabled, isAuthenticated, clearedCookie } from '../lib/auth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'POST') {
    const secure = String(req.headers?.['x-forwarded-proto'] ?? '').includes('https');
    res.setHeader('Set-Cookie', clearedCookie(secure));
    res.status(200).json({ ok: true });
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET atau POST.' });
    return;
  }

  res.status(200).json({
    enabled: isAuthEnabled(),
    authenticated: await isAuthenticated(req.headers?.cookie ?? '')
  });
}
