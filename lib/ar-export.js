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

export function buildArWorkbook(columns, groups) {
  const totalIndex = columns.findIndex((column) => column.toLowerCase() === 'total');
  const owingIndex = columns.findIndex((column) => column.toLowerCase().includes('piutang'));
  const paymentIndex = columns.findIndex((column) => column.toLowerCase().includes('pembayaran'));
  const moneyColumns = new Set([totalIndex, owingIndex, paymentIndex].filter((index) => index >= 0));

  const mapRow = (row) =>
    columns.map((_, index) => (moneyColumns.has(index) ? parseIdNumber(row[index]) : String(row[index] ?? '')));

  const stats = groups.map((group) => {
    let total = 0;
    let owing = 0;
    let payment = 0;

    for (const row of group.rows) {
      if (totalIndex >= 0) total += parseIdNumber(row[totalIndex]);
      if (owingIndex >= 0) owing += parseIdNumber(row[owingIndex]);
      if (paymentIndex >= 0) payment += parseIdNumber(row[paymentIndex]);
    }

    return { name: group.name, count: group.rows.length, total, owing, payment };
  });

  const overall = stats.reduce(
    (sum, item) => ({
      count: sum.count + item.count,
      total: sum.total + item.total,
      owing: sum.owing + item.owing,
      payment: sum.payment + item.payment
    }),
    { count: 0, total: 0, owing: 0, payment: 0 }
  );

  const dashboardRows = [
    ['Semua Cabang', overall.count, overall.total, overall.owing, overall.payment],
    ...stats.map((item) => [item.name, item.count, item.total, item.owing, item.payment])
  ];

  return buildXlsx([
    {
      name: 'Dashboard AR',
      headers: ['Cabang', 'Jumlah Faktur', 'Total', 'Piutang', 'Pembayaran'],
      rows: dashboardRows,
      totalRows: [0]
    },
    ...groups.map((group) => ({
      name: group.name,
      headers: columns,
      rows: group.rows.map(mapRow)
    }))
  ]);
}
