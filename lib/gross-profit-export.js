// Ekspor ringkasan Gross Profit ke XLSX dalam satu sheet.
// Semua tanggal digabung, dengan kolom Tanggal di depan supaya baris tetap
// bisa dibedakan dan difilter di Excel. Nominal dua desimal.

import { buildXlsxCompressed, BLOCK_STYLES } from './xlsx.js';

export const GROSS_PROFIT_COLUMNS = ['Tanggal', 'Cabang', 'Gross', 'Profit'];
export const GROSS_PROFIT_SHEET_NAME = 'Gross Profit';

// Kolom C dan D ditulis sebagai angka dengan format #,##0.00.
const MONEY_COLUMNS = [2, 3];

const round2 = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) / 100 : 0;
};

// sections: [{ date: '2026-11-18', rows: [{ branch, gross, profit }] }]
export async function buildGrossProfitWorkbook(sections) {
  const usable = (Array.isArray(sections) ? sections : []).filter(
    (section) => Array.isArray(section?.rows) && section.rows.length
  );

  if (!usable.length) {
    throw new Error('Belum ada baris Gross Profit untuk diekspor.');
  }

  const rows = [];
  const rowStyles = new Map();
  usable.forEach((section, sectionIndex) => {
    const blockStyle = BLOCK_STYLES[sectionIndex % BLOCK_STYLES.length];
    for (const row of section.rows) {
      rowStyles.set(rows.length, blockStyle);
      rows.push([section.date, row.branch, round2(row.gross), round2(row.profit)]);
    }
  });

  return buildXlsxCompressed([{
    name: GROSS_PROFIT_SHEET_NAME,
    headers: GROSS_PROFIT_COLUMNS,
    rows,
    rowStyles,
    moneyColumns: MONEY_COLUMNS
  }]);
}

export function grossProfitFileName({ branches, from, to }) {
  const slug =
    branches.length === 1
      ? branches[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      : 'semua-cabang';
  const range = from === to ? from : `${from}_${to}`;
  return `gross-profit-${slug}-${range}.xlsx`;
}
