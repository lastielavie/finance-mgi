// Workbook Faktur Penjualan + rincian barang, satu sheet per cabang.
// Kalau filter nama barang dipakai, hanya baris barang yang cocok yang ditulis
// dan rekap barang ditambahkan sebagai sheet pertama.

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

const RECAP_HEADERS = ['Nama Barang', 'Kode', 'Qty', 'Satuan', 'Total', 'Jumlah Faktur'];

const label = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

// Sama dengan js/app.js dan lib/recap.js: titik koma memisahkan kata kunci.
function parseKeywords(raw) {
  const seen = new Set();
  const words = [];

  for (const part of String(raw ?? '').split(/[;\n]+/)) {
    const word = part.trim().slice(0, 40);
    if (!word) continue;

    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);

    if (words.length >= 5) break;
  }

  return words;
}

export function buildInvoiceDetailWorkbook({ report, data, targetInvoices, details, filters = {}, recap = null }) {
  const keywords = parseKeywords(filters.item);
  const wanted = keywords.map((keyword) => keyword.toLowerCase());
  const matchesItem = (item) => {
    if (!wanted.length) return true;
    const text = `${item.name ?? ''} ${item.code ?? ''}`.toLowerCase();
    return wanted.some((keyword) => text.includes(keyword));
  };

  const groups =
    data.mode === 'all'
      ? (data.groups ?? []).filter((group) => !group.error)
      : [{ id: targetInvoices[0]?.branchId ?? 'cabang', name: targetInvoices[0]?.branchName ?? 'Cabang' }];

  const from = label(filters.from);
  const to = label(filters.to);
  const period = from || to ? `Periode: ${from || '...'} s.d. ${to || '...'}` : '';
  const keywordLine = keywords.length ? `Barang: ${keywords.join('; ')}` : '';

  const sheets = [];

  if (recap && recap.items?.length) {
    sheets.push({
      name: 'Rekap Barang',
      headers: RECAP_HEADERS,
      topRows: [
        { text: `Rekap barang — ${report.title}`, style: 'title' },
        ...(period ? [{ text: period, style: 'subtitle' }] : []),
        ...(keywordLine ? [{ text: keywordLine, style: 'subtitle' }] : [])
      ],
      rows: recap.items.map((item) => [
        item.name || '',
        item.code || '',
        Number(item.quantity ?? 0),
        item.unit || '',
        Number(item.total ?? 0),
        Number(item.invoices ?? 0)
      ])
    });
  }

  for (const group of groups) {
    const targets = targetInvoices.filter((item) => item.branchId === group.id);
    const rows = [];

    for (const target of targets) {
      const detail = details.get(`${group.id}:${target.number}`) || {};
      const invoice = detail.invoice ?? {};
      const items = (Array.isArray(detail.items) ? detail.items : []).filter(matchesItem);
      const cols = report.columns;
      const colIndex = (name) => cols.findIndex((column) => column.toLowerCase().includes(name));
      const rowValue = (index) => (Array.isArray(target.row) && index >= 0 ? target.row[index] ?? '' : '');

      const transDate = invoice.date || rowValue(colIndex('tanggal'));
      const customer = invoice.customer || rowValue(colIndex('pelanggan'));
      const status = rowValue(cols.length - 1);
      const totalInvoice = Number(invoice.total ?? 0);
      const base = [target.number, transDate, customer, status];

      if (!items.length) {
        // Faktur tanpa barang yang cocok tidak perlu ditulis saat filter aktif.
        if (keywords.length) continue;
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
        ...(period ? [{ text: period, style: 'subtitle' }] : []),
        ...(keywordLine ? [{ text: keywordLine, style: 'subtitle' }] : [])
      ],
      rows
    });
  }

  return buildXlsx(sheets);
}
