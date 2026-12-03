// Saldo akhir satu akun COA pada satu tanggal, diambil dari Neraca Accurate.
// Memakai endpoint yang sama dengan laporan "Neraca Kas dan Setara Kas"
// (lib/mapping.js), tetapi hasilnya dipilih per nomor akun, bukan dijumlahkan.

import { accurateGet, ApiError } from './accurate.js';
import { codeKey } from './coa.js';

function accurateDate(isoDate) {
  const parts = String(isoDate).split('-');
  if (parts.length !== 3) return '';
  const [year, month, day] = parts;
  return `${day}/${month}/${year}`;
}

export async function fetchAccountBalance(session, { code, date }) {
  const asOfDate = accurateDate(date);
  if (!asOfDate) {
    throw new ApiError('DATE_INVALID', 'Tanggal tidak valid.', 'Gunakan format YYYY-MM-DD.');
  }

  const payload = await accurateGet(session, 'glaccount/get-bs-account-amount.do', { asOfDate });
  const rows = Array.isArray(payload.d) ? payload.d : [];
  if (!rows.length) {
    throw new ApiError('BALANCE_SHEET_EMPTY', 'Neraca Accurate kosong.', `Tidak ada akun pada ${asOfDate}.`);
  }

  const wanted = String(code ?? '').trim();
  const wantedKey = codeKey(wanted);
  const row = rows.find((entry) => String(entry?.accountNo ?? '').trim() === wanted)
    ?? (wantedKey.length >= 3
      ? rows.find((entry) => codeKey(entry?.accountNo) === wantedKey)
      : null);

  return {
    code: wanted,
    date,
    asOfDate,
    accountName: row ? String(row.accountName ?? '').trim() : null,
    isParent: row ? Boolean(row.isParent) : null,
    amount: row ? Number(row.amount) : null,
    found: Boolean(row)
  };
}
