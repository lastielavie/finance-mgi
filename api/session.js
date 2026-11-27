// Status login untuk halaman: apakah gerbang aktif dan apakah sesi ini sah.
// Tidak memuat data apa pun, jadi boleh dipanggil tanpa sesi.
//
// POST dipakai tombol Keluar: menghapus cookie sesi. Digabung di sini supaya
// jumlah Serverless Function di paket Hobby tidak melewati batas 12.

import { readSession, clearedCookie } from '../lib/auth.js';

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

  const session = await readSession(req.headers?.cookie ?? '');
  res.status(200).json({
    enabled: session.enabled,
    authenticated: session.authenticated,
    // Peran dipakai halaman untuk menyembunyikan laporan yang tidak boleh
    // dibuka; server tetap memeriksa ulang di middleware dan tiap endpoint.
    role: session.role
  });
}
