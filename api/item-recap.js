// Rekap penjualan per barang untuk Faktur penjualan.
//
// Rincian barang tidak ada di laporan header Accurate, jadi rekap ini dibaca
// dari cache Postgres (tabel invoice_items). Tidak ada tarikan live: rentang di
// luar cache ditolak dengan pesan jelas supaya angka tidak tampil setengah.

import { listBranches } from '../lib/accurate.js';
import { hasDatabase } from '../lib/db.js';
import { CACHE_MIN_DATE } from '../lib/cache.js';
import { parseKeywords, readItemRecap } from '../lib/recap.js';
import { requireSession } from '../lib/auth.js';

// Rentang dikirim browser sebagai YYYY-MM-DD.
function parseIsoDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return text;
}

function selectBranches(param) {
  const known = listBranches();
  const wanted = String(param ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (!wanted.length) return { branches: known, unknown: [] };

  const byId = new Map(known.map((branch) => [branch.id, branch]));
  const branches = [];
  const unknown = [];

  for (const id of wanted) {
    const branch = byId.get(id);
    if (branch) {
      if (!branches.some((entry) => entry.id === id)) branches.push(branch);
    } else {
      unknown.push(id);
    }
  }

  return { branches, unknown };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  if (!hasDatabase()) {
    res.status(503).json({
      error: 'CACHE_REQUIRED',
      detail: `Rekap barang membaca cache Postgres. DATABASE_URL belum diisi, jadi rekap hanya tersedia untuk tanggal ${CACHE_MIN_DATE} ke atas setelah cache tersinkron.`
    });
    return;
  }

  const from = parseIsoDate(req.query.from);
  const to = parseIsoDate(req.query.to);
  const keywords = parseKeywords(req.query.q);

  if (!from || !to) {
    res.status(400).json({ error: 'DATE_INVALID', detail: 'Parameter from dan to wajib diisi dengan format YYYY-MM-DD.' });
    return;
  }

  if (from > to) {
    res.status(400).json({ error: 'DATE_RANGE_INVALID', detail: 'Tanggal awal tidak boleh melewati tanggal akhir.' });
    return;
  }

  if (!keywords.length) {
    res.status(400).json({ error: 'KEYWORD_MISSING', detail: 'Parameter q wajib memuat minimal satu kata kunci barang.' });
    return;
  }

  const { branches, unknown } = selectBranches(req.query.branches);
  if (!branches.length) {
    res.status(400).json({
      error: 'BRANCH_UNKNOWN',
      detail: `Cabang tidak dikenal: ${unknown.join(', ')}. Isi daftar cabang sesuai ACCURATE_BRANCHES.`
    });
    return;
  }

  try {
    const recap = await readItemRecap({
      branches,
      from,
      to,
      keywords,
      sync: String(req.query.sync ?? '1') !== '0'
    });
    res.status(200).json({ from, to, keywords, ...recap, unknownBranches: unknown });
  } catch (error) {
    res.status(500).json({
      error: 'RECAP_FAILED',
      detail: String(error?.message ?? error)
    });
  }
}
