// Pemetaan laporan ke endpoint Accurate.id.
//
// Kunci mengikuti id laporan di js/data.js. Setiap fungsi menerima sesi cabang
// yang sudah terbuka, lalu mengembalikan array baris. Urutan isi baris harus
// sama dengan urutan kolom laporan tersebut di js/data.js.
//
// Laporan yang belum dipetakan akan menjawab 501 REPORT_NOT_MAPPED, bukan
// menampilkan data karangan.

import { accurateGet, ApiError } from './accurate.js';

export const REPORT_SOURCES = {};

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

async function listAll(session, path, params = {}) {
  const first = await accurateGet(session, path, {
    ...params,
    'sp.pageSize': PAGE_SIZE,
    'sp.page': 1
  });

  const rows = Array.isArray(first.d) ? [...first.d] : [];
  const pageCount = Number(first.sp?.pageCount ?? 1);

  if (pageCount > MAX_PAGES) {
    throw new ApiError(
      'REPORT_TOO_LARGE',
      'Laporan ini melebihi batas baris dashboard.',
      `${pageCount} halaman x ${PAGE_SIZE} baris. Persempit rentang tanggal laporan sebelum ditampilkan.`
    );
  }

  for (let page = 2; page <= pageCount; page += 1) {
    const payload = await accurateGet(session, path, {
      ...params,
      'sp.pageSize': PAGE_SIZE,
      'sp.page': page
    });
    if (Array.isArray(payload.d)) rows.push(...payload.d);
  }

  return rows;
}

const amount = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat('id-ID').format(number) : '';
};

// Accurate mengirim tanggal sebagai dd/mm/yyyy. Tampilkan sebagai 12 Nov 2026
// supaya tidak tertukar dengan format bulan/hari.
const date = (value) => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? ''));
  if (!match) return String(value ?? '');
  const parsed = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1])));
  return new Intl.DateTimeFormat('id-ID', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(parsed);
};

const accurateDate = (iso) => {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
};

// Filter tanggal Accurate memakai dd/mm/yyyy. Satu batas saja tetap didukung.
function rangeParams(filters = {}) {
  const { from, to } = filters;
  if (from && to) {
    return {
      'filter.transDate.op': 'BETWEEN',
      'filter.transDate.val[0]': accurateDate(from),
      'filter.transDate.val[1]': accurateDate(to)
    };
  }
  if (from) return { 'filter.transDate.op': 'GREATER_EQUAL_THAN', 'filter.transDate.val': accurateDate(from) };
  if (to) return { 'filter.transDate.op': 'LESS_EQUAL_THAN', 'filter.transDate.val': accurateDate(to) };
  return {};
}

// Kolom: Nomor faktur, Tanggal, Pelanggan, Total, Sisa tagihan, Status.
REPORT_SOURCES['faktur-penjualan'] = async (session, filters) => {
  const invoices = await listAll(session, 'sales-invoice/list.do', {
    fields: 'id,number,transDate,transDateView,customer,totalAmount,primeOwing,statusName',
    ...rangeParams(filters)
  });

  return invoices.map((invoice) => [
    invoice.number ?? '',
    invoice.transDateView || date(invoice.transDate),
    invoice.customer?.name ?? '',
    amount(invoice.totalAmount),
    amount(invoice.primeOwing),
    invoice.statusName ?? ''
  ]);
};

// Kolom: Pelanggan, Nomor faktur, Tanggal, Total, Piutang, Pembayaran, Umur tagihan.
REPORT_SOURCES['faktur-belum-lunas'] = async (session, filters) => {
  const invoices = await listAll(session, 'sales-invoice/list.do', {
    fields: 'id,number,transDate,age,customer,totalAmount,primeOwing,totalPayment',
    'filter.outstanding': 'true',
    ...rangeParams(filters)
  });

  // Yang paling lama menunggak tampil lebih dulu.
  invoices.sort((a, b) => Number(b.age ?? 0) - Number(a.age ?? 0));

  return invoices.map((invoice) => [
    invoice.customer?.name ?? '',
    invoice.number ?? '',
    invoice.transDateView || date(invoice.transDate),
    amount(invoice.totalAmount),
    amount(invoice.primeOwing),
    amount(invoice.totalPayment),
    `${Number(invoice.age ?? 0)} hari`
  ]);
};

// Kolom: Pemasok, No Faktur #, Tanggal, Total, Utang, Pembayaran, Umur (hr).
REPORT_SOURCES['faktur-pembelian-belum-lunas'] = async (session, filters) => {
  const fields = 'id,number,transDate,age,vendor,totalAmount,primeOwing,totalPayment';
  const params = { fields, ...rangeParams(filters) };

  // Umur di laporan Accurate dihitung per hari sebelum tanggal laporan.
  const asOfRaw = String(filters.to ?? filters.from ?? '').trim();
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(asOfRaw)
    ? new Date(`${asOfRaw}T00:00:00Z`)
    : null;
  if (asOf) asOf.setUTCDate(asOf.getUTCDate() - 1);

  // Filter outstanding menjaga jumlah halaman tetap kecil. Tanpa filter ini
  // semua faktur lunas ikut terambil dan 15 cabang bisa melewati batas waktu.
  let invoices;
  try {
    invoices = await listAll(session, 'purchase-invoice/list.do', {
      ...params,
      'filter.outstanding': 'true'
    });
  } catch {
    invoices = await listAll(session, 'purchase-invoice/list.do', params);
  }

  // Faktur yang baru dibuat kadang belum ikut terfilter outstanding. Tambahkan
  // ekor 7 hari tanpa filter itu, lalu satukan berdasarkan id/nomor.
  if (asOf) {
    const tailFrom = new Date(asOf);
    tailFrom.setUTCDate(tailFrom.getUTCDate() - 7);
    try {
      const tail = await listAll(session, 'purchase-invoice/list.do', {
        fields,
        ...rangeParams({ from: tailFrom.toISOString().slice(0, 10), to: asOfRaw })
      });
      const seen = new Set(invoices.map((item) => String(item.id ?? item.number)));
      for (const item of tail) {
        const key = String(item.id ?? item.number);
        if (seen.has(key)) continue;
        seen.add(key);
        invoices.push(item);
      }
    } catch {
      // Ekor gagal tidak boleh mematikan laporan; data outstanding tetap dipakai.
    }
  }

  // Sisa utang nol berarti lunas. Sisa utang negatif (kelebihan bayar) tetap
  // ditampilkan supaya angkanya sama dengan laporan Accurate.
  const owing = invoices.filter((invoice) => Number(invoice.primeOwing ?? 0) !== 0);

  const rows = owing.map((invoice) => {
    const total = Number(invoice.totalAmount ?? 0);
    const owingAmount = Number(invoice.primeOwing ?? 0);
    // Pakai apa yang dikembalikan Accurate, jangan hitung Total - Utang.
    const reported = Number(invoice.totalPayment ?? 0);
    const paid = Number.isFinite(reported) ? reported : 0;

    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(invoice.transDate ?? ''));
    const transIso = match ? `${match[3]}-${match[2]}-${match[1]}` : '';
    const days = asOf && transIso
      ? Math.max(0, Math.round((asOf.getTime() - Date.parse(`${transIso}T00:00:00Z`)) / 86_400_000))
      : Number(invoice.age ?? 0);

    return {
      days,
      row: [
        invoice.vendor?.name ?? '',
        invoice.number ?? '',
        invoice.transDateView || date(invoice.transDate),
        amount(total),
        amount(owingAmount),
        amount(paid),
        `${days} hari`,
        { accurateId: String(invoice.id ?? '') }
      ]
    };
  });

  rows.sort((a, b) => b.days - a.days);
  return rows.map((entry) => entry.row);
};

// Neraca mengembalikan saldo akun per tanggal beserta akun induk dan anak.
// Total induk dihitung hanya dari akun rincian agar saldo parent dari Accurate
// tidak terhitung ganda; akun bersaldo nol tidak ditampilkan.
REPORT_SOURCES['neraca-kas'] = async (session, filters = {}) => {
  const asOfDate = String(filters.to ?? filters.from ?? '').trim();
  if (!asOfDate) {
    throw new ApiError('DATE_REQUIRED', 'Tanggal posisi Neraca wajib diisi.', 'Pilih tanggal laporan.');
  }

  const payload = await accurateGet(session, 'glaccount/get-bs-account-amount.do', {
    asOfDate: accurateDate(asOfDate)
  });
  if (!Array.isArray(payload.d)) {
    throw new ApiError(
      'BALANCE_SHEET_RESPONSE_INVALID',
      'Balasan Neraca tidak memuat daftar akun yang valid.',
      `Periksa struktur data yang dikembalikan Accurate untuk ${asOfDate}.`
    );
  }

  const accounts = payload.d;
  if (accounts.some((account) =>
    !account || typeof account !== 'object' || typeof account.accountType !== 'string' || !account.accountType.trim()
  )) {
    throw new ApiError(
      'BALANCE_SHEET_RESPONSE_INVALID',
      'Balasan Neraca tidak memuat tipe akun yang valid.',
      `Periksa struktur data akun yang dikembalikan Accurate untuk ${asOfDate}.`
    );
  }

  const cashAccounts = accounts.filter((account) => account.accountType === 'CASH_BANK');
  const validatedAccounts = cashAccounts.map((account) => {
    const name = typeof account.accountName === 'string' ? account.accountName.trim() : '';
    const balance = Number(account.amount);
    if (
      !name ||
      account.amount === null ||
      account.amount === undefined ||
      String(account.amount).trim() === '' ||
      !Number.isFinite(balance) ||
      typeof account.isParent !== 'boolean'
    ) {
      throw new ApiError(
        'BALANCE_SHEET_RESPONSE_INVALID',
        'Balasan Neraca tidak memuat nama, saldo, atau jenis induk akun yang valid.',
        `Periksa struktur data akun Kas/Bank yang dikembalikan Accurate untuk ${asOfDate}.`
      );
    }

    return { name, balance, isParent: account.isParent };
  });

  const details = validatedAccounts.filter((account) => !account.isParent);
  const total = details.reduce((sum, account) => sum + account.balance, 0);
  const rows = details
    .filter((account) => account.balance !== 0)
    .map((account) => [account.name, amount(account.balance), 'Rincian']);

  if (total !== 0) rows.unshift(['Total Kas dan Setara Kas', amount(total), 'Induk']);
  return rows;
};

