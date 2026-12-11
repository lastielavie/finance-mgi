import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

import {
  bersihkanBaris,
  dedupMentah,
  filterJasa,
  hitungTarif,
  rekapTeknisiCabang,
  ringkasanKpi,
} from '../lib/bagi-hasil-core.js';
import { bacaBerkasPenjualan, parseCsvText } from '../lib/bagi-hasil-parse.js';

const dekat = (a, b) => assert.ok(Math.abs(a - b) < 0.5, `${a} != ${b}`);

test('fixture XLSX: sheet pivot dilewati, cabang terdeteksi dari nama sheet', async () => {
  const bytes = readFileSync(new URL('./fixtures/bagi-hasil-contoh.xlsx', import.meta.url));
  const { mentah, catatan, gagal } = await bacaBerkasPenjualan('penjualan-contoh.xlsx', bytes);
  assert.deepEqual(gagal, []);
  assert.equal(mentah.length, 6);
  assert.deepEqual(catatan.map((c) => c.Cabang).sort(), ['CEGER', 'CONDET']);
  assert.ok(catatan.every((c) => c.Dari === 'nama sheet'));
  assert.equal(mentah.find((r) => r['NO FAKTUR'] === 'F1').CABANG, 'CEGER');
  assert.equal(mentah.find((r) => r['NO FAKTUR'] === 'G1').CABANG, 'CONDET');
});

test('pipeline fixture XLSX menghasilkan angka yang sama dengan Python', async () => {
  const bytes = readFileSync(new URL('./fixtures/bagi-hasil-contoh.xlsx', import.meta.url));
  const { mentah } = await bacaBerkasPenjualan('penjualan-contoh.xlsx', bytes);
  const { rows: deduped } = dedupMentah(mentah);
  const cleaned = bersihkanBaris(deduped);
  const { rows, nKecuali, omzetKecuali, nKhususTerpengaruh } = hitungTarif(cleaned);
  assert.equal(rows.length, 4);
  assert.equal(nKecuali, 1);
  assert.equal(omzetKecuali, 50000);
  assert.equal(nKhususTerpengaruh, 2);

  const { jasa, jasaTampil } = filterJasa(rows, { periode: { bulan: 4, tahun: 2026 } });
  const kpi = ringkasanKpi(jasa);
  dekat(kpi.omzet, 700000);
  dekat(kpi.bagiHasil, 165000);
  dekat(kpi.flat, 210000);
  dekat(kpi.selisih, -45000);
  assert.equal(kpi.jumlahTeknisi, 3);

  const rek = rekapTeknisiCabang(jasaTampil);
  assert.equal(rek.length, 4);
  assert.equal(rek[0]['Nama Teknisi'], 'M IBNU SIDIK');
  assert.equal(rek[0].Cabang, 'CONDET');
  dekat(rek[0]['Bagi Hasil (Aturan)'], 75000);
});

test('CSV dan CSV.GZ terbaca, kolom kurang dilaporkan', async () => {
  const csv = 'TGL FAKTUR;NO FAKTUR;KATEGORI BARANG;NAMA BARANG;QTY;TOTAL HARGA;NAMA TEKNISI (FINAL);CABANG\n'
    + '2026-04-10;X1;JASA;"JS NORMAL, PAINTING";1;100000;BUDI;CEGER\n';
  const dariCsv = await bacaBerkasPenjualan('jual.csv', new TextEncoder().encode(csv));
  assert.equal(dariCsv.mentah.length, 1);
  assert.equal(dariCsv.mentah[0]['NAMA BARANG'], 'JS NORMAL, PAINTING');
  assert.equal(dariCsv.catatan[0].Dari, 'kolom CABANG');

  const gz = gzipSync(new TextEncoder().encode(csv));
  const dariGz = await bacaBerkasPenjualan('jual.csv.gz', gz);
  assert.equal(dariGz.mentah.length, 1);

  const kurang = await bacaBerkasPenjualan('jelek.csv', new TextEncoder().encode('A;B\n1;2\n'));
  assert.equal(kurang.mentah.length, 0);
  assert.match(kurang.gagal[0].pesan, /kolom tidak ditemukan/);
});

test('template.xlsx asli: pipeline JS penuh sama dengan output Python', async () => {
  const bytes = readFileSync(new URL('../assets/bagi-hasil-template.xlsx', import.meta.url));
  const { mentah, catatan, gagal } = await bacaBerkasPenjualan('template.xlsx', bytes);
  assert.deepEqual(gagal, []);
  assert.equal(mentah.length, 2843);
  assert.equal(catatan[0].Cabang, 'TEMPLATE');

  const { rows: deduped } = dedupMentah(mentah);
  const cleaned = bersihkanBaris(deduped);
  const { rows, nKhususTerpengaruh } = hitungTarif(cleaned);
  assert.equal(rows.length, 519);
  assert.equal(nKhususTerpengaruh, 86);

  const { jasa } = filterJasa(rows, { periode: { bulan: 8, tahun: 2026 } });
  const kpi = ringkasanKpi(jasa);
  dekat(kpi.omzet, 147018500);
  dekat(kpi.bagiHasil, 37575800);
  dekat(kpi.flat, 44105550);
  assert.equal(kpi.jumlahTeknisi, 5);
});

test('parseCsvText menangani kutip dan pemisah titik koma', () => {
  const rows = parseCsvText('a;b\n"x; y";"dia ""bilang"""\n');
  assert.deepEqual(rows, [['a', 'b'], ['x; y', 'dia "bilang"']]);
});
