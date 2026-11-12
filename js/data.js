// Daftar laporan ASAPMGI. Setiap laporan menyebut sumber modul dan kolom
// yang akan tampil, supaya integrasi Accurate.id punya target jelas.
export const GROUPS = [{ id: 'penjualan', title: 'Penjualan' }];

export const REPORTS = [
  {
    id: 'faktur-penjualan',
    title: 'Faktur penjualan',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Semua faktur yang sudah diterbitkan, lengkap dengan pelanggan dan nilai tagihannya.',
    columns: ['Nomor faktur', 'Tanggal', 'Pelanggan', 'Total', 'Sisa tagihan', 'Status'],
    cadence: 'Harian',
    dateType: 'range'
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
    xlsx: true
  },
  {
    id: 'rekap-barang',
    title: 'Rekap barang',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Kuantitas barang terjual per tanggal pada rentang yang dipilih.',
    columns: ['Tanggal', 'Nama Barang', 'Qty'],
    cadence: 'Harian',
    dateType: 'range',
    itemDetail: false,
    itemSummary: true
  }
];
