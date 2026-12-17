// Data rekening teknisi untuk mengisi otomatis kolom "No. Rek." dan
// "A/n" pada sheet FINAL Bagi Hasil. Daftar bawaan di bawah berasal dari
// berkas Nama_dan_Norek.xlsx (94 teknisi); daftar efektifnya bisa diganti
// dari server Neon lewat panel Data Rekening Teknisi di halaman Bagi
// Hasil (lib/bagi-hasil-rekening-store.js) supaya sinkron antar-perangkat.
// Pencocokan conservative: persis (setelah normalisasi) dulu, lalu
// awalan unik dua arah — ambigu tidak ditebak supaya tidak salah nomor
// tujuan transfer.

export const REKENING_TEKNISI = [
  { nama: "ASEP NURJAMAN", norek: "7296475623" },
  { nama: "IRVAN VAHID SETIAWAN", norek: "7240137911" },
  { nama: "CANDRA VANARAM", norek: "7377062994" },
  { nama: "TYSWAN", norek: "7269571308" },
  { nama: "FIRMAN VIRDYANSYAH", norek: "7371469154" },
  { nama: "JUNARA", norek: "7194814555" },
  { nama: "IRVAN SYAHRONI P", norek: "7293101218" },
  { nama: "RISNA RUDI ANSYARI", norek: "7230223305" },
  { nama: "PURWANTORO AJI", norek: "1039590502" },
  { nama: "ARIFIN KURIADI", norek: "1130362238" },
  { nama: "YUDA RIZA ARDIANSYAH", norek: "7251216163" },
  { nama: "FENZHA MARUVEN", norek: "7301678279" },
  { nama: "MUHAMMAD RIDWAN FIRDAUS H", norek: "7221461608" },
  { nama: "IMAN NURJAMAN", norek: "7274707423" },
  { nama: "Ricky Mangaran", norek: "7306743777" },
  { nama: "ABDUL MUKLIS", norek: "7270766597" },
  { nama: "SOFYAN AL BUSTAMI", norek: "7165776978" },
  { nama: "MOCHAMAD ALFATH RAISAURA DN", norek: "7383250352" },
  { nama: "HUSEN", norek: "7306759862" },
  { nama: "YOGA TRI ALAMSYAH", norek: "7198567323" },
  { nama: "RAFI ALAMSYAH", norek: "7346335348" },
  { nama: "BOY RIKARDO", norek: "9017569510" },
  { nama: "EKO RISDIYANTORO", norek: "8437772500" },
  { nama: "Abdul Munajat Alhami", norek: "7307286089" },
  { nama: "ARIFIN SANTOSO", norek: "1182444214" },
  { nama: "SYARIF HIDAYAT", norek: "7346343782" },
  { nama: "ROBI PRAYOGA", norek: "7367939804" },
  { nama: "SWARA NADEWA INDONESIAROSA", norek: "7277799663" },
  { nama: "YUVI NOFERIANTO", norek: "7330237591" },
  { nama: "MUHAMMAD DEWA NUR RIDWAN", norek: "7377479534" },
  { nama: "DEDE SUHENDI", norek: "7237718156" },
  { nama: "R RAMLAN SATARI", norek: "7276356897" },
  { nama: "NURLAILI TAZKIROH", norek: "7271913707" },
  { nama: "ALVI SYAHLANI RAMADHAN", norek: "7347160746" },
  { nama: "MIFTAHUL MUTTAQIEN", norek: "7174210041" },
  { nama: "MASHURI", norek: "7354578508" },
  { nama: "AHMAD SALIKIN", norek: "7335023948" },
  { nama: "AMIF ABDURROHMAN", norek: "7251275817" },
  { nama: "SUDIRMAN", norek: "7375691773" },
  { nama: "MUHAMMAD HANIF FATIN", norek: "7258002258" },
  { nama: "DANANG ROHMAT SANTOSO", norek: "7251250272" },
  { nama: "ARIF MULYANA", norek: "7100022332" },
  { nama: "HARRI RAHADIAN SUMIRAT", norek: "7095049910" },
  { nama: "IBNU MAULANA", norek: "7252100207" },
  { nama: "MUHLIHIN", norek: "7356958238" },
  { nama: "BRYAN PUTRA HIDAYAT", norek: "7274783243" },
  { nama: "PUTUT PRASETIYO JAWI", norek: "7251250566" },
  { nama: "ARI WIBOWO", norek: "7378362835" },
  { nama: "RICKI FEBIYANTO", norek: "7340921563" },
  { nama: "ADI FIRDAUS", norek: "4071011010" },
  { nama: "FARID HASBY ASH SIDDIQ", norek: "7373073347" },
  { nama: "Hamzah Maulana", norek: "7294330709" },
  { nama: "GHANI", norek: "7354404588" },
  { nama: "DINO REGIANA", norek: "7370456385" },
  { nama: "NURKHOLIS", norek: "7361769718" },
  { nama: "NURKHOLIF INDRA ARYANTO", norek: "7363062525" },
  { nama: "FAUZI ISMAIL", norek: "7373253318" },
  { nama: "SIGIT SANDJAJA", norek: "7363069856" },
  { nama: "HERI SULISTIA", norek: "7349260845" },
  { nama: "KARIM AGA KHAN", norek: "7323027999" },
  { nama: "IRSYAD PANCA GUNAWAN", norek: "7356398852" },
  { nama: "DICKY SAPUTRA", norek: "7271108448" },
  { nama: "riski ade saputra bali", norek: "7301111333" },
  { nama: "ALFIN DAMARA", norek: "7340549214" },
  { nama: "ARDIANSYAH", norek: "7378036911" },
  { nama: "DEDE AULIA RAJA NASUTION", norek: "7271827417" },
  { nama: "MUSLIYADI", norek: "7315986898" },
  { nama: "FATHUR ROHMAN SOBARNA", norek: "7328670377" },
  { nama: "SALMAN ALFARISI", norek: "7368374436" },
  { nama: "DWIKA FHARIZ RIZA", norek: "7189376779" },
  { nama: "YULIANTO", norek: "7278857918" },
  { nama: "RIDWAN KURNIAWAN", norek: "7370879014" },
  { nama: "MUHAMAD DESTA ALFARIZY", norek: "7377442948" },
  { nama: "IRDAN IRWANDANA", norek: "7330233437" },
  { nama: "AGUS TRI PRABOWO", norek: "7271049457" },
  { nama: "RIZKI MUHAMAD RAMADAN", norek: "7306754372" },
  { nama: "AHMAD HILAL AL FAJRI HUSEIN", norek: "7360795057" },
  { nama: "ALAI ARKAN", norek: "7315802851" },
  { nama: "M IKBAL AMDANI", norek: "7375907792" },
  { nama: "KHULUL HUDHA YANTO", norek: "7369816912" },
  { nama: "NUR IQBAL RAMLI", norek: "7349259936" },
  { nama: "ILHAM SEPTIAN", norek: "7363063998" },
  { nama: "DAVID SONDAKH", norek: "7191395705" },
  { nama: "AHMAD ZAENI", norek: "7230093312" },
  { nama: "MUHAMMAD IQBAL PRADANA", norek: "7356740267" },
  { nama: "EGI SETYA RAMADHANI", norek: "7355932456" },
  { nama: "MUHAMAD YUSUF", norek: "7377179824" },
  { nama: "MUHAMMAD IBNU SIDDIQ", norek: "7340549378" },
  { nama: "IKANG TAUFIK", norek: "7368152751" },
  { nama: "DIDI SISWANDI ABD", norek: "7332451353" },
  { nama: "RENDI HIDAYAT", norek: "7194344052" },
  { nama: "ARIFIN ANDREANSYAH", norek: "7383374892" },
  { nama: "ALFIYAN ARDIANSYAH", norek: "7294829018" },
  { nama: "MUHAMMAD LUTHFI IDRIS", norek: "7377574944" }
];

export function kunciRekening(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const kunciNama = kunciRekening;

function indexOf(list) {
  const map = new Map();
  for (const entry of list ?? []) {
    const key = kunciNama(entry?.nama);
    if (key) map.set(key, entry);
  }
  return map;
}

// Cari rekening untuk satu nama teknisi di daftar terpilih (default:
// data bawaan aplikasi). Hasil: { nama, norek, cocok }
// dengan cocok 'persis' | 'awalan', atau null bila tidak yakin.
export function cariRekening(namaTeknisi, list = REKENING_TEKNISI) {
  const key = kunciNama(namaTeknisi);
  if (!key || key === 'NAN') return null;

  const exact = indexOf(list).get(key);
  if (exact) return { nama: exact.nama, norek: exact.norek, cocok: 'persis' };

  const candidates = (list ?? []).filter((entry) => {
    const refKey = kunciNama(entry?.nama);
    return refKey.startsWith(`${key} `) || key.startsWith(`${refKey} `);
  });
  if (candidates.length === 1) return { nama: candidates[0].nama, norek: candidates[0].norek, cocok: 'awalan' };
  return null;
}

// Periksa daftar baris (rawRows FINAL) mana yang dapat rekening dan mana
// yang belum, untuk catatan di halaman saat unduhan dibuat.
export function cekRekening(rows, list = REKENING_TEKNISI) {
  const matched = [];
  const unmatched = [];
  for (const row of rows ?? []) {
    const nama = String(row?.['Nama Teknisi'] ?? '').trim();
    if (!nama) continue;
    const hit = cariRekening(nama, list);
    if (hit) matched.push({ nama, ...hit });
    else unmatched.push(nama);
  }
  return { matched, unmatched: [...new Set(unmatched)] };
}
