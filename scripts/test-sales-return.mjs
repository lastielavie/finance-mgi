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
import {
  detectTechnicianField,
  resolveTechnicianField,
  forgetTechnicianField
} from '../lib/technician-field.js';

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

test('detectTechnicianField memilih field bernilai nama teknisi', () => {
  const invoice = {
    charField1: 'SERVICE HP',
    charField3: 'Rendi Hidayat',
    charField4: 'Raffi Al Khafidh',
    charField5: 'QRIS',
    charField6: 'N/A'
  };
  assert.equal(detectTechnicianField(invoice)?.name, 'charField3');

  const otherBranch = { charField3: '', charField7: 'Didi Siswandi', charField4: 'Iyas Arya Islama' };
  assert.equal(detectTechnicianField(otherBranch)?.name, 'charField4');
});

test('resolveTechnicianField mengingat pilihan manual per cabang', async () => {
  const branch = `uji-${Date.now()}`;
  const invoice = { charField3: 'Budi', charField4: 'Siti' };

  const first = await resolveTechnicianField(branch, invoice, 'charField4');
  assert.deepEqual(
    { field: first.field, source: first.source },
    { field: 'charField4', source: 'manual' }
  );

  const second = await resolveTechnicianField(branch, invoice, '');
  assert.equal(second.field, 'charField4');
});

test('deteksi otomatis tidak dipersisten antar transaksi', async () => {
  const branch = `auto-${Date.now()}`;
  const first = await resolveTechnicianField(branch, { charField3: 'Didi Siswandi', charField4: 'Raffi Al Khafidh' }, '');
  assert.equal(first.field, 'charField3');

  const second = await resolveTechnicianField(branch, { charField4: 'Raffi Al Khafidh' }, '');
  assert.equal(second.field, 'charField4');
});

test('reset menghapus pilihan manual per cabang', async () => {
  const branch = `reset-${Date.now()}`;
  await resolveTechnicianField(branch, { charField3: 'Didi Siswandi', charField4: 'Raffi Al Khafidh' }, 'charField4');
  await forgetTechnicianField(branch);

  const after = await resolveTechnicianField(branch, { charField3: 'Didi Siswandi', charField4: 'Raffi Al Khafidh' }, '');
  assert.equal(after.field, 'charField3');
});

test('isJasaItem hanya memakai Kategori Barang dari master', () => {
  assert.equal(isJasaItem({ category: 'JASA', itemType: 'NON_INVENTORY', name: 'JS LP ENGSEL' }), true);
  assert.equal(isJasaItem({ category: 'Pendapatan Jasa QC', itemType: '', name: 'QC' }), true);
  // itemType SERVICE bukan jasa: ini item pengiriman di database Jatirawaring.
  assert.equal(
    isJasaItem({
      category: 'CCTV',
      itemType: 'SERVICE',
      name: 'PENGIRIMAN PESANAN (WAJIB DIHAPUS SAAT FAKTUR)'
    }),
    false
  );
  assert.equal(isJasaItem({ category: '', itemType: 'NON_INVENTORY', name: 'JS HP - MATI TOTAL' }), false);
  assert.equal(isJasaItem({ category: 'AKSESORIS', itemType: 'INVENTORY', name: 'LUNA CHARGING CABLE' }), false);
});

test('kategori dari master Barang & Jasa dipakai saat memetakan item', () => {
  const resolved = {
    matchedBy: 'returnNumber',
    invoiceNumber: 'MF-FP.5815',
    attempts: [],
    itemMasters: new Map([
      ['101521', { name: 'JS HP - MATI TOTAL', category: 'JASA', itemType: 'NON_INVENTORY' }],
      ['101734', { name: 'LUNA CHARGING CABLE', category: 'AKSESORIS', itemType: 'INVENTORY' }]
    ]),
    categoryNames: new Map(),
    returns: [
      {
        id: 1,
        number: 'SRT.2026.11.00001',
        doc: {
          number: 'SRT.2026.11.00001',
          invoice: { number: 'MF-FP.5815' },
          detailItem: [
            { item: { id: 101521, itemCategoryId: 152 }, detailName: 'JS HP - MATI TOTAL', totalPrice: 800000 },
            { item: { id: 101734, itemCategoryId: 100 }, detailName: 'LUNA CHARGING CABLE', totalPrice: 20000 }
          ]
        }
      }
    ]
  };

  const result = toSalesReturnResult({ branch: 'test', input: 'MF-FP.5815', resolved, invoice: {} });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].name, 'JS HP - MATI TOTAL');
  assert.equal(result.items[0].category, 'JASA');
  assert.equal(result.items[0].amount, 800000);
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
