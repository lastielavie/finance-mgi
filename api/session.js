// Status login untuk halaman: apakah gerbang aktif dan apakah sesi ini sah.
// Tidak memuat data apa pun, jadi boleh dipanggil tanpa sesi.
//
// POST dipakai tombol Keluar: menghapus cookie sesi. Digabung di sini supaya
// jumlah Serverless Function di paket Hobby tidak melewati batas 12.
// Endpoint tarif khusus Bagi Hasil (/api/bagi-hasil-tarif, di-rewrite ke
// sini di vercel.json) dan nomor WhatsApp Store Leader
// (/api/store-leader-wa) juga digabung dengan alasan yang sama.

import { readSession, clearedCookie, requireSession } from '../lib/auth.js';
import { hasDatabase } from '../lib/db.js';
import { readTarifKhusus, validateTarifKhusus, writeTarifKhusus } from '../lib/bagi-hasil-tarif.js';
import { readRekening, validateRekeningRows, writeRekening } from '../lib/bagi-hasil-rekening-store.js';
import {
  readStoreLeaderWa,
  validateStoreLeaderRows,
  writeStoreLeaderWa
} from '../lib/store-leader-wa.js';

function parseJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function handleBagiHasilTarif(req, res) {
  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET atau POST.' });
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
      res.status(500).json({ error: 'TARIF_READ_FAILED', detail: error.message });
    }
    return;
  }

  const body = typeof req.body === 'string' ? parseJson(req.body) : req.body ?? {};
  if (body === null) {
    res.status(400).json({ error: 'BODY_INVALID', detail: 'Body harus JSON.' });
    return;
  }
  if (!Array.isArray(body.rows)) {
    res.status(400).json({ error: 'ROWS_REQUIRED', detail: 'Kirim { rows: [...] } tarif khusus.' });
    return;
  }
  const { problems } = validateTarifKhusus(body.rows);
  if (problems.length) {
    res.status(400).json({ error: 'TARIF_INVALID', detail: problems.join(' ') });
    return;
  }
  if (!hasDatabase()) {
    res.status(503).json({ error: 'DATABASE_UNAVAILABLE', detail: 'DATABASE_URL belum diisi, tarif khusus tidak bisa disimpan ke server.' });
    return;
  }
  try {
    const saved = await writeTarifKhusus(body.rows, { updatedBy: 'admin' });
    res.status(200).json({ available: true, rows: saved.rows, updatedAt: saved.updatedAt });
  } catch (error) {
    if (Array.isArray(error.problems)) {
      res.status(400).json({ error: 'TARIF_INVALID', detail: error.problems.join(' ') });
      return;
    }
    res.status(500).json({ error: 'TARIF_SAVE_FAILED', detail: error.message });
  }
}

async function handleBagiHasilRekening(req, res) {
  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET atau POST.' });
    return;
  }

  if (req.method === 'GET') {
    if (!hasDatabase()) {
      res.status(200).json({ available: false, rows: null, updatedAt: null });
      return;
    }
    try {
      const data = await readRekening();
      if (!data) {
        res.status(200).json({ available: false, rows: null, updatedAt: null });
        return;
      }
      res.status(200).json({ available: true, rows: data.rows, updatedAt: data.updatedAt });
    } catch (error) {
      res.status(500).json({ error: 'REKENING_READ_FAILED', detail: error.message });
    }
    return;
  }

  const body = typeof req.body === 'string' ? parseJson(req.body) : req.body ?? {};
  if (body === null) {
    res.status(400).json({ error: 'BODY_INVALID', detail: 'Body harus JSON.' });
    return;
  }
  if (!Array.isArray(body.rows)) {
    res.status(400).json({ error: 'ROWS_REQUIRED', detail: 'Kirim { rows: [...] } data rekening.' });
    return;
  }

  const { problems } = validateRekeningRows(body.rows);
  if (problems.length) {
    res.status(400).json({ error: 'REKENING_INVALID', detail: problems.join(' ') });
    return;
  }
  if (!hasDatabase()) {
    res.status(503).json({ error: 'DATABASE_UNAVAILABLE', detail: 'DATABASE_URL belum diisi, data rekening tidak bisa disimpan ke server.' });
    return;
  }
  try {
    const saved = await writeRekening(body.rows, { updatedBy: 'admin' });
    res.status(200).json({ available: true, rows: saved.rows, updatedAt: saved.updatedAt });
  } catch (error) {
    if (Array.isArray(error.problems)) {
      res.status(400).json({ error: 'REKENING_INVALID', detail: error.problems.join(' ') });
      return;
    }
    res.status(500).json({ error: 'REKENING_SAVE_FAILED', detail: error.message });
  }
}

async function handleStoreLeaderWa(req, res) {
  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET atau POST.' });
    return;
  }

  if (req.method === 'GET') {
    if (!hasDatabase()) {
      res.status(200).json({ available: false, rows: null, updatedAt: null });
      return;
    }
    try {
      const data = await readStoreLeaderWa();
      if (!data) {
        res.status(200).json({ available: false, rows: null, updatedAt: null });
        return;
      }
      res.status(200).json({ available: true, rows: data.rows, updatedAt: data.updatedAt });
    } catch (error) {
      res.status(500).json({ error: 'STORE_LEADER_READ_FAILED', detail: error.message });
    }
    return;
  }

  const body = typeof req.body === 'string' ? parseJson(req.body) : req.body ?? {};
  if (body === null) {
    res.status(400).json({ error: 'BODY_INVALID', detail: 'Body harus JSON.' });
    return;
  }
  if (!Array.isArray(body.rows)) {
    res.status(400).json({ error: 'ROWS_REQUIRED', detail: 'Kirim { rows: [...] } nomor Store Leader.' });
    return;
  }

  const { problems } = validateStoreLeaderRows(body.rows);
  if (problems.length) {
    res.status(400).json({ error: 'STORE_LEADER_INVALID', detail: problems.join(' ') });
    return;
  }
  if (!hasDatabase()) {
    res.status(503).json({
      error: 'DATABASE_UNAVAILABLE',
      detail: 'DATABASE_URL belum diisi, nomor Store Leader tidak bisa disimpan ke server.'
    });
    return;
  }

  try {
    const saved = await writeStoreLeaderWa(body.rows, { updatedBy: 'admin' });
    res.status(200).json({ available: true, rows: saved.rows, updatedAt: saved.updatedAt });
  } catch (error) {
    if (Array.isArray(error.problems)) {
      res.status(400).json({ error: 'STORE_LEADER_INVALID', detail: error.problems.join(' ') });
      return;
    }
    res.status(500).json({ error: 'STORE_LEADER_SAVE_FAILED', detail: error.message });
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (String(req.url ?? '').split('?')[0].endsWith('/bagi-hasil-tarif')) {
    await handleBagiHasilTarif(req, res);
    return;
  }

  if (String(req.url ?? '').split('?')[0].endsWith('/bagi-hasil-rekening')) {
    await handleBagiHasilRekening(req, res);
    return;
  }

  if (String(req.url ?? '').split('?')[0].endsWith('/store-leader-wa')) {
    await handleStoreLeaderWa(req, res);
    return;
  }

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
