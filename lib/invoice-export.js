// Workbook Faktur Penjualan + rincian barang, satu sheet per cabang.

import { buildXlsx } from './xlsx.js';

const HEADERS = [
  'Nomor Faktur',
  'Tanggal',
  'Pelanggan',
  'Status / Keterangan',
  'Kode Barang',
  'Nama Barang',
  'Kuantitas',
  'Satuan',
  'Harga Satuan',
  'Total Barang',
  'Total Faktur'
];

const label = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

export function buildInvoiceDetailWorkbook({ report, data, targetInvoices, details, filters = {} }) {
  const groups =
    data.mode === 'all'
      ? (data.groups ?? []).filter((group) => !group.error)
      : [{ id: targetInvoices[0]?.branchId ?? 'cabang', name: targetInvoices[0]?.branchName ?? 'Cabang' }];

  const from = label(filters.from);
  const to = label(filters.to);
  const period = from || to ? `Periode: ${from || '...'} s.d. ${to || '...'}` : '';

  const sheets = [];

  for (const group of groups) {
    const targets = targetInvoices.filter((item) => item.branchId === group.id);
    const rows = [];

    for (const target of targets) {
      const detail = details.get(`${group.id}:${target.number}`) || {};
      const invoice = detail.invoice ?? {};
      const items = Array.isArray(detail.items) ? detail.items : [];
      const cols = report.columns;
      const colIndex = (name) => cols.findIndex((column) => column.toLowerCase().includes(name));
      const rowValue = (index) => (Array.isArray(target.row) && index >= 0 ? target.row[index] ?? '' : '');

      const transDate = invoice.date || rowValue(colIndex('tanggal'));
      const customer = invoice.customer || rowValue(colIndex('pelanggan'));
      const status = rowValue(cols.length - 1);
      const totalInvoice = Number(invoice.total ?? 0);
      const base = [target.number, transDate, customer, status];

      if (!items.length) {
        rows.push([...base, '', '', 0, '', 0, 0, totalInvoice]);
        continue;
      }

      for (const item of items) {
        rows.push([
          ...base,
          item.code || '',
          item.name || '',
          Number(item.quantity ?? 0),
          item.unit || '',
          Number(item.price ?? 0),
          Number(item.total ?? 0),
          totalInvoice
        ]);
      }
    }

    sheets.push({
      name: group.name,
      headers: HEADERS,
      topRows: [
        { text: `${group.name} — ${report.title}`, style: 'title' },
        ...(period ? [{ text: period, style: 'subtitle' }] : [])
      ],
      rows
    });
  }

  return buildXlsx(sheets);
}
