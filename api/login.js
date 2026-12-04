// Login satu kolom password. Password user utama ada di AUTH_PASSWORD, user
// kedua di AUTH_PASSWORD_GROSS_PROFIT, dan user ketiga di AUTH_PASSWORD_KAS_BANK.
// Endpoint ini menentukan peran dari password yang cocok, lalu memasang cookie
// sesi bertanda tangan. Tidak ada sesi yang disimpan di server.

import { createSessionToken, isAuthEnabled, sessionCookie, verifyRole } from '../lib/auth.js';

const MAX_ATTEMPTS = 10;
const WINDOW_MS = 10 * 60 * 1000;
const attempts = new Map();

function clientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] ?? '');
  return forwarded.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}

// Penghitung sederhana per instance: cukup untuk menahan tebak-tebakan password.
function tooManyAttempts(ip) {
  const entry = attempts.get(ip);
  if (!entry) return false;
  if (entry.resetAt <= Date.now()) {
    attempts.delete(ip);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function recordFailure(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return;
  }
  entry.count += 1;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan POST.' });
    return;
  }

  if (!isAuthEnabled()) {
    res.status(503).json({
      error: 'AUTH_DISABLED',
      detail: 'Login belum diaktifkan. Isi AUTH_PASSWORD di environment lalu deploy ulang.'
    });
    return;
  }

  const ip = clientIp(req);

  if (tooManyAttempts(ip)) {
    res.status(429).json({
      error: 'TERLALU_BANYAK_PERCOBAAN',
      detail: 'Terlalu banyak percobaan masuk. Coba lagi dalam 10 menit.'
    });
    return;
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const password = String(body.password ?? '');
  const role = await verifyRole(password);

  if (!role) {
    recordFailure(ip);
    res.status(401).json({ error: 'PASSWORD_SALAH', detail: 'Password tidak cocok.' });
    return;
  }

  attempts.delete(ip);

  const secure = String(req.headers?.['x-forwarded-proto'] ?? '').includes('https');
  res.setHeader('Set-Cookie', sessionCookie(await createSessionToken(role), secure));
  res.status(200).json({ ok: true, role });
}
