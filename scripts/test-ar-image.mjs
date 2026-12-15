import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AR_IMAGE_ROWS_PER_PAGE,
  arBranchSlug,
  arColumnWidths,
  arImageFileName,
  chunkRows,
  formatArImageCell,
  prepareArBranchPages
} from '../lib/ar-image.js';

const columns = ['Pelanggan', 'Nomor faktur', 'Tanggal', 'Total', 'Piutang', 'Pembayaran', 'Umur tagihan'];

const cegerRows = [
  ['ANDI', 'MF-FP.1', '01/12/2026', 500000, 200000, 300000, 10],
  ['BUDI', 'MF-FP.2', '02/12/2026', 250000, 250000, 0, 45]
];

const groups = [
  { name: 'MFlash Ceger', rows: cegerRows },
  { name: 'MFlash Bintara', rows: [] }
];

const manyRows = (count) =>
  Array.from({ length: count }, (_, index) => [
    `PELANGGAN ${index + 1}`,
    `MF-FP.${index + 1}`,
    '01/12/2026',
    100000,
    50000,
    50000,
    5
  ]);

test('cabang tanpa faktur dilewati dan ringkasan memakai piutang cabang itu', () => {
  const pages = prepareArBranchPages(columns, groups, { asOf: '14/12/2026' });

  assert.equal(pages.length, 1);
  const [page] = pages;
  assert.equal(page.branch, 'MFlash Ceger');
  assert.equal(page.fileName, '01-mflash-ceger.jpg');
  assert.equal(page.branchOrder, 1);
  assert.equal(page.title, 'AR per tanggal 14/12/2026');
  assert.equal(page.subtitle, 'MFlash Ceger');
  assert.equal(page.totalRows, 2);
  assert.equal(page.pageNumber, 1);
  assert.equal(page.pageCount, 1);

  assert.deepEqual(
    page.meta.map((item) => [item.label, item.value]),
    [
      ['Total Piutang', 'Rp 450.000'],
      ['Total Piutang > 30 hari', 'Rp 250.000']
    ]
  );
  assert.equal(page.meta[1].tone, 'warning');
});

test('sel diformat seperti tampilan Excel dan baris > 30 hari ditandai', () => {
  const [page] = prepareArBranchPages(columns, [groups[0]], { asOf: '14/12/2026' });

  assert.deepEqual(page.rows[0].cells, ['ANDI', 'MF-FP.1', '01/12/2026', 'Rp 500.000', 'Rp 200.000', 'Rp 300.000', '10 hari']);
  assert.deepEqual(page.rows.map((row) => row.over30), [false, true]);
});

test('cabang panjang dipecah dengan header berulang dan nama berkas bernomor', () => {
  const pages = prepareArBranchPages(columns, [{ name: 'MFlash Ceger', rows: manyRows(33) }], {
    asOf: '14/12/2026'
  });

  assert.equal(pages.length, 2);
  assert.equal(pages[0].rows.length, AR_IMAGE_ROWS_PER_PAGE);
  assert.equal(pages[1].rows.length, 1);
  assert.deepEqual(pages.map((page) => page.fileName), ['01-mflash-ceger-1.jpg', '01-mflash-ceger-2.jpg']);
  assert.deepEqual(pages.map((page) => page.pageCount), [2, 2]);
  assert.deepEqual(pages[0].headers, columns);
  assert.deepEqual(pages[1].headers, columns);
  assert.equal(pages[1].totalRows, 33);
});

test('jumlah baris kelipatan batas halaman tidak menyisakan halaman kosong', () => {
  const pages = prepareArBranchPages(columns, [{ name: 'MFlash Ceger', rows: manyRows(64) }]);
  const [page] = pages;

  assert.equal(pages.length, 2);
  assert.deepEqual(pages.map((item) => item.rows.length), [32, 32]);
  assert.equal(page.title, 'AR');
});

test('nama cabang dijadikan slug yang aman untuk berkas', () => {
  assert.equal(arBranchSlug('MFlash Ceger'), 'mflash-ceger');
  assert.equal(arBranchSlug('M-Flash / Bintara Utara'), 'm-flash-bintara-utara');
  assert.equal(arBranchSlug('  Café  MGI  '), 'cafe-mgi');
  assert.equal(arBranchSlug(''), '');
  assert.equal(arImageFileName('', 1, 1), 'cabang.jpg');
  assert.equal(arImageFileName('', 2, 3), 'cabang-2.jpg');
  assert.equal(arImageFileName('Klender', 1, 1, 1, 2), '01-klender.jpg');
  assert.equal(arImageFileName('Klender', 2, 3, 10, 2), '10-klender-2.jpg');
});

test('nomor urut mengikuti urutan cabang, cabang kosong dilewati', () => {
  const pages = prepareArBranchPages(columns, [
    { name: 'Klender', rows: [] },
    { name: 'Bintara', rows: cegerRows },
    { name: 'Ceger', rows: cegerRows }
  ]);

  assert.deepEqual(pages.map((page) => page.fileName), [
    '01-bintara.jpg',
    '02-ceger.jpg'
  ]);
  assert.deepEqual(pages.map((page) => page.branchOrder), [1, 2]);
});

test('nomor dua digit menjaga urutan saat cabang sepuluh atau lebih', () => {
  const branches = Array.from({ length: 10 }, (_, index) => ({
    name: `Cabang ${index + 1}`,
    rows: cegerRows
  }));
  const pages = prepareArBranchPages(columns, branches);

  assert.equal(pages.length, 10);
  assert.equal(pages[0].fileName, '01-cabang-1.jpg');
  assert.equal(pages[9].fileName, '10-cabang-10.jpg');
});

test('lebar kolom proporsional dan totalnya 1', () => {
  const widths = arColumnWidths(columns);
  const sum = widths.reduce((total, width) => total + width, 0);

  assert.equal(widths.length, columns.length);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  // Nomor faktur lebih lebar daripada umur tagihan.
  assert.ok(widths[1] > widths[6]);
});

test('formatArImageCell menangani umur kosong dan pembulatan uang', () => {
  assert.equal(formatArImageCell('Umur tagihan', ''), '');
  assert.equal(formatArImageCell('Umur tagihan', 0), '');
  assert.equal(formatArImageCell('Umur tagihan', '12'), '12 hari');
  assert.equal(formatArImageCell('Total', '1.234.567,4'), 'Rp 1.234.567');
  assert.equal(formatArImageCell('Pelanggan', '  PT   ANDI  '), 'PT ANDI');
});

test('chunkRows menjaga sisa baris terakhir', () => {
  assert.deepEqual(chunkRows([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(chunkRows([], 2), []);
  assert.deepEqual(chunkRows([1, 2], 0), [[1, 2]]);
});
