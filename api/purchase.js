// Rincian faktur pembelian satu cabang untuk rentang tanggal.
//
// Browser memanggil endpoint ini sekali per cabang, lalu menggabungkan hasilnya.
// Pemecahan per cabang menjaga durasi tiap fungsi Vercel tetap di bawah batas
// dan membuat satu cabang bermasalah tidak menggagalkan cabang lain.

import { getSession, listBranches, ApiError } from '../lib/accurate.js';
import { fetchPurchaseInvoiceRows } from '../lib/purchase.js';
import { requireSession } from '../lib/auth.js';

const MAX_RANGE_DAYS = 92;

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

const daysBetween = (from, to) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;

function describeError(error) {
  return {
    code: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
    message: error instanceof ApiError ? error.message : 'Gagal menarik faktur pembelian.',
    detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
  };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const from = parseIsoDate(req.query.from);
  const to = parseIsoDate(req.query.to);

  if (!from || !to) {
    res.status(400).json({
      error: 'DATE_INVALID',
      detail: 'Parameter from dan to harus tanggal YYYY-MM-DD yang valid.'
    });
    return;
  }

  if (from > to) {
    res.status(400).json({ error: 'DATE_ORDER', detail: 'Tanggal awal tidak boleh melewati tanggal akhir.' });
    return;
  }

  if (daysBetween(from, to) > MAX_RANGE_DAYS) {
    res.status(400).json({
      error: 'DATE_RANGE_TOO_LARGE',
      detail: `Maksimal ${MAX_RANGE_DAYS} hari per permintaan.`
    });
    return;
  }

  const requested = String(req.query.branch ?? '').trim();
  if (!requested) {
    res.status(400).json({ error: 'BRANCH_REQUIRED', detail: 'Sertakan parameter branch.' });
    return;
  }

  const branch = listBranches().find((item) => item.id === requested);
  if (!branch) {
    res.status(404).json({
      error: 'BRANCH_NOT_FOUND',
      detail: `Cabang "${requested}" tidak ada di ACCURATE_BRANCHES.`
    });
    return;
  }

  if (!branch.configured) {
    res.status(409).json({
      error: 'BRANCH_NOT_CONFIGURED',
      detail: `Cabang "${branch.name}" belum punya kredensial lengkap di environment.`
    });
    return;
  }

  try {
    const session = await getSession(branch.id);
    const result = await fetchPurchaseInvoiceRows(session, { from, to });

    res.status(200).json({
      branch: { id: branch.id, name: branch.name },
      from,
      to,
      rows: result.rows,
      summary: {
        invoices: result.invoices.length,
        items: result.rows.length,
        problems: result.problems.length
      },
      problems: result.problems
    });
  } catch (error) {
    const info = describeError(error);
    const status = info.code === 'BRANCH_NOT_CONFIGURED' ? 409 : 502;
    res.status(status).json({ error: info.code, message: info.message, detail: info.detail });
  }
}
