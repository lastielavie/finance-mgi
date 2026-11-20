// Ekspor ringkasan Gross Profit per cabang ke XLSX.
// Bentuknya sama dengan tabel di layar: Cabang | Gross | Profit, dengan
// nominal dua desimal.

import { buildXlsxCompressed } from './xlsx.js';

export const GROSS_PROFIT_SHEET_NAME = 'Gross Profit';

export const GROSS_PROFIT_COLUMNS = ['Cabang', 'Gross', 'Profit'];

// Kolom B dan C ditulis sebagai angka dengan format #,##0.00.
const MONEY_COLUMNS = [1, 2];

const round2 = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) / 100 : 0;
};

export async function buildGrossProfitWorkbook(rows) {
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('Belum ada baris Gross Profit untuk diekspor.');
  }

  const sheetRows = rows.map((row) => [row.branch, round2(row.gross), round2(row.profit)]);

  return buildXlsxCompressed([
    {
      name: GROSS_PROFIT_SHEET_NAME,
      headers: GROSS_PROFIT_COLUMNS,
      rows: sheetRows,
      moneyColumns: MONEY_COLUMNS
    }
  ]);
}

export function grossProfitFileName({ branches, from, to }) {
  const slug =
    branches.length === 1
      ? branches[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      : 'semua-cabang';
  const range = from === to ? from : `${from}_${to}`;
  return `gross-profit-${slug}-${range}.xlsx`;
}
