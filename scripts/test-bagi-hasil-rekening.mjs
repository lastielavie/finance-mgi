import test from 'node:test';
import assert from 'node:assert/strict';

import { REKENING_TEKNISI, cariRekening, cekRekening } from '../lib/bagi-hasil-rekening.js';

test('data rekening berisi 94 teknisi unik dengan nomor 10 digit', () => {
  assert.equal(REKENING_TEKNISI.length, 94);
  assert.equal(new Set(REKENING_TEKNISI.map((r) => r.norek)).size, 94);
  assert.equal(REKENING_TEKNISI.every((r) => /^\d{10}$/.test(r.norek)), true);
});

test('pencocokan persis mengabaikan huruf besar-kecil dan spasi berlebih', () => {
  assert.deepEqual(cariRekening('ASEP NURJAMAN'), {
    nama: 'ASEP NURJAMAN',
    norek: '7296475623',
    cocok: 'persis'
  });
  assert.equal(cariRekening('  asep   nurjaman ')?.norek, '7296475623');
  assert.equal(cariRekening('Ricky Mangaran')?.norek, '7306743777');
});

test('awalan unik cocok satu arah, awalan ambigu ditolak', () => {
  // Hanya satu rekening berawalan MUHAMMAD IQBAL.
  assert.equal(cariRekening('MUHAMMAD IQBAL')?.nama, 'MUHAMMAD IQBAL PRADANA');
  assert.equal(cariRekening('MUHAMMAD IQBAL')?.cocok, 'awalan');
  // IRVAN ada di dua nama rekening → tidak ditebak.
  assert.equal(cariRekening('IRVAN'), null);
  // Nama teknisi lebih panjang dari nama rekening juga bisa cocok unik.
  assert.equal(cariRekening('ASEP NURJAMAN JR')?.norek, '7296475623');
});

test('nama yang tidak ada di daftar menghasilkan null', () => {
  assert.equal(cariRekening('ORANG ASING'), null);
  assert.equal(cariRekening(''), null);
  assert.equal(cariRekening(null), null);
  assert.equal(cariRekening('NAN'), null);
});

test('cekRekening memisahkan yang cocok dan yang belum', () => {
  const hasil = cekRekening([
    { 'Nama Teknisi': 'ASEP NURJAMAN' },
    { 'Nama Teknisi': 'ORANG ASING' },
    { 'Nama Teknisi': 'ORANG ASING' },
    { 'Nama Teknisi': 'MUHAMMAD IQBAL' }
  ]);
  assert.equal(hasil.matched.length, 2);
  assert.deepEqual(hasil.unmatched, ['ORANG ASING']);
});
