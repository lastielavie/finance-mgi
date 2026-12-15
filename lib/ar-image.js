// Menyiapkan isi gambar (JPG) per cabang untuk laporan faktur penjualan belum
// lunas (AR). Semua di sini murni: tanpa DOM, supaya paginasi, ringkasan, dan
// format sel bisa diuji di Node. Renderer canvas-nya ada di js/ar-image.js.
//
// Susunan satu halaman meniru sheet cabang pada XLSX Dashboard: banner judul,
// nama cabang, total piutang + piutang > 30 hari, header kolom, lalu baris
// faktur. Cabang tanpa faktur dilewati; cabang panjang dipecah per halaman
// dengan header berulang.

import { parseAge, parseIdNumber, summarize } from './ar-export.js';

export const AR_IMAGE_ROWS_PER_PAGE = 32;

const rupiah = (value) =>
  `Rp ${new Intl.NumberFormat('id-ID').format(Math.round(Number(value) || 0))}`;

// "MFlash Ceger" → "mflash-ceger"; dipakai sebagai nama berkas JPG di ZIP.
export function arBranchSlug(name) {
  return String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function arImageFileName(branchName, pageNumber, pageCount) {
  const slug = arBranchSlug(branchName) || 'cabang';
  return pageCount > 1 ? `${slug}-${pageNumber}.jpg` : `${slug}.jpg`;
}

// Lebar kolom proporsional: teks (pelanggan/nomor) lebih lebar daripada
// tanggal dan umur tagihan. Nilainya pecahan dari lebar tabel, jadi renderer
// cukup mengalikannya.
const widthWeight = (column) => {
  const key = String(column ?? '').toLowerCase();
  if (/pelanggan|customer/.test(key)) return 2.2;
  if (/nomor|number/.test(key)) return 1.9;
  if (/tanggal|date/.test(key)) return 1.15;
  if (/^total$/.test(key)) return 1.4;
  if (/piutang|utang/.test(key)) return 1.4;
  if (/pembayaran/.test(key)) return 1.3;
  if (/umur/.test(key)) return 1.2;
  return 1.2;
};

export function arColumnWidths(columns) {
  const weights = (columns ?? []).map(widthWeight);
  const sum = weights.reduce((total, weight) => total + weight, 0) || 1;
  return weights.map((weight) => weight / sum);
}

export const isMoneyHeader = (column) => /^total$/i.test(String(column ?? '')) || /piutang|utang|pembayaran/i.test(String(column ?? ''));
export const isAgeHeader = (column) => /umur/i.test(String(column ?? ''));

// Nilai sel disamakan dengan tampilan XLSX: uang tanpa desimal, umur tagihan
// ditulis "<n> hari".
export function formatArImageCell(column, value) {
  if (isAgeHeader(column)) {
    const age = parseAge(value);
    return age ? `${age} hari` : '';
  }
  if (isMoneyHeader(column)) return rupiah(parseIdNumber(value));
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function chunkRows(rows, perPage = AR_IMAGE_ROWS_PER_PAGE) {
  const size = Math.max(1, Math.trunc(perPage) || AR_IMAGE_ROWS_PER_PAGE);
  const chunks = [];
  for (let index = 0; index < rows.length; index += size) {
    chunks.push(rows.slice(index, index + size));
  }
  return chunks;
}

// groups mengikuti bentuk data panel: [{ name, rows }]. options: asOf (label
// tanggal tarik), owingLabel ('Piutang'), rowsPerPage.
export function prepareArBranchPages(columns, groups, options = {}) {
  const headers = (columns ?? []).map((column) => String(column ?? ''));
  const widths = arColumnWidths(headers);
  const owingLabel = options.owingLabel || 'Piutang';
  const title = options.asOf ? `AR per tanggal ${options.asOf}` : 'AR';
  const perPage = options.rowsPerPage ?? AR_IMAGE_ROWS_PER_PAGE;

  const totalIndex = headers.findIndex((column) => /^total$/i.test(column));
  const owingIndex = headers.findIndex((column) => /piutang|utang/i.test(column));
  const paymentIndex = headers.findIndex((column) => /pembayaran/i.test(column));
  const ageIndex = headers.findIndex((column) => /umur/i.test(column));

  const pages = [];

  const usedNames = new Set();
  const uniqueFileName = (name) => {
    let candidate = name;
    let suffix = 2;
    while (usedNames.has(candidate)) {
      candidate = name.replace(/\.jpg$/, `-${suffix}.jpg`);
      suffix += 1;
    }
    usedNames.add(candidate);
    return candidate;
  };

  for (const group of groups ?? []) {
    const rows = Array.isArray(group?.rows) ? group.rows : [];
    if (!rows.length) continue;

    const stats = summarize(rows, totalIndex, owingIndex, paymentIndex);
    const agedRows = ageIndex >= 0 ? rows.filter((row) => parseAge(row[ageIndex]) > 30) : [];
    const aged = summarize(agedRows, totalIndex, owingIndex, paymentIndex);

    const formatted = rows.map((row) => ({
      cells: headers.map((column, index) => formatArImageCell(column, row[index])),
      over30: ageIndex >= 0 && parseAge(row[ageIndex]) > 30
    }));
    const chunks = chunkRows(formatted, perPage);

    chunks.forEach((chunk, index) => {
      pages.push({
        branch: group.name,
        title,
        subtitle: group.name,
        fileName: uniqueFileName(arImageFileName(group.name, index + 1, chunks.length)),
        headers,
        widths,
        meta: [
          { label: `Total ${owingLabel}`, value: rupiah(stats.owing), tone: 'normal' },
          {
            label: `Total ${owingLabel} > 30 hari`,
            value: rupiah(aged.owing),
            tone: aged.owing > 0 ? 'warning' : 'normal'
          }
        ],
        rows: chunk,
        totalRows: rows.length,
        pageNumber: index + 1,
        pageCount: chunks.length
      });
    });
  }

  return pages;
}
