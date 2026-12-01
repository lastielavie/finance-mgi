// Tes logika Faktur Pembelian tanpa memanggil Accurate.
// Jalankan: node --test scripts/test-purchase.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';

import {
  fetchPurchaseInvoiceDetail,
  isoFromAccurate,
  parseInvoiceIdsParam,
  toPurchaseRows
} from '../lib/purchase.js';
import { REPORT_SOURCES } from '../lib/mapping.js';
import {
  buildPurchaseWorkbook,
  excelSerialFromIsoDate,
  purchaseFileName
} from '../lib/purchase-export.js';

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

test('parseInvoiceIdsParam membersihkan daftar id muat ulang', () => {
  assert.deepEqual(parseInvoiceIdsParam('12, 34,12, ,'), ['12', '34']);
  assert.deepEqual(parseInvoiceIdsParam(''), []);
  assert.deepEqual(parseInvoiceIdsParam(null), []);
  assert.equal(parseInvoiceIdsParam('12,abc'), null);
  assert.equal(parseInvoiceIdsParam('12;34'), null);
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

test('laporan faktur pembelian menyertakan ID internal tersembunyi', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        s: true,
        sp: { pageCount: 1 },
        d: [{ ...invoice, id: 12345, totalAmount: 256000, primeOwing: 128000 }]
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );

  try {
    const rows = await REPORT_SOURCES['faktur-pembelian-belum-lunas'](
      { host: 'https://accurate.example', apiToken: 'test-token', signatureSecret: 'test-secret' },
      {}
    );

    assert.equal(rows.length, 1);
    assert.equal(rows[0].length, 8);
    assert.deepEqual(rows[0][7], { accurateId: '12345' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rincian pembelian langsung memakai ID internal tanpa mencari semua halaman', async () => {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requests.push(new URL(input));
    return new Response(
      JSON.stringify({
        s: true,
        d: {
          ...invoice,
          subTotal: 256000,
          totalAmount: 256000,
          primeOwing: 128000
        }
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const result = await fetchPurchaseInvoiceDetail(
      { host: 'https://accurate.example', apiToken: 'test-token', signatureSecret: 'test-secret' },
      invoice.number,
      '12345'
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].pathname, '/accurate/api/purchase-invoice/detail.do');
    assert.equal(requests[0].searchParams.get('id'), '12345');
    assert.equal(result.invoice.number, invoice.number);
    assert.equal(result.items.length, invoice.detailItem.length);
  } finally {
    globalThis.fetch = originalFetch;
  }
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

test('workbook berisi header dan baris', async () => {
  const bytes = await buildPurchaseWorkbook(
    toPurchaseRows(invoice, categories).map((row) => ({ ...row, branch: 'CIMANGGIS' }))
  );
  assert.ok(bytes instanceof Uint8Array);
  assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');

  const files = readZip(bytes);
  const sheet = files.get('xl/worksheets/sheet1.xml').text;
  const strings = files.get('xl/sharedStrings.xml').text;

  assert.match(files.get('xl/workbook.xml').text, /name="Database"/);
  assert.match(sheet, /showGridLines="0"/);
  assert.match(strings, /Nama Kategori Barang/);
  assert.match(strings, /PI\.2026\.11\.00031/);
  assert.match(strings, /CIMANGGIS/);
});

test('workbook memakai format tanggal dan shared strings seperti file contoh', async () => {
  const bytes = await buildPurchaseWorkbook(
    toPurchaseRows(invoice, categories).map((row, index) => ({ ...row, branch: index ? 'CEGER' : 'CIMANGGIS' }))
  );
  const files = readZip(bytes);
  const sheet = files.get('xl/worksheets/sheet1.xml');

  assert.match(files.get('[Content_Types].xml').text, /PartName="\/xl\/sharedStrings\.xml"/);
  assert.match(files.get('xl/styles.xml').text, /formatCode="dd mmm yyyy"/);
  assert.match(files.get('xl/styles.xml').text, /formatCode="d mmm yyyy"/);
  assert.match(sheet.text, /<c r="B2" s="5"><v>46343<\/v><\/c>/);
  assert.match(sheet.text, /<autoFilter ref="\$A\$1:\$J\$3"\/>/);
  assert.doesNotMatch(sheet.text, /inlineStr/);
  assert.equal(sheet.method, 8);
});
