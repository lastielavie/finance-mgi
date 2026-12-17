import test from 'node:test';
import assert from 'node:assert/strict';

import { arDateLabel, buildArWorkbook } from '../lib/ar-export.js';
import { readXlsxWorkbook } from '../lib/xlsx-read.js';

const columns = ['Pelanggan', 'Nomor faktur', 'Tanggal', 'Total', 'Piutang', 'Pembayaran', 'Umur tagihan'];

const groups = [
  {
    name: 'MFlash Ceger',
    rows: [
      ['ANDI', 'MF-FP.1', '01/12/2026', 500000, 200000, 300000, 10],
      ['BUDI', 'MF-FP.2', '02/12/2026', 250000, 250000, 0, 45]
    ]
  },
  {
    name: 'MFlash Bintara',
    rows: [
      ['CITRA', 'MF-FP.3', '03/12/2026', 100000, 40000, 60000, 5]
    ]
  }
];

async function readWorkbook(options) {
  const bytes = buildArWorkbook(columns, groups, options);
  return readXlsxWorkbook(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
}

const cell = (sheet, row, column) => sheet?.[row]?.[column] ?? null;
const formula = (sheet, row, column) => cell(sheet, row, column)?.f ?? null;
const value = (sheet, row, column) => cell(sheet, row, column)?.v ?? null;

test('Dashboard AR: baris Semua Cabang menjumlah kolom yang benar', async () => {
  const wb = await readWorkbook({ kind: 'AR', owingLabel: 'Piutang', asOf: '14/12/2026', formulas: true });
  const sheet = wb.sheets['Dashboard AR'];

  assert.equal(value(sheet, 0, 0), 'AR per tanggal 14/12/2026');
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((column) => value(sheet, 1, column)),
    ['Cabang', 'Jumlah Faktur', 'Total', 'Piutang', 'Pembayaran']
  );

  assert.equal(value(sheet, 2, 0), 'Semua Cabang');

  // Jumlah Faktur di kolom B, Total di C, Piutang di D, Pembayaran di E.
  assert.equal(formula(sheet, 2, 1), 'SUM(B4:B5)');
  assert.equal(formula(sheet, 2, 2), 'SUM(C4:C5)');
  assert.equal(formula(sheet, 2, 3), 'SUM(D4:D5)');
  assert.equal(formula(sheet, 2, 4), 'SUM(E4:E5)');

  // Nilai cache harus sama dengan angka kolom yang dijumlahkan.
  assert.equal(value(sheet, 2, 1), 3);
  assert.equal(value(sheet, 2, 2), 850000);
  assert.equal(value(sheet, 2, 3), 490000);
  assert.equal(value(sheet, 2, 4), 360000);
});

test('Dashboard AP memakai kolom Utang dan rumus total yang sama', async () => {
  const wb = await readWorkbook({ kind: 'AP', owingLabel: 'Utang', asOf: '14/12/2026', formulas: true });
  const sheet = wb.sheets['Dashboard AP'];

  assert.equal(value(sheet, 1, 3), 'Utang');
  assert.equal(formula(sheet, 2, 1), 'SUM(B4:B5)');
  assert.equal(formula(sheet, 2, 2), 'SUM(C4:C5)');
  assert.equal(formula(sheet, 2, 3), 'SUM(D4:D5)');
  assert.equal(formula(sheet, 2, 4), 'SUM(E4:E5)');
  assert.equal(value(sheet, 2, 2), 850000);
  assert.equal(value(sheet, 2, 3), 490000);
});

test('tanpa opsi rumus, baris total berisi angka biasa', async () => {
  const wb = await readWorkbook({ kind: 'AR', owingLabel: 'Piutang', asOf: '14/12/2026' });
  const sheet = wb.sheets['Dashboard AR'];

  assert.equal(formula(sheet, 2, 1), null);
  assert.equal(formula(sheet, 2, 2), null);
  assert.equal(value(sheet, 2, 1), 3);
  assert.equal(value(sheet, 2, 2), 850000);
  assert.equal(value(sheet, 2, 3), 490000);
  assert.equal(value(sheet, 2, 4), 360000);
});

test('All Data: gabungan semua cabang dalam satu tabel setelah dashboard', async () => {
  const wb = await readWorkbook({ kind: 'AR', owingLabel: 'Piutang', asOf: '14/12/2026', formulas: true, allData: true });

  assert.deepEqual(Object.keys(wb.sheets), [
    'Dashboard AR',
    'Dashboard AR > 30 Hari',
    'All Data',
    'MFlash Ceger',
    'MFlash Bintara'
  ]);

  const sheet = wb.sheets['All Data'];
  assert.equal(value(sheet, 0, 0), 'AR per tanggal 14/12/2026');
  assert.equal(value(sheet, 1, 0), 'Semua Cabang — Gabungan');

  // Meta total memakai SUM/SUMIF di dalam sheet (kolom Piutang = F, Umur = H).
  assert.equal(formula(sheet, 2, 1), 'SUM(F7:F9)');
  assert.equal(value(sheet, 2, 1), 490000);
  assert.equal(formula(sheet, 3, 1), 'SUMIF(H7:H9,">30",F7:F9)');
  assert.equal(value(sheet, 3, 1), 250000);

  // Header di baris 6 (indeks 5): Cabang + kolom laporan.
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7].map((column) => value(sheet, 5, column)),
    ['Cabang', ...columns]
  );

  // Data mulai baris 7 (indeks 6), urutan cabang lalu baris cabangnya.
  assert.deepEqual(
    [0, 1, 2, 4, 5].map((column) => value(sheet, 6, column)),
    ['MFlash Ceger', 'ANDI', 'MF-FP.1', 500000, 200000]
  );
  assert.equal(formula(sheet, 6, 6), 'E7-F7');
  assert.equal(value(sheet, 6, 6), 300000);
  assert.equal(value(sheet, 7, 0), 'MFlash Ceger');
  assert.equal(value(sheet, 7, 2), 'MF-FP.2');
  assert.equal(formula(sheet, 7, 6), 'E8-F8');
  assert.equal(value(sheet, 8, 0), 'MFlash Bintara');
  assert.equal(value(sheet, 8, 2), 'MF-FP.3');
});

test('tanpa opsi allData, sheet All Data tidak dibuat', async () => {
  const wb = await readWorkbook({ kind: 'AR', owingLabel: 'Piutang', asOf: '14/12/2026', formulas: true });
  assert.equal(wb.sheets['All Data'], undefined);
  assert.deepEqual(Object.keys(wb.sheets), [
    'Dashboard AR',
    'Dashboard AR > 30 Hari',
    'MFlash Ceger',
    'MFlash Bintara'
  ]);
});

test('arDateLabel menambah satu hari seperti laporan AR H+1', () => {
  assert.equal(arDateLabel('2026-12-13'), '14/12/2026');
  assert.equal(arDateLabel('2026-12-31'), '01/01/2027');
  assert.equal(arDateLabel(''), '');
});
