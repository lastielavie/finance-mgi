// Sinkronisasi tarif khusus per teknisi (Bagi Hasil) ke Neon.
//
//   GET  /api/bagi-hasil-tarif
//        -> { available, rows, updatedAt }  (rows null bila DB tidak ada)
//   POST /api/bagi-hasil-tarif  { rows: [{ "Nama Teknisi": "...", Interface: 20, ... }] }
//        -> tulis ulang seluruh daftar, kembalikan yang tersimpan
//
// Khusus admin: daftar tarif khusus adalah kebijakan penggajian.

import { requireSession } from '../lib/auth.js';
import { hasDatabase } from '../lib/db.js';
import { readTarifKhusus, validateTarifKhusus, writeTarifKhusus } from '../lib/bagi-hasil-tarif.js';

function fail(res, status, error, detail) {
  res.status(status).json({ error, detail });
}

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET' && req.method !== 'POST') {
    fail(res, 405, 'METHOD_NOT_ALLOWED', 'Gunakan GET atau POST.');
    return;
  }

  if (req.method === 'GET') {
    if (!hasDatabase()) {
      res.status(200).json({ available: false, rows: null, updatedAt: null });
      return;
    }
    try {
      const data = await readTarifKhusus();
      if (!data) {
        res.status(200).json({ available: false, rows: null, updatedAt: null });
        return;
      }
      res.status(200).json({ available: true, rows: data.rows, updatedAt: data.updatedAt });
    } catch (error) {
      fail(res, 500, 'TARIF_READ_FAILED', error.message);
    }
    return;
  }

  const body = typeof req.body === 'string' ? parseJson(req.body) : req.body ?? {};
  if (body === null) {
    fail(res, 400, 'BODY_INVALID', 'Body harus JSON.');
    return;
  }
  if (!Array.isArray(body.rows)) {
    fail(res, 400, 'ROWS_REQUIRED', 'Kirim { rows: [...] } tarif khusus.');
    return;
  }
  const { problems } = validateTarifKhusus(body.rows);
  if (problems.length) {
    fail(res, 400, 'TARIF_INVALID', problems.join(' '));
    return;
  }
  if (!hasDatabase()) {
    fail(res, 503, 'DATABASE_UNAVAILABLE', 'DATABASE_URL belum diisi, tarif khusus tidak bisa disimpan ke server.');
    return;
  }
  try {
    const saved = await writeTarifKhusus(body.rows, { updatedBy: 'admin' });
    res.status(200).json({ available: true, rows: saved.rows, updatedAt: saved.updatedAt });
  } catch (error) {
    if (Array.isArray(error.problems)) {
      fail(res, 400, 'TARIF_INVALID', error.problems.join(' '));
      return;
    }
    fail(res, 500, 'TARIF_SAVE_FAILED', error.message);
  }
}
