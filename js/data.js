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
    dateRange: true,
    itemDetail: true
  },
  {
    id: 'faktur-belum-lunas',
    title: 'Faktur penjualan belum lunas',
    group: 'penjualan',
    module: 'Penjualan',
    summary: 'Faktur yang masih berjalan, dipakai sebagai dasar penagihan harian.',
    columns: ['Nomor faktur', 'Tanggal', 'Jatuh tempo', 'Pelanggan', 'Sisa tagihan', 'Umur tagihan'],
    cadence: 'Harian',
    dateRange: true,
    itemDetail: true
  }
];
