import { getSession, listBranches, ApiError } from '../lib/accurate.js';
import { REPORT_SOURCES } from '../lib/mapping.js';
import { mapWithConcurrency } from '../lib/fanout.js';
import { readCachedReport } from '../lib/cache.js';
import {
  fetchPurchaseInvoiceRows,
  fetchPurchaseInvoiceRowsByIds,
  parseInvoiceIdsParam,
  MAX_RETRY_INVOICE_IDS
} from '../lib/purchase.js';
import { fetchGrossProfit, MAX_GROSS_PROFIT_DAYS } from '../lib/gross-profit.js';
import { fetchAccountBalance as fetchAccurateAccountBalance } from '../lib/account-balance.js';
import {
  resolveSalesReturn,
  hydrateReturns,
  hydrateCategories,
  fetchInvoiceRaw,
  toSalesReturnResult
} from '../lib/sales-return.js';
import { resolveTechnicianField, forgetTechnicianField } from '../lib/technician-field.js';
import {
  requireSession,
  sessionRole,
  ROLE_ADMIN,
  ROLE_GROSS_PROFIT,
  ROLE_KAS_BANK,
  REPORTS_FOR_GROSS_PROFIT_ROLE,
  REPORTS_FOR_KAS_BANK_ROLE
} from '../lib/auth.js';

// Setiap cabang memakai token sendiri, jadi parallel antar cabang aman.
const FANOUT_LIMIT = 6;
const MAX_PURCHASE_RANGE_DAYS = 92;
const MAX_SALES_RETURN_NUMBERS = 50;

function describeError(error) {
  return {
    code: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
    message: error instanceof ApiError ? error.message : 'Terjadi kesalahan saat menarik data.',
    detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
  };
}

async function pull(source, slug, filters, reportId, useCache) {
  if (useCache) {
    const cached = await readCachedReport(reportId, slug, filters);
    if (cached) return { rows: cached, cached: true };
  }

  const session = await getSession(slug);
  const rows = await source(session, filters);
  return { rows: Array.isArray(rows) ? rows : [], cached: false };
}

async function pullAllBranches(source, branches, filters, reportId, useCache) {
  const groups = await mapWithConcurrency(branches, FANOUT_LIMIT, async (branch) => {
    try {
      const { rows, cached } = await pull(source, branch.id, filters, reportId, useCache);
      return { id: branch.id, name: branch.name, rows, cached };
    } catch (error) {
      return { id: branch.id, name: branch.name, error: describeError(error) };
    }
  });

  const ok = groups.filter((group) => !group.error).length;
  return { groups, summary: { total: groups.length, ok, failed: groups.length - ok } };
}

// Header diagnostik: memastikan permintaan benar-benar dilayani cache.
function markCache(res, groups) {
  const cached = groups.filter((group) => group.cached).length;
  res.setHeader('X-Cache', !cached ? 'miss' : cached === groups.length ? 'hit' : `partial:${cached}/${groups.length}`);
}

// Rentang dikirim browser sebagai YYYY-MM-DD, lalu diubah ke dd/mm/yyyy
// oleh lib/mapping.js. Tanggal yang tidak ada di kalender ditolak di sini.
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

// Rincian faktur pembelian menumpang /api/report supaya jumlah Serverless
// Function tetap di bawah batas paket Hobby Vercel (12 fungsi).
async function handlePurchase(req, res) {
  const ids = parseInvoiceIdsParam(req.query.ids);

  if (ids === null) {
    res.status(400).json({
      error: 'INVOICE_IDS_INVALID',
      detail: 'Parameter ids harus daftar id faktur yang dipisah koma.'
    });
    return;
  }

  if (ids.length > MAX_RETRY_INVOICE_IDS) {
    res.status(400).json({
      error: 'INVOICE_IDS_TOO_MANY',
      detail: `Maksimal ${MAX_RETRY_INVOICE_IDS} faktur per permintaan muat ulang.`
    });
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

  const rangeDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
  if (rangeDays > MAX_PURCHASE_RANGE_DAYS) {
    res.status(400).json({
      error: 'DATE_RANGE_TOO_LARGE',
      detail: `Maksimal ${MAX_PURCHASE_RANGE_DAYS} hari per permintaan.`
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
    const result = ids.length
      ? await fetchPurchaseInvoiceRowsByIds(session, ids)
      : await fetchPurchaseInvoiceRows(session, { from, to });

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
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 409 : 502;
    const { code, message, detail } = describeError(error);
    res.status(status).json({ error: code, message, detail });
  }
}

// Gross Profit menarik satu laporan laba rugi per cabang. Cabang khusus Jurnal
// BSI tetap punya database Accurate, jadi ikut dicari di sini.
async function handleGrossProfit(req, res) {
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

  const rangeDays = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000) + 1;
  if (rangeDays > MAX_GROSS_PROFIT_DAYS) {
    res.status(400).json({
      error: 'DATE_RANGE_TOO_LARGE',
      detail: `Maksimal ${MAX_GROSS_PROFIT_DAYS} tanggal per permintaan.`
    });
    return;
  }

  const requested = String(req.query.branch ?? '').trim();
  if (!requested) {
    res.status(400).json({ error: 'BRANCH_REQUIRED', detail: 'Sertakan parameter branch.' });
    return;
  }

  const branch = listBranches({ includeJournalOnly: true }).find((item) => item.id === requested);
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
    const summary = await fetchGrossProfit(session, { from, to });

    res.status(200).json({
      branch: { id: branch.id, name: branch.name },
      from,
      to,
      ...summary
    });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 409 : 502;
    const { code, message, detail } = describeError(error);
    res.status(status).json({ error: code, message, detail });
  }
}

// Retur penjualan menumpang /api/report seperti faktur pembelian: menambah
// api/sales-return.js akan melewati batas 12 Serverless Function paket Hobby.
export function parseSalesReturnNumbers(req) {
  const raw = String(req.query.numbers ?? req.query.number ?? '');
  const parts = raw
    .split(/[\n\r,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

async function pullSalesReturn(session, branch, number, technicianField, debug) {
  let resolved = await resolveSalesReturn(session, number);
  resolved = await hydrateReturns(session, resolved);
  resolved = await hydrateCategories(session, resolved);

  // detail.do sudah menyisipkan faktur asli di `invoice`. Pakai itu dulu
  // supaya teknisi tetap terbaca walau pemanggilan faktur terpisah gagal.
  const invoiceNumber = resolved.invoiceNumber || number;
  const embedded = (resolved.returns ?? []).find((entry) => entry.doc?.invoice)?.doc.invoice ?? null;
  const invoice = embedded ?? (await fetchInvoiceRaw(session, invoiceNumber));
  const technician = await resolveTechnicianField(branch, invoice, technicianField);

  return toSalesReturnResult({
    branch,
    input: number,
    resolved,
    invoice,
    technicianField: technician.field,
    technicianSource: technician.source,
    debug
  });
}

async function handleSalesReturn(req, res) {
  const branch = String(req.query.branch ?? '').trim();
  const numbers = parseSalesReturnNumbers(req);
  const technicianField = String(req.query.technicianField ?? '').trim();
  const debug = String(req.query.debug ?? '').toLowerCase() === '1';
  const resetTechnician = String(req.query.resetTechnicianField ?? '').toLowerCase() === '1';

  if (!branch || !numbers.length) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Parameter branch dan number/numbers wajib diisi.'
    });
    return;
  }

  if (numbers.length > MAX_SALES_RETURN_NUMBERS) {
    res.status(400).json({
      error: 'BATCH_TOO_LARGE',
      detail: `Maksimal ${MAX_SALES_RETURN_NUMBERS} nomor per permintaan.`
    });
    return;
  }

  try {
    const session = await getSession(branch);
    if (resetTechnician) await forgetTechnicianField(branch);
    const results = [];

    // Berurutan: throttle di lib/accurate sudah mengatur jarak antar request,
    // dan cache kategori dipakai ulang untuk seluruh nomor dalam satu batch.
    for (const number of numbers) {
      try {
        results.push({ input: number, ...(await pullSalesReturn(session, branch, number, technicianField, debug)) });
      } catch (error) {
        results.push({ input: number, error: describeError(error) });
      }
    }

    if (numbers.length === 1) {
      const only = results[0];
      if (only.error) {
        const status =
          only.error.code === 'SALES_RETURN_NOT_FOUND'
            ? 404
            : only.error.code === 'BRANCH_NOT_CONFIGURED'
              ? 503
              : 502;
        res.status(status).json({
          error: only.error.code,
          detail: only.error.message,
          note: only.error.detail
        });
        return;
      }
      res.status(200).json(only);
      return;
    }

    const ok = results.filter((entry) => !entry.error).length;
    res.status(200).json({
      branch,
      results,
      summary: { total: results.length, ok, failed: results.length - ok }
    });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    const { code, detail } = describeError(error);
    res.status(status).json({ error: code, detail });
  }
}

// Saldo akhir akun BSI per tanggal menumpang /api/report supaya jumlah
// Serverless Function tidak melewati batas paket Hobby Vercel (12 fungsi).
// Endpoint ini tidak memakai cache laporan: tombol refresh harus selalu
// menarik angka terbaru dari Accurate.
async function handleAccountBalance(req, res) {
  const branchId = String(req.query.branch ?? '').trim();
  const code = String(req.query.code ?? '').trim();
  const rawDate = String(req.query.date ?? req.query.to ?? '').trim();
  const date = parseIsoDate(rawDate);

  if (!branchId || !code || !rawDate) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Parameter branch, code, dan date (YYYY-MM-DD) wajib diisi.'
    });
    return;
  }

  if (date === null) {
    res.status(400).json({
      error: 'DATE_INVALID',
      detail: 'Parameter date harus tanggal YYYY-MM-DD yang valid.'
    });
    return;
  }

  const branch = listBranches({ includeJournalOnly: true }).find((item) => item.id === branchId);
  if (!branch) {
    res.status(404).json({
      error: 'BRANCH_NOT_FOUND',
      detail: `Cabang "${branchId}" tidak ditemukan di ACCURATE_BRANCHES.`
    });
    return;
  }

  try {
    const session = await getSession(branch.id);
    res.status(200).json({
      branch: { id: branch.id, name: branch.name },
      ...(await fetchAccurateAccountBalance(session, { code, date }))
    });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    const { code: errorCode, detail } = describeError(error);
    res.status(status).json({ error: errorCode, detail });
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res, [ROLE_ADMIN, ROLE_GROSS_PROFIT, ROLE_KAS_BANK]))) return;

  // Peran terbatas hanya boleh membaca laporan yang tercantum di daftar izinnya.
  // Middleware memeriksa daftar yang sama sebagai lapis kedua.
  const reportParam = String(req.query.report ?? '').trim();
  const role = await sessionRole(req.headers?.cookie ?? '');
  const allowedReports =
    role === ROLE_GROSS_PROFIT
      ? REPORTS_FOR_GROSS_PROFIT_ROLE
      : role === ROLE_KAS_BANK
        ? REPORTS_FOR_KAS_BANK_ROLE
        : null;
  if (allowedReports && !allowedReports.includes(reportParam)) {
    res.status(403).json({
      error: 'FORBIDDEN',
      detail: 'Akun ini tidak memiliki izin untuk membuka laporan tersebut.'
    });
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  // Faktur pembelian punya bentuk balasan sendiri, jadi ditangani terpisah.
  if (String(req.query.report ?? '').trim() === 'purchase') {
    await handlePurchase(req, res);
    return;
  }

  if (String(req.query.report ?? '').trim() === 'gross-profit') {
    await handleGrossProfit(req, res);
    return;
  }

  if (String(req.query.report ?? '').trim() === 'sales-return') {
    await handleSalesReturn(req, res);
    return;
  }

  if (reportParam === 'account-balance') {
    await handleAccountBalance(req, res);
    return;
  }

  const branch = String(req.query.branch ?? '').trim();
  const report = String(req.query.report ?? '').trim();

  if (!branch || !report) {
    res.status(400).json({ error: 'PARAMETER_MISSING', detail: 'Parameter branch dan report wajib diisi.' });
    return;
  }

  const source = REPORT_SOURCES[report];
  if (!source) {
    res.status(501).json({
      error: 'REPORT_NOT_MAPPED',
      detail: `Laporan "${report}" belum punya pemetaan endpoint. Isi lib/mapping.js setelah endpoint dan filternya dicek di dokumentasi Accurate.id.`
    });
    return;
  }

  const from = parseIsoDate(req.query.from);
  const to = parseIsoDate(req.query.to);

  if (from === null || to === null) {
    res.status(400).json({
      error: 'DATE_INVALID',
      detail: 'Parameter from dan to harus tanggal YYYY-MM-DD yang valid.'
    });
    return;
  }

  if (from && to && from > to) {
    res.status(400).json({
      error: 'DATE_ORDER',
      detail: 'Tanggal awal tidak boleh melewati tanggal akhir.'
    });
    return;
  }

  const filters = { from, to };
  // ?source=live memaksa tarikan Accurate, mis. saat membandingkan cache.
  const useCache = String(req.query.source ?? '').toLowerCase() !== 'live';

  const branchesParam = String(req.query.branches ?? '').trim();
  if (branchesParam) {
    const ids = [...new Set(branchesParam.split(',').map((id) => id.trim()).filter(Boolean))];
    const selected = listBranches().filter((item) => ids.includes(item.id));

    if (!selected.length) {
      res.status(400).json({
        error: 'BRANCH_NOT_FOUND',
        detail: `Tidak ada cabang yang cocok dengan "${branchesParam}" di ACCURATE_BRANCHES.`
      });
      return;
    }

    const { groups, summary } = await pullAllBranches(source, selected, filters, report, useCache);
    markCache(res, groups);
    res.status(200).json({ mode: 'all', report, groups, summary });
    return;
  }

  if (branch === '*') {
    const branches = listBranches();
    if (!branches.length) {
      res.status(400).json({
        error: 'BRANCHES_EMPTY',
        detail: 'ACCURATE_BRANCHES belum diisi, jadi tidak ada cabang yang bisa ditarik sekaligus.'
      });
      return;
    }

    const { groups, summary } = await pullAllBranches(source, branches, filters, report, useCache);
    markCache(res, groups);
    res.status(200).json({ mode: 'all', report, groups, summary });
    return;
  }

  try {
    const { rows, cached } = await pull(source, branch, filters, report, useCache);
    res.setHeader('X-Cache', cached ? 'hit' : 'miss');
    res.status(200).json({ mode: 'single', branch, report, rows });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    const { code, detail } = describeError(error);
    res.status(status).json({ error: code, detail });
  }
}
