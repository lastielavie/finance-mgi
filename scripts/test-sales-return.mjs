// Tes pemetaan Retur Penjualan tanpa memanggil Accurate.
// Jalankan: node --test scripts/test-sales-return.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  extractTechnician,
  isJasaItem,
  toSalesReturnResult
} from '../lib/sales-return.js';
import { parseSalesReturnNumbers } from '../api/report.js';

const invoice = {
  number: 'FJ-2601-0099',
  customer: { name: 'Andi' },
  customField: [
    { name: 'Teknisi', value: 'Budi Santoso' },
    { name: 'Sumber', value: 'Tokopedia' }
  ]
};

test('parseSalesReturnNumbers menerima banyak nomor dari paste', () => {
  const req = {
    query: { numbers: 'MF-FP.28575\nMF-FP.28449, MF-FP.28038;MF-FP.28575\n' }
  };
  assert.deepEqual(parseSalesReturnNumbers(req), [
    'MF-FP.28575',
    'MF-FP.28449',
    'MF-FP.28038'
  ]);
});

test('parseSalesReturnNumbers still menerima parameter number tunggal', () => {
  assert.deepEqual(parseSalesReturnNumbers({ query: { number: ' SRT.2026.11.00002 ' } }), [
    'SRT.2026.11.00002'
  ]);
});

test('extractTechnician mengambil custom field bernama teknisi', () => {
  assert.deepEqual(extractTechnician(invoice), {
    technician: 'Budi Santoso',
    field: 'Teknisi'
  });
});

test('extractTechnician memakai hint saat nama field berbeda', () => {
  const mapInvoice = { customFields: { 'Nama Teknisi Service': 'Siti' } };
  assert.deepEqual(extractTechnician(mapInvoice, 'teknisi'), {
    technician: 'Siti',
    field: 'Nama Teknisi Service'
  });
});

test('extractTechnician jatuh ke catatan bila tidak ada custom field', () => {
  const noted = { description: 'Garansi\nTeknisi: Rudi\nCatatan lain' };
  assert.equal(extractTechnician(noted).technician, 'Rudi');
});

test('extractTechnician memakai charField3 pada faktur Accurate', () => {
  const accurateInvoice = {
    charField1: 'SERVICE HP',
    charField3: 'Didi Siswandi',
    charField4: 'Raffi Al Khafidh',
    charField5: 'QRIS'
  };
  assert.deepEqual(extractTechnician(accurateInvoice), {
    technician: 'Didi Siswandi',
    field: 'charField3'
  });
});

test('isJasaItem mengenali kategori jasa, tipe service, dan nama', () => {
  assert.equal(isJasaItem({ category: 'Jasa Service HP', itemType: '', name: 'Ganti LCD' }), true);
  assert.equal(isJasaItem({ category: '', itemType: 'SERVICE', name: 'Service' }), true);
  assert.equal(isJasaItem({ category: '', itemType: '', name: 'Jasa Pasang' }), true);
  assert.equal(isJasaItem({ category: 'Barang', itemType: 'INVENTORY', name: 'Kabel' }), false);
});

test('toSalesReturnResult hanya mengembalikan item jasa dan teknisi faktur', () => {
  const resolved = {
    matchedBy: 'invoiceNumber',
    invoiceNumber: 'FJ-2601-0099',
    attempts: [],
    returns: [
      {
        id: 10,
        number: 'RPH-001',
        doc: {
          number: 'RPH-001',
          invoiceNumber: 'FJ-2601-0099',
          transDate: '24/11/2026',
          customer: { name: 'Andi' },
          totalAmount: 200000,
          detailItem: [
            {
              detailName: 'Ganti LCD',
              quantity: 1,
              unitPrice: 150000,
              totalPrice: 150000,
              item: { no: 'JASA-01', name: 'Ganti LCD', itemCategory: { name: 'JASA' } }
            },
            {
              detailName: 'Kabel USB',
              quantity: 2,
              unitPrice: 25000,
              totalPrice: 50000,
              item: { no: 'BRG-09', name: 'Kabel USB', itemCategory: { name: 'Barang' } }
            }
          ]
        }
      }
    ]
  };

  const result = toSalesReturnResult({
    branch: 'mflash',
    input: 'FJ-2601-0099',
    resolved,
    invoice
  });

  assert.equal(result.matchedBy, 'invoiceNumber');
  assert.equal(result.invoice.technician, 'Budi Santoso');
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].name, 'Ganti LCD');
  assert.equal(result.items[0].amount, 150000);
  assert.equal(result.total, 150000);
  assert.equal(result.notes.length, 0);
});

test('toSalesReturnResult memetakan itemCategoryId ke nama kategori', () => {
  const resolved = {
    matchedBy: 'returnNumber',
    invoiceNumber: 'MF-FP.0120',
    attempts: [],
    categoryNames: new Map([['152', 'JASA'], ['100', 'AKSESORIS']]),
    returns: [
      {
        id: 100,
        number: 'SRT.2026.11.00002',
        doc: {
          number: 'SRT.2026.11.00002',
          invoice: { number: 'MF-FP.0120' },
          detailItem: [
            {
              detailName: 'JS CCTV INSTALLASI - NORMAL',
              quantity: 1,
              totalPrice: 100000,
              item: { itemCategoryId: 152, itemType: 'NON_INVENTORY' }
            }
          ]
        }
      }
    ]
  };

  const result = toSalesReturnResult({ branch: 'cimanggis', input: 'MF-FP.0120', resolved, invoice: {} });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].category, 'JASA');
  assert.equal(result.items[0].amount, 100000);
});

test('toSalesReturnResult mencatat catatan bila item jasa tidak ada', () => {
  const resolved = {
    matchedBy: 'returnNumber',
    invoiceNumber: 'FJ-1',
    attempts: [],
    returns: [
      {
        id: 1,
        number: 'RPH-2',
        doc: {
          number: 'RPH-2',
          invoiceNumber: 'FJ-1',
          detailItem: [
            { detailName: 'Kabel', totalPrice: 10000, item: { itemCategory: { name: 'Barang' } } }
          ]
        }
      }
    ]
  };

  const result = toSalesReturnResult({
    branch: 'mflash',
    input: 'RPH-2',
    resolved,
    invoice: {}
  });

  assert.equal(result.items.length, 0);
  assert.ok(result.notes.some((note) => note.includes('kategori jasa')));
  assert.ok(result.notes.some((note) => note.includes('teknisi')));
});
