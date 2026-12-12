import test from 'node:test';
import assert from 'node:assert/strict';

import {
  handleBagiHasilAccurate,
  isoFromAccurate,
  listSalesInvoices,
  resolveFieldMap,
  toBagiHasilRows,
  validateRange
} from '../lib/bagi-hasil-accurate.js';

const invoice = {
  number: 'MF-FP.1',
  transDate: '24/11/2026',
  customer: { name: 'BUDI', no: 'C-1', category: { name: 'RETAIL' } },
  salesCategory: { name: 'SERVICE HANDPHONE' },
  charField3: 'EKO RISDIYANTORO JATIMULYA',
  charField4: 'RAHMAT ABDILAH',
  charField5: 'LCD',
  charField6: 'XIAOMI',
  charField7: 'redmi a7 pro',
  detailItem: [
    {
      detailName: 'GANTI LCD',
      quantity: 1,
      unitPrice: 500000,
      totalPrice: 500000,
      item: { no: 'JASA-1', itemCategoryId: 9 }
    },
    {
      detailName: 'PARFUM',
      quantity: 2,
      unitPrice: 10000,
      totalPrice: 18000,
      item: { no: 'AKS-1', itemCategoryId: 3 }
    }
  ]
};

const categories = new Map([
  ['9', 'Jasa'],
  ['3', 'Aksesoris']
]);

const fields = {
  teknisi: 'charField3',
  kerusakan: 'charField5',
  merk: 'charField6',
  tipe: 'charField7',
  admin: 'charField4'
};

test('validateRange menerima rentang wajar dan menolak format/urutan salah', () => {
  assert.equal(validateRange('2026-11-24', '2026-12-23'), '');
  assert.match(validateRange('24/11/2026', '2026-12-23'), /YYYY-MM-DD/);
  assert.match(validateRange('2026-12-23', '2026-11-24'), /sebelum/);
  assert.match(validateRange('2026-01-01', '2026-06-01'), /maksimal/);
});

test('isoFromAccurate menerima dd/mm/yyyy dan ISO', () => {
  assert.equal(isoFromAccurate('24/11/2026'), '2026-11-24');
  assert.equal(isoFromAccurate('2026-11-24'), '2026-11-24');
  assert.equal(isoFromAccurate(''), '');
});

test('resolveFieldMap hanya menerima kunci charField/customField', () => {
  const map = resolveFieldMap({ teknisi: 'charField7', kerusakan: 'bukanField' });
  assert.equal(map.teknisi, 'charField7');
  assert.equal(map.kerusakan, '');
  assert.equal(map.merk, '');
});

test('resolveFieldMap memakai environment bila UI kosong', () => {
  process.env.ACCURATE_BAGI_HASIL_KERUSAKAN_FIELD = 'charField8';
  try {
    assert.equal(resolveFieldMap({}).kerusakan, 'charField8');
  } finally {
    delete process.env.ACCURATE_BAGI_HASIL_KERUSAKAN_FIELD;
  }
});

test('toBagiHasilRows memetakan kolom Rincian Faktur Penjualan', () => {
  const rows = toBagiHasilRows(invoice, categories, {
    technicianField: 'charField3',
    fieldMap: fields
  });

  assert.equal(rows.length, 2);

  const [jasa, aksesoris] = rows;
  assert.equal(jasa['TGL FAKTUR'], '24/11/2026');
  assert.equal(jasa['NO FAKTUR'], 'MF-FP.1');
  assert.equal(jasa['KATEGORI BARANG'], 'Jasa');
  assert.equal(jasa['NAMA BARANG'], 'GANTI LCD');
  assert.equal(jasa['KODE BARANG'], 'JASA-1');
  assert.equal(jasa.QTY, 1);
  assert.equal(jasa['TOTAL HARGA'], 500000);
  assert.equal(jasa['NAMA TEKNISI'], 'EKO RISDIYANTORO JATIMULYA');
  assert.equal(jasa['NAMA TEKNISI (FINAL)'], 'EKO RISDIYANTORO JATIMULYA');
  assert.equal(jasa['KERUSAKAN UTAMA'], 'LCD');
  assert.equal(jasa['MERK UNIT'], 'XIAOMI');
  assert.equal(jasa['TIPE UNIT'], 'redmi a7 pro');
  assert.equal(jasa['NAMA ADMIN'], 'RAHMAT ABDILAH');
  assert.equal(jasa['KATEGORI PENJUALAN'], 'SERVICE HANDPHONE');
  assert.equal(jasa['KATEGORI PELANGGAN'], 'RETAIL');
  assert.equal(jasa['ID PELANGGAN'], 'C-1');

  assert.equal(aksesoris['KATEGORI BARANG'], 'Aksesoris');
  assert.equal(aksesoris['TOTAL HARGA'], 18000);
  assert.equal(aksesoris['NAMA TEKNISI'], 'EKO RISDIYANTORO JATIMULYA');
});

test('toBagiHasilRows memakai teknisi per baris bila ada', () => {
  const withLineTech = {
    ...invoice,
    detailItem: [
      { ...invoice.detailItem[0], charField3: 'ROBI PRAYOGA' },
      { ...invoice.detailItem[1], charField3: 'ARIFIN SANTOSO JATIMULYA' }
    ]
  };
  const rows = toBagiHasilRows(withLineTech, categories, {
    technicianField: 'charField3',
    fieldMap: fields
  });
  assert.equal(rows[0]['NAMA TEKNISI'], 'ROBI PRAYOGA');
  assert.equal(rows[1]['NAMA TEKNISI'], 'ARIFIN SANTOSO JATIMULYA');
});

test('toBagiHasilRows jatuh ke kategori dari master item bila peta kosong', () => {
  const withMaster = {
    ...invoice,
    detailItem: [{
      detailName: 'JASA SERVIS',
      quantity: 1,
      unitPrice: 100000,
      totalPrice: 100000,
      item: { no: 'J-2', name: 'JASA SERVIS', itemCategory: { name: 'Pendapatan Jasa QC' } }
    }]
  };
  const rows = toBagiHasilRows(withMaster, new Map(), { technicianField: 'charField3', fieldMap: fields });
  assert.equal(rows[0]['KATEGORI BARANG'], 'Pendapatan Jasa QC');
});

test('toBagiHasilRows mengembalikan kosong untuk faktur tanpa item', () => {
  assert.deepEqual(toBagiHasilRows({ number: 'X' }, categories, {}), []);
  assert.deepEqual(toBagiHasilRows(null, categories, {}), []);
});

/* ---------- alur API dengan balasan Accurate tiruan ---------- */

const session = {
  host: 'https://fake.accurate.test',
  apiToken: 'token',
  signatureSecret: 'secret',
  dbId: '1'
};

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function fakeRes() {
  const out = {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    }
  };
  return out;
}

test('listSalesInvoices memaginasi daftar dan memakai filter BETWEEN', async () => {
  const urls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const target = new URL(url);
    const page = Number(target.searchParams.get('sp.page'));
    if (target.pathname.endsWith('/sales-invoice/list.do')) {
      return jsonResponse({
        d: page === 1 ? [{ number: 'A', transDate: '24/11/2026' }] : [{ number: 'B', transDate: '25/11/2026' }],
        sp: { pageCount: 2 }
      });
    }
    return jsonResponse({ d: [] });
  };

  try {
    const invoices = await listSalesInvoices(session, { from: '2026-11-01', to: '2026-11-30' });
    assert.deepEqual(invoices.map((item) => item.number), ['A', 'B']);
    assert.equal(invoices[0].date, '2026-11-24');
    assert.match(urls[0], /filter\.transDate\.val%5B0%5D=01%2F11%2F2026/);
    assert.match(urls[0], /filter\.transDate\.op=BETWEEN/);
  } finally {
    globalThis.fetch = original;
  }
});

test('handleBagiHasilAccurate memetakan rincian faktur per batch', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const target = new URL(url);
    if (target.pathname.endsWith('/item-category/list.do')) {
      return jsonResponse({ d: [{ id: 9, name: 'Jasa' }], sp: { pageCount: 1 } });
    }
    if (target.pathname.endsWith('/sales-invoice/detail.do')) {
      return jsonResponse({
        d: {
          number: target.searchParams.get('number'),
          transDate: '24/11/2026',
          charField3: 'EKO RISDIYANTORO JATIMULYA',
          detailItem: [{
            detailName: 'GANTI LCD',
            quantity: 1,
            unitPrice: 500000,
            totalPrice: 500000,
            item: { no: 'JASA-1', itemCategoryId: 9 }
          }]
        }
      });
    }
    return jsonResponse({ d: [] });
  };

  try {
    const res = fakeRes();
    await handleBagiHasilAccurate(
      res,
      { action: 'bagi-hasil-rows', branch: 'jatimulya', numbers: ['MF-FP.1'], fields: { teknisi: 'charField3' } },
      session
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.rows.length, 1);
    assert.equal(res.body.rows[0]['KATEGORI BARANG'], 'Jasa');
    assert.equal(res.body.rows[0]['NAMA TEKNISI'], 'EKO RISDIYANTORO JATIMULYA');
    assert.equal(res.body.technicianField, 'charField3');
    assert.deepEqual(res.body.problems, []);
  } finally {
    globalThis.fetch = original;
  }
});

test('handleBagiHasilAccurate menolak batch di atas 50 faktur', async () => {
  const res = fakeRes();
  const numbers = Array.from({ length: 51 }, (_, i) => `F-${i}`);
  await handleBagiHasilAccurate(
    res,
    { action: 'bagi-hasil-rows', branch: 'jatimulya', numbers },
    session
  );
  assert.equal(res.statusCode, 400);
  assert.equal(res.body.error, 'BATCH_TOO_LARGE');
});
