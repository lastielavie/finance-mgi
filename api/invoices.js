// Rincian item beberapa faktur sekaligus.
//
// Dashboard mengirim satu permintaan per batch (maksimal 50 nomor) supaya
// penarikan ribuan faktur tidak menjadi ribuan invocation serverless.

import { getSession, ApiError } from '../lib/accurate.js';
import { INVOICE_BATCH_SIZE, INVOICE_CONCURRENCY, fetchInvoiceDetail } from '../lib/invoice.js';
import { mapWithConcurrency } from '../lib/fanout.js';
import { readCachedItems } from '../lib/cache.js';
import { requireSession } from '../lib/auth.js';
import { handleSettle } from '../lib/settle.js';
import { handleJournalImport } from '../lib/journal-import.js';
import { handleVendors } from '../lib/vendors.js';
import { handleBagiHasilAccurate } from '../lib/bagi-hasil-accurate.js';

function describeError(error) {
  return {
    code: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
    message: error instanceof ApiError ? error.message : 'Terjadi kesalahan saat menarik rincian.',
    detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
  };
}

async function readBody(req) {
  if (req.body !== undefined) {
    if (Buffer.isBuffer(req.body)) {
      try {
        return JSON.parse(req.body.toString('utf8'));
      } catch {
        return null;
      }
    }
    if (req.body && typeof req.body === 'object') return req.body;
    if (typeof req.body === 'string') {
      try {
        return JSON.parse(req.body);
      } catch {
        return null;
      }
    }
    return req.body;
  }

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan POST.' });
    return;
  }

  const body = await readBody(req);
  if (!body) {
    res.status(400).json({ error: 'BODY_INVALID', detail: 'Body harus JSON yang valid.' });
    return;
  }

  // Pelunasan faktur memakai endpoint yang sama supaya jumlah Serverless
  // Function tetap di bawah batas paket Hobby.
  const action = String(body.action ?? '').toLowerCase();
  if (action === 'preview' || action === 'confirm') {
    await handleSettle(res, body);
    return;
  }
  if (action === 'journal-preview' || action === 'journal-confirm') {
    await handleJournalImport(res, body);
    return;
  }
  if (action === 'vendor-list' || action === 'vendor-rename' || action === 'vendor-create') {
    await handleVendors(res, body);
    return;
  }

  // Bagi Hasil menarik rincian faktur penjualan langsung dari Accurate.
  // Daftar nomor dan rincian dipisah supaya satu invocation tetap di bawah
  // batas waktu; browser memecah rincian menjadi batch kecil.
  if (action === 'bagi-hasil-list' || action === 'bagi-hasil-rows') {
    const bagiBranch = String(body.branch ?? '').trim();
    if (!bagiBranch) {
      res.status(400).json({ error: 'PARAMETER_MISSING', detail: 'Body wajib memuat branch.' });
      return;
    }

    let session;
    try {
      session = await getSession(bagiBranch);
    } catch (error) {
      const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
      const { code, detail } = describeError(error);
      res.status(status).json({ error: code, detail });
      return;
    }

    try {
      await handleBagiHasilAccurate(res, body, session);
    } catch (error) {
      const { code, detail } = describeError(error);
      res.status(502).json({ error: code, detail });
    }
    return;
  }

  const branch = String(body.branch ?? '').trim();
  const numbers = Array.isArray(body.numbers)
    ? [...new Set(body.numbers.map((number) => String(number).trim()).filter(Boolean))]
    : [];

  if (!branch || !numbers.length) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Body wajib memuat branch dan numbers (array, minimal satu nomor faktur).'
    });
    return;
  }

  if (numbers.length > INVOICE_BATCH_SIZE) {
    res.status(400).json({
      error: 'BATCH_TOO_LARGE',
      detail: `Maksimal ${INVOICE_BATCH_SIZE} nomor faktur per permintaan.`
    });
    return;
  }

  // Rincian item: yang sudah ada di cache dipakai langsung, sisanya ditarik
  // live supaya faktur baru yang belum tersinkron tetap lengkap.
  const liveOnly = String(body.source ?? '').toLowerCase() === 'live';
  let cached = new Map();

  if (!liveOnly) {
    try {
      cached = await readCachedItems(branch, numbers);
    } catch {
      cached = new Map();
    }
  }

  const missing = numbers.filter((number) => !cached.has(number));
  const live = new Map();

  if (missing.length) {
    let session;
    try {
      session = await getSession(branch);
    } catch (error) {
      const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
      const { code, detail } = describeError(error);
      res.status(status).json({ error: code, detail });
      return;
    }

    const results = await mapWithConcurrency(missing, INVOICE_CONCURRENCY, async (number) => {
      try {
        return { number, ...(await fetchInvoiceDetail(session, number)) };
      } catch (error) {
        return { number, error: describeError(error) };
      }
    });

    for (const result of results) live.set(result.number, result);
  }

  const merged = numbers.map((number) => {
    const cachedEntry = cached.get(number);
    if (cachedEntry) return { number, ...cachedEntry };
    return live.get(number) ?? { number, error: { message: 'Rincian tidak ditemukan.' } };
  });

  res.status(200).json({ branch, results: merged });
}
