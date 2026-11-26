// Ekspor Gross Profit ke XLSX dengan dua sheet berformat pivot:
// cabang di baris, tanggal di kolom. Sheet 1 berisi nilai Gross, sheet 2 Profit.
// Tiap sheet punya baris TOTAL (per cabang, seluruh rentang tanggal) dan kolom
// TOTAL (per tanggal, seluruh cabang).

import { buildXlsxCompressed } from './xlsx.js';

export const GROSS_PROFIT_SHEET_NAME = 'Gross';
export const GROSS_PROFIT_TOTAL_SHEET_NAME = 'Profit';

const round2 = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) / 100 : 0;
};

// sections: [{ date: '2026-11-18', rows: [{ branch, gross, profit }] }]
function pivotSheet(usable, field) {
  const dates = [];
  const branches = [];
  const values = new Map();

  for (const section of usable) {
    if (!dates.includes(section.date)) dates.push(section.date);
    for (const row of section.rows) {
      const branch = String(row.branch ?? '').trim();
      if (!branches.includes(branch)) branches.push(branch);

      const key = `${section.date}\u0000${branch}`;
      const entry = values.get(key) ?? { gross: 0, profit: 0 };
      entry.gross += Number(row.gross || 0);
      entry.profit += Number(row.profit || 0);
      values.set(key, entry);
    }
  }

  dates.sort();
  branches.sort();

  const headers = ['Cabang', ...dates, 'TOTAL'];
  const rows = branches.map((branch) => {
    const cells = dates.map((date) => {
      const entry = values.get(`${date}\u0000${branch}`);
      return entry ? round2(entry[field]) : '';
    });
    const total = cells.reduce((sum, value) => sum + (Number(value) || 0), 0);
    return [branch, ...cells, round2(total)];
  });

  const dateTotals = dates.map((_, index) =>
    round2(rows.reduce((sum, row) => sum + (Number(row[index + 1]) || 0), 0))
  );
  const grandTotal = round2(rows.reduce((sum, row) => sum + Number(row[row.length - 1] || 0), 0));
  rows.push(['TOTAL', ...dateTotals, grandTotal]);

  return {
    headers,
    topRows: [{ text: field === 'gross' ? 'Gross' : 'Profit', style: 'title' }],
    rows,
    totalRows: [rows.length - 1],
    moneyColumns: dates.map((_, index) => index + 1).concat(dates.length + 1)
  };
}

export async function buildGrossProfitWorkbook(sections) {
  const usable = (Array.isArray(sections) ? sections : []).filter(
    (section) => Array.isArray(section?.rows) && section.rows.length
  );

  if (!usable.length) {
    throw new Error('Belum ada baris Gross Profit untuk diekspor.');
  }

  const gross = pivotSheet(usable, 'gross');
  const profit = pivotSheet(usable, 'profit');

  return buildXlsxCompressed([
    { name: GROSS_PROFIT_SHEET_NAME, ...gross },
    { name: GROSS_PROFIT_TOTAL_SHEET_NAME, ...profit }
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
