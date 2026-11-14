// Workbook Faktur Penjualan + rincian barang, satu sheet per cabang.
// Kalau filter nama barang dipakai, hanya baris barang yang cocok yang ditulis
// dan dua sheet rekap ditambahkan di depan: Rekap Barang ALL (matriks qty per
// cabang) lalu Rekap Barang Harian (matriks qty per tanggal).

import { buildXlsx, columnLetter } from './xlsx.js';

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
  'Total Harga'
];

const label = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

// Kolom qty per barang, dipakai bersama oleh sheet ALL dan Harian supaya
// urutannya sama. Nilai terbesar muncul lebih dulu.
function itemColumns(items) {
  const names = new Map();

  for (const item of items) {
    const name = String(item.name ?? '');
    const key = name.trim().toLowerCase();
    if (!key) continue;

    const entry = names.get(key) ?? { name, total: 0, quantity: 0 };
    entry.total += Number(item.total ?? 0);
    entry.quantity += Number(item.quantity ?? 0);
    if (name.length > entry.name.length) entry.name = name;
    names.set(key, entry);
  }

  return [...names.entries()]
    .sort((a, b) => b[1].total - a[1].total || a[1].name.localeCompare(b[1].name, 'id'))
    .map(([key, entry]) => ({ key, name: entry.name, quantity: entry.quantity }));
}

const qtyHeaders = (columns) => columns.map((column) => `Qty ${column.name}`);

// Baris total di bawah matriks: satu rumus SUM per kolom qty, dengan nilai
// cache supaya tetap terbaca di penampil yang tidak menghitung ulang.
function totalCells(columns, rows, firstRowNumber) {
  const lastRowNumber = firstRowNumber + rows.length - 1;

  return columns.map((column, index) => {
    const value = rows.reduce((sum, row) => sum + Number(row[index + 1] ?? 0), 0);
    if (!rows.length) return value;

    const letter = columnLetter(index + 1);
    return { formula: `SUM(${letter}${firstRowNumber}:${letter}${lastRowNumber})`, value };
  });
}

// Matriks qty per cabang x nama barang untuk sheet "Rekap Barang ALL".
// Hanya cabang yang cache-nya mencakup periode yang diikutkan, supaya angka 0
// tidak terbaca sebagai "tidak ada penjualan".
function recapAllRows(recap, columns) {
  const branches = (recap.branches ?? []).filter((branch) => branch.covered);
  if (!branches.length) return null;

  const cells = new Map();

  for (const item of recap.items ?? []) {
    const key = String(item.name ?? '').trim().toLowerCase();

    for (const branch of item.branches ?? []) {
      const cellKey = `${branch.id}|${key}`;
      cells.set(cellKey, (cells.get(cellKey) ?? 0) + Number(branch.quantity ?? 0));
    }
  }

  return {
    rows: branches.map((branch) => [
      branch.name,
      ...columns.map((column) => cells.get(`${branch.id}|${column.key}`) ?? 0)
    ]),
    omitted: (recap.branches ?? []).filter((branch) => !branch.covered).map((branch) => branch.name)
  };
}

// Matriks qty per tanggal x nama barang untuk sheet "Rekap Barang Harian".
// Rentang satu tanggal tidak punya rincian harian di server, jadi qty barang
// periode itu yang dipakai untuk tanggal tersebut.
function recapDailyRows(recap, columns, from, to) {
  const byDate = new Map();

  for (const [key, dayList] of Object.entries(recap.days ?? {})) {
    for (const day of dayList ?? []) {
      const bucket = byDate.get(day.date) ?? new Map();
      bucket.set(key, (bucket.get(key) ?? 0) + Number(day.quantity ?? 0));
      byDate.set(day.date, bucket);
    }
  }

  const dates = [...byDate.keys()].sort();
  if (!dates.length) {
    if (from && from === to) return [[label(from), ...columns.map((column) => column.quantity)]];
    return [];
  }

  return dates.map((date) => [
    label(date),
    ...columns.map((column) => byDate.get(date)?.get(column.key) ?? 0)
  ]);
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
    const columns = itemColumns(recap.items);

    // Sheet pertama: qty per cabang, dengan baris Total =SUM di bawah.
    const all = recapAllRows(recap, columns);
    if (all && columns.length) {
      const topRows = [
        { text: `Rekap barang semua cabang — ${report.title}`, style: 'title' },
        ...(period ? [{ text: period, style: 'subtitle' }] : []),
        ...(keywordLine ? [{ text: keywordLine, style: 'subtitle' }] : []),
        ...(all.omitted.length
          ? [{ text: `Cabang tanpa cache tidak diikutkan: ${all.omitted.join(', ')}`, style: 'subtitle' }]
          : [])
      ];

      sheets.push({
        name: 'Rekap Barang ALL',
        headers: ['Nama Cabang', ...qtyHeaders(columns)],
        topRows,
        rows: [...all.rows, ['Total', ...totalCells(columns, all.rows, topRows.length + 2)]],
        totalRows: [all.rows.length]
      });
    }

    // Sheet kedua: qty per tanggal, dengan baris Total =SUM di bawah.
    const dailyTopRows = [
      { text: `Rekap barang harian — ${report.title}`, style: 'title' },
      ...(period ? [{ text: period, style: 'subtitle' }] : []),
      ...(keywordLine ? [{ text: keywordLine, style: 'subtitle' }] : [])
    ];
    const dailyRows = recapDailyRows(recap, columns, filters.from, filters.to);

    let rows;
    let totalRows;
    if (dailyRows.length) {
      rows = [...dailyRows, ['Total', ...totalCells(columns, dailyRows, dailyTopRows.length + 2)]];
      totalRows = [dailyRows.length];
    } else {
      // Rincian harian tidak tersedia (mis. melewati batas baris); tampilkan
      // total periode sebagai satu baris.
      rows = [['Total', ...columns.map((column) => column.quantity)]];
      totalRows = [0];
    }

    sheets.push({
      name: 'Rekap Barang Harian',
      headers: ['Tanggal', ...qtyHeaders(columns)],
      topRows: dailyTopRows,
      rows,
      totalRows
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
