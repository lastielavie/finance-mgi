// Menyusun workbook AR: satu sheet dashboard + satu sheet per cabang.
//
// columns mengikuti report.columns (Pelanggan, Nomor faktur, Tanggal, Total,
// Piutang, Pembayaran, Umur tagihan). Nilai uang diubah menjadi angka agar bisa
// dijumlahkan di Excel.

import { buildXlsx } from './xlsx.js';

const parseIdNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value ?? '').trim();
  if (!text) return 0;
  const number = Number(text.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : 0;
};

const parseAge = (value) => {
  const match = /(\d+)/.exec(String(value ?? ''));
  return match ? Number(match[1]) : 0;
};

const summarize = (rows, totalIndex, owingIndex, paymentIndex) => {
  let total = 0;
  let owing = 0;
  let payment = 0;

  for (const row of rows) {
    if (totalIndex >= 0) total += parseIdNumber(row[totalIndex]);
    if (owingIndex >= 0) owing += parseIdNumber(row[owingIndex]);
    if (paymentIndex >= 0) payment += parseIdNumber(row[paymentIndex]);
  }

  return { count: rows.length, total, owing, payment };
};

const addStats = (sum, item) => ({
  count: sum.count + item.count,
  total: sum.total + item.total,
  owing: sum.owing + item.owing,
  payment: sum.payment + item.payment
});

// AR ditarik H+1: tanggal di form adalah posisi data, tetapi label yang
// ditulis di Excel memakai tanggal tarik (tanggal form + 1 hari).
export function arDateLabel(iso, dayOffset = 1) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return '';

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day + dayOffset));

  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getUTCFullYear()}`;
}

export function buildArWorkbook(columns, groups, options = {}) {
  const kind = options.kind === 'AP' ? 'AP' : 'AR';
  const owingLabel = options.owingLabel || 'Piutang';
  const title = options.asOf ? `${kind} per tanggal ${options.asOf}` : kind;
  const totalIndex = columns.findIndex((column) => column.toLowerCase() === 'total');
  const owingIndex = columns.findIndex((column) => /piutang|utang/i.test(String(column)));
  const paymentIndex = columns.findIndex((column) => column.toLowerCase().includes('pembayaran'));
  const ageIndex = columns.findIndex((column) => column.toLowerCase().includes('umur'));
  const moneyColumns = new Set([totalIndex, owingIndex, paymentIndex].filter((index) => index >= 0));

  const mapRow = (row) =>
    columns.map((_, index) => (moneyColumns.has(index) ? parseIdNumber(row[index]) : String(row[index] ?? '')));

  const isOver30 = (row) => ageIndex >= 0 && parseAge(row[ageIndex]) > 30;

  const stats = groups.map((group) => ({
    name: group.name,
    ...summarize(group.rows, totalIndex, owingIndex, paymentIndex)
  }));
  const overall = stats.reduce(addStats, { count: 0, total: 0, owing: 0, payment: 0 });

  const agedStats = groups.map((group) => {
    const rows = group.rows.filter(isOver30);
    return { name: group.name, ...summarize(rows, totalIndex, owingIndex, paymentIndex) };
  });
  const agedOverall = agedStats.reduce(addStats, { count: 0, total: 0, owing: 0, payment: 0 });

  const headers = ['Cabang', 'Jumlah Faktur', 'Total', owingLabel, 'Pembayaran'];
  const toDashboardRows = (total, items) => [
    ['Semua Cabang', total.count, total.total, total.owing, total.payment],
    ...items.map((item) => [item.name, item.count, item.total, item.owing, item.payment])
  ];

  return buildXlsx([
    {
      name: `Dashboard ${kind}`,
      headers,
      topRows: [{ text: title, style: 'title' }],
      rows: toDashboardRows(overall, stats),
      totalRows: [0]
    },
    {
      name: `Dashboard ${kind} > 30 Hari`,
      headers,
      topRows: [
        { text: title, style: 'title' },
        { text: 'Ringkasan faktur umur > 30 hari', style: 'subtitle' }
      ],
      rows: toDashboardRows(agedOverall, agedStats),
      totalRows: [0]
    },
    ...groups.map((group, index) => {
      const highlightRows = [];
      group.rows.forEach((row, rowIndex) => {
        if (isOver30(row)) highlightRows.push(rowIndex);
      });

      return {
        name: group.name,
        headers: columns,
        topRows: [
          { text: title, style: 'title' },
          { text: group.name, style: 'subtitle' },
          { text: `Total ${kind}`, value: stats[index].owing, style: 'meta' },
          { text: `Total ${kind} > 30 hari`, value: agedStats[index].owing, style: 'meta' },
          { style: 'spacer' }
        ],
        rows: group.rows.map(mapRow),
        highlightRows
      };
    })
  ]);
}
