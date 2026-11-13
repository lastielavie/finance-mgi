// Baca cache Postgres untuk Faktur penjualan dan Rekap barang.
//
// Laporan lain (Faktur belum lunas, Daily kas & bank) sengaja tidak lewat sini.
// Kalau cache belum mencakup rentang yang diminta, fungsi mengembalikan null
// supaya api/report.js jatuh ke tarikan live seperti sebelumnya.

import { hasDatabase, query } from './db.js';
import { syncInvoiceRange, todayIso } from './sync.js';

export const CACHED_REPORTS = new Set(['faktur-penjualan', 'rekap-barang']);

const CACHE_MIN_DATE = process.env.SYNC_BACKFILL_FROM ?? '2026-10-01';

// Faktur bisa dibuat mundur beberapa jam/hari setelah tanggal transaksinya.
// Untuk tanggal terakhir, tarik ulang rentang kecil dulu supaya baris baru
// tidak hilang dari cache.
const TAIL_DAYS = 2;
const TAIL_TTL_MS = 5 * 60 * 1000;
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

async function cacheWatermark(branch) {
  const rows = await query(
    `select to_char(max(watermark), 'YYYY-MM-DD') as watermark
       from sync_state
      where branch = $1
        and job in ('backfill', 'invoices')`,
    [branch]
  );

  return rows[0]?.watermark ?? null;
}

export async function cacheCovers(branch, from, to) {
  if (!hasDatabase() || !from || !to) return false;

  // Data sebelum titik backfill tidak ada di cache, jadi jangan mengarang.
  if (from < CACHE_MIN_DATE) return false;

  const watermark = await cacheWatermark(branch);
  if (!watermark || to > watermark) return false;

  return true;
}

// Tanggal dipaksa jadi teks supaya tidak bergantung pada parser tipe driver.
// Urutan mengikuti Accurate: tanggal terbaru dulu, lalu nomor faktur menurun.
// Nomor khusus seperti OV-MF-FP bisa bergeser sedikit dari urutan Accurate.
const ROWS_SQL = {
  'faktur-penjualan': `select number,
            to_char(trans_date, 'YYYY-MM-DD') as trans_date,
            customer, total_amount, owing, status
      from invoices
     where branch = $1 and trans_date between $2 and $3
     order by trans_date desc, number desc`,
  'rekap-barang': `select number,
            to_char(trans_date, 'YYYY-MM-DD') as trans_date
      from invoices
     where branch = $1 and trans_date between $2 and $3
     order by trans_date desc, number desc`
};

function toRow(reportId, row) {
  if (reportId === 'faktur-penjualan') {
    return [
      row.number ?? '',
      dateLabel(row.trans_date),
      row.customer ?? '',
      money(row.total_amount),
      money(row.owing),
      row.status ?? ''
    ];
  }

  return [row.number ?? '', dateLabel(row.trans_date), String(row.trans_date ?? '').slice(0, 10)];
}

export async function readCachedReport(reportId, branch, filters = {}) {
  if (!CACHED_REPORTS.has(reportId)) return null;

  const from = String(filters.from ?? '').trim();
  const to = String(filters.to ?? '').trim();

  try {
    if (!hasDatabase()) return null;
    await refreshTail(branch, from, to);
    if (!(await cacheCovers(branch, from, to))) return null;
    const rows = await query(ROWS_SQL[reportId], [branch, from, to]);
    return rows.map((row) => toRow(reportId, row));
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
