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

test('arDateLabel menambah satu hari seperti laporan AR H+1', () => {
  assert.equal(arDateLabel('2026-12-13'), '14/12/2026');
  assert.equal(arDateLabel('2026-12-31'), '01/01/2027');
  assert.equal(arDateLabel(''), '');
});
