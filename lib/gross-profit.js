// Laba kotor per cabang per tanggal dari laporan Laba Rugi Accurate.
//
// Endpoint get-pl-account-amount.do menjumlahkan seluruh periode yang diminta,
// jadi untuk rekap per tanggal endpoint dipanggil sekali per tanggal.
//
// Endpoint itu mengirim akun induk dan akun anak dalam satu daftar. Hanya akun
// anak (isParent: false) yang dijumlahkan, karena nilai akun induk sudah
// mencakup anak-anaknya.
//
//   Gross  = Jumlah Pendapatan        (accountType REVENUE)
//   Profit = Gross - Harga Pokok      (accountType COST_OF_GOOD_SOLD)
//
// Akun EXPENSE, OTHER_EXPENSE, dan OTHER_INCOME tidak dipakai: keduanya bukan
// bagian dari laba kotor.

import { accurateGet, ApiError } from './accurate.js';

// Batas tanggal per permintaan. Satu tanggal = satu panggilan Accurate, jadi
// batas ini menjaga tarikan tetap di dalam maxDuration fungsi.
export const MAX_GROSS_PROFIT_DAYS = 31;

const REQUESTS_PER_SECOND = Math.min(Number(process.env.ACCURATE_REQUESTS_PER_SECOND) || 8, 8);
const MIN_INTERVAL_MS = Math.ceil(1000 / REQUESTS_PER_SECOND);
const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 300;
const REQUEST_TIMEOUT_MS = 8_000;

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

// "2026-11-18" -> "18/11/2026", format tanggal filter Accurate.
export function accurateDateFromIso(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
}

// Daftar tanggal ISO inklusif dari from sampai to. Hasil kosong kalau tanggal
// tidak valid atau urutannya terbalik.
export function enumerateDates(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return [];

  const dates = [];
  for (let time = start; time <= end; time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }
  return dates;
}

export function summarizeProfitLoss(rows) {
  let gross = 0;
  let cogs = 0;

  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || row.isParent) continue;

    const amount = Number(row.amount ?? 0);
    if (!Number.isFinite(amount)) continue;

    if (row.accountType === 'REVENUE') gross += amount;
    else if (row.accountType === 'COST_OF_GOOD_SOLD') cogs += amount;
  }

  return {
    gross: round2(gross),
    cogs: round2(cogs),
    profit: round2(gross - cogs)
  };
}

const slots = new Map();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Jaga jarak antarpermintaan per host: token Accurate dibatasi 8 permintaan
// per detik.
async function waitForSlot(session) {
  const key = session.host;
  const now = Date.now();
  const target = Math.max(now, (slots.get(key) ?? 0) + MIN_INTERVAL_MS);
  slots.set(key, target);

  const wait = target - now;
  if (wait > 0) await sleep(wait);
}

function isTransient(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    if (error.status !== null && error.status >= 500) return true;
    return false;
  }

  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
}

async function getWithRetry(session, endpoint, params) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);

    try {
      return await accurateGet(session, endpoint, params, { timeoutMs: REQUEST_TIMEOUT_MS });
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(RETRY_BASE_MS * 2 ** attempt);
    }
  }

  throw lastError;
}

// Satu permintaan per tanggal, ditambah total seluruh rentang.
export async function fetchGrossProfit(session, { from, to, onDate } = {}) {
  const dates = enumerateDates(from, to);

  if (!dates.length) {
    throw new ApiError('DATE_INVALID', 'Rentang tanggal Gross Profit tidak valid.', 'Periksa parameter from dan to.');
  }

  if (dates.length > MAX_GROSS_PROFIT_DAYS) {
    throw new ApiError(
      'DATE_RANGE_TOO_LARGE',
      `Maksimal ${MAX_GROSS_PROFIT_DAYS} tanggal per permintaan.`,
      'Persempit rentang tanggal, lalu tarik lagi.'
    );
  }

  const days = [];
  let gross = 0;
  let cogs = 0;

  for (const date of dates) {
    const payload = await getWithRetry(session, 'glaccount/get-pl-account-amount.do', {
      'filter.fromDate': accurateDateFromIso(date),
      'filter.toDate': accurateDateFromIso(date)
    });
    const summary = summarizeProfitLoss(payload.d);

    days.push({ date, ...summary });
    gross += summary.gross;
    cogs += summary.cogs;

    if (typeof onDate === 'function') onDate({ date, ...summary });
  }

  return {
    days,
    gross: round2(gross),
    cogs: round2(cogs),
    profit: round2(gross - cogs)
  };
}
