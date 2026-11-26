// Tes logika Gross Profit tanpa memanggil Accurate.
// Jalankan: node --test scripts/test-gross-profit.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';

import {
  accurateDateFromIso,
  enumerateDates,
  MAX_GROSS_PROFIT_DAYS,
  summarizeProfitLoss
} from '../lib/gross-profit.js';
import {
  buildGrossProfitWorkbook,
  grossProfitFileName
} from '../lib/gross-profit-export.js';

// Baca isi ZIP hasil ekspor (tersimpan tanpa kompresi atau DEFLATE).
function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map();
  const decoder = new TextDecoder();
  let offset = 0;

  while (offset + 30 <= bytes.length && view.getUint32(offset, true) === 0x04034b50) {
    const method = view.getUint16(offset + 8, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLength = view.getUint16(offset + 26, true);
    const extraLength = view.getUint16(offset + 28, true);
    const name = decoder.decode(bytes.subarray(offset + 30, offset + 30 + nameLength));
    const start = offset + 30 + nameLength + extraLength;
    const payload = bytes.subarray(start, start + compressedSize);
    const data = method === 8 ? inflateRawSync(payload) : payload;

    files.set(name, { text: decoder.decode(data), method });
    offset = start + compressedSize;
  }

  return files;
}

const profitLossRows = [
  // Akun induk: nilainya sudah mencakup anak, jadi tidak boleh dijumlahkan.
  { accountNo: '4000', accountType: 'REVENUE', amount: 2761000, isParent: true },
  { accountNo: '400003', accountType: 'REVENUE', amount: 1395000, isParent: false },
  { accountNo: '400004', accountType: 'REVENUE', amount: 681000, isParent: false },
  { accountNo: '400051', accountType: 'REVENUE', amount: 685000, isParent: false },
  // Diskon/retur masuk REVENUE dan mengurangi pendapatan bersih.
  { accountNo: '410001', accountType: 'REVENUE', amount: -10000, isParent: false },
  { accountNo: '5101', accountType: 'COST_OF_GOOD_SOLD', amount: 492581.71, isParent: true },
  { accountNo: '510103', accountType: 'COST_OF_GOOD_SOLD', amount: 239500, isParent: false },
  { accountNo: '510104', accountType: 'COST_OF_GOOD_SOLD', amount: 253081.71, isParent: false },
  // Bukan bagian laba kotor.
  { accountNo: '6101', accountType: 'EXPENSE', amount: 999999, isParent: false },
  { accountNo: '7101', accountType: 'OTHER_INCOME', amount: 50000, isParent: false }
];

test('summarizeProfitLoss hanya menjumlahkan akun anak', () => {
  const summary = summarizeProfitLoss(profitLossRows);

  assert.equal(summary.gross, 2751000);
  assert.equal(summary.cogs, 492581.71);
  assert.equal(summary.profit, 2258418.29);
});

test('summarizeProfitLoss mengabaikan akun induk dan tipe di luar laba kotor', () => {
  const parentsOnly = [
    { accountNo: '4000', accountType: 'REVENUE', amount: 9999999, isParent: true },
    { accountNo: '5101', accountType: 'COST_OF_GOOD_SOLD', amount: 8888888, isParent: true },
    { accountNo: '6101', accountType: 'EXPENSE', amount: 7777777, isParent: false }
  ];

  assert.deepEqual(summarizeProfitLoss(parentsOnly), { gross: 0, cogs: 0, profit: 0 });
});

test('summarizeProfitLoss membulatkan hasil ke dua desimal', () => {
  const summary = summarizeProfitLoss([
    { accountType: 'REVENUE', amount: 0.1, isParent: false },
    { accountType: 'REVENUE', amount: 0.2, isParent: false },
    { accountType: 'COST_OF_GOOD_SOLD', amount: 0.05, isParent: false }
  ]);

  assert.equal(summary.gross, 0.3);
  assert.equal(summary.cogs, 0.05);
  assert.equal(summary.profit, 0.25);
});

test('accurateDateFromIso mengubah ISO ke dd/mm/yyyy', () => {
  assert.equal(accurateDateFromIso('2026-11-18'), '18/11/2026');
  assert.equal(accurateDateFromIso(''), '');
  assert.equal(accurateDateFromIso('18/11/2026'), '');
});

test('enumerateDates membuat satu tanggal per hari, inklusif', () => {
  assert.deepEqual(enumerateDates('2026-11-18', '2026-11-20'), [
    '2026-11-18',
    '2026-11-19',
    '2026-11-20'
  ]);
  assert.deepEqual(enumerateDates('2026-11-18', '2026-11-18'), ['2026-11-18']);
  // Lewat batas bulan dan tahun.
  assert.deepEqual(enumerateDates('2026-12-31', '2027-01-01'), ['2026-12-31', '2027-01-01']);
  assert.deepEqual(enumerateDates('2026-11-20', '2026-11-18'), []);
  assert.deepEqual(enumerateDates('', ''), []);
});

test('MAX_GROSS_PROFIT_DAYS membatasi satu bulan', () => {
  assert.equal(MAX_GROSS_PROFIT_DAYS, 31);
  assert.equal(enumerateDates('2026-11-01', '2026-12-02').length, 32);
});

test('grossProfitFileName memakai cabang atau semua-cabang', () => {
  assert.equal(
    grossProfitFileName({ branches: ['cimanggis'], from: '2026-11-18', to: '2026-11-18' }),
    'gross-profit-cimanggis-2026-11-18.xlsx'
  );
  assert.equal(
    grossProfitFileName({ branches: ['cimanggis', 'mgi-lima'], from: '2026-11-01', to: '2026-11-18' }),
    'gross-profit-semua-cabang-2026-11-01_2026-11-18.xlsx'
  );
});

test('workbook Gross Profit memakai pivot cabang x tanggal di dua sheet', async () => {
  const bytes = await buildGrossProfitWorkbook([
    {
      date: '2026-11-18',
      rows: [
        { branch: 'MFlash Cimanggis', gross: 2761000, profit: 2268418.29 },
        { branch: 'MGI LIMA', gross: 0, profit: -1500.5 }
      ]
    },
    {
      date: '2026-11-19',
      rows: [{ branch: 'MFlash Cimanggis', gross: 1000000, profit: 750000 }]
    }
  ]);
  const files = readZip(bytes);

  const grossSheet = files.get('xl/worksheets/sheet1.xml')?.text ?? '';
  const profitSheet = files.get('xl/worksheets/sheet2.xml')?.text ?? '';
  const workbook = files.get('xl/workbook.xml')?.text ?? '';

  assert.match(workbook, /name="Gross"/);
  assert.match(workbook, /name="Profit"/);
  assert.equal(files.has('xl/worksheets/sheet2.xml'), true);

  // Baris pertama tiap sheet adalah judul metrik, baru header tanggal di bawahnya.
  assert.match(grossSheet, /<row r="1" ht="24" customHeight="1"><c r="A1"[^>]*>[\s\S]*?>Gross</);
  assert.match(profitSheet, /<row r="1" ht="24" customHeight="1"><c r="A1"[^>]*>[\s\S]*?>Profit</);
  assert.match(grossSheet, /s="8"\/>/); // banner judul menutup seluruh kolom

  // Header: Cabang | tanggal | tanggal | TOTAL.
  for (const header of ['Cabang', '2026-11-18', '2026-11-19', 'TOTAL']) {
    assert.match(grossSheet, new RegExp(`>${header}<`));
  }
  assert.match(grossSheet, />MFlash Cimanggis</);
  assert.match(grossSheet, />MGI LIMA</);
  assert.match(grossSheet, /<v>2761000<\/v>/);
  assert.match(grossSheet, /<v>1000000<\/v>/);
  assert.match(grossSheet, /<v>3761000<\/v>/); // total Cimanggis + kolom TOTAL tanggal
  assert.doesNotMatch(grossSheet, /<v>2268418.29<\/v>/); // Profit tidak ikut di sheet Gross

  // Sheet Profit memakai layout yang sama dengan nilai profit.
  for (const header of ['Cabang', '2026-11-18', '2026-11-19', 'TOTAL']) {
    assert.match(profitSheet, new RegExp(`>${header}<`));
  }
  assert.match(profitSheet, /<v>2268418.29<\/v>/);
  assert.match(profitSheet, /<v>750000<\/v>/);
  assert.match(profitSheet, /<v>-1500.5<\/v>/);
  assert.match(profitSheet, /<v>3018418.29<\/v>/); // total profit Cimanggis
  assert.match(profitSheet, /<v>3016917.79<\/v>/); // TOTAL semua cabang

  // Baris TOTAL diberi gaya khusus (s=4 teks, s=5 angka).
  assert.match(grossSheet, /s="4" t="inlineStr"/);
  assert.match(grossSheet, /s="5"><v>3761000<\/v>/);
});

test('workbook Gross Profit melewati tanggal tanpa baris', async () => {
  const bytes = await buildGrossProfitWorkbook([
    { date: '2026-11-18', rows: [] },
    { date: '2026-11-19', rows: [{ branch: 'MFlash Cimanggis', gross: 1, profit: 1 }] }
  ]);
  const files = readZip(bytes);
  const sheet = files.get('xl/worksheets/sheet1.xml')?.text ?? '';

  assert.doesNotMatch(sheet, />2026-11-18</);
  assert.match(sheet, />2026-11-19</);
  assert.equal(files.has('xl/worksheets/sheet2.xml'), true);
});

test('workbook Gross Profit menolak daftar kosong', async () => {
  await assert.rejects(() => buildGrossProfitWorkbook([]), /Belum ada baris/);
  await assert.rejects(() => buildGrossProfitWorkbook([{ date: '2026-11-18', rows: [] }]), /Belum ada baris/);
});
