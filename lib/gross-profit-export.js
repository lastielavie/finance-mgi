// Ekspor ringkasan Gross Profit ke XLSX dalam dua sheet.
// Sheet 1: semua tanggal digabung, dengan kolom Tanggal di depan supaya baris
// tetap bisa dibedakan dan difilter di Excel.
// Sheet 2: total Gross/Profit per cabang selama rentang tanggal terpilih,
// plus baris TOTAL untuk semua cabang.

import { buildXlsxCompressed, BLOCK_STYLES } from './xlsx.js';

export const GROSS_PROFIT_COLUMNS = ['Tanggal', 'Cabang', 'Gross', 'Profit'];
export const GROSS_PROFIT_SHEET_NAME = 'Gross Profit';
export const GROSS_PROFIT_TOTAL_SHEET_NAME = 'Total per Cabang';
export const GROSS_PROFIT_TOTAL_COLUMNS = ['Cabang', 'Gross', 'Profit'];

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

  const byBranch = new Map();
  for (const section of usable) {
    for (const row of section.rows) {
      const branch = String(row.branch ?? '').trim();
      const entry = byBranch.get(branch) ?? { gross: 0, profit: 0 };
      entry.gross += Number(row.gross || 0);
      entry.profit += Number(row.profit || 0);
      byBranch.set(branch, entry);
    }
  }

  const totals = [...byBranch.entries()].map(([branch, entry]) => [
    branch,
    round2(entry.gross),
    round2(entry.profit)
  ]);

  const grandGross = totals.reduce((sum, row) => sum + row[1], 0);
  const grandProfit = totals.reduce((sum, row) => sum + row[2], 0);
  totals.push(['TOTAL', round2(grandGross), round2(grandProfit)]);

  return buildXlsxCompressed([
    {
      name: GROSS_PROFIT_SHEET_NAME,
      headers: GROSS_PROFIT_COLUMNS,
      rows,
      rowStyles,
      moneyColumns: MONEY_COLUMNS
    },
    {
      name: GROSS_PROFIT_TOTAL_SHEET_NAME,
      headers: GROSS_PROFIT_TOTAL_COLUMNS,
      rows: totals,
      totalRows: [totals.length - 1],
      moneyColumns: [1, 2]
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
