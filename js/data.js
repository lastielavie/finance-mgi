// Daftar laporan Finance MGI. Setiap laporan menyebut sumber modul dan kolom
// yang akan tampil, supaya integrasi Accurate.id punya target jelas.
export const GROUPS = [
  { id: 'penjualan', title: 'Penjualan' },
  { id: 'pembelian', title: 'Pembelian' },
  { id: 'kas-bank', title: 'Kas & Bank' },
  { id: 'jurnal', title: 'Jurnal' },
  { id: 'laba-rugi', title: 'Laba Rugi' },
  { id: 'tools', title: 'Tools' }
];

export const REPORTS = [
  {
    id: 'faktur-penjualan',
    title: 'Faktur penjualan',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Semua faktur yang sudah diterbitkan, lengkap dengan pelanggan dan nilai tagihannya.',
    columns: ['Nomor faktur', 'Tanggal', 'Pelanggan', 'Total', 'Sisa tagihan', 'Status'],
    cadence: 'Harian',
    dateType: 'range',
    itemDetail: true,
    itemRecap: true,
    invoiceDetail: true,
    branchPicker: true
  },
  {
    id: 'faktur-belum-lunas',
    title: 'Faktur penjualan belum lunas',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Faktur yang masih berjalan, dipakai sebagai dasar penagihan harian.',
    columns: ['Pelanggan', 'Nomor faktur', 'Tanggal', 'Total', 'Piutang', 'Pembayaran', 'Umur tagihan'],
    cadence: 'Harian',
    dateType: 'single',
    itemDetail: false,
    xlsx: true,
    invoiceDetail: true,
    branchPicker: true
  },
  {
    id: 'faktur-pembelian',
    title: 'Faktur pembelian',
    group: 'pembelian',
    module: 'Pembelian',
    summary: 'Rincian item faktur pembelian per cabang, bisa satu cabang atau digabung, lengkap dengan unduhan XLSX.',
    columns: [
      'Cabang',
      'Tanggal',
      'Nomor faktur',
      'Kategori barang',
      'Kode barang',
      'Nama barang',
      'Kuantitas',
      '@Harga',
      'Pemasok',
      'Status pembayaran'
    ],
    cadence: 'Harian',
    dateType: 'range',
    custom: 'purchase',
    branchPicker: true
  },
  {
    id: 'faktur-pembelian-belum-lunas',
    title: 'Faktur pembelian belum lunas',
    group: 'pembelian',
    module: 'Pembelian',
    summary: 'Faktur pembelian yang masih ada utangnya, lengkap dengan umur tagihan dan unduhan XLSX.',
    columns: ['Pemasok', 'No Faktur #', 'Tanggal', 'Total', 'Utang', 'Pembayaran', 'Umur (hr)'],
    cadence: 'Harian',
    dateType: 'single',
    itemDetail: false,
    xlsx: true,
    invoiceDetail: true,
    purchaseInvoiceDetail: true,
    branchPicker: true
  },
  {
    id: 'neraca-kas',
    title: 'Neraca Kas dan Setara Kas',
    group: 'kas-bank',
    module: 'Kas & Bank',
    summary: 'Saldo Kas & Bank per tanggal dari laporan Neraca Accurate, beserta akun induk dan rinciannya.',
    columns: ['Akun', 'Saldo', 'Jenis akun'],
    cadence: 'Harian',
    dateType: 'single',
    itemDetail: false,
    branchPicker: true,
    displaySearch: false,
    xlsx: true
  },
  {
    id: 'daily-kas-bank',
    title: 'Daily kas & bank',
    group: 'kas-bank',
    module: 'Kas & Bank',
    summary: 'Uang masuk Kas & Bank dari penerimaan penjualan dan pembayaran pembelian QRIS.',
    columns: ['Tanggal', 'Cabang', 'Kas Di Kasir', 'EDC', 'BSI OPS', 'QRIS', 'OV/AR', 'Total'],
    cadence: 'Harian',
    dateType: 'range',
    itemDetail: false,
    daily: true
  },
  {
    id: 'audit-bsi',
    title: 'Audit Mutasi BSI',
    group: 'kas-bank',
    module: 'Kas & Bank',
    summary: 'Periksa mutasi bank BSI: klasifikasi QRIS, EDC, BSI OPS, dan setoran tunai, lalu unduh hasilnya ke DOCX.',
    columns: ['Tanggal', 'Keterangan', 'Kategori', 'Nominal'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'audit'
  },
  {
    id: 'jurnal-bsi',
    title: 'Jurnal BSI',
    group: 'jurnal',
    module: 'Jurnal',
    summary: 'Susun jurnal umum dari mutasi bank BSI, lalu unduh template impor Accurate. Statement tetap di browser.',
    columns: ['Tanggal', 'Kategori', 'Akun debit', 'Akun kredit', 'Nominal', 'Status'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'journal',
    branchPicker: true
  },
  {
    id: 'retur-penjualan',
    title: 'Retur Penjualan',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Tarik item kategori jasa yang ter-retur dari Accurate berdasarkan nomor retur atau nomor faktur, lengkap dengan teknisi di faktur.',
    columns: ['Nama jasa', 'Kategori', 'Qty', 'Nominal', 'Teknisi'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'sales-return',
    branchPicker: true
  },
  {
    id: 'refund',
    title: 'Refund Formatter',
    group: 'tools',
    module: 'Tools',
    summary: 'Ubah data refund dari spreadsheet menjadi format nota siap salin.',
    columns: ['Nota', 'Jenis', 'Nominal', 'Tujuan'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'refund'
  },
  {
    id: 'bulk-transfer',
    title: 'Bulk Transfer',
    group: 'tools',
    module: 'Tools',
    summary: 'Susun transaksi transfer massal BSI dari template atau input manual, lalu unduh file TXT siap unggah.',
    columns: ['Payment Subject', 'Transfer Type', 'Source Acct', 'Destination', 'Benef Acct Name', 'Amount', 'Destination Bank'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'bulk-transfer'
  },
  {
    id: 'transaction-marker',
    title: 'Transaction Marker',
    group: 'tools',
    module: 'Tools',
    summary: 'Tandai transaksi bank dan lihat ringkasan Admin Fee per tanggal.',
    columns: ['Tanggal', 'Keterangan', 'DB/CR', 'Nominal'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'transaction-marker'
  },
  {
    id: 'netzme',
    title: 'Netzme',
    group: 'tools',
    module: 'Tools',
    summary: 'Rekap laporan transaksi Netzme per hari, lengkap dengan MDR dan pengecekan terhadap ringkasan laporan.',
    columns: ['Tanggal', 'Transaksi', 'Nominal', 'MDR', 'Bersih'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'netzme'
  },
  {
    id: 'slip-gaji',
    title: 'Slip Gaji',
    group: 'tools',
    module: 'Tools',
    summary: 'Buat slip bagi hasil teknisi per orang dari Excel RAW/FINAL, sesuaikan omzet dan potongan, lalu unduh PDF atau arsip ZIP per cabang.',
    columns: ['Teknisi', 'Cabang', 'Bruto', 'Potongan', 'Nett'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'slip-gaji'
  },
  {
    id: 'settle-invoices',
    title: 'Pelunasan Faktur',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Tempel nomor faktur belum lunas, periksa sisa piutangnya, lalu lunasi semuanya ke akun kas yang sama sebagai Penerimaan Penjualan terpisah.',
    columns: ['No Faktur', 'Pelanggan', 'Sisa Piutang', 'Akun Kas'],
    cadence: 'Harian',
    dateType: 'none',
    custom: 'settle-invoices'
  },
  {
    id: 'recurring-journal',
    title: 'Recurring Journal',
    group: 'jurnal',
    module: 'Jurnal',
    summary: 'Buat jurnal berulang per akhir bulan dari satu transaksi, lalu unduh template impor Accurate.',
    columns: ['Tanggal', 'Keterangan', 'Debit', 'Kredit', 'Nominal'],
    cadence: 'Bulanan',
    dateType: 'none',
    custom: 'recurring-journal'
  },
  {
    id: 'gross-profit',
    title: 'Gross Profit',
    group: 'laba-rugi',
    module: 'Laba Rugi',
    summary: 'Pendapatan dan laba kotor per cabang, direkap terpisah per tanggal dari laporan Laba Rugi Accurate, bisa diunduh sebagai XLSX.',
    columns: ['Cabang', 'Gross', 'Profit'],
    cadence: 'Harian',
    dateType: 'range',
    custom: 'gross-profit',
    branchPicker: true
  }
];
