// Rekap uang masuk Kas & Bank per tanggal, bisa satu tanggal atau rentang.
//
// Sumber: glaccount/history.do per akun untuk seluruh rentang, lalu hasilnya
// dipecah per tanggal. Hanya SPY (Penerimaan Penjualan) yang dihitung, ditambah
// PPY (Pembayaran Pembelian) khusus QRIS.
//
// Akun per cabang dibaca dari tabel coa_roles (hasil konfirmasi di halaman
// Jurnal). Selama sebuah cabang belum punya enam peran daily yang lengkap,
// resolveCoa() dipakai sebagai jaring pengaman supaya angka lama tidak bergerak.

import { getSession, listBranches, accurateGet, ApiError } from '../lib/accurate.js';
import { mapWithConcurrency } from '../lib/fanout.js';
import { resolveCoa } from '../lib/coa-map.js';
import { DAILY_ROLES, readRolesForBranches } from '../lib/coa.js';
import { requireSession, ROLE_ADMIN, ROLE_GROSS_PROFIT, ROLE_KAS_BANK } from '../lib/auth.js';

const BRANCH_CONCURRENCY = 6;
const ACCOUNT_CONCURRENCY = 6;
const MAX_ATTEMPTS = 3;
const MIN_INTERVAL_MS = 125;
const MAX_RANGE_DAYS = 31;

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

const accurateDate = (iso) => iso.split('-').reverse().join('/');
const formatDateLabel = (iso) => iso.split('-').reverse().join('/');

const isoFromAccurate = (value) => {
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : '';
};

const formatAmount = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return '';
  return new Intl.NumberFormat('id-ID').format(number);
};

const emptyValues = () => ({ kas: 0, edc: 0, bsi: 0, qris: 0, ovAr: 0 });

async function fetchDebitMap(session, code, fromAccurate, toAccurate, types) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);

    try {
      const payload = await accurateGet(session, 'glaccount/history.do', {
        no: code,
        fromDate: fromAccurate,
        toDate: toAccurate,
        'sp.pageSize': 1000,
        'sp.page': 1
      });

      const perDate = new Map();
      for (const row of Array.isArray(payload.d) ? payload.d : []) {
        if (!types.has(row.transactionType)) continue;
        const iso = isoFromAccurate(row.transDate) || isoFromAccurate(row.transDateView);
        if (!iso) continue;
        perDate.set(iso, (perDate.get(iso) ?? 0) + (Number(row.debitAmount ?? 0) || 0));
      }

      return perDate;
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

function enumerateDates(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const dates = [];

  for (let time = start; time <= end; time += 86400000) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }

  return dates;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res, [ROLE_ADMIN, ROLE_GROSS_PROFIT, ROLE_KAS_BANK]))) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const from = parseIsoDate(req.query.from ?? req.query.date);
  const to = parseIsoDate(req.query.to ?? req.query.date);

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

  const dates = enumerateDates(from, to);
  if (dates.length > MAX_RANGE_DAYS) {
    res.status(400).json({
      error: 'DATE_RANGE_TOO_LARGE',
      detail: `Maksimal ${MAX_RANGE_DAYS} hari per permintaan.`
    });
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

  const fromAccurate = accurateDate(from);
  const toAccurate = accurateDate(to);

  // Satu query untuk semua cabang, bukan satu tarikan COA per cabang.
  const savedRoles = await readRolesForBranches(branches.map((branch) => branch.id))
    .catch(() => new Map());

  const dailyCoa = (branch) => {
    const saved = savedRoles.get(branch.id) ?? {};
    const complete = DAILY_ROLES.every((role) => saved[role]?.code);
    if (!complete) return resolveCoa(branch);
    return {
      kas: { code: saved.KAS.code },
      edc: { code: saved.EDC.code },
      bsi: { code: saved.BSI_OPS.code },
      qris: { code: saved.QRIS.code },
      ov: { code: saved.OV.code },
      ar: { code: saved.AR.code }
    };
  };

  const groups = await mapWithConcurrency(branches, BRANCH_CONCURRENCY, async (branch) => {
    const coa = dailyCoa(branch);

    if (!coa) {
      return {
        id: branch.id,
        name: branch.name,
        error: {
          code: 'COA_NOT_MAPPED',
          message: `COA cabang "${branch.name}" belum ada di mapping.`,
          detail: `Buka halaman Jurnal untuk cabang ini, konfirmasi peran akun, lalu simpan.`
        },
        days: dates.map((date) => ({ date, values: emptyValues(), total: 0 }))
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
        },
        days: dates.map((date) => ({ date, values: emptyValues(), total: 0 }))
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

      const maps = {};
      await mapWithConcurrency(Object.entries(codes), ACCOUNT_CONCURRENCY, async ([key, entry]) => {
        maps[key] = await fetchDebitMap(session, entry.code, fromAccurate, toAccurate, new Set(entry.types));
      });

      const days = dates.map((date) => {
        const values = {
          kas: maps.kas?.get(date) ?? 0,
          edc: maps.edc?.get(date) ?? 0,
          bsi: maps.bsi?.get(date) ?? 0,
          qris: maps.qris?.get(date) ?? 0,
          ovAr: (maps.ov?.get(date) ?? 0) + (maps.ar?.get(date) ?? 0)
        };

        return {
          date,
          values,
          total: values.kas + values.edc + values.bsi + values.qris + values.ovAr
        };
      });

      return { id: branch.id, name: branch.name, days };
    } catch (error) {
      return {
        id: branch.id,
        name: branch.name,
        error: describeError(error),
        days: dates.map((date) => ({ date, values: emptyValues(), total: 0 }))
      };
    }
  });

  const rows = [];
  for (const date of dates) {
    const label = formatDateLabel(date);
    for (const group of groups) {
      const day = group.days?.find((item) => item.date === date);

      if (group.error) {
        rows.push([label, group.name, 'GAGAL', '', '', '', '', '']);
        continue;
      }

      const values = day?.values ?? emptyValues();
      rows.push([
        label,
        group.name,
        formatAmount(values.kas),
        formatAmount(values.edc),
        formatAmount(values.bsi),
        formatAmount(values.qris),
        formatAmount(values.ovAr),
        formatAmount(day?.total ?? 0)
      ]);
    }
  }

  const ok = groups.filter((group) => !group.error).length;

  res.status(200).json({
    mode: 'single',
    from,
    to,
    dates,
    rows,
    groups,
    summary: { total: groups.length, ok, failed: groups.length - ok }
  });
}
