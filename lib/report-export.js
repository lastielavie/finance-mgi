// Workbook rekap ringkas (mis. Rekap Barang), satu sheet per cabang.
// Baris sudah berupa kolom laporan; kolom Qty/Total diubah menjadi angka.

import { buildXlsx } from './xlsx.js';

const parseIdNumber = (value) => {
  const number = Number(String(value ?? '').replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : 0;
};

const label = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

export function buildItemSummaryWorkbook({ report, groups, filters = {} }) {
  const from = label(filters.from);
  const to = label(filters.to);
  const period = from || to ? `Periode: ${from || '...'} s.d. ${to || '...'}` : '';
  const numericIndexes = new Set(
    report.columns
      .map((column, index) => (/qty|jumlah|harga|total/i.test(column) ? index : -1))
      .filter((index) => index >= 0)
  );

  const mapRow = (row) =>
    report.columns.map((_, index) => {
      const value = Array.isArray(row) ? row[index] ?? '' : '';
      return numericIndexes.has(index) ? parseIdNumber(value) : String(value ?? '');
    });

  const branchGroups = groups.filter((group) => group.id !== '__total');
  const totalGroup = groups.find((group) => group.id === '__total');
  const ordered = totalGroup ? [...branchGroups, totalGroup] : branchGroups;

  const sheets = ordered.map((group) => ({
    name: group.name,
    headers: report.columns,
    topRows: [
      { text: `${group.name} — ${report.title}`, style: 'title' },
      ...(period ? [{ text: period, style: 'subtitle' }] : [])
    ],
    rows: (group.rows ?? []).map(mapRow)
  }));

  return buildXlsx(sheets);
}
