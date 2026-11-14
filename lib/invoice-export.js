// Workbook Faktur Penjualan + rincian barang, satu sheet per cabang.
// Kalau filter nama barang dipakai, hanya baris barang yang cocok yang ditulis
// dan dua sheet rekap ditambahkan di depan: Rekap Barang Harian dan Rekap
// Barang ALL (matriks qty per cabang).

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
  'Total Barang'
];

const RECAP_HEADERS = ['Nama Barang', 'Tanggal', 'Qty'];

const label = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

// Nama barang yang sama digabung, qty dijumlah apa adanya. Untuk rentang
// beberapa hari, tiap nama diikuti baris qty per hari.
function recapRows(items, days = {}) {
  const groups = new Map();

  for (const item of items) {
    const name = String(item.name ?? '');
    const key = name.trim().toLowerCase();
    const entry = groups.get(key) ?? { name, quantity: 0, total: 0 };

    entry.quantity += Number(item.quantity ?? 0);
    entry.total += Number(item.total ?? 0);
    if (name.length > entry.name.length) entry.name = name;
    groups.set(key, entry);
  }

  const rows = [];
  const totalRows = [];

  const sorted = [...groups.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id'));

  for (const group of sorted) {
    const key = group.name.trim().toLowerCase();
    const dayList = days?.[key] ?? [];

    totalRows.push(rows.length);
    rows.push([group.name, '', group.quantity]);

    if (dayList.length > 1) {
      for (const day of dayList) {
        rows.push(['', label(day.date), Number(day.quantity ?? 0)]);
      }
    }
  }

  return { rows, totalRows };
}

// Matriks qty per cabang x nama barang untuk sheet "Rekap Barang ALL".
// Hanya cabang yang cache-nya mencakup periode yang diikutkan, supaya angka 0
// tidak terbaca sebagai "tidak ada penjualan".
function recapAllRows(recap) {
  const branches = (recap.branches ?? []).filter((branch) => branch.covered);
  const names = new Map();
  const cells = new Map();

  for (const item of recap.items ?? []) {
    const name = String(item.name ?? '');
    const key = name.trim().toLowerCase();
    if (!key) continue;

    const entry = names.get(key) ?? { name, total: 0 };
    entry.total += Number(item.total ?? 0);
    if (name.length > entry.name.length) entry.name = name;
    names.set(key, entry);

    for (const branch of item.branches ?? []) {
      const cellKey = `${branch.id}|${key}`;
      cells.set(cellKey, (cells.get(cellKey) ?? 0) + Number(branch.quantity ?? 0));
    }
  }

  const columns = [...names.entries()].sort(
    (a, b) => b[1].total - a[1].total || a[1].name.localeCompare(b[1].name, 'id')
  );

  const rows = branches.map((branch) => [
    branch.name,
    ...columns.map(([key]) => cells.get(`${branch.id}|${key}`) ?? 0)
  ]);

  const omitted = (recap.branches ?? []).filter((branch) => !branch.covered).map((branch) => branch.name);

  return {
    headers: ['Nama Cabang', ...columns.map(([, entry]) => `Qty ${entry.name}`)],
    rows,
    omitted
  };
}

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
    const recapSheet = recapRows(recap.items, recap.days);

    sheets.push({
      name: 'Rekap Barang Harian',
      headers: RECAP_HEADERS,
      topRows: [
        { text: `Rekap barang — ${report.title}`, style: 'title' },
        ...(period ? [{ text: period, style: 'subtitle' }] : []),
        ...(keywordLine ? [{ text: keywordLine, style: 'subtitle' }] : [])
      ],
      rows: recapSheet.rows,
      totalRows: recapSheet.totalRows
    });

    const all = recapAllRows(recap);
    if (all.rows.length) {
      sheets.push({
        name: 'Rekap Barang ALL',
        headers: all.headers,
        topRows: [
          { text: `Rekap barang semua cabang — ${report.title}`, style: 'title' },
          ...(period ? [{ text: period, style: 'subtitle' }] : []),
          ...(keywordLine ? [{ text: keywordLine, style: 'subtitle' }] : []),
          ...(all.omitted.length
            ? [{ text: `Cabang tanpa cache tidak diikutkan: ${all.omitted.join(', ')}`, style: 'subtitle' }]
            : [])
        ],
        rows: all.rows
      });
    }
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
      const base = [target.number, transDate, customer, status];

      if (!items.length) {
        // Faktur tanpa barang yang cocok tidak perlu ditulis saat filter aktif.
        if (keywords.length) continue;
        rows.push([...base, '', '', 0, '', 0, 0]);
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
          Number(item.total ?? 0)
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
