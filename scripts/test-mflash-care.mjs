// Tes generator MFlash Care tanpa memanggil Accurate.
// Jalankan: node --test scripts/test-mflash-care.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildCareRows, buildBulkTxt, findOpsAccount, CARE_HEADER_COLS } from '../lib/bulk-care.js';

const branches = [{ id: 'jatimulya', name: 'MFlash Jatimulya' }];

test('findOpsAccount mencocokkan nama cabang MFlash dengan rekening OPS', () => {
  assert.equal(findOpsAccount('MFlash Jatimulya')?.code, '6000006546');
  assert.equal(findOpsAccount('MFlash Sawangan Depok')?.code, '6000006589');
  assert.equal(findOpsAccount('Cabang yang tidak ada'), null);
});

test('buildCareRows membuat tiga transaksi per cabang', () => {
  const rows = buildCareRows(branches, { '6000006546': 1530900 });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].dest, '6000003725');
  assert.equal(rows[0].benefName, 'Cadangan Garansi');
  assert.equal(rows[0].amount, 1530900);
  assert.equal(rows[1].dest, '1210002223');
  assert.equal(rows[2].srcAcct, '1210002223 - Madinah Multimedia Telekomunikasi');
  assert.equal(rows[2].dest, '6000006546');
  assert.ok((rows[1].amount ?? '') === '');
});

test('buildBulkTxt menghasilkan header, jumlah record, dan total sesuai kolom amount', () => {
  const rows = buildCareRows(branches, { '6000006546': 1530900 });
  const result = buildBulkTxt({ fileId: 'carewis', date: '2026-12-08', rows });

  assert.equal(result.numRecord, 3);
  assert.equal(result.totalAmt, 1530900);
  assert.equal(result.lines.length, 5);
  assert.equal(result.lines[0], '0|carewis|2026-12-08|3|1530900|');
  assert.equal(result.lines[1], `0|${CARE_HEADER_COLS.join('|')}|`);
  assert.equal(result.lines[2].split('|').length, 30);
  assert.match(result.lines[2], /\|1530900\|/);
});

test('buildCareRows melewati cabang yang tidak ada di OPS_ACCOUNTS', () => {
  const rows = buildCareRows([{ id: 'unknown', name: 'Cabang Unknown' }], {});
  assert.equal(rows.length, 0);
});
