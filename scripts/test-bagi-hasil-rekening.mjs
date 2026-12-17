import test from 'node:test';
import assert from 'node:assert/strict';

import { REKENING_TEKNISI, cariRekening, cekRekening } from '../lib/bagi-hasil-rekening.js';
import { validateRekeningRows } from '../lib/bagi-hasil-rekening-store.js';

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

test('daftar kustom menimpa data bawaan untuk pencocokan', () => {
  const custom = [{ nama: 'Teknisi Baru', norek: '1234567890' }];
  assert.equal(cariRekening('Teknisi Baru', custom)?.norek, '1234567890');
  assert.equal(cariRekening('ASEP NURJAMAN', custom), null);
  const hasil = cekRekening([{ 'Nama Teknisi': 'Teknisi Baru' }], custom);
  assert.equal(hasil.matched.length, 1);
});

test('validasi server: normalisasi, digit saja, dan urutan nama', () => {
  const { rows, problems } = validateRekeningRows([
    { nama: '  asep   nurjaman ', norek: '7296475623 ' },
    { nama: 'Teknisi Baru', norek: '1234-5678-90' },
    { nama: 'Tanpa Nomor', norek: '' }
  ]);
  assert.deepEqual(problems, ['Baris 3 (Tanpa Nomor): nomor rekening harus 8-20 digit angka.']);
  assert.deepEqual(rows, [
    { nama: 'asep nurjaman', norek: '7296475623' },
    { nama: 'Teknisi Baru', norek: '1234567890' }
  ]);
});

test('validasi server menolak nama ganda beda nomor dan nomor dipakai dua nama', () => {
  const dupNama = validateRekeningRows([
    { nama: 'ASEP NURJAMAN', norek: '1111111111' },
    { nama: 'Asep Nurjaman', norek: '2222222222' }
  ]);
  assert.equal(dupNama.problems.length, 1);
  assert.match(dupNama.problems[0], /muncul dua kali/);

  const dupNorek = validateRekeningRows([
    { nama: 'Satu', norek: '1111111111' },
    { nama: 'Dua', norek: '1111111111' }
  ]);
  assert.equal(dupNorek.problems.length, 1);
  assert.match(dupNorek.problems[0], /dipakai dua nama/);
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
