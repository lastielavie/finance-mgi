# Finance MGI, dashboard daftar laporan

Halaman statis berisi daftar laporan keuangan dan penjualan Finance MGI. Satu
dashboard dipakai untuk semua cabang, dan setiap cabang punya API token
Accurate.id sendiri yang disimpan di server. Frontend tidak pernah memegang API
token, Signature Secret, atau App Key.

Saat ini laporan penjualan (Faktur penjualan dan Faktur penjualan belum lunas),
Faktur pembelian, Gross Profit, Daily Kas & Bank, dan Jurnal BSI sudah dipetakan
ke Accurate.id. Faktur pembelian menarik rincian item per cabang dan bisa
digabung dari beberapa cabang dalam satu file XLSX. Audit Mutasi BSI hadir sebagai
halaman mandiri: statement dipaste atau diunggah, hasilnya bisa diunduh ke DOCX
tanpa pustaka dari luar.

Untuk **Faktur pembelian belum lunas**, semua faktur yang masih punya sisa utang
(termasuk sisa negatif) ditarik lalu disaring di aplikasi, kolom **Pembayaran**
memakai nilai dari Accurate apa adanya, dan **Umur** dihitung per tanggal sehari
sebelum tanggal laporan supaya sama dengan export Accurate. Filter
`outstanding=true` dipakai supaya jumlah halaman tetap kecil, dengan tambahan
tarikan ekor 7 hari tanpa filter itu agar faktur baru tidak terlewat. Nomor
faktur tetap memakai field `number` dari API; Accurate bisa menampilkan nomor
kustom yang berbeda untuk sebagian faktur.

Tema terang/gelap bisa diganti lewat tombol di pojok kanan bawah. Pilihan
tersimpan di `localStorage` (`finance-mgi.theme`); kalau belum ada pilihan,
tema mengikuti preferensi sistem.

## Menjalankan

Pasang dependensi sekali (dipakai cache sync Neon):

```powershell
npm.cmd install
```

Lalu jalankan server lokal:

```powershell
node serve.mjs
```

Server lokal akan menjalankan frontend sekaligus endpoint `/api` (membaca `.env.local` jika ada).
Atau jika ingin menggunakan Vercel CLI:

```powershell
npx vercel dev
```

## Isi

| Berkas | Fungsi |
| --- | --- |
| `index.html` | Kerangka halaman, masthead, baris cabang, footer, modal bantuan, dialog rincian faktur |
| `login.html` | Halaman masuk satu password (user utama atau user Gross Profit), tampil sebelum aplikasi terbuka |
| `middleware.js` | Gerbang login di Vercel: halaman dialihkan ke `/login.html`, API tanpa sesi dijawab 401, user Gross Profit dibatasi ke laporannya |
| `css/app.css` | Seluruh tampilan, termasuk breakpoint 860px dan 620px |
| `css/catalog.css` | Katalog typography-first (tanpa sidebar/kartu), tab teks, bintang favorit, dan tampilan pencarian |
| `css/audit.css` | Tampilan halaman Audit Mutasi BSI memakai tema Finance MGI |
| `js/data.js` | 8 laporan dalam 5 kelompok: judul, modul, ringkasan, kolom, frekuensi |
| `js/api.js` | Panggilan `/branches`, `/report` (termasuk `report=purchase`, `report=gross-profit`, dan `report=sales-return`), `/invoice`, `/invoices`, `/daily`, `/item-recap`, `/autosync`, dan `/coa`, termasuk pesan error |
| `js/app.js` | Routing hash, filter kelompok, pencarian, pemilih cabang, filter tanggal, unduh XLSX, modal rincian faktur |
| `js/audit.js` | Halaman Audit Mutasi BSI: paste/unggah XLSX, CSV, DOCX, atau teks; tab periode, tanda QRIS/EDC/OPS/SETORAN, salin nilai, ekspor DOCX |
| `js/refund.js`, `js/transaction-marker.js` | Refund Formatter dan Transaction Marker, dipindah dari Pandora tanpa helper `global/` |
| `js/netzme.js`, `lib/xlsx-read.js` | Rekap Netzme dari XLSX dengan pembaca lokal (tanpa SheetJS/CDN) |
| `js/bulk-transfer.js`, `js/bulk-data.js`, `lib/bulk-care.js` | Bulk Transfer: grid transfer, template, autocomplete bank, ekspor TXT pipe-delimited 28 kolom; generator baris MFLASH CARE ada di `lib/bulk-care.js` |
| `js/mflash-care.js`, `css/mflash-care.css` | Tool MFlash Care: rekap jasa qc → jurnal per tanggal → impor langsung ke Accurate per cabang → baris & TXT Bulk Transfer dalam satu halaman |
| `js/bagi-hasil.js`, `css/bagi-hasil.css` | Tool Bagi Hasil Teknisi: unggah XLSX/CSV atau tarik Rincian Faktur Penjualan langsung dari Accurate per cabang & rentang tanggal, tarif per kategori/teknisi, Excel template + pivot native, FINAL satu halaman |
| `lib/bagi-hasil-*.js` | Inti Bagi Hasil: parser berkas, pemetaan kolom Rincian, aturan tarif, pembaca rincian Accurate, pembuat workbook, dan data rekening teknisi (94 orang bawaan) untuk pengisian otomatis No. Rek. & A/n di sheet FINAL — daftar efektifnya bisa diubah dari panel Data Rekening Teknisi dan tersinkron ke Neon (`bagi_hasil_rekening`) |
| `js/recurring-journal.js`, `lib/recurring-core.js` | Jurnal berulang per akhir bulan, ekspor memakai `lib/journal-export.js` |
| `js/slip-gaji.js`, `js/slip-logos.js` | Generator slip bagi hasil teknisi: PDF via `vendor/jspdf.umd.min.js`, ZIP via `lib/xlsx.js` |
| `js/tool-shared.js`, `css/tool-shared.css` | Helper bersama tool port: clipboard, download, dan editor layar penuh |
| `js/journal.js` | Halaman Jurnal BSI: pilih cabang, peran akun, input DOCX/CSV/paste, review, ekspor template Accurate |
| `js/purchase.js` | Halaman Faktur Pembelian: pilih cabang dan rentang tanggal, gabung hasil beberapa cabang, muat ulang cabang/faktur yang gagal, unduh XLSX |
| `js/gross-profit.js` | Halaman Gross Profit: pilih rentang tanggal dan cabang (bisa disimpan/dimuat/reset), rekap terpisah per tanggal, unduh XLSX |
| `js/sales-return.js`, `css/sales-return.css` | Halaman Retur Penjualan: pilih cabang, cari nomor retur/faktur, tampilkan item jasa yang ter-retur dan teknisi faktur, salin hasil |
| `lib/accurate.js` | Tanda tangan request, penemuan host, dan helper baca data per cabang |
| `lib/fanout.js` | Pembatas konkurensi untuk menarik beberapa cabang sekaligus |
| `lib/mapping.js` | Pemetaan laporan ke endpoint Accurate, saat ini dua laporan faktur penjualan |
| `lib/invoice.js` | Helper rincian item, retry untuk 429/5xx/timeout, dan throttle 8 request/detik per cabang |
| `lib/sales-return.js` | Cari retur dari nomor retur atau nomor faktur, baca custom field teknisi, dan saring item kategori jasa |
| `lib/technician-field.js` | Deteksi field teknisi per cabang, simpan ke `technician_field_map` di Neon, dan baca ulang di pemakaian berikutnya |
| `lib/xlsx.js` | Generator XLSX minimal tanpa dependensi: multi-sheet, header berwarna, border, angka |
| `lib/ar-export.js` | Penyusun workbook AR: Dashboard, sheet All Data gabungan (AR), dan satu sheet per cabang |
| `lib/ar-image.js` | Logika murni gambar AR per cabang: paginasi 32 baris, ringkasan, format sel, nama berkas JPG/TXT |
| `js/ar-image.js` | Renderer Canvas 2D ke JPG per cabang, putih-hitam flat, latar putih, skala 2× |
| `lib/ar-wa.js` | Logika murni reminder WhatsApp: normalisasi nomor Indonesia, teks per cabang, tautan wa.me, parser vCard, pencocokan kontak `SL` ke cabang |
| `lib/store-leader-wa.js` | Simpan/baca nomor WhatsApp Store Leader per cabang di Neon (`store_leader_wa`) |
| `css/wa-send.css` | Gaya modal Kirim WA: daftar cabang, teks reminder, editor nomor |
| `lib/invoice-export.js` | Workbook Faktur Penjualan + rincian item, satu sheet per cabang |
| `lib/purchase.js` | Tarik daftar faktur pembelian, detail item per faktur (termasuk muat ulang per id), dan peta kategori barang per cabang |
| `lib/purchase-export.js` | Workbook Faktur Pembelian format file Accurate: sheet `Database`, shared strings, lebar kolom tetap, tanggal dd mmm yyyy, autofilter, ZIP DEFLATE |
| `lib/gross-profit.js` | Tarik laporan laba rugi per cabang per tanggal (maksimal 31 tanggal), jumlahkan hanya akun anak: Gross (REVENUE) dan Profit (REVENUE - COST_OF_GOOD_SOLD) |
| `lib/gross-profit-export.js` | Workbook Gross Profit: satu sheet `Gross Profit` untuk semua tanggal, kolom Tanggal/Cabang/Gross/Profit, nominal dua desimal, blok tiap tanggal berwarna kalem berbeda |
| `lib/coa-map.js` | Mapping COA Kas & Bank lama; hanya jaring pengaman Daily sampai `coa_roles` terisi |
| `lib/coa.js` | Tarik COA live per cabang, cache Postgres, deteksi dan simpan peran akun |
| `lib/audit-core.js` | Logika murni Audit Mutasi BSI: parsing nominal, periode bertumpang, klasifikasi QRIS/EDC/BSI OPS, dan nominal admin |
| `lib/audit-export.js` | Penulis DOCX minimal untuk tabel hasil audit, memakai ZIP dari `lib/xlsx.js` |
| `lib/journal-core.js` | Klasifikasi mutasi, hitungan settlement, penyusunan baris jurnal, validasi akun |
| `lib/journal-export.js` | Workbook template impor jurnal Accurate (sheet `Template Jurnal Umum`) |
| `lib/statement.js` | Parser teks/CSV/tabel DOCX mutasi BSI dan format nominal |
| `lib/docx.js` | Baca `word/document.xml` dari DOCX di browser tanpa library |
| `lib/daily-export.js` | Workbook Daily Kas & Bank: satu sheet per tanggal, blok per cabang persis layout Book1, formula Selisih |
| `lib/db.js` | Klien Neon/Vercel Postgres (`DATABASE_URL`) untuk cache hasil sync |
| `lib/sync.js` | Backfill per rentang, rekonsiliasi outstanding, dan penarikan rincian item ke cache |
| `lib/cache.js` | Baca cache Faktur penjualan, termasuk fallback ke live |
| `db/schema.sql` | Skema tabel `invoices`, `invoice_items`, `daily_cash`, `coa_accounts`, `coa_roles`, `sync_state`, `sync_runs`, `technician_field_map`, `bagi_hasil_tarif`, `bagi_hasil_rekening`, `store_leader_wa` |
| `api/sync.js` | `POST /api/sync`, endpoint tulis cache dengan proteksi `SYNC_SECRET` |
| `api/autosync.js` | `POST /api/autosync`, sinkron ringan saat Faktur penjualan dimuat untuk cabang terpilih (sesi login, kunci 5 menit per cabang) |
| `scripts/sync-backfill.mjs` | Backfill dan sync dari terminal tanpa batas durasi serverless |
| `api/branches.js` | `GET /api/branches[?scope=jurnal]`, daftar cabang tanpa kredensial; `scope=jurnal` ikut menampilkan cabang khusus Jurnal BSI |
| `api/report.js` | `GET /api/report?branch=&branches=&report=`, satu-satunya pintu data, termasuk `branch=*`, `report=purchase` (`ids=` memuat ulang faktur), `report=gross-profit`, dan `report=sales-return` (`number=`, `technicianField=`, `debug=1`) |
| `api/invoice.js` | `GET /api/invoice?branch=&number=`, rincian item satu faktur |
| `api/invoices.js` | `POST /api/invoices` dengan `{ branch, numbers }`, rincian hingga 50 faktur sekali jalan |
| `api/daily.js` | `GET /api/daily?from=&to=&branches=`, uang masuk Kas & Bank per cabang per tanggal |
| `api/coa.js` | `GET /api/coa?branch=`, COA live + peran akun; `POST /api/coa` menyimpan peran |
| `scripts/coa-seed.mjs` | Isi `coa_roles` dari `lib/coa-map.js` sekali, supaya angka Daily tidak bergerak |
| `scripts/test-audit.mjs` | Tes logika Audit Mutasi BSI, nominal salin, dan ekspor DOCX (`node --test scripts/test-audit.mjs`) |
| `scripts/test-ar-export.mjs` | Tes rumus dashboard AR/AP, nilai cache, dan label tanggal tarik |
| `scripts/test-ar-image.mjs` | Tes paginasi JPG per cabang, ringkasan, slug nama berkas, dan format sel |
| `scripts/test-ar-wa.mjs` | Tes normalisasi nomor WA, teks reminder, parser vCard, pencocokan kontak SL, dan validasi nomor Store Leader |
| `scripts/test-journal.mjs` | Tes logika jurnal, parser statement, dan export (`node --test scripts/test-journal.mjs`) |
| `scripts/test-purchase.mjs` | Tes pemetaan kolom, serial tanggal, nama file, dan workbook Faktur Pembelian |
| `scripts/test-mflash-care.mjs` | Tes pemetaan cabang ke rekening OPS, 3 baris MFLASH CARE, dan format TXT |
| `scripts/test-gross-profit.mjs` | Tes penjumlahan akun anak, daftar tanggal, nama file, dan workbook per tanggal |
| `scripts/test-sales-return.mjs` | Tes pembacaan `charField3`, filter kategori jasa, dan penyusunan hasil retur |
| `scripts/check-sales-return.mjs` | Uji penarikan retur dari terminal untuk satu cabang dan satu nomor |
| `scripts/check-accurate.mjs` | Uji API token, host database, dan satu endpoint dari terminal |
| `serve.mjs` | Server pengujian lokal tanpa dependensi yang menjalankan frontend dan fungsi `/api` |

## Navigasi laporan

Halaman daftar memakai gaya **typography-first**: tanpa sidebar, logo, kartu,
atau ikon. Hierarki dibangun dari ukuran/weight teks, garis tipis, dan jarak.
Judul "Laporan" diikuti tab teks: **Favorit · Semua · Penjualan · Pembelian ·
Kas & Bank · Jurnal · Laba Rugi · Tools**. Grup berasal dari `GROUPS` di
`js/data.js`; tiap tab menampilkan daftar baris `nama laporan · frekuensi · ☆`,

Halaman daftar memakai **sidebar kiri + area konten**: sidebar berisi
pencarian, **Favorit**, **Semua laporan**, grup **Laporan**, dan grup **Alat**.
Tampilan default setelah login adalah **Favorit**. Favorit dipilih manual:
klik `☆` pada baris laporan, berubah jadi `★`
dan masuk ke Favorit. Klik `★` lagi untuk menghapus. Pilihan disimpan di
`localStorage` (`finance-mgi.favorites`) per browser. Di layar sempit sidebar
jadi drawer yang dibuka tombol menu.

Kolom cari di sidebar menyaring daftar laporan. Tekan `/` dari luar kolom
input untuk langsung memfokuskannya. Saat membuka detail, muncul topbar
breadcrumb `Beranda / Grup / Judul` dan panah kembali lama disembunyikan.
Hash URL (`#/<id>`) tidak berubah supaya bookmark tetap valid. Link lama
`#/laporan/<id>` tetap diterima.

## Model cabang

Pilihan cabang ada di form tiap laporan (checkbox). Defaultnya selalu **semua
cabang**; klik **Simpan** untuk menyimpan pilihan ke `finance-mgi.branches`
(satu preferensi untuk semua laporan), dan klik **Muat tersimpan** untuk
memasang kembali pilihan itu. Preferensi hanya ada di `localStorage` browser
masing-masing, tidak dikirim ke server.

Satu cabang sama dengan satu database Accurate. Tiga hal yang perlu dipisahkan:

1. **Daftar cabang** ada di `ACCURATE_BRANCHES`, format `slug:Nama,slug:Nama`.
   Slug dipakai di URL dan nama variabel environment.
2. **Cabang khusus Jurnal BSI** didaftarkan di
   `ACCURATE_JOURNAL_ONLY_BRANCHES` (slug dipisah koma; nama cabang juga
   diterima). Cabang itu tidak
   muncul di pemilih laporan Invoice/Daily/Rekap dan tidak ikut sync, tetapi
   tetap ada di pemilih Jurnal BSI lewat `/api/branches?scope=jurnal`. Panel
   COA-nya hanya meminta `BSI_OPS` dan `ADMIN_BANK`.
3. **Kredensial per cabang** ada di variabel `ACCURATE_BRANCH_<SLUG>_*`.
4. **Pemetaan laporan** ada di `lib/mapping.js`, berlaku untuk semua cabang.

Otentikasi memakai API Token, bukan OAuth. Aplikasi developer cukup satu untuk
semua cabang: `ACCURATE_APP_KEY` dan `ACCURATE_SIGNATURE_SECRET` diisi sekali.
Yang berbeda tiap cabang adalah API token, karena satu token terikat ke satu
data usaha. Token dibuat di data usaha cabang tersebut lewat Pengaturan,
Accurate Store, API Token, setelah aplikasi dipasang memakai App Key. Kalau
suatu cabang memakai aplikasi developer lain, isi
`ACCURATE_BRANCH_<SLUG>_SIGNATURE_SECRET` dan `..._APP_KEY` untuk cabang itu.
`ACCURATE_BRANCH_<SLUG>_DB_ID` opsional, dipakai untuk memastikan token yang
dipasang memang milik database cabang tersebut.

## Deploy ke Vercel

1. Dorong folder ini ke repositori GitHub, lalu impor di Vercel.
2. Framework preset pilih **Other**, tanpa build command, output di root.
   Folder `api/` otomatis jadi serverless function.
3. Isi environment di Vercel, contohnya:

   ```text
   ACCURATE_BRANCHES=cabang-a:Cabang A,cabang-b:Cabang B
   ACCURATE_APP_KEY=...
   ACCURATE_SIGNATURE_SECRET=...
   ACCURATE_BRANCH_CABANG_A_API_TOKEN=...
   ACCURATE_BRANCH_CABANG_B_API_TOKEN=...
   AUTH_PASSWORD=...
   AUTH_PASSWORD_GROSS_PROFIT=...
   ```

   Untuk `vercel dev`, salin ke `.env.local`. Berkas `.env` asli jangan
   di-commit. Kalau cache sync dipakai, tambahkan juga `DATABASE_URL` dan
   `SYNC_SECRET` seperti di bagian **Backfill dan sync data ke Postgres**.
   `AUTH_PASSWORD` (user utama) dan `AUTH_PASSWORD_GROSS_PROFIT` (user
   Gross Profit) mengaktifkan login; lihat **Login aplikasi** di bawah.

4. Buka `js/api.js`, isi `baseUrl: '/api'` dan `configured: true`, lalu deploy
   ulang.
5. Buka `https://<proyek>.vercel.app/api/branches`. Harus muncul daftar cabang
   dengan tanda `configured`.
6. Lengkapi `lib/mapping.js` untuk laporan yang ingin ditarik.

Tidak perlu satu deployment per cabang. Satu proyek Vercel menangani semua
cabang karena kredensialnya dibaca dari environment.

## Login aplikasi

Login tetap memakai satu kolom password, tanpa username. Ada tiga password di
environment dan masing-masing menentukan peran:

| Environment | Peran | Akses |
| --- | --- | --- |
| `AUTH_PASSWORD` | user utama | semua laporan dan tools |
| `AUTH_PASSWORD_GROSS_PROFIT` | user kedua | Gross Profit, Faktur pembelian belum lunas, Daily kas & bank, Audit Mutasi BSI, dan Netzme |
| `AUTH_PASSWORD_KAS_BANK` | user ketiga | hanya Neraca Kas dan Setara Kas (bukan Daily kas & bank) |

Kalau password user kedua/ketiga kosong, peran itu tidak ada. Kalau dua password
diisi sama, password itu dianggap milik peran yang diperiksa lebih dulu (user
utama, lalu user kedua, lalu user ketiga).

Cara kerjanya:

1. `middleware.js` berjalan sebelum berkas statis dan fungsi `/api` disentuh.
   Tanpa cookie sesi, halaman dialihkan ke `/login.html` dan permintaan API
   dijawab `401` JSON. Selain itu tiap fungsi `/api` memeriksa sesi sendiri
   lewat `requireSession` (`lib/auth.js`), jadi data tetap tertutup walau
   middleware meleset.
2. `/api/login` mencocokkan password dengan ketiga nilai di atas, lalu memasang
   cookie `mgi_session` berisi masa berlaku, peran, dan tanda tangan HMAC.
   Tanda tangan dihitung dari ketiga password, jadi mengganti salah satunya
   otomatis membatalkan semua sesi yang beredar.
3. User kedua hanya boleh membuka Gross Profit, Faktur pembelian belum lunas,
   Daily kas & bank, Audit Mutasi BSI, dan Netzme. Endpoint yang diperlukan
   adalah `/api/branches`, `/api/daily`, serta `/api/report` dengan `report`
   berupa `gross-profit` atau `faktur-pembelian-belum-lunas`. User ketiga hanya
   boleh membuka Neraca Kas (`/api/report?report=neraca-kas`), tanpa Daily kas &
   bank (`/api/daily`). Permintaan lain dijawab `403`; daftar laporan di browser
   hanya menampilkan fitur-fitur yang diizinkan untuk perannya.
4. Cookie sengaja **tanpa `Max-Age`**: begitu browser ditutup, sesi hilang dan
   pengguna harus masuk lagi. Selain itu ada batas keras 12 jam
   (`AUTH_SESSION_HOURS`, maksimal 72) untuk jaga-jaga kalau Chrome memulihkan
   tab yang masih terbuka.
5. Tombol **Keluar** di masthead memanggil `POST /api/session` yang menghapus cookie.

Setelan:

```text
AUTH_PASSWORD=<password user utama>
AUTH_PASSWORD_GROSS_PROFIT=<password user kedua>
AUTH_PASSWORD_KAS_BANK=<password user ketiga, hanya Neraca Kas dan Setara Kas>
# AUTH_SESSION_HOURS=12
```

Catatan:

- Kalau kedua password kosong, gerbang login mati dan aplikasi berjalan seperti
  sebelumnya. Ini mencegah terkunci saat pertama deploy; isi variabelnya lalu
  deploy ulang untuk mengaktifkan.
- `/api/login`, `/api/session`, dan `/api/sync` sengaja tidak melewati gerbang.
  `/api/sync` tetap dilindungi `SYNC_SECRET`/`CRON_SECRET` miliknya sendiri,
  jadi cron Vercel tidak ikut terblokir. `/api/session` hanya menjawab status
  login dan peran sesi ini, tanpa data laporan; tombol **Keluar** dan halaman
  masuk memakainya supaya tidak ada jalan buntu saat login dimatikan.
- `/api/login` membatasi 10 percobaan per IP dalam 10 menit (penghitung di
  memori tiap instance).
- Aset `css/`, `js/`, `assets/`, dan `vendor/` tidak memuat data laporan; data
  tetap hanya keluar lewat `/api` yang dijaga.
- Perubahan environment di Vercel baru berlaku setelah deploy ulang.

## Uji satu cabang dulu

Jangan mulai dengan semua cabang. Buktikan satu cabang sampai satu laporan
tampil, baru tambah cabang lain.

**1. Isi `.env.local`**

```text
ACCURATE_BRANCHES=trial:Cabang Trial
ACCURATE_APP_KEY=...
ACCURATE_SIGNATURE_SECRET=...
ACCURATE_BRANCH_TRIAL_API_TOKEN=...
```

`ACCURATE_BRANCH_TRIAL_DB_ID` opsional, tetapi berguna untuk menolak token
yang tertukar antar cabang.

`.env.local` sudah masuk `.gitignore` dan `.vercelignore`, jadi tidak ikut
terunggah. Jangan pernah menaruh nilai token di chat, tiket, atau commit.

**2. Uji API token dan host database**

```powershell
node --env-file=.env.local scripts/check-accurate.mjs trial
```

Yang harus muncul: `API token: ok`, host database, dan ID database. Skrip tidak
pernah mencetak API token, Signature Secret, atau App Key.

**3. Coba satu endpoint data**

```powershell
node --env-file=.env.local scripts/check-accurate.mjs trial sales-invoice/list.do
```

Skrip mencetak kunci balasan dan kunci baris pertama. Dari situ pemetaan di
`lib/mapping.js` ditulis. Kalau endpoint atau nama kolomnya berbeda,
sesuaikan path dan pemetaannya.

**4. Uji di UI lokal**

Isi `js/api.js` dengan `baseUrl: '/api'` dan `configured: true`, lalu:

```powershell
npx vercel dev
```

Buka halaman, pilih **Cabang Trial**, buka satu laporan, tekan Muat ulang.
Pastikan tabel tampil. Kalau PowerShell menolak `npx`, pakai `npx.cmd vercel dev`.

**5. Baru pindah ke Vercel**

Masukkan variabel yang sama di environment Vercel, deploy, lalu uji
`/api/branches` dan satu laporan. Setelah cabang pertama berhasil, tambahkan
cabang berikutnya ke `ACCURATE_BRANCHES` dan variabel kredensialnya.

## Kontrak data

`GET /api/branches`

```json
{ "branches": [{ "id": "cabang-a", "name": "Cabang A", "configured": true }] }
```

`GET /api/report?branch=cabang-a&report=faktur-belum-lunas`

```json
{ "mode": "single", "branch": "cabang-a", "report": "faktur-belum-lunas", "rows": [["FV.2026.001", "2026-11-03", "2026-11-17", "Pelanggan A", 250000, 9]] }
```

`GET /api/report?branch=*&report=faktur-belum-lunas`

```json
{
  "mode": "all",
  "report": "faktur-belum-lunas",
  "groups": [
    { "id": "cabang-a", "name": "Cabang A", "rows": [["FV.2026.001", "2026-11-03", "2026-11-17", "Pelanggan A", 250000, 9]] },
    { "id": "cabang-b", "name": "Cabang B", "error": { "code": "BRANCH_NOT_CONFIGURED", "message": "Cabang \"cabang-b\" belum punya kredensial lengkap.", "detail": "Isi ACCURATE_BRANCH_CABANG_B_API_TOKEN dan ACCURATE_SIGNATURE_SECRET di environment Vercel." } }
  ],
  "summary": { "total": 2, "ok": 1, "failed": 1 }
}
```

Urutan isi tiap baris mengikuti `columns` laporan di `js/data.js`.

Kode balasan: `400` parameter kurang atau `branch=*` tanpa cabang, `501`
laporan belum dipetakan, `503` kredensial cabang belum lengkap, `502` Accurate
menolak permintaan. Saat `branch=*`, kegagalan satu cabang tidak membatalkan
cabang lain: balasan tetap `200` dan cabang yang gagal membawa `error` sendiri.

## Menarik satu laporan dari semua cabang

Accurate.id tidak punya satu panggilan yang menggabungkan data beberapa database.
Satu API token hanya mewakili satu data usaha, jadi tiap cabang memakai token
sendiri. Host database dibaca dari `POST /api/api-token.do` saat cabang pertama
kali dipakai, lalu di-cache satu jam. Daftar cabang tetap dibaca dari
`ACCURATE_BRANCHES` supaya slug dan urutan tampilnya stabil. Penggabungan
dilakukan di server:

1. Dashboard mengirim satu permintaan dengan `branch=*`.
2. `api/report.js` membaca `ACCURATE_BRANCHES`, lalu menarik laporan yang sama
   dari tiap cabang dengan batas 6 cabang bersamaan (`lib/fanout.js`).
3. Hasil dikembalikan per cabang, termasuk cabang yang gagal, tanpa data
   pengganti.
4. Di UI, pilih **Semua cabang** pada pemilih cabang. Setiap cabang tampil
   sebagai blok sendiri, jadi angka dari dua cabang tidak pernah tercampur dalam
   satu tabel.

Setelah data tampil, dropdown **cabang tampil** (sejajar tombol Reset) dan kolom
**Cari** hanya menyaring hasil yang sudah ditarik — tanpa memanggil Accurate
lagi. Unduhan XLSX/CSV mengikuti baris yang sedang terlihat. Angka Qty, total
(Rp), dan jumlah baris di kepala blok cabang — termasuk subtotal per tanggal —
bisa diblok dengan klik-tahan lalu disalin; menyeret angka tidak membuka detail
cabang. Cabang yang dipilih tetapi tidak punya baris pada periode itu tetap
tampil dengan penanda **Kosong**, supaya jelas cabangnya sudah ditarik.

Konsekuensinya:

- **Waktu**: 10 cabang berarti 10 tarikan di server. Batas `api/report.js` di
  `vercel.json` adalah 60 detik. Kalau cabang bertambah banyak, pecah per
  kelompok cabang.
- **Batas pemanggilan Accurate**: setiap cabang melakukan satu `api-token.do`
  saat cache kosong, lalu satu tarikan. Menurut dokumentasi API Token, batasnya
  8 request per detik dan 8 proses paralel per token. Batas konkurensi 6 aman
  karena tiap cabang memakai token sendiri. Turunkan `FANOUT_LIMIT` di
  `api/report.js` kalau akun Accurate membatasi lebih ketat.
- **Sebagian gagal**: status di masthead menjadi "Tersambung" kalau minimal satu
  cabang berhasil, dan blok cabang yang gagal menampilkan kode serta keterangan
  yang bisa ditindaklanjuti.

## Backfill dan sync data ke Postgres

Dashboard tetap bisa menarik data langsung dari Accurate, tetapi untuk histori
sejak 1 Oktober 2026 lebih hemat menariknya sekali lalu menyimpan salinan di
Postgres. Cache ini dipakai **Faktur penjualan**.

**Faktur penjualan belum lunas** dan **Daily kas & bank** tetap seperti
sekarang: selalu menarik langsung dari Accurate lewat `api/report.js` dan
`api/daily.js`, tanpa membaca cache. Keduanya tidak diubah oleh sync ini.

**1. Siapkan database**

Buat database di Neon atau Vercel Postgres, lalu isi `.env.local`:

```text
DATABASE_URL=postgresql://user:password@ep-xxx.aws.neon.tech/neondb?sslmode=require
SYNC_SECRET=<nilai acak panjang>
```

`SYNC_SECRET` hanya dipakai endpoint `POST /api/sync`, bukan oleh browser.
Pasang `@neondatabase/serverless` (sudah ada di `package.json`):

```powershell
npm.cmd install
```

**2. Buat tabel**

```powershell
npm.cmd run sync:schema
```

Skema ada di `db/schema.sql`; aman dijalankan berulang (`create table if not
exists`). Kalau tidak ingin menjalankan apa pun di lokal, buka SQL Editor Neon
dan tempel isi `db/schema.sql` sekali.

**3. Backfill 1 Oktober sampai hari ini**

```powershell
node --env-file=.env.local scripts/sync-backfill.mjs --from=2026-10-01
```

Skrip bekerja per cabang dan per potongan 7 hari, lalu menarik rincian item.
Progresnya dicetak sebagai satu baris JSON per langkah. Jalankan ulang kapan
saja: penulisan memakai `on conflict`, dan baris yang tidak berubah tidak
dihitung sebagai tulisan.

Pilihan lain:

```powershell
# hanya faktur, tanpa rincian item (jauh lebih cepat)
node --env-file=.env.local scripts/sync-backfill.mjs --from=2026-10-01 --no-items

# hanya satu cabang
node --env-file=.env.local scripts/sync-backfill.mjs --from=2026-10-01 --branch=cimanggis

# opsional: rekonsiliasi piutang kalau nanti AR ikut di-cache
node --env-file=.env.local scripts/sync-backfill.mjs --mode=outstanding --no-items
```

**4. Sync harian**

Yang berubah tiap hari bukan hanya faktur baru:

- faktur lama bisa dibayar kapan saja, sehingga `primeOwing` berubah;
- koreksi bisa terjadi di luar tanggal transaksi;
- umur tagihan bertambah tiap hari.

Karena itu jadwal harian cukup menjalankan:

```powershell
# overlap 14 hari untuk menangkap faktur baru dan koreksi
node --env-file=.env.local scripts/sync-backfill.mjs --from=2026-11-01 --no-items
```

Rekonsiliasi penuh (mis. sekali seminggu) cukup menjalankan ulang backfill
1 Oktober–hari ini tanpa `--no-items`; biayanya hanya baris yang berubah.
`--mode=outstanding` hanya perlu kalau piutang mulai dibaca dari cache.

**5. Endpoint serverless**

`POST /api/sync` dipakai kalau sync dijalankan dari cron Vercel, bukan terminal:

```json
{ "mode": "invoices", "branch": "cimanggis", "from": "2026-10-01", "to": "2026-11-13", "chunkDays": 7 }
```

Balasannya memuat `nextFrom`; panggil lagi selama `nextFrom` tidak `null`.
Mode lain: `outstanding` dan `items` (dengan `limit`, maksimal 50 faktur per
panggilan). Header wajib: `x-sync-secret: <SYNC_SECRET>`.

**6. Backfill online tanpa terminal**

Mode `auto` menyimpan cursor di `sync_state`, jadi satu panggilan bisa
dilanjutkan panggilan berikutnya tanpa mengirim ulang tanggal:

```powershell
$headers = @{ 'x-sync-secret' = $env:SYNC_SECRET }
do {
  $result = Invoke-RestMethod -Method Post `
    -Uri https://<proyek>.vercel.app/api/sync `
    -Headers $headers -ContentType 'application/json' `
    -Body '{"mode":"auto"}'
  $result | Select-Object done, from, to, budgetMs
} while (-not $result.done)
```

Tiap panggilan bekerja maksimal `budgetMs` (default 45 detik) lalu berhenti
dengan `done: false`; cursor per cabang ada di `branches[].cursor`.
`branches[].itemsPulled` dan `branches[].itemsRemaining` menunjukkan berapa
rincian barang yang selesai dan berapa yang masih tertunda. Tidak ada potongan
yang diulang, jadi aman dijalankan berkali-kali.

`GET /api/sync` juga menjalankan mode `auto`, dipakai Vercel Cron. Jadwal di
`vercel.json` adalah `0 17 * * *` UTC (00:00 WIB). Vercel Cron mengirim
`Authorization: Bearer <CRON_SECRET>`, jadi isi `CRON_SECRET` dengan nilai yang
sama seperti `SYNC_SECRET`.

**Cron malam menyambung sendiri:** cron 00:00 WIB bukan lagi satu putaran yang
berhenti di tengah. Setiap invocation:

1. menyegarkan header faktur 7 hari terakhir per cabang, supaya faktur yang
   diedit (barang diganti, misalnya) terdeteksi lewat `lastUpdate` dan
   rinciannya ditandai perlu ditarik ulang. Penyegaran ini diklaim sekali per 30
   menit lewat `sync_state` (`job = 'nightly'`), jadi hop berikutnya tidak
   mengulang tarikan yang sama;
2. melanjutkan backfill kalau cursor belum sampai hari ini;
3. mengikis antrean `invoice_items` yang tertunda — 50 faktur per cabang per
   putaran, diurutkan dari `last_update` terbaru;

lalu memanggil dirinya sendiri (`?hop=<n>`) selama `done` masih `false`. Rantai
berhenti saat antrean habis, saat satu putaran tidak menghasilkan kemajuan
apa pun, atau saat `SYNC_CHAIN_MAX_HOPS` (default 25) tercapai. Responsnya
memuat `done`, `pulled`, `chunks`, `nextHop`, dan kalau berhenti dini
`stopped: 'hop-limit' | 'no-progress'`.

Konsekuensinya: pagi hari rekap barang sudah lengkap tanpa perlu ada yang
membuka aplikasi. Pada paket Hobby, Vercel hanya menjamin cron berjalan sekali
sehari dan waktunya bisa meleset di dalam jam itu (00:00–00:59 WIB).

Catatan paket Vercel: pada Hobby, cron hanya boleh sekali sehari. Backfill awal
44 hari tetap perlu diulang manual dengan loop di atas atau lewat penjadwal
eksternal (mis. GitHub Actions tiap 5 menit). Setelah `done: true`, cron harian
cukup untuk menjaga cache tetap dekat.

Kalau butuh sekali jalan lebih lama di Pro, naikkan `maxDuration` `api/sync.js`
dan `SYNC_BUDGET_MS` (maksimal sama dengan `maxDuration`, dalam milidetik).

**Sinkron ringan (autosync):**

`POST /api/autosync` dipanggil lewat `syncRecent()` di `js/app.js` **hanya saat
laporan Faktur penjualan dimuat** (tombol Terapkan), dan hanya untuk cabang yang
sedang dipilih laporan itu — bukan setiap aplikasi dibuka, dan bukan untuk semua
cabang. Endpoint ini:

- menyegarkan header faktur 7 hari terakhir untuk cabang yang dikirim, lalu
  menarik maksimal 15 rincian barang yang masih tertunda per cabang — termasuk
  antrean Oktober yang belum selesai;
- mendeteksi perubahan isi faktur dari `lastUpdate` Accurate: faktur yang
  diedit (misalnya barang diganti) ditandai perlu rincian ulang, lalu ditarik
  lebih dulu karena antrean item diurutkan dari perubahan terbaru;
- mengunci tiap cabang di `sync_state` (`job = 'autosync'`) selama 5 menit
  dengan klaim atomik, jadi tab atau instance lain yang dibuka bersamaan hanya
  membaca cache;
- berhenti sebelum batas 60 detik (`maxDuration` `api/autosync.js`); sisanya
  dikerjakan pembukaan berikutnya atau tarikan rincian rekap di panel.

Browser juga menyimpan watermark 5 menit di `localStorage`
(`mgi:autosync:last`), jadi memuat ulang halaman berkali-kali tidak memicu
tarikan baru. Selama berjalan, status di kepala halaman berbunyi
**Menyegarkan data terbaru…**. Kalau ada data baru, laporan yang sedang terbuka
dimuat ulang otomatis; kalau tidak, tampilan tetap memakai cache. Faktur yang
barangnya baru diedit ikut ditarik ulang karena perubahan `lastUpdate`-nya
terdeteksi. Ini bukan realtime detik-per-detik — data baru masuk paling cepat
5 menit setelah tarikan terakhir.

Supaya klik **Terapkan** dua kali dengan filter yang sama tidak menarik Accurate
dua kali, hasil laporan disimpan sebentar di browser (`js/api.js`, TTL 45 detik).
Tombol **Retry** menghapus memo ini lebih dulu.

**Batasan dan keputusan cakupan:**

- **Faktur penjualan belum lunas** dan **Daily kas & bank** sengaja **tidak**
  di-cache. Keduanya tetap membaca langsung dari Accurate seperti sebelumnya,
  termasuk filter tanggal, umur tagihan, dan COA Kas/Bank.
- Karena itu `daily_cash` hanya disiapkan di skema dan tidak diisi; jangan
  mengisi tabel itu tanpa memindahkan `api/daily.js` lebih dulu.
- `age` disimpan sebagai nilai saat sync. Faktur penjualan dari cache tidak
  memakai kolom itu; umur tagihan hanya relevan di Faktur belum lunas yang tetap
  live.
- Backfill **tidak** bisa membuat snapshot AR historis. `filter.outstanding`
  hanya memberi kondisi sekarang; riwayat AR per tanggal harus direkam mulai
  hari ini kalau suatu saat dibutuhkan.

**Cara laporan membaca cache:**

- `api/report.js` memakai cache untuk `faktur-penjualan` lewat `lib/cache.js`,
  dan `api/invoices.js` memakai cache untuk rincian item faktur.
- Cache hanya dipakai kalau `from >= SYNC_BACKFILL_FROM` (default
  `2026-10-01`) dan `to <=` watermark `sync_state` cabang tersebut. Di luar itu
  otomatis jatuh ke tarikan live, termasuk kalau `DATABASE_URL` kosong atau
  query cache gagal.
- Faktur yang `items_synced_at` masih kosong juga ditarik live, jadi dashboard
  tidak menampilkan rincian barang yang belum lengkap.
- Setiap sync header menyimpan `lastUpdate` Accurate di kolom `last_update`.
  Faktur yang header-nya berubah — termasuk perubahan yang hanya terlihat dari
  `lastUpdate`, misalnya satu baris barang diganti tanpa mengubah total — ditandai
  perlu rincian ulang dengan mengosongkan `items_synced_at`. Tanpa ini, rekap
  bisa terus memakai susunan barang lama walaupun dialog rincian faktur (yang
  selalu live) sudah benar.
- Kolom `last_update` dan kolom pencatat kegagalan rincian (`items_attempts`,
  `items_error`, `items_error_at`) ditambahkan otomatis lewat `alter table ...
  if not exists` saat sync pertama, jadi database lama tidak perlu diubah
  manual.
- Untuk rentang yang menyentuh 2 hari terakhir, cache menyegarkan ekornya dulu
  (satu tarikan kecil per cabang, dibatasi sekali per 5 menit) supaya faktur
  yang dibuat mundur tetap muncul. Pembatasan ini memakai catatan `sync_state`
  yang sama dengan autosync (bukan timer lokal per instance), jadi ekor tidak
  ditarik dua kali. Tanggal yang lebih lama tetap mengandalkan
  cron/rekonsiliasi.
- Header `X-Cache` pada `GET /api/report` menunjukkan `hit`, `miss`, atau
  `partial:<n>/<total>` — berguna untuk memastikan sebuah permintaan benar-benar
  dilayani cache.
- Rincian item dari cache tidak memuat diskon tingkat faktur, jadi
  `invoice.subtotal` = `invoice.total` dan `invoice.discount` = 0. `total`,
  `owing`, tanggal, pelanggan, dan seluruh baris item tetap sama dengan
  Accurate; dialog rincian satuan (`GET /api/invoice`) tetap live.
- Untuk membandingkan cache dengan Accurate, tambahkan `?source=live` pada
  `GET /api/report`, atau kirim `{"source":"live"}` pada `POST /api/invoices`.
- Karena mode `auto` hanya maju dari cursor, koreksi pada faktur lama tidak ikut
  tertangkap. Jalankan rekonsiliasi berkala (header saja, item tidak berubah):

  ```powershell
  node --env-file=.env.local scripts/sync-backfill.mjs --from=2026-10-01 --no-items
  ```

## Menarik rincian item untuk XLSX

`sales-invoice/list.do` tidak mengembalikan `detailItem` walau diminta lewat
`fields`, jadi rincian barang tetap harus diambil per faktur dengan
`sales-invoice/detail.do`. Supaya tidak menjadi satu invocation serverless per
faktur, ekspor **XLSX + Rincian Barang** memakai `POST /api/invoices`:

1. Klien mengelompokkan nomor faktur per cabang, lalu mengirim batch maksimal 50
   nomor per permintaan.
2. Batch satu cabang dikerjakan berurutan, sedangkan batch cabang berbeda boleh
   berjalan bersamaan (maksimal 6 cabang) agar proses paralel per token tetap di
   bawah 8.
3. Setiap permintaan di server diberi jarak 125 ms per cabang, jadi laju tiap
   token tidak melewati 8 request/detik.
4. 429, 5xx, dan timeout dicoba ulang maksimal tiga kali di server. Nomor yang
   masih gagal diulang satu putaran di klien; kalau tetap gagal, barisnya tetap
   muncul dengan kolom item kosong.

Ekspor XLSX **Faktur penjualan belum lunas** dan **Faktur pembelian belum
lunas** memakai rumus Excel untuk semua operasi hitung: `Pembayaran` per baris
ditulis `=Total−Piutang` (AR) atau `=Total−Utang` (AP), ringkasan dashboard
memakai `SUM`/`COUNTA`/`SUMIF` ke sheet cabang, dan baris **Total AR/AP** serta
**Total AR/AP > 30 hari** di sheet cabang juga berupa rumus. Nilai cache
disertakan supaya tetap terbaca di penampil yang tidak menghitung ulang.
Untuk AP, ini berarti kolom Pembayaran di file mengikuti hasil hitungan, bukan
nilai `totalPayment` apa adanya dari Accurate.

Alur jasa qc sekarang ada di satu tool **MFlash Care** (grup **Tools**), bukan
lagi tersebar di Faktur penjualan, Jurnal BSI, dan Bulk Transfer. Tool ini:

1. menarik rekap `jasa qc` per cabang dan per tanggal dari
   `/api/report?report=faktur-penjualan` + `/api/item-recap` (keyword default
   `jasa qc`, tetap bisa diubah);
2. menyusun satu jurnal per tanggal dengan keterangan `adj jasa qc` (bisa
   diubah) dan akun debit/kredit dari peran **`JASA_QC_DEBIT`** /
   **`JASA_QC_KREDIT`** yang disimpan per cabang lewat `/api/coa` — pengaturan
   akun tersedia di dalam tool, kolom akun dikunci;
3. mengimpor jurnal langsung ke Accurate per cabang lewat ikon database di
   baris cabang (memakai `/api/invoices` `journal-confirm`, sama seperti tombol
   **Impor jurnal ke Accurate** di Jurnal BSI); tidak ada unduhan XLSX.
   Setelah berhasil muncul popup konfirmasi dan ikon impor diberi centang hijau
   serta dinonaktifkan supaya tidak terjadi double posting;
4. membuat baris **MFLASH CARE** (3 transaksi per cabang) dan mengunduh **TXT**
   langsung dari tool; nominal **Cadangan Garansi** diisi dari total jurnal
   cabang.

Pekerjaan di tool ini **tidak disimpan**: keluar halaman atau refresh akan
mengembalikan semua kolom, rekap, jurnal, dan baris Bulk ke kondisi awal.
Pilihan cabang yang kamu simpan lewat tombol **Simpan** tetap memakai kunci
`finance-mgi.branches` seperti tool lain dan bisa dimuat dengan
**Muat tersimpan**.
Saat data ditarik muncul layar loading; tabel Bulk dibuat per tab cabang dan
tiap baris bisa dihapus. Pengaturan akun dibuka lewat ikon roda gigi di
sebelah kolom tanggal.

Laporan yang tidak membutuhkan rincian barang cukup diberi `itemDetail: false`
di `js/data.js` (contoh: `faktur-belum-lunas`). Tombolnya menjadi **Unduh XLSX**
dan tidak memanggil `/api/invoices` sama sekali.

## Rekap barang dengan filter nama barang

**Faktur penjualan** punya kolom **Nama barang (opsional)** di form filter
(`itemRecap: true` di `js/data.js`). Isinya kata kunci nama atau kode barang;
beberapa kata kunci dipisah titik koma (`kopi;teh`), tidak peka huruf besar/kecil,
dan hasilnya digabung.

Saat diisi lalu **Terapkan**:

1. Klien memanggil `GET /api/item-recap?from&to&branches&q&sync=0` supaya isi
   cache Postgres (`invoices` + `invoice_items`) langsung tampil, lalu memanggil
   ulang tanpa `sync=0` di latar belakang untuk menarik rincian yang belum
   tersimpan dan memperbarui panel. Permintaan cache dijalankan bersamaan
   dengan tarikan daftar faktur, jadi rekap tampil lebih dulu sementara daftar
   faktur masih dimuat. Satu permintaan tetap mencakup semua cabang.
2. Selama masih ada faktur yang rinciannya belum ditarik, judul rekap diberi
   tanda **sementara** dan panel menampilkan penanda berjalan ("Menarik rincian
   N faktur…") tanpa tombol apa pun. Sisa antrean dilanjutkan **otomatis**:
   setelah satu tarikan selesai, klien langsung meminta tarikan berikutnya
   (jeda 0,6 detik) sampai tidak ada sisa, tanpa batas jumlah putaran. Kalau
   satu putaran tidak menghasilkan apa pun, jedanya jadi 4 detik dan rantai
   berhenti setelah 3 percobaan; panel lalu meminta halaman dimuat ulang.
   Unduhan XLSX meminta konfirmasi karena angkanya belum final.
3. Panel menampilkan **Rekap barang** di atas daftar faktur: nama, qty, dan
   **Total harga**. Nama barang yang identik digabung jadi satu baris, qty
   dijumlah dari semua kode dan satuan. Kalau rentangnya lebih dari satu hari,
   baris bisa diklik untuk melihat **total per hari** di kolom yang sama. Daftar
   faktur di bawahnya menyempit ke faktur yang benar-benar memuat barang itu
   (nomornya ikut dikembalikan endpoint), dan selama filter barang aktif daftar
   faktur menampilkan kolom **Barang**, **Qty**, **Harga satuan**, dan
   **Total harga** — nilai barang yang cocok di faktur itu, bukan total faktur
   penuh. Kolom sisa tagihan dan status tidak ditampilkan dalam mode ini.
4. Dropdown cabang dan kolom cari tetap bekerja seperti biasa, tetapi hanya
   menyaring hasil rekap yang sudah ada.
5. Unduhan XLSX menambahkan dua sheet di depan. Keduanya matriks qty dengan
   kolom barang berjudul `Qty <nama barang>`, diurutkan dari nilai terbesar, dan
   baris **Total** di paling bawah memakai rumus `=SUM(...)` per kolom:
   **Rekap Barang ALL** (satu baris per cabang: `Nama Cabang | Qty barang x |
   Qty barang y | …`) lalu **Rekap Barang Harian** (satu baris per tanggal:
   `Tanggal | Qty barang x | Qty barang y | …`). Cabang yang cache-nya belum
   mencakup periode tidak diikutkan di sheet ALL dan disebut di baris
   keterangan. Sheet per cabang hanya memuat baris barang yang cocok. Nama
   berkas diberi akhiran kata kunci.

Batasan:

- Hanya rentang yang tercakup cache. Batas bawahnya `SYNC_BACKFILL_FROM`
  (default `2026-10-01`), batas atasnya watermark sinkron per cabang. Cabang di
  luar rentang itu tidak dihitung dan disebut di peringatan panel, bukan
  ditampilkan sebagai nol. Pesannya membedakan "dimulai sebelum cache" dan
  "cache cabang ini baru sampai tanggal X".
- Kalau rekap dibuka untuk tanggal yang belum pernah disinkronkan (biasanya hari
  berjalan), endpoint menyegarkan header faktur rentang itu lebih dulu, maksimal
  8 detik, baru menghitung. Tanpa ini rekap hari ini tampil kosong padahal
  penjualannya ada.
- Faktur yang rincian barangnya belum tersinkron (`items_synced_at` kosong)
  ditarik langsung oleh endpoint saat rekap dibuka: maksimal 120 faktur per
  cabang, 700 faktur per permintaan, sampai 12 cabang berjalan bersamaan, dan
  berhenti 45 detik setelah permintaan dimulai (`maxDuration`
  `/api/item-recap` 60 detik). Kalau masih ada sisa, klien langsung melanjutkan
  sendiri tanpa batas putaran; panel hanya menampilkan penanda berjalan.
- Faktur yang gagal ditarik dicatat di kolom `items_attempts` + `items_error`.
  Setelah 3 percobaan (`SYNC_ITEM_MAX_ATTEMPTS`) faktur tidak lagi dihitung
  sebagai "belum tersinkron", sehingga tanda **sementara** berhenti menyala;
  nomornya dan pesan terakhir dari Accurate tetap disebut di panel sebagai
  **gagal ditarik**, lalu dicoba lagi otomatis 5 menit kemudian
  (`SYNC_ITEM_RETRY_MINUTES`, default 5). Percobaan di-reset ke nol kalau header
  faktur berubah di Accurate.
- Faktur yang jawabannya ambigu (mis. "Faktur Penjualan tidak tepat.") diperiksa
  ulang ke daftar faktur pada tanggal faktur itu setelah 3 percobaan: kalau
  nomornya tidak ada di daftar, fakturnya dianggap sudah dihapus dan barisnya
  (beserta itemnya) dibuang dari cache; kalau masih ada, peringatan menyebut
  "faktur masih terdaftar" supaya bisa diperiksa manual. Kalau ternyata Accurate
  hanya salah sesaat, tarikan daftar faktur berikutnya memasukkannya lagi.
- Rekap membaca cache; tidak ada tarikan ulang seluruh laporan, supaya 19 cabang
  tetap muat dalam batas waktu fungsi serverless. Parameter `sync=0` mematikan
  kedua tarikan bantuan di atas (dipakai untuk memeriksa isi cache apa adanya).
- Rincian harian dibatasi 4.000 baris (cabang × tanggal × kode). Kalau kata kunci
  terlalu luas sampai melewati batas itu, panel hanya menampilkan total per
  barang tanpa rincian harian supaya respons tetap ringan.

Laporan **Faktur penjualan** dan **Faktur penjualan belum lunas** memakai
checkbox cabang yang sama (Daily juga). Hasil unduhannya XLSX:

- Faktur penjualan: satu sheet per cabang, kolom faktur + rincian item.
- Faktur penjualan belum lunas: lihat bagian **Ekspor AR ke XLSX**.

## Ekspor AR ke XLSX

Laporan **Faktur penjualan belum lunas** memakai `xlsx: true` di `js/data.js`.
Tombolnya menjadi **Unduh XLSX** dan menghasilkan:

- Setiap sheet diberi banner **`AR per tanggal DD/MM/YYYY`** memakai **tanggal
  tarik (tanggal form + 1 hari)**, karena AR ditarik H+1 — misalnya form 11/11
  menghasilkan banner 12/11.
- Cabang dipilih lewat checkbox yang sama dengan laporan lain; XLSX hanya berisi
  cabang yang dipilih.
- Sheet **Dashboard AR** paling depan: baris **Semua Cabang** (total cabang yang
  dipilih), lalu total per cabang (jumlah faktur, Total, Piutang, Pembayaran).
- Sheet **Dashboard AR > 30 Hari**: ringkasan yang sama, khusus faktur dengan
  umur **lebih dari 30 hari**.
- Sheet **All Data** (AR penjualan saja): gabungan semua cabang terpilih dalam
  satu tabel — kolom Cabang di depan, lalu kolom laporan; urutan mengikuti
  urutan cabang lalu baris di sheet cabangnya. Meta Total AR dan Total AR
  > 30 hari memakai rumus `SUM`/`SUMIF` di dalam sheet yang sama.
- Satu sheet per cabang dengan kolom laporan. Di atas tabelnya ada ringkasan
  **Total AR** dan **Total AR > 30 hari** cabang tersebut.
- Nilai Total/Piutang/Pembayaran ditulis sebagai angka dengan format `#,##0`,
  header berwarna, border, baris header dibekukan, dan autofilter. Baris dengan
  umur >30 hari diberi warna pink.
- Nama sheet dipotong maksimal 31 karakter dan dibuat unik.

`lib/xlsx.js` menulis XLSX tanpa library eksternal (ZIP store-only + XML),
sedangkan `lib/ar-export.js` menyusun data dashboard dan sheet cabang.

## Ekspor JPG per cabang (ZIP)

Hanya di laporan **Faktur penjualan belum lunas**. Tombol **Unduh JPG per
Cabang** di samping **Unduh XLSX** membuat satu JPG per cabang lalu
membungkusnya dalam satu ZIP:

- Isi tiap JPG meniru sheet cabang pada XLSX dengan gaya **putih-hitam flat**:
  banner hitam, header tabel abu muda, garis pemisah tipis, dan tanpa kotak
  berwarna. Banner **`AR per tanggal DD/MM/YYYY`** memakai tanggal tarik H+1,
  diikuti nama cabang, ringkasan **Total Piutang** dan **Total Piutang >
  30 hari**, header kolom laporan, lalu baris faktur.
- Baris dengan umur **> 30 hari** disorot blok merah muda dengan angka umur
  merah tebal, di atas dasar putih-hitam yang flat.
- Cabang tanpa faktur dilewati. Cabang dengan lebih dari **32 baris** dipecah
  per halaman — `01-klender-1.jpg`, `01-klender-2.jpg`, dst. — dan header
  tabel diulang di setiap halaman.
- Nama berkas diawali nomor urut cabang mengikuti urutan daftar cabang
  (`Klender` pertama → `01-klender.jpg`, `02-bintara.jpg`, dst.). Nomor
  dipad dua digit agar urutan tetap benar sampai cabang kesepuluh.
- ZIP memakai `buildZip` dari `lib/xlsx.js` (store-only, karena JPEG sudah
  terkompresi). Mode satu cabang tetap menghasilkan ZIP berisi satu JPG.
- Satu berkas **`.txt` per cabang** ikut dimasukkan (`01-klender.txt`) berisi
  teks reminder siap salin untuk WhatsApp.
- Gambar dirender `js/ar-image.js` dengan Canvas 2D skala 2× dan latar selalu
  putih, jadi tidak mengikuti tema terang/gelap dashboard. Paginasi, ringkasan,
  dan format sel murni ada di `lib/ar-image.js` sehingga bisa diuji di Node.
- Berkas yang diunduh: `faktur-belum-lunas_jpg_<cabang>_<tanggal>.zip`.

## Reminder WhatsApp per cabang

Tombol **Kirim WA** di laporan **Faktur penjualan belum lunas** membuka modal
berisi cabang yang punya faktur, urut seperti nomor berkas. Untuk tiap cabang
tersedia **Salin Teks**, **Salin Gambar**, **Buka WhatsApp** (`wa.me` dengan teks
sudah terisi), **Unduh JPG** cabang itu, dan centang **Terkirim** sebagai progres
sesi. Kartu yang dicentang langsung disembunyikan; tombol **Tampilkan terkirim**
menampilkan lagi bila perlu membatalkan centang.

Alurnya sengaja **semi-otomatis dan aman**: WhatsApp Business Web tidak punya
API resmi untuk kirim massal, jadi modal ini tidak memakai bot atau auto-send.
Admin tetap menekan kirim sendiri. Tautan `wa.me` hanya membawa teks — WhatsApp
tidak menyediakan cara mengisi lampiran dari URL. Karena itu **Salin Gambar**
mengubah JPG cabang menjadi PNG dan menaruhnya di clipboard; setelah chat
terbuka, tekan `Ctrl+V` di kolom pesan dan gambar menempel dengan teks sebagai
keterangan. Bila clipboard diblokir browser, pakai **Unduh JPG** lalu lampirkan
manual. Cabang lebih dari satu halaman: yang tersalin halaman pertama, sisanya
lewat unduhan.

- **Nomor Store Leader disimpan di server (Neon)**, bukan `localStorage`, di
  tabel `store_leader_wa` (kunci id cabang, nomor dinormalisasi `62…`). Endpoint
  `GET/POST /api/store-leader-wa` digabung ke `api/session.js` lewat rewrite
  `vercel.json`, jadi tidak menambah Serverless Function, dan hanya admin yang
  bisa membuka.
- **Atur Nomor** menampilkan seluruh cabang dengan kolom nomor. Isi manual atau
  klik **Impor dari Kontak (.vcf)** hasil ekspor kontak HP. File dibaca lokal di
  browser; hanya kontak berawalan `SL` yang dicocokkan ke nama cabang, lalu
  muncul pratinjau status *cocok*, *sebagian*, atau *kosong*. Nomor yang belum
  yakin tidak dipilih otomatis dan bisa diperbaiki manual sebelum **Simpan ke
  Server**.
- **Sapaan tanpa nama pribadi**: teks dibuka dengan `Assalamualaikum, Afwan pak`
  dan ditutup `Syukron Pak.`, jadi tetap benar walau Store Leader berganti.
  Nama cabang ditulis sebagai `MFlash {cabang}` (awalan `MFlash` tidak ditambah
  dua kali bila nama dari Accurate sudah memuatnya). Teks memuat total piutang
  dan piutang > 30 hari dari ringkasan yang sama dengan JPG; jumlah faktur
  `(n faktur)` hanya muncul bila memang ada piutang lewat 30 hari.
- Cabang tanpa nomor menampilkan tombol **Buka WhatsApp** nonaktif dengan
  petunjuk ke **Atur Nomor**.
- Tanpa `DATABASE_URL`, dialog tetap bisa dipakai untuk melihat teks, tetapi
  nomor belum bisa disimpan dan server menjawab 503 dengan keterangan jelas.

## Rincian faktur

Di laporan **Faktur penjualan** dan **Faktur penjualan belum lunas**, nomor
faktur bisa diklik untuk membuka dialog rincian lewat `/api/invoice`. Dialog
menampilkan:

- Identitas: cabang, nomor faktur, pelanggan, tanggal.
- Ringkasan: **Sub Total**, **Diskon** (nominal dan persen kalau ada),
  **Total Faktur**, dan **Piutang** yang ditonjolkan merah agar terlihat
  saat dibagikan ke pelanggan.
- Tabel item: kode, nama barang, qty, satuan, harga, **diskon**, total.

Berlaku untuk satu cabang maupun **Semua cabang**; cabang mengikuti blok tempat
nomor faktur berada.

## Retur Penjualan

Halaman **Retur Penjualan** (kelompok **Penjualan**) memakai
`GET /api/report?branch=&report=sales-return&number=`. Endpoint ini menumpang di
`/api/report` seperti `report=purchase`, supaya jumlah Serverless Function tidak
melewati batas 12 fungsi paket Hobby Vercel. User memilih satu cabang lalu
menempel satu atau banyak nomor (dipisah baris baru, koma, atau titik koma;
maksimal 50 nomor, duplikat dibuang). Untuk banyak nomor, parameter yang
dipakai `numbers=`; dengan satu nomor, `number=` seperti sebelumnya. Server
memproses berurutan dan mengembalikan `{ results, summary }` — kegagalan satu
nomor tidak menggagalkan yang lain. Tiap nomor dicoba dua kemungkinan:

1. Nomor tersebut adalah **nomor retur** → `sales-return/detail.do?number=…`.
2. Nomor tersebut adalah **nomor faktur** → `sales-return/list.do` mencari retur
   yang menempel lewat `invoiceNumber`, lalu rinciannya diambil per id.

Rincian dokumen retur dipetakan menjadi baris **item kategori jasa**. Detail
retur hanya membawa `itemCategoryId`, jadi tiap item dilengkapi dari master
**Barang & Jasa** lewat `item/detail.do?id=…` — `itemCategory.name` di sinilah
sumber kebenaran (cache 30 menit per cabang). Item ikut terpilih hanya kalau
nama kategori mengandung "jasa"/"service". `itemType: SERVICE` **tidak** dipakai
sebagai pengganti, karena item "PENGIRIMAN PESANAN" juga bertipe SERVICE tetapi
kategorinya bukan JASA. Nama item tidak pernah dipakai untuk menebak kategori.

Nama teknisi dibaca dari faktur yang tersisip di `sales-return/detail.do`. Karena
API Accurate tidak mengekspos label custom field (cuma `charField1..10`), urutan
keputusannya: parameter `technicianField` (kolom "Field teknisi" di halaman) →
**cuma pilihan manual** yang tersimpan di tabel `technician_field_map` →
`ACCURATE_TECHNICIAN_FIELD_<SLUG>` / `ACCURATE_TECHNICIAN_FIELD` / `charField3`
yang memang terisi → deteksi otomatis per transaksi. Catatan berbentuk
`Teknisi: Nama` tetap jadi fallback terakhir.

Deteksi otomatis **sengaja tidak disimpan**: satu faktur bisa kosong di
`charField3` sehingga deteksi memilih field kasir, lalu field itu salah dipakai
untuk semua faktur cabang (kasus `charField4` di Cimanggis). Baris lama dengan
`source = auto/default` otomatis diabaikan. Tombol **Reset ke otomatis** di
halaman mengirim `resetTechnicianField=1` untuk menghapus override manual cabang
tersebut; setelah itu `MF-FP.0120` kembali memakai `charField3` (teknisi asli).

Respons satu nomor berisi `invoice` (nomor, pelanggan, tanggal, teknisi),
`returns`, `items` (hanya jasa, lengkap dengan nomor retur asal), `total`, dan
`notes` berisi peringatan bila data tidak lengkap. Respons banyak nomor
menambahkan `summary` dan tiap entri memuat `input` serta kemungkinan `error`.
Tambahkan `debug=1` untuk menyertakan payload mentah Accurate dan daftar
`charField` yang tersedia. Tidak ada penulisan data ke Accurate; endpoint ini
hanya membaca.

Contoh banyak nomor:

```text
GET /api/report?branch=cimanggis&report=sales-return&numbers=MF-FP.28575,MF-FP.28449,MF-FP.28038
```

Untuk mencoba dari terminal tanpa membuka dashboard:

```bash
node --env-file=.env.local scripts/check-sales-return.mjs cimanggis MF-FP.0120
node --env-file=.env.local scripts/check-sales-return.mjs cimanggis SRT.2026.11.00002 charField4
```

## Bulk Transfer — format TXT

Template **Mflash Care** sudah dipindah ke tool **MFlash Care**. Bulk Transfer
tetap memakai generator yang sama dari `lib/bulk-care.js`, jadi format TXT-nya
identik: `0|fileId|tanggal|numRecord|totalAmt|`, header 28 kolom, lalu satu
baris per transaksi.

Setiap cabang menghasilkan **3 baris** BSI (`Transfer Type: PB`, bank
`BANK BSI` / `451`, `Subject: MFLASH CARE`):

1. `cabang` → `6000003725` — Cadangan Garansi (nominal dari total jurnal)
2. `cabang` → `1210002223` — Madinah Multimedia Telekomunikasi
3. `1210002223 - Madinah Multimedia Telekomunikasi` → rekening cabang

Rekening Cadangan Garansi dan MMT ada di `CARE_ACCOUNTS` (`js/bulk-data.js`).
Template lain (`Top-up Sparepart`, `PB > MMT`, `Solution`, `Payroll`, supplier)
tidak berubah dan tetap menampilkan satu tabel tanpa tab.

## Gross Profit

Laporan `gross-profit` (kelompok **Laba Rugi**) menarik
`glaccount/get-pl-account-amount.do` per cabang per tanggal. Endpoint Accurate
menjumlahkan seluruh periode yang diminta, jadi halaman memanggil endpoint itu
sekali untuk tiap tanggal agar angka tidak tercampur. Hanya akun anak
(`isParent: false`) yang dijumlahkan:

- **Gross** = jumlah akun `REVENUE` (Jumlah Pendapatan).
- **Profit** = Gross - jumlah akun `COST_OF_GOOD_SOLD` (LABA KOTOR).

Akun induk tidak ikut dijumlahkan karena nilainya sudah mencakup anaknya.
`EXPENSE`, `OTHER_EXPENSE`, dan `OTHER_INCOME` tidak dipakai karena bukan
bagian laba kotor.

Halaman memanggil `GET /api/report?report=gross-profit&branch=&from=&to=` per
cabang, lalu menampilkan rekap terpisah per tanggal: tiap tanggal punya judul
dan tabel `Cabang | Gross | Profit` sendiri. Cabang khusus jurnal (`MGI LIMA`,
`MFLASH CARE`, `MFLASH SCRAP`) tidak dimasukkan ke dalam daftar cabang Gross
Profit. Tanggal yang semua cabangnya nol tidak ditampilkan. Batas satu tarikan
adalah 31 tanggal (satu panggilan Accurate per tanggal, dijaga 8 permintaan/detik
per cabang), dan rentang yang lebih panjang ditolak dengan `DATE_RANGE_TOO_LARGE`.
Unduhan XLSX memuat Gross dan Profit:

1. `Detail per Tanggal` — baris 1 berisi nomor tanggal yang **di-merge** menutupi
   pasangan kolom gross/profit dengan band hijau muda, baris 2 header gelap
   `No | cabang | gross | profit | gross | profit | …` (satu pasangan kolom per
   tanggal), lalu satu baris per cabang dengan latar zebra abu muda. Lebar kolom
   dihitung dari isi angka supaya tidak muncul `#######`.
2. `Total` — hanya disertakan jika rentang tanggal lebih dari satu hari (jika hanya
   memilih tanggal yang sama, hasil download cukup 1 sheet `Detail per Tanggal`):
   keterangan `range date (1-25)` di band hijau di atas header `No | cabang | gross |
   profit`, berisi total Gross/Profit per cabang selama seluruh tanggal terpilih.

Urutan baris cabang mengikuti urutan daftar cabang (`ACCURATE_BRANCHES`), dengan
**Klender** selalu di baris pertama. Nominal dua desimal (`#,##0.00`). Sel yang
tidak ada transaksi dikosongkan, bukan diisi nol.

Pilihan cabang bisa disimpan dan dimuat kembali lewat tombol **Simpan** /
**Muat tersimpan**, sama seperti laporan lain. Cabang tanpa kredensial dilewati
dan dicatat di halaman.

## Jurnal BSI

Laporan `jurnal-bsi` (kelompok **Jurnal**) menyusun jurnal umum dari mutasi
bank BSI. Semua pemrosesan statement terjadi di browser: file DOCX/CSV yang
dipilih tidak diunggah, dan teks yang ditempel tidak dikirim ke server. Server
hanya melayani daftar akun (`/api/coa`) dan pemetaan peran.

Alurnya:

1. Pilih cabang. COA ditarik dari `glaccount/list.do` cabang itu, disimpan di
   `coa_accounts` dengan masa berlaku 12 jam (`COA_TTL_MINUTES`, `?refresh=1`
   untuk memaksa tarik ulang). Halaman jurnal sudah memanaskan COA di latar
   belakang sebelum cabang dipilih, dan browser menyimpan salinannya. Salinan
   yang sudah kedaluwarsa tetap dipakai dulu (pemilihan cabang tidak menunggu),
   lalu diperbarui diam-diam di latar belakang. Kalau Accurate sedang gagal,
   cache lama dipakai dan ditandai.
2. Konfirmasi **peran akun** sekali per cabang: `BSI_OPS`, `KAS`, `EDC`,
   `QRIS`, `BELANJA`, `ADMIN_BANK`, `OV`, `AR`. Akun induk ditolak; tebakan
   ganda dikembalikan sebagai kandidat dan tidak dipilih diam-diam. Pilihan
   disimpan di `coa_roles` dan dipakai juga oleh laporan Daily. Untuk cabang
   khusus jurnal (`ACCURATE_JOURNAL_ONLY_BRANCHES`, mis. MGI LIMA, MFLASH
   CARE, MFLASH SCRAP), panelnya cukup `BSI_OPS` dan `ADMIN_BANK`; peran lain
   tetap diselesaikan otomatis dari COA bila transaksinya muncul.
3. Masukkan mutasi: tempel dari internet banking, atau pilih/seret file DOCX
   BSI maupun CSV ekspor. Format yang dikenali: kolom `date`, `description`,
   `amount`, `db`, `cr`. DOCX yang memuat beberapa hari hanya diambil hari
   pertama (tanggal paling awal), sama seperti Pandora; CSV dan tempelan
   memuat semua tanggal. Ikon **layar penuh** menampilkan satu transaksi per
   baris (kolom dipisah tab) supaya mudah disunting; saat disimpan teksnya
   dibaca ulang sebagai mutasi.
4. Review per tanggal. Baris EDC/QRIS/setoran/belanja/biaya admin dikenali
   otomatis. Settlement EDC dan QRIS dihitung dari nominal masuk; rasio default
   99% (EDC) dan 99,3% (QRIS) hanya dipakai untuk menebak gross. Ringkasannya
   tampil sebagai satu baris pil: `QRIS`, `EDC`, `BELANJA`, `SETORAN TUNAI`,
   `BIAYA ADMIN`, lalu `ENDING BALANCE`. Pil merah berarti nominal masuk tidak
   pas dengan rasio; ikon pensil membuka koreksi gross (isi gross aktual atau
   **Abaikan** = nominal masuk dipakai apa adanya, biaya admin 0). Baris lain
   dijurnal manual; akunnya bisa dicari langsung di kolom **COA & memo** tanpa
   membuka dialog, atau dipecah beberapa akun lewat tombol **Jurnal…**.
5. **Jurnal manual** untuk transaksi yang tidak berasal dari mutasi bank
   (penyesuaian, akrual, koreksi). Tombol dokumen bersilang di toolbar membuka
   form: tanggal, keterangan, lalu baris akun debit/kredit bebas dengan total
   yang harus seimbang. Kolom akun memakai daftar pencarian yang sama dengan
   kolom **COA** tabel mutasi (ketik untuk menyaring, panah/Enter untuk
   memilih). Entri tersimpan per tanggal, tampil di panel **Jurnal
   manual**, bisa diubah/dihapus, dan ikut ke file XLSX pada tanggalnya. Entri
   ini tidak dihitung sebagai mutasi, jadi tidak memengaruhi kecocokan saldo
   bank.
6. Unduh XLSX. Dua bentuk: **pisah header per kategori** (default) dan
   **gabung satu header per tanggal**. File memakai sheet `Template Jurnal
   Umum` dengan tanggal serial Excel dan format `dd/mm/yyyy`, siap diimpor ke
   Accurate.

Setiap tanggal menampilkan penanda `balance`, `cocok mutasi` (perubahan bersih
akun BSI Ops sama dengan mutasi), atau selisihnya. Baris yang belum dijurnal
tidak ikut ke file sampai dijurnal manual atau dilewati.

Di samping pil **SALDO AKHIR** (saldo terakhir dari mutasi yang ditempel) ada
tombol **Cek Accurate** dan **Refresh**. Klik **Cek Accurate** untuk menarik
saldo akhir akun peran `BSI_OPS` dari Neraca Accurate
(`glaccount/get-bs-account-amount.do` dengan `asOfDate` = tanggal tab aktif)
lewat `/api/report?report=account-balance`. Nilainya disimpan per tanggal, jadi
tetap tampil saat berpindah tab; **Refresh** menarik ulang tanpa cache. Angka
yang tampil bisa diblok dengan klik-tahan lalu disalin seperti teks biasa
(menyeret angka tidak memicu penarikan ulang). Peran `BSI_OPS` harus sudah
dikonfirmasi. Endpoint ini menumpang `/api/report` supaya jumlah Serverless
Function paket Hobby tidak bertambah.

Tombol **Impor jurnal ke Accurate** di toolbar langsung menulis jurnal: tidak
ada pratinjau dan tidak ada centang konfirmasi. Dialog yang muncul hanya
menampilkan progres dan hasil. Pastikan baris jurnal sudah seimbang sebelum
menekan tombol, karena jurnal yang terkirim tidak bisa dibatalkan dari aplikasi
ini.

Tombol **kalkulator** di toolbar membuka alat bagi biaya bersama di tab baru
(`calculator.html`), sama seperti Calculator di Pandora: tempel daftar biaya
(mis. `Sewa tempat 1.000.000`), tulis jumlah cabang di mana saja (`2 cabang`),
lalu tiap baris dibagi rata. Baris terakhir menyerap selisih pembulatan supaya
totalnya pas; nama dan nominal per cabang bisa disalin satu-satu atau sekaligus.
Halamannya statis, tidak memanggil API, dan tetap di balik gerbang login.

Perintah yang menyertainya:

```powershell
# isi coa_roles dari pemetaan lama (sekali, sebelum halaman Jurnal dipakai)
node --env-file=.env.local scripts/coa-seed.mjs --schema
node --env-file=.env.local scripts/coa-seed.mjs --dry
node --env-file=.env.local scripts/coa-seed.mjs --verify

# tes logika jurnal dengan fixture nyata
node --test scripts/test-journal.mjs
```

`--force` menimpa peran yang sudah dikonfirmasi manual. Jangan dipakai setelah
halaman Jurnal dipakai, kecuali memang ingin kembali ke nilai lama.

## Daily kas & bank

Laporan `daily-kas-bank` menarik mutasi akun Kas/Bank per tanggal dari
`glaccount/history.do`. Yang dihitung hanya uang masuk:

- `SPY` (Penerimaan Penjualan) debit untuk **Kas Di Kasir, EDC, BSI OPS, QRIS,
  OV, dan AR**.
- Khusus **QRIS**: `SPY` + `PPY` (Pembayaran Pembelian) debit, sesuai mutasi
  rekening QRIS.
- Baris **OV/AR** = SPY debit `Kas OV Diluar AR` + `Kas AR Diluar OV`.

COA per cabang dibaca dari tabel `coa_roles` (peran yang dikonfirmasi di
halaman Jurnal). Selama sebuah cabang belum punya enam peran daily yang lengkap
(`KAS`, `EDC`, `BSI_OPS`, `QRIS`, `OV`, `AR`), `api/daily.js` memakai
`resolveCoa` dari `lib/coa-map.js` sebagai jaring pengaman supaya angka lama
tidak bergerak. Isi `coa_roles` untuk semua cabang dengan
`scripts/coa-seed.mjs` (lihat bagian Jurnal BSI), lalu konfirmasi di halaman
Jurnal; setelah itu `lib/coa-map.js` bisa dipensiunkan.

Slug di `lib/coa-map.js` yang berbeda dari nama file JSON lama (mis.
`sawangan-depok`, `telukjambe`, `karawang`) dicocokkan lewat alias dan nama
cabang oleh `resolveCoa`. Di form Daily pilih rentang tanggal (maksimal 31
hari) dan cabang lewat checkbox; `mgi-lima` tidak termasuk cabang daily.

Nama file unduhan: `Audit Uang Masuk DD-MM-YYYY.xlsx`. Untuk rentang:
`Audit Uang Masuk DD-MM-YYYY - DD-MM-YYYY.xlsx`.

Output XLSX berisi **satu sheet per tanggal**, mis. rentang 11–12 menghasilkan
sheet `11` lalu `12`. Tiap sheet mengikuti layout Book1:

- Blok per cabang berurutan: baris `Cabang`/tanggal, header, lima akun
  (Kas Di Kasir, EDC, BSI OPS, QRIS, OV/AR), lalu TOTAL.
- Merge seperti Book1: `Cabang` 2 baris, tanggal `C:G`, nama cabang 6 baris
  (lima akun + TOTAL). Nama cabang memakai **wrap text** supaya nama panjang
  tetap terbaca.
- Header biru muda, tanggal kuning, **garis tabel penuh**, format angka
  accounting.
- Data Accurate terisi otomatis; Data Actual dikosongkan; Selisih memakai
  formula `=E-D` (Data Actual − Data Accurate) dengan font merah, termasuk
  baris TOTAL.
- Tidak ada sheet Ringkasan atau Mapping COA di file hasil unduhan.

## Neraca Kas dan Setara Kas

Laporan `neraca-kas` memanggil `glaccount/get-bs-account-amount.do` dengan
`asOfDate` (format `dd/mm/yyyy`) untuk membaca saldo Neraca pada tanggal yang
dipilih. Tabel menampilkan akun rincian bertipe `CASH_BANK` yang saldonya tidak
nol. Baris induk "Total Kas dan Setara Kas" dijumlahkan dari saldo akun rincian
agar nilai induk tidak dihitung ganda bersama saldo anak.

## Yang perlu dicek saat integrasi

- **Tanda tangan request**: setiap request mengirim `Authorization: Bearer`,
  `X-Api-Timestamp`, dan `X-Api-Signature`. Signature adalah HMAC SHA-256 dari
  timestamp memakai Signature Secret, di-encode Base64. Timestamp memakai ISO
  8601 UTC. Accurate menolak selisih lebih dari 600 detik, jadi jam server harus
  benar.
- **Host bisa berpindah**: dokumentasi API Token menyebut kemungkinan balasan
  308 ke host baru. `lib/accurate.js` mengikuti redirect secara manual supaya
  header Authorization tidak hilang, lalu menyimpan host baru di cache.
- **Token tidak kedaluwarsa, tetapi bisa dicabut**: tidak ada refresh token.
  Kalau pengguna mencabut API token di Accurate Store, cabang itu langsung
  gagal dan perlu token baru. Ganti nilainya di environment, lalu deploy ulang.
- **Satu token satu data usaha**: user yang sama bisa membuat token berbeda di
  tiap cabang. Kalau satu token dipakai untuk beberapa slug, isi
  `ACCURATE_BRANCH_<SLUG>_DB_ID` agar kesalahan itu tertangkap sebagai
  `ACCURATE_DB_MISMATCH`, bukan sebagai data cabang yang salah.
- **Durasi fungsi**: `vercel.json` memberi `api/report.js` batas 30 detik, cukup
  untuk `api-token.do` dan satu tarikan. Host di-cache di memori fungsi, jadi
  permintaan berikutnya lebih cepat.
- **Data besar**: untuk laporan dengan ribuan baris, tambahkan paging di
  `lib/mapping.js` dan kirim ringkasan terlebih dahulu, bukan seluruh isi tabel.

## Menambah laporan

Tambahkan objek ke `REPORTS` di `js/data.js` dengan `group` yang sudah ada di
`GROUPS`, lalu isi pemetaannya di `lib/mapping.js` dengan id yang sama. Jumlah di
tab kelompok, judul kelompok, halaman detail, dan pemanggilan API mengikuti
otomatis.

Contoh yang sudah jalan: `faktur-penjualan` memanggil `sales-invoice/list.do`
dengan `fields` yang dipilih, lalu menarik 100 baris per halaman sampai habis.
Batasnya 50 halaman atau 5.000 baris per laporan. Laporan yang lebih besar
ditolak dengan `REPORT_TOO_LARGE` supaya fungsi tidak kehabisan waktu; untuk
kasus itu, persempit rentang tanggal laporan lebih dulu.

## Arah desain

Lihat `DESIGN.md`. Ringkasnya: kertas gading, tinta gelap, satu aksen hijau tua,
garis tipis seperti buku besar, angka tabular, dial ENERGY 1 / RHYTHM 2 /
MOTION 1.
