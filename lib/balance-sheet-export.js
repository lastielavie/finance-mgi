import { buildXlsx } from './xlsx.js';

function parseIdNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value ?? '').trim();
  if (!text) return 0;
  const number = Number(text.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : 0;
}

export function buildBalanceSheetWorkbook(columns, groups, { asOf = '', includeBranch = false } = {}) {
  const balanceIndex = columns.findIndex((column) => String(column).trim().toLowerCase() === 'saldo');
  if (balanceIndex < 0) throw new Error('Kolom saldo Neraca tidak ditemukan.');

  const headers = includeBranch ? ['Cabang', ...columns] : columns;
  const rows = [];
  const totalRows = [];

  for (const group of groups) {
    for (const sourceRow of group.rows ?? []) {
      const row = Array.isArray(sourceRow) ? sourceRow : columns.map((column) => sourceRow[column] ?? '');
      const isTotal = String(row[2] ?? '').trim().toLowerCase() === 'induk';
      if (isTotal) totalRows.push(rows.length);
      rows.push([
        ...(includeBranch ? [group.name ?? ''] : []),
        ...columns.map((_, index) => index === balanceIndex ? parseIdNumber(row[index]) : String(row[index] ?? ''))
      ]);
    }
  }

  const title = 'Neraca Kas dan Setara Kas';
  return buildXlsx([{
    name: 'Neraca Kas',
    headers,
    topRows: [
      { text: title, style: 'title' },
      ...(asOf ? [{ text: `Per tanggal ${asOf}`, style: 'subtitle' }] : []),
      { style: 'spacer' }
    ],
    rows,
    totalRows,
    moneyColumns: [balanceIndex + (includeBranch ? 1 : 0)]
  }]);
}
