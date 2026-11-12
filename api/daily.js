// Rekap uang masuk Kas & Bank per tanggal.
//
// Sumber: glaccount/history.do per akun, lalu hanya transaksi
// transactionType = SPY (Penerimaan Penjualan) yang dihitung, memakai debitAmount.
// COA per cabang diambil dari lib/coa-map.js.

import { getSession, listBranches, accurateGet, ApiError } from '../lib/accurate.js';
import { mapWithConcurrency } from '../lib/fanout.js';
import { COA_MAP } from '../lib/coa-map.js';

const BRANCH_CONCURRENCY = 6;
const ACCOUNT_CONCURRENCY = 6;
const MAX_ATTEMPTS = 3;
const MIN_INTERVAL_MS = 125;

const slots = new Map();

async function waitForSlot(session) {
  const now = Date.now();
  const target = Math.max(now, (slots.get(session.host) ?? 0) + MIN_INTERVAL_MS);
  slots.set(session.host, target);
  const wait = target - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

function isTransient(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    return error.status !== null && error.status >= 500;
  }
  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function describeError(error) {
  return {
    code: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
    message: error instanceof ApiError ? error.message : 'Gagal menarik histori kas/bank.',
    detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
  };
}

async function fetchDebitSum(session, code, accurateDate, types) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);

    try {
      const payload = await accurateGet(session, 'glaccount/history.do', {
        no: code,
        fromDate: accurateDate,
        toDate: accurateDate,
        'sp.pageSize': 1000,
        'sp.page': 1
      });

      const rows = Array.isArray(payload.d) ? payload.d : [];
      return rows
        .filter((row) => types.has(row.transactionType))
        .reduce((sum, row) => sum + (Number(row.debitAmount ?? 0) || 0), 0);
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(300 * 2 ** attempt);
    }
  }

  throw lastError;
}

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

const formatAmount = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return '';
  return new Intl.NumberFormat('id-ID').format(number);
};

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const date = parseIsoDate(req.query.date);
  if (!date) {
    res.status(400).json({ error: 'DATE_INVALID', detail: 'Parameter date harus tanggal YYYY-MM-DD yang valid.' });
    return;
  }

  const requested = String(req.query.branches ?? req.query.branch ?? '*').trim() || '*';
  const selectedIds =
    requested === '*'
      ? null
      : [...new Set(requested.split(',').map((id) => id.trim()).filter(Boolean))];
  const allBranches = listBranches();
  const branches = selectedIds ? allBranches.filter((branch) => selectedIds.includes(branch.id)) : allBranches;

  if (!branches.length) {
    res.status(400).json({
      error: 'BRANCH_NOT_FOUND',
      detail: `Tidak ada cabang yang cocok dengan "${requested}" di ACCURATE_BRANCHES.`
    });
    return;
  }

  const accurateDate = date.split('-').reverse().join('/');

  const groups = await mapWithConcurrency(branches, BRANCH_CONCURRENCY, async (branch) => {
    const coa = COA_MAP[branch.id];
    if (!coa) {
      return {
        id: branch.id,
        name: branch.name,
        error: {
          code: 'COA_NOT_MAPPED',
          message: `COA cabang "${branch.id}" belum ada di mapping.`,
          detail: 'Lengkapi lib/coa-map.js.'
        }
      };
    }

    if (!branch.configured) {
      return {
        id: branch.id,
        name: branch.name,
        error: {
          code: 'BRANCH_NOT_CONFIGURED',
          message: `Cabang "${branch.name}" belum punya kredensial lengkap.`,
          detail: 'Isi API token cabang ini di environment.'
        }
      };
    }

    try {
      const session = await getSession(branch.id);
      // QRIS memakai gross: penerimaan penjualan (SPY) + pembayaran pembelian (PPY),
      // keduanya sisi debit sesuai mutasi rekening QRIS.
      const codes = {
        kas: { code: coa.kas.code, types: ['SPY'] },
        edc: { code: coa.edc.code, types: ['SPY'] },
        bsi: { code: coa.bsi.code, types: ['SPY'] },
        qris: { code: coa.qris.code, types: ['SPY', 'PPY'] },
        ov: { code: coa.ov.code, types: ['SPY'] },
        ar: { code: coa.ar.code, types: ['SPY'] }
      };

      const amounts = {};
      await mapWithConcurrency(Object.entries(codes), ACCOUNT_CONCURRENCY, async ([key, entry]) => {
        amounts[key] = await fetchDebitSum(session, entry.code, accurateDate, new Set(entry.types));
      });

      const values = {
        kas: amounts.kas ?? 0,
        edc: amounts.edc ?? 0,
        bsi: amounts.bsi ?? 0,
        qris: amounts.qris ?? 0,
        ovAr: (amounts.ov ?? 0) + (amounts.ar ?? 0)
      };
      const total = values.kas + values.edc + values.bsi + values.qris + values.ovAr;

      return {
        id: branch.id,
        name: branch.name,
        values,
        total,
        rows: [
          [
            branch.name,
            formatAmount(values.kas),
            formatAmount(values.edc),
            formatAmount(values.bsi),
            formatAmount(values.qris),
            formatAmount(values.ovAr),
            formatAmount(total)
          ]
        ]
      };
    } catch (error) {
      return {
        id: branch.id,
        name: branch.name,
        error: describeError(error),
        values: { kas: 0, edc: 0, bsi: 0, qris: 0, ovAr: 0 },
        total: 0,
        rows: [[branch.name, 'GAGAL', '', '', '', '', '']]
      };
    }
  });

  const rows = groups.flatMap((group) => group.rows ?? []);
  const ok = groups.filter((group) => !group.error).length;

  res.status(200).json({
    mode: 'single',
    date,
    rows,
    groups,
    summary: { total: groups.length, ok, failed: groups.length - ok }
  });
}
