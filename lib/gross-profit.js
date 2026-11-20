// Laba kotor per cabang dari laporan Laba Rugi Accurate.
//
// Endpoint get-pl-account-amount.do mengirim akun induk dan akun anak dalam
// satu daftar. Hanya akun anak (isParent: false) yang dijumlahkan, karena nilai
// akun induk sudah mencakup anak-anaknya.
//
//   Gross  = Jumlah Pendapatan        (accountType REVENUE)
//   Profit = Gross - Harga Pokok      (accountType COST_OF_GOOD_SOLD)
//
// Akun EXPENSE, OTHER_EXPENSE, dan OTHER_INCOME tidak dipakai: keduanya bukan
// bagian dari laba kotor.

import { accurateGet } from './accurate.js';

const round2 = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

// "2026-11-18" -> "18/11/2026", format tanggal filter Accurate.
export function accurateDateFromIso(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return '';
  return `${match[3]}/${match[2]}/${match[1]}`;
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

export async function fetchGrossProfit(session, { from, to }) {
  const payload = await accurateGet(session, 'glaccount/get-pl-account-amount.do', {
    'filter.fromDate': accurateDateFromIso(from),
    'filter.toDate': accurateDateFromIso(to)
  });

  return summarizeProfitLoss(payload.d);
}
