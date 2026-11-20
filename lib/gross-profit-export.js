// Ekspor ringkasan Gross Profit ke XLSX, satu sheet per tanggal.
// Bentuknya sama dengan tabel di layar: Cabang | Gross | Profit, dengan
// nominal dua desimal.

import { buildXlsxCompressed } from './xlsx.js';

export const GROSS_PROFIT_COLUMNS = ['Cabang', 'Gross', 'Profit'];

// Kolom B dan C ditulis sebagai angka dengan format #,##0.00.
const MONEY_COLUMNS = [1, 2];

const round2 = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) / 100 : 0;
};

const isIsoDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? ''));

// sections: [{ date: '2026-11-18', rows: [{ branch, gross, profit }] }]
export async function buildGrossProfitWorkbook(sections) {
  const usable = (Array.isArray(sections) ? sections : []).filter(
    (section) => Array.isArray(section?.rows) && section.rows.length
  );

  if (!usable.length) {
    throw new Error('Belum ada baris Gross Profit untuk diekspor.');
  }

  return buildXlsxCompressed(
    usable.map((section, index) => ({
      // Nama sheet adalah tanggalnya, supaya tiap tanggal punya rekap sendiri.
      name: isIsoDate(section.date) ? section.date : `Gross Profit ${index + 1}`,
      headers: GROSS_PROFIT_COLUMNS,
      rows: section.rows.map((row) => [row.branch, round2(row.gross), round2(row.profit)]),
      moneyColumns: MONEY_COLUMNS
    }))
  );
}

export function grossProfitFileName({ branches, from, to }) {
  const slug =
    branches.length === 1
      ? branches[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      : 'semua-cabang';
  const range = from === to ? from : `${from}_${to}`;
  return `gross-profit-${slug}-${range}.xlsx`;
}
