// Tes laporan Neraca Kas tanpa memanggil Accurate.
// Jalankan: node --test scripts/test-balance-sheet.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { REPORT_SOURCES } from '../lib/mapping.js';

test('laporan Neraca menyembunyikan saldo nol dan menghitung total induk dari rincian', async () => {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    requests.push(new URL(input));
    return new Response(
      JSON.stringify({
        s: true,
        d: [
          {
            accountNo: '1100',
            accountName: 'Cash & Bank (Kas & Bank)',
            accountType: 'CASH_BANK',
            amount: 25967574.35,
            isParent: true
          },
          {
            accountNo: '1101',
            accountName: 'Kas Di Kasir',
            accountType: 'CASH_BANK',
            amount: 1145000,
            isParent: false
          },
          {
            accountNo: '1102',
            accountName: 'Uang Kembalian',
            accountType: 'CASH_BANK',
            amount: 500000,
            isParent: false
          },
          {
            accountNo: '1103',
            accountName: 'Kas Nonaktif',
            accountType: 'CASH_BANK',
            amount: 0,
            isParent: false
          },
          {
            accountNo: '4000',
            accountName: 'Pendapatan',
            accountType: 'REVENUE',
            amount: 500000,
            isParent: false
          }
        ]
      }),
      { headers: { 'Content-Type': 'application/json' } }
    );
  };

  try {
    const rows = await REPORT_SOURCES['neraca-kas'](
      { host: 'https://accurate.example', apiToken: 'test-token', signatureSecret: 'test-secret' },
      { to: '2026-11-30' }
    );

    assert.equal(requests.length, 1);
    assert.equal(requests[0].pathname, '/accurate/api/glaccount/get-bs-account-amount.do');
    assert.equal(requests[0].searchParams.get('asOfDate'), '30/11/2026');
    assert.deepEqual(rows, [
      ['Total Kas dan Setara Kas', '1.645.000', 'Induk'],
      ['Kas Di Kasir', '1.145.000', 'Rincian'],
      ['Uang Kembalian', '500.000', 'Rincian']
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('laporan Neraca menolak permintaan tanpa tanggal', async () => {
  await assert.rejects(
    () => REPORT_SOURCES['neraca-kas']({ host: 'https://accurate.example' }, {}),
    { code: 'DATE_REQUIRED' }
  );
});

test('laporan Neraca menolak struktur daftar akun yang tidak valid', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(
    JSON.stringify({ s: true, d: {} }),
    { headers: { 'Content-Type': 'application/json' } }
  );

  try {
    await assert.rejects(
      () => REPORT_SOURCES['neraca-kas'](
        { host: 'https://accurate.example', apiToken: 'test-token', signatureSecret: 'test-secret' },
        { to: '2026-11-30' }
      ),
      { code: 'BALANCE_SHEET_RESPONSE_INVALID' }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
