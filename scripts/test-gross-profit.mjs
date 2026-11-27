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

test('workbook Gross Profit: sheet 1 rincian per tanggal, sheet 2 total range', async () => {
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

  assert.match(workbook, /name="Detail per Tanggal"/);
  assert.match(workbook, /name="Total"/);
  assert.equal(files.has('xl/worksheets/sheet2.xml'), true);

  // Sheet 1: baris 1 nomor tanggal di C1/E1 (band hijau), baris 2 header.
  assert.match(grossSheet, /<c r="C1" s="49"[^>]*><is><t[^>]*>18<\/t>/);
  assert.match(grossSheet, /<c r="E1" s="49"[^>]*><is><t[^>]*>19<\/t>/);
  assert.match(grossSheet, /<row r="2" ht="20" customHeight="1">/);
  // Nomor tanggal di-merge menutupi pasangan kolom gross/profit.
  assert.match(
    grossSheet,
    /<mergeCells count="2"><mergeCell ref="C1:D1"\/><mergeCell ref="E1:F1"\/><\/mergeCells>/
  );
  // Lebar kolom uang cukup untuk format #,##0.00 (tidak ### di Excel).
  const moneyWidth = Number(/<col min="3" max="3" width="([\d.]+)"/.exec(grossSheet)?.[1] ?? 0);
  assert.ok(moneyWidth >= 14, `lebar kolom gross terlalu kecil: ${moneyWidth}`);
  for (const header of ['No', 'cabang', 'gross', 'profit']) {
    assert.match(grossSheet, new RegExp(`>${header}<`));
  }
  assert.match(grossSheet, />MFlash Cimanggis</);
  assert.match(grossSheet, />MGI LIMA</);
  assert.match(grossSheet, /<v>2761000<\/v>/);
  assert.match(grossSheet, /<v>2268418.29<\/v>/);
  assert.match(grossSheet, /<v>1000000<\/v>/);
  assert.match(grossSheet, /<v>750000<\/v>/);
  assert.match(grossSheet, /<v>-1500.5<\/v>/);
  assert.doesNotMatch(grossSheet, /TOTAL/); // rincian tidak punya baris total
  // Baris kedua (indeks 1) diberi latar zebra: teks 50, nomor 52, uang 51.
  assert.match(grossSheet, /<c r="A4" s="52"><v>2<\/v><\/c>/);
  assert.match(grossSheet, /<c r="B4" s="50"[^>]*><is><t[^>]*>MGI LIMA<\/t>/);

  // Sheet 2: keterangan range di A1 (merge A1:D1), header No/cabang/gross/profit.
  assert.match(profitSheet, /<c r="A1" s="49"[^>]*><is><t[^>]*>range date \(18-19\)<\/t>/);
  assert.match(profitSheet, /<mergeCells count="1"><mergeCell ref="A1:D1"\/><\/mergeCells>/);
  assert.match(profitSheet, /<v>3761000<\/v>/); // gross Cimanggis untuk seluruh range
  assert.match(profitSheet, /<v>3018418.29<\/v>/); // profit Cimanggis
  assert.match(profitSheet, /<v>-1500.5<\/v>/); // profit MGI LIMA
});

test('workbook Gross Profit menaruh Klender di baris pertama', async () => {
  const bytes = await buildGrossProfitWorkbook([
    {
      date: '2026-11-18',
      rows: [
        { branch: 'MFlash Ceger', gross: 1, profit: 1 },
        { branch: 'MFlash Klender', gross: 2, profit: 2 },
        { branch: 'MFlash Bintara', gross: 3, profit: 3 }
      ]
    }
  ]);
  const files = readZip(bytes);
  const sheet = files.get('xl/worksheets/sheet1.xml')?.text ?? '';
  const order = ['MFlash Klender', 'MFlash Ceger', 'MFlash Bintara'].map((name) =>
    sheet.indexOf(`>${name}<`)
  );

  assert.ok(order.every((position) => position >= 0), 'nama cabang tidak ditemukan');
  assert.ok(
    order[0] < order[1] && order[1] < order[2],
    `urutan cabang salah: ${order.join(', ')}`
  );
});

test('workbook Gross Profit melewati tanggal tanpa baris', async () => {
  const bytes = await buildGrossProfitWorkbook([
    { date: '2026-11-18', rows: [] },
    { date: '2026-11-19', rows: [{ branch: 'MFlash Cimanggis', gross: 1, profit: 1 }] }
  ]);
  const files = readZip(bytes);
  const sheet = files.get('xl/worksheets/sheet1.xml')?.text ?? '';

  assert.doesNotMatch(sheet, />18<\/t>/);
  assert.match(sheet, /<c r="C1"[^>]*><is><t[^>]*>19<\/t>/);
  assert.match(sheet, /<v>1<\/v>/);
  assert.equal(files.has('xl/worksheets/sheet2.xml'), true);
});

test('workbook Gross Profit menolak daftar kosong', async () => {
  await assert.rejects(() => buildGrossProfitWorkbook([]), /Belum ada baris/);
  await assert.rejects(() => buildGrossProfitWorkbook([{ date: '2026-11-18', rows: [] }]), /Belum ada baris/);
});

test('workbook Gross Profit: hanya 1 sheet Detail per Tanggal jika tanggal sama (from === to)', async () => {
  const bytes = await buildGrossProfitWorkbook(
    [
      {
        date: '2026-11-18',
        rows: [
          { branch: 'MFlash Cimanggis', gross: 2761000, profit: 2268418.29 }
        ]
      }
    ],
    { from: '2026-11-18', to: '2026-11-18' }
  );
  const files = readZip(bytes);
  const workbook = files.get('xl/workbook.xml')?.text ?? '';

  assert.match(workbook, /name="Detail per Tanggal"/);
  assert.doesNotMatch(workbook, /name="Total"/);
  assert.equal(files.has('xl/worksheets/sheet1.xml'), true);
  assert.equal(files.has('xl/worksheets/sheet2.xml'), false);

  const detailSheet = files.get('xl/worksheets/sheet1.xml')?.text ?? '';
  assert.match(detailSheet, />MFlash Cimanggis</);
  assert.match(detailSheet, /<v>2761000<\/v>/);
  assert.match(detailSheet, /<v>2268418.29<\/v>/);
});

test('workbook Gross Profit: 2 sheet jika rentang tanggal berbeda (from !== to)', async () => {
  const bytes = await buildGrossProfitWorkbook(
    [
      {
        date: '2026-11-18',
        rows: [{ branch: 'MFlash Cimanggis', gross: 1000, profit: 800 }]
      },
      {
        date: '2026-11-19',
        rows: [{ branch: 'MFlash Cimanggis', gross: 2000, profit: 1500 }]
      }
    ],
    { from: '2026-11-18', to: '2026-11-19' }
  );
  const files = readZip(bytes);
  const workbook = files.get('xl/workbook.xml')?.text ?? '';

  assert.match(workbook, /name="Detail per Tanggal"/);
  assert.match(workbook, /name="Total"/);
  assert.equal(files.has('xl/worksheets/sheet1.xml'), true);
  assert.equal(files.has('xl/worksheets/sheet2.xml'), true);
});
