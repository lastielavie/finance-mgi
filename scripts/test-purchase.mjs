// Tes logika Faktur Pembelian tanpa memanggil Accurate.
// Jalankan: node --test scripts/test-purchase.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isoFromAccurate, toPurchaseRows } from '../lib/purchase.js';
import {
  buildPurchaseWorkbook,
  excelSerialFromIsoDate,
  purchaseFileName
} from '../lib/purchase-export.js';

const categories = new Map([
  ['154', 'SPAREPART'],
  ['100', 'AKSESORIS']
]);

const invoice = {
  number: 'PI.2026.11.00031',
  transDate: '17/11/2026',
  vendor: { name: 'SHOPEE' },
  status: 'PAID',
  statusName: 'Lunas',
  detailItem: [
    {
      detailName: 'LCD.. SAM A23 4G',
      quantity: 2,
      unitPrice: 127500,
      item: { no: '100169', itemCategoryId: 154 }
    },
    {
      detailName: '',
      quantity: 1,
      unitPrice: 1000,
      item: { no: 'LCD-0062', name: 'Nama cadangan', itemCategoryId: 100 }
    }
  ]
};

test('isoFromAccurate menerima dd/mm/yyyy dan ISO', () => {
  assert.equal(isoFromAccurate('17/11/2026'), '2026-11-17');
  assert.equal(isoFromAccurate('2026-11-17'), '2026-11-17');
  assert.equal(isoFromAccurate(''), '');
});

test('toPurchaseRows memetakan kolom laporan Accurate', () => {
  const rows = toPurchaseRows(invoice, categories);

  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    date: '2026-11-17',
    number: 'PI.2026.11.00031',
    category: 'SPAREPART',
    code: '100169',
    name: 'LCD.. SAM A23 4G',
    quantity: 2,
    price: 127500,
    vendor: 'SHOPEE',
    status: 'Lunas'
  });
  assert.equal(rows[1].category, 'AKSESORIS');
  assert.equal(rows[1].name, 'Nama cadangan');
});

test('status jatuh ke kode kalau statusName kosong', () => {
  const rows = toPurchaseRows({ ...invoice, statusName: '', detailItem: invoice.detailItem.slice(0, 1) }, categories);
  assert.equal(rows[0].status, 'Lunas');
});

test('tanggal menjadi serial Excel yang sama dengan file Accurate', () => {
  assert.equal(excelSerialFromIsoDate('2026-10-01'), 46296);
  assert.equal(excelSerialFromIsoDate('2026-11-17'), 46343);
  assert.equal(excelSerialFromIsoDate('bukan tanggal'), null);
});

test('nama file membedakan satu cabang dan gabungan', () => {
  assert.equal(
    purchaseFileName({ branches: ['cimanggis'], from: '2026-11-01', to: '2026-11-18' }),
    'purchase-cimanggis-2026-11-01_2026-11-18.xlsx'
  );
  assert.equal(
    purchaseFileName({ branches: ['cimanggis', 'ceger'], from: '2026-10-01', to: '2026-10-31' }),
    'purchase-semua-cabang-2026-10-01_2026-10-31.xlsx'
  );
  assert.equal(
    purchaseFileName({ branches: ['cimanggis'], from: '2026-11-18', to: '2026-11-18' }),
    'purchase-cimanggis-2026-11-18.xlsx'
  );
});

test('workbook berisi header dan baris', () => {
  const bytes = buildPurchaseWorkbook(toPurchaseRows(invoice, categories).map((row) => ({ ...row, branch: 'CIMANGGIS' })));
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');

  const xml = new TextDecoder().decode(bytes);
  assert.match(xml, /name="Database"/);
  assert.match(xml, /showGridLines="0"/);
  assert.match(xml, /Nama Kategori Barang/);
  assert.match(xml, /PI\.2026\.11\.00031/);
  assert.match(xml, /CIMANGGIS/);
});

test('workbook memakai format tanggal dan shared strings seperti file contoh', () => {
  const bytes = buildPurchaseWorkbook(
    toPurchaseRows(invoice, categories).map((row, index) => ({ ...row, branch: index ? 'CEGER' : 'CIMANGGIS' }))
  );
  const xml = new TextDecoder().decode(bytes);

  assert.match(xml, /PartName="\/xl\/sharedStrings\.xml"/);
  assert.match(xml, /formatCode="dd mmm yyyy"/);
  assert.match(xml, /formatCode="d mmm yyyy"/);
  assert.match(xml, /<c r="B2" s="5"><v>46343<\/v><\/c>/);
  assert.match(xml, /<autoFilter ref="\$A\$1:\$J\$3"\/>/);
  assert.doesNotMatch(xml, /inlineStr/);
});
