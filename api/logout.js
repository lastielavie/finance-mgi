// Menghapus cookie sesi. Aman dipanggil walau sesi sudah kedaluwarsa.

import { clearedCookie } from '../lib/auth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan POST.' });
    return;
  }

  const secure = String(req.headers?.['x-forwarded-proto'] ?? '').includes('https');
  res.setHeader('Set-Cookie', clearedCookie(secure));
  res.status(200).json({ ok: true });
}
