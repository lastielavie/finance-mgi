// Baca cache Postgres untuk Faktur penjualan.
//
// Laporan lain (Faktur belum lunas, Daily kas & bank) sengaja tidak lewat sini.
// Kalau cache belum mencakup rentang yang diminta, fungsi mengembalikan null
// supaya api/report.js jatuh ke tarikan live seperti sebelumnya.

import { hasDatabase, query } from './db.js';
import { syncInvoiceRange, todayIso } from './sync.js';
import { mapWithConcurrency } from './fanout.js';

export const CACHED_REPORTS = new Set(['faktur-penjualan']);

// Rekap barang memakai tanggal yang sama sebagai batas bawah cache.
export const CACHE_MIN_DATE = process.env.SYNC_BACKFILL_FROM ?? '2026-10-01';

// Faktur bisa dibuat mundur beberapa jam/hari setelah tanggal transaksinya.
// Untuk tanggal terakhir, tarik ulang rentang kecil dulu supaya baris baru
// tidak hilang dari cache.
const TAIL_DAYS = 2;
const TAIL_TTL_MS = 5 * 60 * 1000;
const TAIL_TTL_MINUTES = TAIL_TTL_MS / 60_000;
const tailSyncs = new Map();

const shiftDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function refreshTail(branch, from, to) {
  const today = todayIso();
  if (to < shiftDays(today, -TAIL_DAYS)) return;

  const tailFrom = from > shiftDays(today, -TAIL_DAYS) ? from : shiftDays(today, -TAIL_DAYS);
  if (tailFrom > to) return;

  const key = `${branch}|${to}`;
  if (Date.now() - (tailSyncs.get(key) ?? 0) < TAIL_TTL_MS) return;

  // Kunci yang sama dengan autosync: kalau cabang ini baru saja disegarkan
  // (baik oleh autosync maupun instance lain), jangan tarik ekor dua kali.
  if (hasDatabase()) {
    try {
      const recent = await query(
        `select 1 from sync_state
          where branch = $1 and job = 'invoices'
            and last_run_at > now() - make_interval(mins => $2)`,
        [branch, TAIL_TTL_MINUTES]
      );
      if (recent.length) return;
    } catch (error) {
      console.warn('tail-lock-check-failed', branch, error?.message ?? error);
    }
  }
  tailSyncs.set(key, Date.now());

  try {
    await syncInvoiceRange({ branch, from: tailFrom, to, job: 'invoices' });
  } catch (error) {
    // Gagal menyegarkan ekor tidak boleh mematikan laporan; cache lama dipakai.
    console.warn('tail-sync-failed', branch, error?.message ?? error);
  }
}

const money = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat('id-ID').format(number) : '';
};

const dateLabel = (iso) => {
  if (!iso) return '';
  const parsed = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return String(iso);
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
    parsed
  );
};

// Cakupan cache untuk sekumpulan cabang sekaligus. Dipakai rekap barang supaya
// tidak perlu satu query per cabang.
export async function cacheCoverage(branchList, from, to) {
  const list = [
    ...new Set((branchList ?? []).map((branch) => (typeof branch === 'string' ? branch : branch?.id)).filter(Boolean))
  ];
  const covered = new Map(list.map((id) => [id, false]));

  if (!hasDatabase() || !list.length || !from || !to) return covered;
  if (from < CACHE_MIN_DATE) return covered;

  // Tanggal setelah hari ini belum mungkin punya data; cukup dianggap tercakup
  // sampai hari ini supaya rekap tidak mengaku di luar cache.
  const requestedTo = to > todayIso() ? todayIso() : to;

  const rows = await query(
    `select branch, to_char(max(watermark), 'YYYY-MM-DD') as watermark
       from sync_state
      where branch = any($1::text[])
        and job in ('backfill', 'invoices')
      group by branch`,
    [list]
  );

  for (const row of rows) covered.set(row.branch, Boolean(row.watermark) && requestedTo <= row.watermark);

  return covered;
}

export async function cacheCovers(branch, from, to) {
  if (!hasDatabase() || !from || !to) return false;
  const covered = await cacheCoverage([branch], from, to);
  return covered.get(branch) === true;
}

// Watermark per cabang, dipakai untuk menjelaskan kenapa sebuah cabang belum
// tercakup cache (mis. cache baru sampai kemarin).
export async function cacheWatermarks(branchList) {
  const list = [...new Set((branchList ?? []).filter(Boolean).map(String))];
  const marks = new Map();

  if (!hasDatabase() || !list.length) return marks;

  const rows = await query(
    `select branch, to_char(max(watermark), 'YYYY-MM-DD') as watermark
       from sync_state
      where branch = any($1::text[])
        and job in ('backfill', 'invoices')
      group by branch`,
    [list]
  );

  for (const row of rows) marks.set(row.branch, row.watermark ?? null);
  return marks;
}

// Rekap barang bisa dipanggil tanpa didahului tarikan laporan, jadi cakupan
// untuk hari berjalan belum tentu terbentuk. Segarkan ekor rentang lebih dulu
// (sama seperti readCachedReport), dengan batas waktu supaya tetap responsif.
export async function refreshCoverage(branchIds, from, to, deadline = null) {
  const list = [...new Set((branchIds ?? []).filter(Boolean).map(String))];
  if (!hasDatabase() || !list.length) return;

  // Jangan menarik rentang yang belum terjadi.
  const today = todayIso();
  const target = to > today ? today : to;
  if (from > target) return;

  await mapWithConcurrency(list, 4, async (id) => {
    if (deadline && Date.now() >= deadline) return;

    try {
      await refreshTail(id, from, target);
    } catch (error) {
      console.warn('cache-coverage-refresh-failed', id, error?.message ?? error);
    }
  });
}

// Kolom: Nomor faktur, Tanggal, Pelanggan, Total, Sisa tagihan, Status.
// Tanggal dipaksa jadi teks supaya tidak bergantung pada parser tipe driver.
// Urutan mengikuti Accurate: tanggal terbaru dulu, lalu nomor faktur menurun.
// Nomor khusus seperti OV-MF-FP bisa bergeser sedikit dari urutan Accurate.
const ROWS_SQL = `select number,
         to_char(trans_date, 'YYYY-MM-DD') as trans_date,
         customer, total_amount, owing, status
    from invoices
   where branch = $1 and trans_date between $2 and $3
   order by trans_date desc, number desc`;

function toRow(row) {
  return [
    row.number ?? '',
    dateLabel(row.trans_date),
    row.customer ?? '',
    money(row.total_amount),
    money(row.owing),
    row.status ?? ''
  ];
}

export async function readCachedReport(reportId, branch, filters = {}) {
  if (!CACHED_REPORTS.has(reportId)) return null;

  const from = String(filters.from ?? '').trim();
  const to = String(filters.to ?? '').trim();

  try {
    if (!hasDatabase()) return null;
    await refreshTail(branch, from, to);
    if (!(await cacheCovers(branch, from, to))) return null;
    const rows = await query(ROWS_SQL, [branch, from, to]);
    return rows.map(toRow);
  } catch (error) {
    // Cache bermasalah tidak boleh mematikan laporan; pakai jalur live.
    console.warn('cache-read-failed', error?.message ?? error);
    return null;
  }
}

// Rincian item untuk POST /api/invoices. Hanya faktur yang itemnya sudah
// tersinkron yang dianggap lengkap; sisanya ditarik live oleh pemanggil.
// Catatan: cache tidak menyimpan diskon tingkat faktur, jadi `subtotal` di sini
// sama dengan total dan `discount` nol. Nilai yang dipakai UI/ekspor
// (`total`, `owing`, tanggal, pelanggan, item) tetap sama dengan Accurate.
export async function readCachedItems(branch, numbers) {
  if (!hasDatabase() || !Array.isArray(numbers) || !numbers.length) return new Map();

  const rows = await query(
    `select i.number,
            i.customer,
            to_char(i.trans_date, 'YYYY-MM-DD') as trans_date,
            i.total_amount,
            i.owing,
            i.items_synced_at,
            it.line_no,
            it.code,
            it.name,
            it.quantity,
            it.unit,
            it.price,
            it.discount,
            it.total
       from invoices i
       left join invoice_items it
         on it.branch = i.branch and it.accurate_id = i.accurate_id
      where i.branch = $1
        and i.number = any($2::text[])
      order by i.number, it.line_no`,
    [branch, numbers]
  );

  const grouped = new Map();

  for (const row of rows) {
    if (!row.items_synced_at) continue;

    const entry = grouped.get(row.number) ?? {
      invoice: {
        number: row.number,
        customer: row.customer ?? '',
        date: dateLabel(row.trans_date),
        subtotal: Number(row.total_amount ?? 0),
        discount: 0,
        discountPercent: '',
        total: Number(row.total_amount ?? 0),
        owing: Number(row.owing ?? 0)
      },
      items: []
    };

    if (row.line_no !== null && row.line_no !== undefined) {
      entry.items.push({
        code: row.code ?? '',
        name: row.name ?? '',
        quantity: Number(row.quantity ?? 0),
        unit: row.unit ?? '',
        price: Number(row.price ?? 0),
        discount: Number(row.discount ?? 0),
        discountPercent: '',
        total: Number(row.total ?? 0)
      });
    }

    grouped.set(row.number, entry);
  }

  return grouped;
}
