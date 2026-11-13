# Arah desain Finance MGI

Dial: ENERGY 1 / RHYTHM 2 / MOTION 1

## Kenapa

Dashboard ini dipakai staf keuangan untuk membuka laporan berulang kali, bukan
untuk menjual sesuatu. Karena itu tampilannya tenang, rapat, dan padat aturan,
bukan halaman promosi.

## Keputusan dan alasannya

- **Kertas gading `#f5f1e4` dengan tinta `#1b1a16`**: meniru kertas buku besar,
  mengurangi kelelahan mata dibanding putih murni.
- **Satu aksen hijau tua `#20493a`**: penanda aktif, tautan, dan tombol utama.
  Tidak ada aksen kedua kecuali merah tanah `#8a3a22` sebagai penanda status
  gagal, karena status butuh warna semantik, bukan dekorasi.
- **Judul serif, label sans, angka mono tabular**: serif memberi rasa dokumen,
  sans cepat dibaca, mono menjaga kolom uang rata.
- **Garis ganda di kepala daftar dan footer**: motif buku besar (garis tunggal
  di atas total, garis ganda di bawahnya), dipakai dua kali saja.
- **Tanpa kartu, tanpa bayangan, tanpa gradasi**: laporan adalah baris tabel,
  bukan kotak. Pemisah cukup garis rambut.
- **Nomor baris `01`, `02`**: penanda urutan seperti indeks laporan cetak.
- **Baris cabang di bawah masthead**: satu buku besar bisa berisi beberapa
  cabang, jadi pemilih cabang diletakkan seperti label buku, bukan di dalam
  menu pengaturan yang tersembunyi.
- **Hanya state hover dan perubahan isi**: MOTION 1, tidak ada animasi masuk.
  Satu-satunya gerak adalah indikator loading, dan itu berhenti saat
  `prefers-reduced-motion`.

## Yang sengaja tidak ada

- Statistik ringkasan, karena belum ada data nyata.
- Logo gambar, avatar, atau testimoni.
- Menu ke halaman yang belum dibangun.
- Angka contoh yang ditampilkan seolah data asli.
