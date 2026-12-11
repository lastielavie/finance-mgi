import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LABEL_TANPA_TEKNISI,
  bersihkanBaris,
  cocokkanCabang,
  daftarPeriodeGaji,
  dedupMentah,
  deteksiCabangBagian,
  filterJasa,
  formatRp,
  hitungTarif,
  labelDariKerusakan,
  labelPeriode,
  namaBerkasUnduhan,
  parseAngka,
  parseTanggal,
  periodeGaji,
  pilihLabelTarif,
  rekapKualifikasi,
  rekapTeknisiCabang,
  ringkasanKpi,
  tarifKhususAwal,
  tokenCabang,
} from '../lib/bagi-hasil-core.js';

const dekat = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} != ${b}`);

function barisMentah(over = {}) {
  return {
    'TGL FAKTUR': '2026-04-10',
    'NO FAKTUR': 'F001',
    'KATEGORI BARANG': 'JASA',
    'NAMA BARANG': 'JS NORMAL LCD',
    CABANG: 'CEGER',
    'NAMA TEKNISI (FINAL)': 'BUDI',
    'KERUSAKAN UTAMA': '',
    'KATEGORI PENJUALAN': 'HP',
    QTY: 1,
    'TOTAL HARGA': 100000,
    ...over,
  };
}

test('labelDariKerusakan mengikuti cabang logika Python', () => {
  assert.equal(labelDariKerusakan('MATI TOTAL', 'HP'), 'Mati Total');
  assert.equal(labelDariKerusakan('LCD', 'LAPTOP'), 'Normal');
  assert.equal(labelDariKerusakan('LCD', 'HP'), 'Interface');
  assert.equal(labelDariKerusakan('LCD', ''), 'Normal');
  assert.equal(labelDariKerusakan('SOFTWARE', 'LAPTOP'), 'Interface');
  assert.equal(labelDariKerusakan('SOFTWARE', 'HP'), 'Normal');
  assert.equal(labelDariKerusakan('GANTI BATERAI', 'HP'), 'Interface');
  assert.equal(labelDariKerusakan('FLEXIBEL PUTUS', 'HP'), 'Normal');
  assert.equal(labelDariKerusakan('', ''), 'Normal');
});

test('pilihLabelTarif: prioritas menang saat nama mengandung dua kata kunci', () => {
  assert.deepEqual(pilihLabelTarif('PROMO|NORMAL', ['NORMAL', 'PROMO', 'INTERFACE', 'MATI TOTAL']), 'Normal');
  assert.deepEqual(pilihLabelTarif('PROMO|NORMAL', ['PROMO', 'NORMAL']), 'Promo');
  assert.equal(pilihLabelTarif('', ['NORMAL']), 'Lainnya');
  assert.equal(pilihLabelTarif(['MATI TOTAL'], ['NORMAL', 'MATI TOTAL']), 'Mati Total');
});

test('periodeGaji cutoff 24 s/d 23, termasuk lintas tahun', () => {
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // Mengikuti kode Python apa adanya: gaji bulan M = 24 (M-1) s.d. 23 (M).
  // (README repo sumber menulis M-2 s.d. M-1; kode yang dijalankanlah yang diport.)
  const mei = periodeGaji(5, 2026);
  assert.equal(ymd(mei.awal), '2026-04-24');
  assert.equal(ymd(mei.akhir), '2026-05-23');
  const jan = periodeGaji(1, 2027);
  assert.equal(ymd(jan.awal), '2026-12-24');
  assert.equal(ymd(jan.akhir), '2027-01-23');
  assert.equal(labelPeriode(5, 2026), 'Gaji Mei 2026  (24 April – 23 Mei 2026)');
  assert.deepEqual(
    daftarPeriodeGaji(new Date(2026, 2, 24), new Date(2026, 4, 23)),
    [{ tahun: 2026, bulan: 4 }, { tahun: 2026, bulan: 5 }],
  );
});

test('tokenCabang dan cocokkanCabang meniru deteksi Python', () => {
  assert.equal(tokenCabang('MFLASH CEGER FINAL.xlsx'), 'CEGER');
  assert.equal(tokenCabang('PENJUALAN TELUK JAMBE.xlsx'), 'TELUK JAMBE');
  assert.equal(tokenCabang('2026 sales KLENDER.csv.gz'), 'KLENDER');
  assert.equal(cocokkanCabang('CEGER').cabang, 'CEGER');
  assert.deepEqual(cocokkanCabang('TELUK JAMBE'), { cabang: 'KARAWANG', keterangan: 'alias TELUK JAMBE' });
  const amb = cocokkanCabang('CI');
  assert.equal(amb.cabang, 'CI');
  assert.match(amb.keterangan, /^ambigu:/);
});

test('deteksiCabangBagian: kolom, sheet, berkas, lalu manual', () => {
  assert.deepEqual(
    deteksiCabangBagian({ cabangKolom: 'CEGER', adaKolomCabang: true, adaNilaiCabang: true }),
    { cabang: 'CEGER', asal: 'kolom CABANG', keterangan: '', beragam: true },
  );
  const viaSheet = deteksiCabangBagian({ namaSheet: 'MFLASH BINTARA', namaBerkas: 'lain.xlsx' });
  assert.equal(viaSheet.cabang, 'BINTARA');
  assert.equal(viaSheet.asal, 'nama sheet');
  assert.deepEqual(
    deteksiCabangBagian({ namaBerkas: 'data-12345678.xlsx' }),
    { cabang: null, asal: '—', keterangan: 'perlu diisi manual', beragam: false },
  );
  const beragam = deteksiCabangBagian({ adaKolomCabang: true, adaNilaiCabang: true });
  assert.equal(beragam.keterangan, 'beragam per baris');
});

test('parseTanggal dan parseAngka menerima format berkas nyata', () => {
  assert.equal(parseTanggal('2026-04-10')?.getDate(), 10);
  assert.equal(parseTanggal(new Date(2026, 3, 24))?.getMonth(), 3);
  assert.equal(parseTanggal('24/04/2026')?.getDate(), 24);
  const serial = (Date.UTC(2026, 3, 24) - Date.UTC(1899, 11, 30)) / 86400000;
  const dariSerial = parseTanggal(serial);
  assert.deepEqual([dariSerial.getFullYear(), dariSerial.getMonth() + 1, dariSerial.getDate()], [2026, 4, 24]);
  assert.equal(parseTanggal('bukan tanggal'), null);
  assert.equal(parseAngka('495,000.00'), 495000);
  assert.equal(parseAngka('495.000,00'), 495000);
  assert.equal(parseAngka(''), 0);
  assert.equal(parseAngka('abc'), 0);
  assert.equal(parseAngka(123.5), 123.5);
});

test('bersihkanBaris: hanya JASA, teknisi FINAL, dan label tanpa teknisi', () => {
  const rows = bersihkanBaris([
    barisMentah(),
    barisMentah({ 'KATEGORI BARANG': 'SPAREPART', 'NO FAKTUR': 'F002' }),
    barisMentah({ 'NO FAKTUR': 'F003', 'NAMA TEKNISI (FINAL)': '', 'NAMA TEKNISI': 'ANDI LAMA' }),
    barisMentah({ 'NO FAKTUR': 'F004', 'NAMA TEKNISI (FINAL)': undefined, 'NAMA TEKNISI': 'DEDI' }),
  ]);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].TEKNISI, 'BUDI');
  assert.equal(rows[1].TEKNISI, LABEL_TANPA_TEKNISI);
  assert.equal(rows[2].TEKNISI, 'DEDI');
});

test('dedupMentah membuang kiriman ulang dan mempertahankan yang terakhir', () => {
  const a = barisMentah({ __BERKAS__: 'a.xlsx', 'KERUSAKAN UTAMA': 'LCD' });
  const b = barisMentah({ __BERKAS__: 'a.xlsx', 'KERUSAKAN UTAMA': 'BATERAI' });
  const c = barisMentah({ __BERKAS__: 'b.xlsx', 'KERUSAKAN UTAMA': 'SSD' });
  const { rows, nDibuang } = dedupMentah([a, b, c]);
  assert.equal(nDibuang, 1);
  assert.equal(rows.length, 2);
  assert.equal(rows[0]['KERUSAKAN UTAMA'], 'BATERAI');
});

function fixtureHitung() {
  return bersihkanBaris([
    // CONDET: LCD + HP -> Interface lewat acuan kerusakan (kata kunci Normal diabaikan)
    barisMentah({ 'NO FAKTUR': 'A1', CABANG: 'CONDET', 'NAMA BARANG': 'JS NORMAL LCD', 'KERUSAKAN UTAMA': 'LCD', 'KATEGORI PENJUALAN': 'HP', 'NAMA TEKNISI (FINAL)': 'ANDI' }),
    // CEGER: kata kunci Normal menang
    barisMentah({ 'NO FAKTUR': 'A2', 'NAMA BARANG': 'JS NORMAL LCD BESAR' }),
    // Grup tarif 20: tanpa kata kunci -> Lainnya 20% dari tabel khusus
    barisMentah({ 'NO FAKTUR': 'A3', 'NAMA BARANG': 'JASA REPAIR', 'NAMA TEKNISI (FINAL)': 'M IBNU SIDIK', 'TOTAL HARGA': 200000 }),
    // Grup tarif 20: Mati Total -> 25%
    barisMentah({ 'NO FAKTUR': 'A4', 'NAMA BARANG': 'JS MATI TOTAL', 'NAMA TEKNISI (FINAL)': 'M IBNU SIDIK', 'TOTAL HARGA': 300000 }),
    // Bentrok PROMO+NORMAL, prioritas default Normal
    barisMentah({ 'NO FAKTUR': 'A5', 'NAMA BARANG': 'JS PROMO NORMAL', 'TOTAL HARGA': 100000 }),
    // Flat 10% mengalahkan semua tarif
    barisMentah({ 'NO FAKTUR': 'A6', 'NAMA BARANG': 'JS INTERFACE CAMERA', 'NAMA TEKNISI (FINAL)': 'BOY RIKARDO', 'TOTAL HARGA': 1000000 }),
    // Tarif 35,5 lewat pencocokan awalan nama
    barisMentah({ 'NO FAKTUR': 'A7', 'NAMA BARANG': 'JS NORMAL CAMERA', 'NAMA TEKNISI (FINAL)': 'IRVAN SYAHRONI CINERE', 'TOTAL HARGA': 200000 }),
    // Dikecualikan pola OPER GADGET
    barisMentah({ 'NO FAKTUR': 'A8', 'NAMA BARANG': 'OPER GADGET PRO', 'TOTAL HARGA': 50000 }),
    // Tanpa nama teknisi
    barisMentah({ 'NO FAKTUR': 'A9', 'NAMA BARANG': 'JS NORMAL X', 'NAMA TEKNISI (FINAL)': '', 'TOTAL HARGA': 70000 }),
  ]);
}

test('hitungTarif: aturan kata kunci, khusus, flat 10%, dan pengecualian', () => {
  const { rows, nKecuali, omzetKecuali, nKhususTerpengaruh, namaKhususTanpaPadanan } = hitungTarif(fixtureHitung());
  assert.equal(nKecuali, 1);
  assert.equal(omzetKecuali, 50000);
  assert.equal(rows.length, 8);
  const byNo = Object.fromEntries(rows.map((r) => [r['NO FAKTUR'], r]));
  assert.equal(byNo.A1.TARIF_LABEL, 'Interface');
  dekat(byNo.A1.BAGI_HASIL, 20000);
  assert.equal(byNo.A2.TARIF_LABEL, 'Normal');
  dekat(byNo.A2.BAGI_HASIL, 30000);
  dekat(byNo.A3.BAGI_HASIL, 40000);
  assert.equal(byNo.A3.TARIF_KHUSUS, 'M IBNU SIDIK');
  dekat(byNo.A4.BAGI_HASIL, 75000);
  assert.equal(byNo.A5.TARIF_LABEL, 'Normal');
  dekat(byNo.A6.TARIF, 0.10);
  dekat(byNo.A6.BAGI_HASIL, 100000);
  dekat(byNo.A7.BAGI_HASIL, 71000);
  assert.equal(byNo.A7.TARIF_KHUSUS, 'IRVAN SYAHRONI');
  assert.equal(byNo.A9.TEKNISI, LABEL_TANPA_TEKNISI);
  assert.equal(nKhususTerpengaruh, 3);
  assert.ok(namaKhususTanpaPadanan.includes('EKO RISDIYANTORO JATIMULYA'));
  dekat(rows.reduce((a, r) => a + r.FLAT, 0), 0.3 * (100000 + 100000 + 200000 + 300000 + 100000 + 1000000 + 200000 + 70000));
});

test('hitungTarif: prioritas Promo mengubah label bentrok', () => {
  const { rows } = hitungTarif(fixtureHitung(), { prioritas: 'Promo' });
  const a5 = rows.find((r) => r['NO FAKTUR'] === 'A5');
  assert.equal(a5.TARIF_LABEL, 'Promo');
  dekat(a5.BAGI_HASIL, 60000);
});

test('filterJasa memakai cutoff 24 s/d 23 dan menyembunyikan tanpa nama', () => {
  const rows = bersihkanBaris([
    barisMentah({ 'NO FAKTUR': 'P1', 'TGL FAKTUR': '2026-03-24' }),
    barisMentah({ 'NO FAKTUR': 'P2', 'TGL FAKTUR': '2026-04-23' }),
    barisMentah({ 'NO FAKTUR': 'P3', 'TGL FAKTUR': '2026-04-24' }),
    barisMentah({ 'NO FAKTUR': 'P4', 'TGL FAKTUR': '2026-03-23' }),
    barisMentah({ 'NO FAKTUR': 'P5', 'TGL FAKTUR': '2026-04-01', 'NAMA TEKNISI (FINAL)': '' }),
  ]).map((r) => ({ ...r, BAGI_HASIL: 1, FLAT: 1 }));
  const { jasa, jasaTampil, tagFile } = filterJasa(rows, { periode: { bulan: 4, tahun: 2026 }, sembunyikanTanpaTeknisi: true });
  assert.deepEqual(jasa.map((r) => r['NO FAKTUR']), ['P1', 'P2', 'P5']);
  assert.deepEqual(jasaTampil.map((r) => r['NO FAKTUR']), ['P1', 'P2']);
  assert.equal(tagFile, 'gaji-2026-04');
});

test('ringkasanKpi dan rekapTeknisiCabang menjumlahkan dengan benar', () => {
  const { rows } = hitungTarif(fixtureHitung());
  const kpi = ringkasanKpi(rows);
  dekat(kpi.omzet, 100000 + 100000 + 200000 + 300000 + 100000 + 1000000 + 200000 + 70000);
  dekat(kpi.bagiHasil, 20000 + 30000 + 40000 + 75000 + 30000 + 100000 + 71000 + 21000);
  assert.equal(kpi.jumlahTeknisi, 5);
  assert.equal(kpi.omzetTanpaNama, 70000);

  const rek = rekapTeknisiCabang(rows);
  assert.equal(rek[0]['Nama Teknisi'], 'M IBNU SIDIK');
  const ibnu = rek.find((r) => r['Nama Teknisi'] === 'M IBNU SIDIK');
  assert.equal(ibnu.Baris, 2);
  dekat(ibnu['Omzet Jasa'], 500000);
  dekat(ibnu['Bagi Hasil (Aturan)'], 115000);
  dekat(ibnu['Efektif %'], 23.0);
});

test('rekapKualifikasi memivot per kategori dan mengosongkan BH teknisi flat 10%', () => {
  const { rows } = hitungTarif(fixtureHitung());
  const rek = rekapKualifikasi(rows.filter((r) => r.TEKNISI === 'M IBNU SIDIK'), ['TEKNISI', 'CABANG']);
  assert.equal(rek.length, 1);
  dekat(rek[0]['Omzet Lainnya'], 200000);
  dekat(rek[0]['Bagi Hasil Lainnya'], 40000);
  dekat(rek[0]['Bagi Hasil Mati Total'], 75000);
  dekat(rek[0]['Omzet Jasa (Total)'], 500000);

  const boy = rekapKualifikasi(rows.filter((r) => r.TEKNISI === 'BOY RIKARDO'), ['TEKNISI']);
  assert.equal(boy[0]['Bagi Hasil Interface'], null);
  dekat(boy[0]['Bagi Hasil (Aturan)'], 100000);
});

test('formatRp meniru format Python', () => {
  assert.equal(formatRp(1500000), 'Rp 1,5 jt');
  assert.equal(formatRp(2500000000), 'Rp 2,50 M');
  assert.equal(formatRp(75000), 'Rp 75 rb');
  assert.equal(formatRp(999), 'Rp 999');
  assert.equal(formatRp(0), 'Rp 0');
  assert.equal(formatRp(-5000), '-Rp 5 rb');
  assert.equal(formatRp('abc'), '-');
});

test('namaBerkasUnduhan mengikuti penomoran cabang Python', () => {
  const rows = bersihkanBaris([barisMentah({ CABANG: 'KLENDER' })]);
  const a = namaBerkasUnduhan({ jasaTampil: rows, periode: { bulan: 5, tahun: 2026 } });
  assert.equal(a.namaFile, '19 202605 TEKNISI HP KLENDER.xlsx');
  assert.equal(a.labelTglFile, '24 April - 23 Mei 2026');
  const b = namaBerkasUnduhan({ jasaTampil: rows, cabangFilter: 'SAWANGAN', periode: { bulan: 5, tahun: 2026 } });
  assert.equal(b.namaFile, '27 202605 TEKNISI HP DEPOK SAWANGAN.xlsx');
});

test('tarifKhususAwal memuat grup 20, 35,5, dan kolom Excel', () => {
  const tabel = tarifKhususAwal();
  assert.equal(tabel.length, 38);
  const ibnu = tabel.find((r) => r['Nama Teknisi'] === 'M IBNU SIDIK');
  assert.deepEqual([ibnu.Interface, ibnu.Normal, ibnu['Mati Total'], ibnu.Promo, ibnu.Lainnya], [20, 20, 25, null, 20]);
  const irvan = tabel.find((r) => r['Nama Teknisi'] === 'IRVAN SYAHRONI');
  assert.deepEqual([irvan.Interface, irvan.Normal, irvan['Mati Total']], [null, 35.5, 40.5]);
});
