// Port logika hitung Dashboard Bagi Hasil Teknisi dari repo lastielavie/bagi-hasil
// (app.py Streamlit, Python) ke JavaScript murni supaya bisa dipakai tool web
// Finance MGI. Nama kolom baris mengikuti sumber Python (TGL, BARANG, TEKNISI,
// KW_MATCH, TARIF_LABEL, BAGI_HASIL, FLAT, ...) agar paritas mudah diaudit.
// Cakupan tahap ini: hitung tarif, filter periode/cabang, KPI, rekap, dan
// penamaan berkas unduhan. Parser berkas (XLSX/CSV) dan tampilan menyusul;
// ekspor Excel gaya template juga tahap terpisah.

export const BULAN_NAMES = ['', 'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

export const KATA_KUNCI_TARIF = ['INTERFACE', 'NORMAL', 'MATI TOTAL', 'PROMO'];
export const KATEGORI_ORDER = ['Interface', 'Normal', 'Mati Total', 'Promo', 'Lainnya'];
export const TARIF_AWAL = { Interface: 20.0, Normal: 30.0, 'Mati Total': 35.0, Promo: 60.0 };
export const TARIF_DEFAULT_AWAL = 30.0;
export const TARIF_PEMBANDING_AWAL = 30.0;
export const LABEL_LAINNYA = 'Lainnya';

export const POLA_JASA_DIKECUALIKAN = ['OPER GADGET'];
export const CABANG_ACUAN_KERUSAKAN = ['CONDET'];
export const KERUSAKAN_INTERFACE = ['BATERAI', 'SSD', 'RAM'];
export const KERUSAKAN_NORMAL = ['FLEXIBEL', 'FLEXIBLE', 'FLEKSIBEL', 'MIC', 'WIFI CARD', 'REPAIR'];

export const NAMA_TARIF_TETAP_20 = [
  'M IBNU SIDIK', 'RAFI ALAMSYAH', 'MIFTAHUL MUTTAQIEN', 'BRYAN PUTRA',
  'HAMZAH MAULANA', 'DAVID SONDAKH', 'FATHUR ROHMAN SOBARNA', 'ALAI ARKAN',
  'ALFIN DAMARA', 'ADI FIRDAUS', 'M IQBAL PRADANA', 'IRSYAD PANCA GUNAWAN',
  'EGI SETYA RAMADHANI', 'ALVI SYAHLANI RAMADHAN', 'M NAUFAL', 'M HANIF FATIN',
  'MUHAMMAD HANIF FATIN', 'MUHAMMAD IQBAL PRADANA',
  'SYAHDAN IBNU FAUZI', 'JUNARA', 'KARIM AGAKHAN', 'FARID HASBY ASH SHIDDIQ',
  'RIDWAN KURNIAWAN', 'SWARA NADEWA INDONESIAROSA', 'ARDIANSYAH',
  'MUHAMAD DESTA ALFARIZY', 'ALFIYAN ARDIANSYAH', 'MUHAMMAD LUTHFI IDRIS',
  'ARIFIN ANDREANSYAH', 'IBNU MAULANA', 'KARIM AGA KHAN', 'SALMAN AL FARISI',
  'AHMAD HILAL AL-FAJRI HUSEIN', 'FARID HASBY ASH SIDDIQ',
  'MUHAMMAD IBNU SIDDIQ', 'MUHAMMAD DEWA NUR RIDWAN',
];
export const NAMA_TARIF_NORMAL_355 = ['EKO RISDIYANTORO JATIMULYA', 'IRVAN SYAHRONI'];
export const NAMA_TARIF_FLAT_10 = ['BOY RIKARDO'];
export const WARNA_TARIF_20 = 'FFE699';
export const WARNA_TARIF_355 = 'B4C6E7';
export const KOLOM_TARIF_KHUSUS = ['Nama Teknisi', 'Interface', 'Normal', 'Mati Total', 'Promo', 'Lainnya'];

export const SALES_REQUIRED = ['TGL FAKTUR', 'NO FAKTUR', 'KATEGORI BARANG', 'NAMA BARANG',
  'QTY', 'TOTAL HARGA'];
export const KOLOM_DIPAKAI = [...SALES_REQUIRED, 'CABANG', 'NAMA TEKNISI', 'NAMA TEKNISI (FINAL)',
  'KERUSAKAN UTAMA', 'KATEGORI PENJUALAN'];
export const KUNCI_DUPLIKAT = ['CABANG', 'NO FAKTUR', 'NAMA BARANG', 'QTY', 'TOTAL HARGA', 'TGL FAKTUR'];
export const LABEL_TANPA_CABANG = '(TANPA CABANG)';
export const LABEL_TANPA_TEKNISI = 'TIDAK ADA TEKNISI';

export const CABANG_KANONIK = [
  'BINTARA', 'CEGER', 'CIBINONG', 'CIBUBUR', 'CIKAMPEK', 'CILANGKAP', 'CINERE',
  'CONDET', 'DRAMAGA', 'JATIBENING', 'JATIMULYA', 'JATIWARINGIN', 'KARAWANG',
  'KLENDER', 'PEJATEN', 'RADJIMAN', 'SAWANGAN', 'WARBONG',
];
export const ALIAS_CABANG_AWAL = { 'TELUK JAMBE': 'KARAWANG', TELUKJAMBE: 'KARAWANG' };

const NOISE_NAMA = new Set([
  'RINCIAN', 'PENJUALAN', 'PENJUALANAN', 'DATA', 'LAPORAN', 'LAP', 'REKAP', 'JASA',
  'SALES', 'FAKTUR', 'INVOICE', 'PERIODE', 'BULAN', 'TAHUN', 'CABANG', 'CAB',
  'BRANCH', 'TOKO', 'FIX', 'FINAL', 'REVISI', 'REV', 'UPDATE', 'BARU', 'NEW',
  'COPY', 'SALINAN', 'XLSX', 'XLS', 'CSV', 'GZ', 'FILE', 'BAGI', 'HASIL',
  'TEKNISI', 'OK', 'SHEET', 'LEMBAR', 'TABEL', 'TABLE',
  'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS',
  'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER',
  'JAN', 'FEB', 'MAR', 'APR', 'JUN', 'JUL', 'AGU', 'AGS', 'SEP', 'OKT', 'NOV', 'DES',
]);
const AWALAN_BUANG = ['MFLASH', 'MFLSH', 'MFLAS'];

export const KOLOM_POTONGAN = ['Potongan Refund', 'Potongan AR', 'Potongan Kasbon', 'Keterlambatan',
  'Potongan Minus Audit', 'Potongan Audit Compliance',
  'Biaya Pendaftaran Koperasi', 'Simpanan Pokok', 'Simpanan Wajib'];
export const KOLOM_CADANGAN = ['Cadangan 7 Tahun / bulan', 'Cadangan 7 Tahun'];
export const KOLOM_GAJI = [...KOLOM_POTONGAN, 'Total Potongan', 'Gaji Teknisi', 'Nett Bagi hasil',
  ...KOLOM_CADANGAN, 'Total Cadangan 7 Tahun'];

export const NOMOR_CABANG = {
  KLENDER: 19, CEGER: 20, BINTARA: 21, RADJIMAN: 22,
  JATIMULYA: 23, DRAMAGA: 24, CONDET: 25, JATIBENING: 26,
  SAWANGAN: 27, WARBONG: 28, CINERE: 29, CIBINONG: 30,
  KARAWANG: 31, JATIWARINGIN: 32, CIKAMPEK: 33, CILANGKAP: 34,
  PEJATEN: 35, CIBUBUR: 36,
};
export const NAMA_FILE_CABANG = { SAWANGAN: 'DEPOK SAWANGAN' };

// ---------- penamaan & tarif khusus ----------

export function namaRapi(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function cocokAwalan(nama, daftar) {
  const n = namaRapi(nama);
  return daftar.some((k) => n === k || n.startsWith(`${k} `));
}

export const tarif20 = (nama) => cocokAwalan(nama, NAMA_TARIF_TETAP_20);
export const tarif355 = (nama) => cocokAwalan(nama, NAMA_TARIF_NORMAL_355);

export function tarifKhususAwal() {
  const baris = NAMA_TARIF_TETAP_20.map((n) => ({
    'Nama Teknisi': n, Interface: 20.0, Normal: 20.0,
    'Mati Total': 25.0, Promo: null, Lainnya: 20.0,
  }));
  for (const n of NAMA_TARIF_NORMAL_355) {
    baris.push({
      'Nama Teknisi': n, Interface: null, Normal: 35.5,
      'Mati Total': 40.5, Promo: null, Lainnya: null,
    });
  }
  return baris;
}

// Tabel khusus (array baris {Nama Teknisi, Interface, ...} dalam persen)
// menjadi Map: nama ternormalisasi -> {label: fraksi}. Baris kosong diabaikan.
export function petaTarifKhusus(tabel) {
  const hasil = new Map();
  for (const r of tabel ?? []) {
    const nama = namaRapi(r?.['Nama Teknisi']);
    if (!nama || nama === 'NAN') continue;
    const tar = {};
    for (const lbl of KATEGORI_ORDER) {
      const v = r[lbl];
      if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) {
        tar[lbl] = Number(v) / 100;
      }
    }
    if (Object.keys(tar).length) hasil.set(nama, tar);
  }
  return hasil;
}

// Nama asli di data -> kunci khusus yang cocok (terpanjang lebih dulu,
// sama persis atau lewat awalan + spasi, seperti cocokkan_teknisi Python).
export function cocokkanTeknisi(namaList, kunciList) {
  const peta = new Map();
  const kunci = [...kunciList].sort((a, b) => b.length - a.length);
  for (const t of namaList) {
    const tn = namaRapi(t);
    for (const k of kunci) {
      if (tn === k || tn.startsWith(`${k} `)) { peta.set(t, k); break; }
    }
  }
  return peta;
}

// ---------- label tarif ----------

export function cocokKataKunci(namaBarang) {
  const s = String(namaBarang ?? '').toUpperCase();
  return KATA_KUNCI_TARIF.filter((k) => s.includes(k));
}

function titleKategori(k) {
  return String(k).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
}

export function pilihLabelTarif(kw, urutan) {
  const cocok = Array.isArray(kw) ? kw : String(kw ?? '').split('|').filter(Boolean);
  if (!cocok.length) return LABEL_LAINNYA;
  for (const k of urutan ?? []) {
    if (cocok.includes(String(k).toUpperCase())) return titleKategori(k);
  }
  return titleKategori(cocok[0]);
}

export function labelDariKerusakan(kerusakan, kategoriJual) {
  const ku = String(kerusakan ?? '').toUpperCase();
  const kp = String(kategoriJual ?? '').toUpperCase();
  const laptop = kp.includes('LAPTOP');
  if (ku.includes('MATI TOTAL')) return 'Mati Total';
  if (ku.includes('LCD')) return laptop ? 'Normal' : (kp.includes('HP') ? 'Interface' : 'Normal');
  if (ku.includes('SOFTWARE')) return laptop ? 'Interface' : 'Normal';
  if (KERUSAKAN_INTERFACE.some((k) => ku.includes(k))) return 'Interface';
  return 'Normal';
}

// ---------- periode penggajian ----------

function tanggalLokal(y, m, d) {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? dt : null;
}

// Bulan gaji (tahun, bulan 1-12) -> rentang 24 bulan sebelumnya s.d. 23 bulan ini.
export function periodeGaji(bulanGaji, tahunGaji) {
  let mAwal = bulanGaji - 1;
  let thAwal = tahunGaji;
  if (mAwal < 1) { mAwal += 12; thAwal -= 1; }
  return {
    awal: tanggalLokal(thAwal, mAwal, 24),
    akhir: tanggalLokal(tahunGaji, bulanGaji, 23),
  };
}

export function labelPeriode(bulanGaji, tahunGaji) {
  const { awal, akhir } = periodeGaji(bulanGaji, tahunGaji);
  return `Gaji ${BULAN_NAMES[bulanGaji]} ${tahunGaji}  (${awal.getDate()} ${BULAN_NAMES[awal.getMonth() + 1]} – ${akhir.getDate()} ${BULAN_NAMES[akhir.getMonth() + 1]} ${akhir.getFullYear()})`;
}

export function daftarPeriodeGaji(tglMin, tglMax) {
  if (!tglMin || !tglMax) return [];
  const hasil = [];
  let y = tglMin.getFullYear();
  let m = tglMin.getMonth() + 1;
  for (let i = 0; i < 120; i += 1) {
    const { awal, akhir } = periodeGaji(m, y);
    if (awal > tglMax) break;
    if (akhir >= tglMin) hasil.push({ tahun: y, bulan: m });
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return hasil;
}

// ---------- deteksi cabang ----------

export function huruf(s) {
  return String(s ?? '').toUpperCase().replace(/[^A-Z]/g, '');
}

export function tokenCabang(nama) {
  let s = String(nama ?? '')
    .replace(/\.(xlsx|xlsm|xls|csv|gz|txt)$/i, '')
    .replace(/\.(csv|xlsx)$/i, '')
    .replace(/\b[0-9a-f]{8,}\b/gi, ' ')
    .replace(/[_\-.\(\)\[\]#]+/g, ' ')
    .replace(/\d+/g, ' ');
  const tok = [];
  for (const t0 of s.toUpperCase().split(/\s+/)) {
    let t = t0;
    for (const aw of AWALAN_BUANG) {
      if (t.startsWith(aw) && t.length > aw.length) t = t.slice(aw.length);
    }
    if (t.length > 1 && !NOISE_NAMA.has(t)) tok.push(t);
  }
  return tok.join(' ').trim();
}

export function cocokkanCabang(token, kanonik = CABANG_KANONIK, alias = ALIAS_CABANG_AWAL) {
  const t = huruf(token);
  if (!t) return { cabang: '', keterangan: '' };
  for (const [a, v] of Object.entries(alias)) {
    const A = huruf(a);
    if (A && (A.startsWith(t) || t.startsWith(A))) return { cabang: v, keterangan: `alias ${a}` };
  }
  const kandidat = kanonik.filter((c) => {
    const C = huruf(c);
    return C.startsWith(t) || t.startsWith(C);
  });
  if (kandidat.length === 1) return { cabang: kandidat[0], keterangan: '' };
  if (kandidat.length > 1) return { cabang: String(token).toUpperCase(), keterangan: `ambigu: ${kandidat.join('/')}` };
  return { cabang: String(token).toUpperCase(), keterangan: 'di luar daftar' };
}

// Satu nilai cabang dari kolom CABANG bila seluruh baris sepakat; null bila
// kosong/beragam. Meniru _cabang_dari_kolom Python.
export function cabangDariKolom(nilaiList) {
  const vals = (nilaiList ?? [])
    .map((v) => String(v ?? '').trim())
    .filter((v) => v !== '' && !['NAN', 'NONE'].includes(v.toUpperCase()));
  if (!vals.length) return '';
  return new Set(vals).size > 1 ? '' : vals[0];
}

// Rantai deteksi cabang per potongan berkas/sheet, meniru baca_mentah Python:
// kolom CABANG -> nama sheet -> nama berkas. Input: cabangKolom (string hasil
// cabangDariKolom, '' bila tidak ada), adaNilaiCabang (kolom CABANG punya
// nilai apa pun), namaSheet, namaBerkas.
export function deteksiCabangBagian({ cabangKolom = '', adaKolomCabang = false, adaNilaiCabang = false, namaSheet = '', namaBerkas = '', kanonik = CABANG_KANONIK, alias = ALIAS_CABANG_AWAL } = {}) {
  let cab = cabangKolom || '';
  let asal = '';
  let keterangan = '';
  if (cab) {
    asal = 'kolom CABANG';
  } else if (namaSheet) {
    const tok = tokenCabang(namaSheet);
    if (tok) {
      const r = cocokkanCabang(tok, kanonik, alias);
      cab = r.cabang; keterangan = r.keterangan; asal = 'nama sheet';
    }
  }
  if (!cab && namaBerkas) {
    const tok = tokenCabang(namaBerkas);
    if (tok) {
      const r = cocokkanCabang(tok, kanonik, alias);
      cab = r.cabang; keterangan = r.keterangan; asal = 'nama berkas';
    }
  }
  const beragam = adaKolomCabang && adaNilaiCabang;
  if (!cab) {
    asal = beragam ? 'kolom CABANG' : '—';
    keterangan = beragam ? 'beragam per baris' : 'perlu diisi manual';
  }
  return { cabang: cab || null, asal, keterangan, beragam };
}

// ---------- pembersihan baris ----------

export function parseTanggal(val) {
  if (val === null || val === undefined) return null;
  if (val instanceof Date) {
    return Number.isNaN(+val) ? null : new Date(val.getFullYear(), val.getMonth(), val.getDate());
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(val) * 86400000);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  const s = String(val).trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return tanggalLokal(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})/);
  if (m) return tanggalLokal(+m[3], +m[2], +m[1]); // d/m/Y (format Indonesia)
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return tanggalLokal(+m[1], +m[2], +m[3]);
  if (/^\d{5,6}(\.\d+)?$/.test(s)) return parseTanggal(Number(s));
  return null;
}

export function parseAngka(val) {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val ?? '').trim().replace(/\s+/g, '');
  if (!s) return 0;
  let hasil;
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(s)) {
    hasil = Number(s.replace(/\./g, '').replace(',', '.')); // format Indonesia
  } else {
    hasil = Number(s.replace(/,/g, ''));
  }
  return Number.isFinite(hasil) ? hasil : 0;
}

function teksKolom(val) {
  return String(val ?? '').replace(/\s+/g, ' ').trim();
}

// Meniru bersihkan() Python: hanya baris JASA yang dipertahankan.
export function bersihkanBaris(rows) {
  const out = [];
  for (const r of rows ?? []) {
    const kategori = String(r['KATEGORI BARANG'] ?? '').trim().toUpperCase();
    if (kategori !== 'JASA') continue;
    let teknisi;
    if ('NAMA TEKNISI (FINAL)' in r && r['NAMA TEKNISI (FINAL)'] !== undefined) {
      teknisi = teksKolom(r['NAMA TEKNISI (FINAL)']);
    } else {
      teknisi = teksKolom(r['NAMA TEKNISI']);
    }
    if (['nan', 'None', '<NA>'].includes(teknisi)) teknisi = '';
    // Nilai "N/A" dari berkas dipertahankan sebagai teknisi tersendiri,
    // mengikuti maksud _nama_teknisi_mentah Python ("'N/A' tetap dibedakan").
    // Di pandas 3, sel "N/A" justru tertelan menjadi NaN tak terlihat di
    // rekap; di sini ia tetap tampak dan terhitung sebagai satu teknisi.
    if (teknisi === '') teknisi = LABEL_TANPA_TEKNISI;
    const bersih = (v) => {
      const t = teksKolom(v).toUpperCase();
      return ['NAN', 'NONE', '<NA>'].includes(t) ? '' : t;
    };
    const cabangRaw = teksKolom(r['CABANG']);
    const cabang = (cabangRaw === '' || ['nan', 'None', '<NA>'].includes(cabangRaw))
      ? LABEL_TANPA_CABANG : cabangRaw;
    out.push({
      TGL: parseTanggal(r['TGL FAKTUR']),
      'NO FAKTUR': r['NO FAKTUR'] ?? '',
      KATEGORI: kategori,
      BARANG: String(r['NAMA BARANG'] ?? '').trim(),
      CABANG: cabang,
      TEKNISI: teknisi,
      KERUSAKAN: 'KERUSAKAN UTAMA' in r ? bersih(r['KERUSAKAN UTAMA']) : '',
      KAT_JUAL: 'KATEGORI PENJUALAN' in r ? bersih(r['KATEGORI PENJUALAN']) : '',
      QTY: parseAngka(r['QTY']),
      'TOTAL HARGA': parseAngka(r['TOTAL HARGA']),
      KW_MATCH: cocokKataKunci(r['NAMA BARANG']),
    });
  }
  return out;
}

// Buang kiriman ulang: kunci sama (termasuk berkas asal) hanya dihitung
// sekali, kejadian terakhir yang dipertahankan — meniru dedup Python.
export function dedupMentah(rows) {
  const seenAt = new Map();
  rows.forEach((r, i) => {
    const key = JSON.stringify([...KUNCI_DUPLIKAT.map((k) => String(r[k] ?? '')), String(r.__BERKAS__ ?? '')]);
    seenAt.set(key, i);
  });
  const keep = new Set(seenAt.values());
  const out = rows.filter((_, i) => keep.has(i));
  return { rows: out, nDibuang: rows.length - out.length };
}

// ---------- pengaturan & hitung tarif ----------

export function pengaturanBawaan() {
  return {
    tarif: { ...TARIF_AWAL },
    tarifLainnya: TARIF_DEFAULT_AWAL,
    tarifPembanding: TARIF_PEMBANDING_AWAL,
    prioritas: 'Normal',
    polaKecuali: [...POLA_JASA_DIKECUALIKAN],
    cabangAcuanKerusakan: [...CABANG_ACUAN_KERUSAKAN],
    tabelKhusus: tarifKhususAwal(),
  };
}

export function hitungTarif(rows, settings = {}) {
  const cfg = { ...pengaturanBawaan(), ...settings };
  const urutan = [String(cfg.prioritas).toUpperCase(),
    ...KATA_KUNCI_TARIF.filter((k) => k !== String(cfg.prioritas).toUpperCase())];
  const petaTarif = {};
  for (const k of KATA_KUNCI_TARIF) petaTarif[titleKategori(k)] = (Number(cfg.tarif?.[titleKategori(k)]) || 0) / 100;
  petaTarif[LABEL_LAINNYA] = (Number(cfg.tarifLainnya) || 0) / 100;

  const pola = (cfg.polaKecuali ?? []).map((p) => String(p).trim().toUpperCase()).filter(Boolean);
  let nKecuali = 0;
  let omzetKecuali = 0;
  const sisa = [];
  for (const r of rows ?? []) {
    const barang = String(r.BARANG ?? '').toUpperCase();
    if (pola.some((p) => barang.includes(p))) {
      nKecuali += 1;
      omzetKecuali += Number(r['TOTAL HARGA']) || 0;
    } else {
      sisa.push({ ...r });
    }
  }

  const cabKerusakan = cfg.cabangAcuanKerusakan ?? [];
  for (const r of sisa) {
    r.TARIF_LABEL = cabKerusakan.includes(r.CABANG)
      ? labelDariKerusakan(r.KERUSAKAN, r.KAT_JUAL)
      : pilihLabelTarif(r.KW_MATCH ?? cocokKataKunci(r.BARANG), urutan);
    r.TARIF = petaTarif[r.TARIF_LABEL] ?? 0;
  }

  const khusus = petaTarifKhusus(cfg.tabelKhusus);
  const namaUnik = [...new Set(sisa.map((r) => r.TEKNISI))];
  const petaNama = cocokkanTeknisi(namaUnik, khusus.keys());
  for (const r of sisa) r.TARIF_KHUSUS = petaNama.get(r.TEKNISI) ?? null;
  let nKhusus = 0;
  for (const [kunci, tar] of khusus) {
    for (const [lbl, frac] of Object.entries(tar)) {
      for (const r of sisa) {
        if (r.TARIF_KHUSUS === kunci && r.TARIF_LABEL === lbl) { r.TARIF = frac; nKhusus += 1; }
      }
    }
  }
  const tanpaPadanan = [...khusus.keys()]
    .filter((k) => ![...petaNama.values()].includes(k)).sort();

  const petaFlat = cocokkanTeknisi(namaUnik, NAMA_TARIF_FLAT_10);
  for (const r of sisa) {
    if (petaFlat.has(r.TEKNISI)) r.TARIF = 0.10;
  }

  const tarifFlatFrac = (Number(cfg.tarifPembanding) || 0) / 100;
  for (const r of sisa) {
    r.BAGI_HASIL = r['TOTAL HARGA'] * r.TARIF;
    r.FLAT = r['TOTAL HARGA'] * tarifFlatFrac;
  }

  return { rows: sisa, nKecuali, omzetKecuali, nKhususTerpengaruh: nKhusus, namaKhususTanpaPadanan: tanpaPadanan, petaTarif };
}

// ---------- filter & ringkasan ----------

export function filterJasa(rows, { periode = null, cabang = null, sembunyikanTanpaTeknisi = false } = {}) {
  let jasa = [...(rows ?? [])];
  if (cabang && cabang !== 'Semua Cabang') jasa = jasa.filter((r) => r.CABANG === cabang);
  let periodeTxt;
  let tagFile;
  if (!periode) {
    periodeTxt = 'Seluruh periode data (tanpa cutoff)';
    tagFile = 'semua-periode';
  } else {
    const { awal, akhir } = periodeGaji(periode.bulan, periode.tahun);
    jasa = jasa.filter((r) => r.TGL && r.TGL >= awal && r.TGL <= akhir);
    periodeTxt = `${awal.getDate()} ${BULAN_NAMES[awal.getMonth() + 1]} ${awal.getFullYear()} – ${akhir.getDate()} ${BULAN_NAMES[akhir.getMonth() + 1]} ${akhir.getFullYear()}`;
    tagFile = `gaji-${periode.tahun}-${String(periode.bulan).padStart(2, '0')}`;
  }
  const jasaTampil = sembunyikanTanpaTeknisi
    ? jasa.filter((r) => r.TEKNISI !== LABEL_TANPA_TEKNISI) : jasa;
  return { jasa, jasaTampil, periodeTxt, tagFile };
}

function jumlah(rows, pick) {
  return rows.reduce((a, r) => a + (Number(pick(r)) || 0), 0);
}

export function ringkasanKpi(jasa) {
  const rows = jasa ?? [];
  const omzet = jumlah(rows, (r) => r['TOTAL HARGA']);
  const bagiHasil = jumlah(rows, (r) => r.BAGI_HASIL);
  const flat = jumlah(rows, (r) => r.FLAT);
  const tanpaNamaRows = rows.filter((r) => r.TEKNISI === LABEL_TANPA_TEKNISI);
  return {
    omzet, bagiHasil, flat,
    selisih: bagiHasil - flat,
    jumlahTeknisi: new Set(rows.filter((r) => r.TEKNISI !== LABEL_TANPA_TEKNISI).map((r) => r.TEKNISI)).size,
    omzetTanpaNama: jumlah(tanpaNamaRows, (r) => r['TOTAL HARGA']),
    baris: rows.length,
    barisTanpaNama: tanpaNamaRows.length,
    efektifPersen: omzet ? (bagiHasil / omzet) * 100 : 0,
  };
}

function grupAgregat(rows, keyFn) {
  const groups = new Map();
  for (const r of rows ?? []) {
    const key = keyFn(r);
    const id = JSON.stringify(key);
    if (!groups.has(id)) groups.set(id, { key, items: [] });
    groups.get(id).items.push(r);
  }
  return [...groups.values()].map(({ key, items }) => {
    const omzetJasa = jumlah(items, (r) => r['TOTAL HARGA']);
    const bagiHasil = jumlah(items, (r) => r.BAGI_HASIL);
    const pembanding = jumlah(items, (r) => r.FLAT);
    return {
      kunci: key,
      Baris: items.length,
      'Omzet Jasa': omzetJasa,
      'Bagi Hasil (Aturan)': bagiHasil,
      Pembanding: pembanding,
      Selisih: bagiHasil - pembanding,
      'Efektif %': omzetJasa ? Math.round((bagiHasil / omzetJasa) * 1000) / 10 : 0,
    };
  }).sort((a, b) => b['Bagi Hasil (Aturan)'] - a['Bagi Hasil (Aturan)']);
}

export function rekapTeknisiCabang(rows) {
  return grupAgregat(rows, (r) => [r.TEKNISI, r.CABANG]).map((g) => ({
    'Nama Teknisi': g.kunci[0],
    Cabang: g.kunci[1],
    Baris: g.Baris,
    'Omzet Jasa': g['Omzet Jasa'],
    'Bagi Hasil (Aturan)': g['Bagi Hasil (Aturan)'],
    Pembanding: g.Pembanding,
    Selisih: g.Selisih,
    'Efektif %': g['Efektif %'],
  }));
}

export function rekapCabang(rows) {
  return grupAgregat(rows, (r) => r.CABANG).map((g) => ({
    Cabang: g.kunci,
    Baris: g.Baris,
    'Omzet Jasa': g['Omzet Jasa'],
    'Bagi Hasil (Aturan)': g['Bagi Hasil (Aturan)'],
    Pembanding: g.Pembanding,
    Selisih: g.Selisih,
    'Efektif %': g['Efektif %'],
  }));
}

// Pivot per kategori tarif seperti rekap_kualifikasi Python (dipakai sheet
// Excel tahap ekspor). keys: ['TEKNISI','CABANG'] | ['TEKNISI'] | ['CABANG'].
// labelFlat: nama kolom pembanding, mis. 'Pembanding 30%'.
export function rekapKualifikasi(rows, keys = ['TEKNISI', 'CABANG'], labelFlat = 'Pembanding 30%') {
  const keyName = { TEKNISI: 'Nama Teknisi', CABANG: 'Cabang' };
  const groups = new Map();
  for (const r of rows ?? []) {
    const kv = keys.map((k) => r[k]);
    const id = kv.join(' ');
    if (!groups.has(id)) groups.set(id, { kv, items: [] });
    groups.get(id).items.push(r);
  }
  const out = [];
  for (const { kv, items } of groups.values()) {
    const row = {};
    keys.forEach((k, i) => { row[keyName[k] ?? k] = kv[i]; });
    row.Baris = items.length;
    const perKat = {};
    for (const kat of KATEGORI_ORDER) {
      const itemsKat = items.filter((r) => r.TARIF_LABEL === kat);
      perKat[`Omzet ${kat}`] = jumlah(itemsKat, (r) => r['TOTAL HARGA']);
      perKat[`Bagi Hasil ${kat}`] = jumlah(itemsKat, (r) => r.BAGI_HASIL);
    }
    const teknisiKeys = keys.includes('TEKNISI') ? kv[keys.indexOf('TEKNISI')] : null;
    const isFlat10 = teknisiKeys !== null && cocokAwalan(teknisiKeys, NAMA_TARIF_FLAT_10);
    if (isFlat10) {
      for (const kat of KATEGORI_ORDER) perKat[`Bagi Hasil ${kat}`] = null;
    }
    for (const kat of KATEGORI_ORDER) row[`Omzet ${kat}`] = perKat[`Omzet ${kat}`];
    const omzetTotal = jumlah(items, (r) => r['TOTAL HARGA']);
    const bhTotal = jumlah(items, (r) => r.BAGI_HASIL);
    const flatTotal = jumlah(items, (r) => r.FLAT);
    row['Omzet Jasa (Total)'] = omzetTotal;
    for (const kat of KATEGORI_ORDER) row[`Bagi Hasil ${kat}`] = perKat[`Bagi Hasil ${kat}`];
    row['Bagi Hasil (Aturan)'] = bhTotal;
    row[labelFlat] = flatTotal;
    row.Selisih = bhTotal - flatTotal;
    row['Efektif %'] = omzetTotal ? Math.round((bhTotal / omzetTotal) * 1000) / 10 : 0;
    out.push(row);
  }
  out.sort((a, b) => b['Bagi Hasil (Aturan)'] - a['Bagi Hasil (Aturan)']);
  return out;
}

// ---------- format & nama berkas ----------

function formatEn(v, dec) {
  return v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}

// Port rp() Python: format Rupiah singkat ala Indonesia.
export function formatRp(v, singkat = true) {
  const num = Number(v);
  if (!Number.isFinite(num)) return '-';
  const neg = num < 0;
  const a = Math.abs(num);
  let s;
  if (singkat && a >= 1_000_000_000) s = `Rp ${formatEn(a / 1_000_000_000, 2)} M`;
  else if (singkat && a >= 1_000_000) s = `Rp ${formatEn(a / 1_000_000, 1)} jt`;
  else if (singkat && a >= 1_000) s = `Rp ${formatEn(a / 1_000, 0)} rb`;
  else s = `Rp ${formatEn(a, 0)}`;
  s = s.replace(/,/g, '#').replace(/\./g, ',').replace(/#/g, '.');
  return neg ? `-${s}` : s;
}

// Nama berkas unduhan Excel seperti di akhir app.py Python.
export function namaBerkasUnduhan({ jasaTampil = [], periode = null, cabangFilter = null, today = new Date() } = {}) {
  let namaCabangFile;
  if (cabangFilter && cabangFilter !== 'Semua Cabang') {
    namaCabangFile = cabangFilter;
  } else {
    const cabs = [...new Set(jasaTampil.map((r) => r.CABANG).filter(Boolean))].sort();
    namaCabangFile = cabs.length === 1 ? cabs[0] : 'Semua Cabang';
  }
  let labelTglFile;
  if (periode) {
    const { awal, akhir } = periodeGaji(periode.bulan, periode.tahun);
    labelTglFile = `${awal.getDate()} ${BULAN_NAMES[awal.getMonth() + 1]} - ${akhir.getDate()} ${BULAN_NAMES[akhir.getMonth() + 1]} ${akhir.getFullYear()}`;
  } else {
    const tgls = jasaTampil.map((r) => r.TGL).filter(Boolean);
    if (tgls.length) {
      const tMin = new Date(Math.min(...tgls));
      const tMax = new Date(Math.max(...tgls));
      labelTglFile = `${tMin.getDate()} ${BULAN_NAMES[tMin.getMonth() + 1]} - ${tMax.getDate()} ${BULAN_NAMES[tMax.getMonth() + 1]} ${tMax.getFullYear()}`;
    } else {
      const dd = String(today.getDate()).padStart(2, '0');
      const mm = String(today.getMonth() + 1).padStart(2, '0');
      labelTglFile = `${dd}-${mm}-${today.getFullYear()}`;
    }
  }
  let ymFile;
  if (periode) {
    ymFile = `${periode.tahun}${String(periode.bulan).padStart(2, '0')}`;
  } else {
    const tgls = jasaTampil.map((r) => r.TGL).filter(Boolean);
    if (tgls.length) {
      const tMax = new Date(Math.max(...tgls));
      ymFile = `${tMax.getFullYear()}${String(tMax.getMonth() + 1).padStart(2, '0')}`;
    } else {
      ymFile = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}`;
    }
  }
  const cabUp = String(namaCabangFile).toUpperCase();
  const noCab = NOMOR_CABANG[cabUp];
  const awalan = noCab ? `${noCab} ` : '';
  const namaFile = `${awalan}${ymFile} TEKNISI HP ${NAMA_FILE_CABANG[cabUp] ?? cabUp}.xlsx`;
  return { namaCabangFile, ymFile, labelTglFile, namaFile };
}
