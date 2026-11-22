import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildRows,
  displayDate,
  monthEndDates,
  validateTransaction
} from '../lib/recurring-core.js';

test('monthEndDates menghasilkan akhir bulan inklusif', () => {
  assert.deepEqual(monthEndDates('2026-11', '2026-11'), ['2026-11-30']);
  assert.deepEqual(monthEndDates('2026-11', '2027-01'), ['2026-11-30', '2026-12-31', '2027-01-31']);
  assert.deepEqual(monthEndDates('2028-01', '2028-03'), ['2028-01-31', '2028-02-29', '2028-03-31']);
});

test('monthEndDates menolak rentang terbalik dan lebih dari 240 bulan', () => {
  assert.throws(() => monthEndDates('2026-12', '2026-11'), /lebih awal/);
  assert.throws(() => monthEndDates('2026-01', '2046-02'), /240 bulan/);
  assert.throws(() => monthEndDates('', '2026-11'), /belum diisi/);
});

test('validateTransaction memakai kode akun cabang', () => {
  const accounts = { accounts: [{ code: '1101', name: 'Kas' }, { code: '6001', name: 'Beban' }] };
  assert.doesNotThrow(() => validateTransaction({ memo: 'Sewa', debit: '1101', credit: '6001', amount: 1000 }, accounts));
  assert.throws(() => validateTransaction({ memo: '', debit: '1101', credit: '6001', amount: 1000 }, accounts), /Keterangan/);
  assert.throws(() => validateTransaction({ memo: 'Sewa', debit: '9999', credit: '6001', amount: 1000 }, accounts), /debit/);
  assert.throws(() => validateTransaction({ memo: 'Sewa', debit: '1101', credit: '1101', amount: 1000 }, accounts), /tidak boleh sama/);
  assert.throws(() => validateTransaction({ memo: 'Sewa', debit: '1101', credit: '6001', amount: 0 }, accounts), /lebih dari 0/);
});

test('displayDate dan buildRows mengikuti format template Accurate', () => {
  assert.equal(displayDate('2026-11-30'), '30/11/2026');

  const tx = { memo: 'Sewa', debit: '1101', credit: '6001', amount: 1500 };
  const rows = buildRows([
    { date: '2026-11-30', tx },
    { date: '2026-12-31', tx }
  ]);

  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], ['HEADER', '', '30/11/2026', '', 'Sewa - 1/2']);
  assert.deepEqual(rows[1], ['ACCOUNT', '1101', '', 'DEBIT', 1500, '', '', '', '', '', 'Sewa - 1/2']);
  assert.deepEqual(rows[2], ['ACCOUNT', '6001', '', 'CREDIT', 1500, '', '', '', '', '', 'Sewa - 1/2']);
  assert.equal(rows[5][10], 'Sewa - 2/2');
});
