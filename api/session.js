// Status login untuk halaman: apakah gerbang aktif dan apakah sesi ini sah.
// Tidak memuat data apa pun, jadi boleh dipanggil tanpa sesi.

import { isAuthEnabled, isAuthenticated } from '../lib/auth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  res.status(200).json({
    enabled: isAuthEnabled(),
    authenticated: await isAuthenticated(req.headers?.cookie ?? '')
  });
}
