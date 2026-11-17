// Sinkronisasi data Accurate ke cache Postgres.
//
// Dua lapis:
//   1. backfill / rekonsiliasi per rentang tanggal (idempotent, hanya menulis
//      baris yang benar-benar berubah),
//   2. outstanding + rincian item untuk menjaga piutang dan isi faktur.
//
// Accurate membatasi 8 request/detik per token, jadi setiap request diberi
// jarak 125 ms per host seperti lib/invoice.js.

import { accurateGet, getSession, ApiError } from './accurate.js';
import { fetchInvoiceDetail } from './invoice.js';
import { hasDatabase, query } from './db.js';

const PAGE_SIZE = 100;
const MAX_PAGES = Number(process.env.SYNC_MAX_PAGES ?? 100);
const REQUESTS_PER_SECOND = 8;
const MIN_INTERVAL_MS = Math.ceil(1000 / REQUESTS_PER_SECOND);
const MAX_ATTEMPTS = 3;

const INVOICE_FIELDS = 'id,number,transDate,transDateView,customer,totalAmount,primeOwing,totalPayment,statusName,age,lastUpdate';

const slots = new Map();

async function waitForSlot(session) {
  const key = session.host;
  const now = Date.now();
  const target = Math.max(now, (slots.get(key) ?? 0) + MIN_INTERVAL_MS);
  slots.set(key, target);

  const wait = target - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isTransient(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    return error.status !== null && error.status >= 500;
  }
  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
}

async function getWithRetry(session, path, params) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);

    try {
      return await accurateGet(session, path, params);
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(300 * 2 ** attempt);
    }
  }

  throw lastError;
}

const accurateDate = (iso) => iso.split('-').reverse().join('/');

function isoFromAccurate(value) {
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : '';
}

// Accurate mengirim waktu modifikasi sebagai dd/mm/yyyy HH:MM:SS waktu WIB.
// Disimpan sebagai timestamptz supaya perubahan faktur bisa diurutkan dan
// dibandingkan tanpa memikirkan format tampilan.
function accurateTimestamp(value) {
  const text = String(value ?? '').trim();
  const match = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}):(\d{2}))?$/.exec(text);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}T${match[4] ?? '00'}:${match[5] ?? '00'}:${match[6] ?? '00'}+07:00`;
}

function rangeParams(from, to) {
  if (!from || !to) return {};
  return {
    'filter.transDate.op': 'BETWEEN',
    'filter.transDate.val[0]': accurateDate(from),
    'filter.transDate.val[1]': accurateDate(to)
  };
}

async function listAllInvoices(session, extraParams) {
  const first = await getWithRetry(session, 'sales-invoice/list.do', {
    fields: INVOICE_FIELDS,
    ...extraParams,
    'sp.pageSize': PAGE_SIZE,
    'sp.page': 1
  });

  const rows = Array.isArray(first.d) ? [...first.d] : [];
  const pageCount = Number(first.sp?.pageCount ?? 1);

  if (pageCount > MAX_PAGES) {
    throw new ApiError(
      'SYNC_TOO_LARGE',
      'Data satu tarikan melebihi batas sync.',
      `${pageCount} halaman x ${PAGE_SIZE} baris. Naikkan SYNC_MAX_PAGES atau persempit rentang tanggal.`
    );
  }

  for (let page = 2; page <= pageCount; page += 1) {
    const payload = await getWithRetry(session, 'sales-invoice/list.do', {
      fields: INVOICE_FIELDS,
      ...extraParams,
      'sp.pageSize': PAGE_SIZE,
      'sp.page': page
    });
    if (Array.isArray(payload.d)) rows.push(...payload.d);
  }

  return rows;
}

const numberOrZero = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

function toInvoiceRow(invoice) {
  const accurateId = Number(invoice?.id);
  const transDate = isoFromAccurate(invoice?.transDate) || isoFromAccurate(invoice?.transDateView);

  if (!Number.isFinite(accurateId) || accurateId <= 0 || !transDate) return null;

  const age = invoice?.age;
  return {
    accurateId,
    number: String(invoice?.number ?? ''),
    transDate,
    customer: invoice?.customer?.name ?? null,
    totalAmount: numberOrZero(invoice?.totalAmount),
    owing: numberOrZero(invoice?.primeOwing),
    payment: numberOrZero(invoice?.totalPayment),
    status: invoice?.statusName ?? null,
    age: Number.isFinite(Number(age)) ? Number(age) : null,
    lastUpdate: accurateTimestamp(invoice?.lastUpdate)
  };
}

const INVOICE_COLUMNS = [
  'branch',
  'accurate_id',
  'number',
  'trans_date',
  'customer',
  'total_amount',
  'owing',
  'payment',
  'status',
  'age',
  'last_update'
];

const INVOICE_CHANGED = [
  'number',
  'trans_date',
  'customer',
  'total_amount',
  'owing',
  'payment',
  'status',
  'age',
  'last_update'
]
  .map((column) => `invoices.${column} is distinct from excluded.${column}`)
  .join('\n    or ');

// Kolom tambahan ditambahkan setelah cache pertama dipakai. DDL idempoten ini
// menjaga database lama tetap jalan tanpa langkah manual; hasilnya di-cache per
// instance fungsi.
let invoiceSchemaReady = null;

export async function ensureInvoiceSchema() {
  if (!invoiceSchemaReady) {
    invoiceSchemaReady = query(
      `alter table invoices
         add column if not exists last_update timestamptz,
         add column if not exists items_attempts integer not null default 0,
         add column if not exists items_error text,
         add column if not exists items_error_at timestamptz`
    ).catch((error) => {
      invoiceSchemaReady = null;
      throw error;
    });
  }
  await invoiceSchemaReady;
}

async function upsertInvoices(branch, rows) {
  let written = 0;
  if (!rows.length) return written;

  await ensureInvoiceSchema();

  const changed = [];

  for (let offset = 0; offset < rows.length; offset += 100) {
    const chunk = rows.slice(offset, offset + 100);
    const params = [];
    const tuples = [];

    for (const row of chunk) {
      const base = params.length;
      params.push(
        branch,
        row.accurateId,
        row.number,
        row.transDate,
        row.customer,
        row.totalAmount,
        row.owing,
        row.payment,
        row.status,
        row.age,
        row.lastUpdate
      );
      tuples.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11})`);
    }

    const text = `insert into invoices (${INVOICE_COLUMNS.join(', ')})
      values ${tuples.join(', ')}
      on conflict (branch, accurate_id) do update set
        ${INVOICE_COLUMNS.slice(2).map((column) => `${column} = excluded.${column}`).join(',\n        ')},
        synced_at = now()
      where ${INVOICE_CHANGED}
      returning accurate_id`;

    const result = await query(text, params);
    for (const row of result) changed.push(row.accurate_id);
  }

  // Faktur yang header-nya berubah (termasuk hanya lastUpdate, misalnya satu
  // baris barang diganti) harus ditarik ulang rinciannya. Dijalankan terpisah
  // supaya tidak bergantung pada urutan evaluasi SET di ON CONFLICT.
  if (changed.length) {
    await query(
      `update invoices
          set items_synced_at = null,
              items_attempts = 0,
              items_error = null,
              items_error_at = null
        where branch = $1
          and accurate_id = any($2::bigint[])`,
      [branch, changed]
    );
  }

  written = changed.length;
  return written;
}

async function touchState(branch, job, { watermark, status, error }) {
  await query(
    `insert into sync_state (branch, job, watermark, last_run_at, last_status, last_error)
     values ($1, $2, $3, now(), $4, $5)
     on conflict (branch, job) do update set
       watermark = greatest(coalesce(sync_state.watermark, excluded.watermark), excluded.watermark),
       last_run_at = now(),
       last_status = excluded.last_status,
       last_error = excluded.last_error`,
    [branch, job, watermark ?? null, status, error ?? null]
  );
}

function assertDatabase() {
  if (!hasDatabase()) {
    throw new Error('DATABASE_URL belum diisi, sync tidak bisa menulis cache.');
  }
}

// Backfill/rekonsiliasi satu rentang. Aman diulang: baris yang sama tidak
// menulis apa pun dan hanya baris yang berubah yang dihitung.
export async function syncInvoiceRange({ branch, from, to, job = 'invoices' }) {
  assertDatabase();

  const session = await getSession(branch);

  try {
    const invoices = await listAllInvoices(session, rangeParams(from, to));
    const rows = invoices.map(toInvoiceRow).filter(Boolean);
    const written = await upsertInvoices(branch, rows);

    await touchState(branch, job, { watermark: to, status: 'ok', error: null });

    return {
      branch,
      from,
      to,
      seen: invoices.length,
      skipped: invoices.length - rows.length,
      written
    };
  } catch (error) {
    await touchState(branch, job, {
      status: 'error',
      error: String(error?.detail ?? error?.message ?? error).slice(0, 1000)
    });
    throw error;
  }
}

// Klaim jendela kerja per cabang. Baris baru selalu berhasil; baris lama baru
// boleh diklaim lagi setelah `minutes` lewat. Dipakai cron malam supaya
// penyegaran header beberapa hari terakhir tidak diulang di setiap hop rantai.
export async function claimSyncSlot(branch, job, minutes = 30) {
  assertDatabase();

  const rows = await query(
    `insert into sync_state (branch, job, last_run_at, last_status)
     values ($1, $2, now(), 'running')
     on conflict (branch, job) do update
        set last_run_at = now(),
            last_status = 'running'
      where sync_state.last_run_at is null
         or sync_state.last_run_at < now() - make_interval(mins => $3)
      returning 1`,
    [branch, job, Math.max(1, Math.round(Number(minutes) || 30))]
  );

  return rows.length > 0;
}

// Cursor backfill per cabang. Dipakai mode auto supaya satu invocation Vercel
// bisa melanjutkan tepat di potongan tanggal berikutnya.
export async function getBackfillCursor(branch, job = 'backfill') {
  assertDatabase();

  const rows = await query(
    `select to_char(watermark, 'YYYY-MM-DD') as watermark
       from sync_state
      where branch = $1 and job = $2`,
    [branch, job]
  );

  return rows[0]?.watermark ?? null;
}

// Menarik semua faktur yang masih outstanding. Faktur yang sudah tidak muncul
// di daftar dianggap lunas dan piutangnya dinolkan, tetapi hanya kalau tarikan
// benar-benar selesai (listAllInvoices melempar error kalau terpotong).
export async function syncOutstanding({ branch }) {
  assertDatabase();

  const session = await getSession(branch);

  try {
    const invoices = await listAllInvoices(session, { 'filter.outstanding': 'true' });
    const rows = invoices.map(toInvoiceRow).filter(Boolean);

    if (!rows.length) {
      throw new ApiError(
        'SYNC_EMPTY',
        'Accurate mengembalikan nol faktur outstanding.',
        'Penolakan ini mencegah semua piutang di cache ikut dinolkan.'
      );
    }

    const written = await upsertInvoices(branch, rows);
    const ids = rows.map((row) => row.accurateId);

    const settled = await query(
      `update invoices
          set owing = 0,
              payment = total_amount,
              synced_at = now()
        where branch = $1
          and owing > 0
          and not (accurate_id = any($2::bigint[]))
        returning 1`,
      [branch, ids]
    );

    await touchState(branch, 'outstanding', { watermark: null, status: 'ok', error: null });

    return { branch, seen: invoices.length, skipped: invoices.length - rows.length, written, settled: settled.length };
  } catch (error) {
    await touchState(branch, 'outstanding', {
      status: 'error',
      error: String(error?.detail ?? error?.message ?? error).slice(0, 1000)
    });
    throw error;
  }
}

async function replaceItems(branch, accurateId, items) {
  await query('delete from invoice_items where branch = $1 and accurate_id = $2', [branch, accurateId]);

  if (!items.length) return;

  const params = [branch, accurateId];
  const tuples = [];

  items.forEach((item, index) => {
    const base = params.length;
    params.push(
      index + 1,
      item.code ?? null,
      item.name ?? null,
      numberOrZero(item.quantity),
      item.unit ?? null,
      numberOrZero(item.price),
      numberOrZero(item.discount),
      numberOrZero(item.total)
    );
    tuples.push(
      `($1, $2, $${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`
    );
  });

  await query(
    `insert into invoice_items
       (branch, accurate_id, line_no, code, name, quantity, unit, price, discount, total)
     values ${tuples.join(', ')}`,
    params
  );
}

// Faktur yang gagal berulang kali tidak boleh jadi antrean abadi: setelah
// percobaan sebanyak ini, faktur dikeluarkan dari hitungan "belum tersinkron"
// dan dilaporkan sebagai gagal. Beberapa menit kemudian dicoba lagi, jadi
// gangguan Accurate yang panjang tidak menghapus faktur dari rekap selamanya.
const ITEM_MAX_ATTEMPTS = Math.max(1, Math.min(Math.round(Number(process.env.SYNC_ITEM_MAX_ATTEMPTS) || 3), 50));
const ITEM_RETRY_MINUTES = Math.max(
  5,
  Math.min(Math.round(Number(process.env.SYNC_ITEM_RETRY_MINUTES) || 5), 60 * 24 * 7)
);

// Syarat sebuah faktur masih dianggap menunggu rincian. Dipakai juga oleh rekap
// supaya angka "belum tersinkron" sama dengan yang benar-benar ditarik.
export const ITEM_PENDING_SQL = `items_synced_at is null
        and (coalesce(items_attempts, 0) < ${ITEM_MAX_ATTEMPTS}
             or coalesce(items_error_at, timestamptz 'epoch') < now() - interval '${ITEM_RETRY_MINUTES} minutes')`;

export const ITEM_STUCK_SQL = `items_synced_at is null
        and coalesce(items_attempts, 0) >= ${ITEM_MAX_ATTEMPTS}
        and coalesce(items_error_at, timestamptz 'epoch') >= now() - interval '${ITEM_RETRY_MINUTES} minutes'`;

// Faktur yang sudah dihapus di Accurate tidak akan pernah ditemukan lagi.
// Deteksinya dari beberapa bentuk jawaban: kode khusus dari lib/invoice.js,
// HTTP 404, atau pesan penolakan Accurate. Status otentikasi/kuota/5xx
// dikecualikan supaya gangguan sesaat tidak menghapus faktur yang sebenarnya
// masih ada.
const MISSING_INVOICE_PATTERN =
  /((tidak|gagal|belum)\s+(dapat\s+)?(di)?temukan|tidak\s+terdaftar|(sudah|telah)\s+dihapus|not\s+found|cannot\s+be\s+found|can\s+not\s+be\s+found|does\s+not\s+exist|no\s+data\s+found|tidak\s+ada\s+data)/i;

export function isMissingInvoice(error) {
  if (error?.code === 'INVOICE_NOT_FOUND') return true;
  if (error?.status === 404) return true;
  // Gangguan sesaat (otentikasi, kuota, server) bukan bukti faktur dihapus.
  if (error?.status === 401 || error?.status === 403 || error?.status === 429) return false;
  if (typeof error?.status === 'number' && error.status >= 500) return false;
  return MISSING_INVOICE_PATTERN.test(`${error?.detail ?? ''} ${error?.message ?? ''}`);
}

// Memastikan faktur benar-benar sudah tidak ada: tarik daftar faktur pada
// tanggal faktur itu dan cari nomornya. Dipakai hanya untuk faktur yang sudah
// gagal beberapa kali, jadi biayanya kecil. Kalau daftar tidak bisa dibaca,
// anggap faktur masih ada supaya tidak ada penghapusan karena gangguan sesaat.
async function invoiceStillListed(session, number, isoDate) {
  if (!isoDate) return true;

  const params = {
    fields: 'id,number',
    ...rangeParams(isoDate, isoDate),
    'sp.pageSize': PAGE_SIZE,
    'sp.page': 1
  };

  try {
    const first = await getWithRetry(session, 'sales-invoice/list.do', params);
    const rows = Array.isArray(first.d) ? [...first.d] : [];
    const pageCount = Math.min(Number(first.sp?.pageCount ?? 1), MAX_PAGES);

    for (let page = 2; page <= pageCount; page += 1) {
      const payload = await getWithRetry(session, 'sales-invoice/list.do', { ...params, 'sp.page': page });
      if (Array.isArray(payload.d)) rows.push(...payload.d);
    }

    const target = String(number).trim().toLowerCase();
    return rows.some((row) => String(row.number ?? '').trim().toLowerCase() === target);
  } catch {
    return true;
  }
}

// Menghapus faktur yang sudah tidak ada di Accurate. Kalau ternyata Accurate
// hanya salah sesaat, tarikan daftar faktur berikutnya akan memasukkannya lagi.
async function removeInvoice(branch, accurateId, number) {
  await query('delete from invoice_items where branch = $1 and accurate_id = $2', [branch, accurateId]);
  await query('delete from invoices where branch = $1 and accurate_id = $2', [branch, accurateId]);
  console.warn('invoice-missing-removed', branch, number);
}

// Pesan untuk kolom items_error. Detail dari Accurate ikut disimpan: tanpa itu
// pesan hanya berbunyi "Accurate menolak permintaan ..." dan penyebabnya tidak
// bisa diperiksa dari panel.
function describeItemError(error) {
  const detail = String(error?.detail ?? '').trim();
  const message = String(error?.message ?? error ?? '').trim();
  return (detail ? `${message} — ${detail}` : message).slice(0, 400);
}

// Mengisi rincian item untuk faktur yang belum punya item. Dipanggil berulang
// sampai `remaining` nol. `deadline` (epoch ms) membuat fungsi berhenti sendiri
// sebelum invocation Vercel kehabisan waktu, jadi tidak perlu menunggu timeout.
export async function syncInvoiceItems({ branch, limit = 20, deadline = null, from = null, to = null, newestFirst = false }) {
  assertDatabase();
  await ensureInvoiceSchema();

  // Satu faktur bisa memakai beberapa percobaan retry. Sisakan ruang supaya
  // faktur terakhir tidak memulai tarikan yang tidak mungkin selesai.
  const SAFETY_MS = 12_000;
  const stopAt = deadline ? deadline - SAFETY_MS : null;

  // Rentang opsional: rekap barang hanya perlu mengisi faktur pada rentang
  // yang sedang dibuka, bukan menunggu antrean lama di depannya.
  const ranged = Boolean(from && to);
  const params = ranged
    ? [branch, Math.max(1, Math.min(Number(limit) || 20, 150)), from, to]
    : [branch, Math.max(1, Math.min(Number(limit) || 20, 150))];
  // Faktur yang baru diubah Accurate diberi prioritas supaya hasil edit
  // langsung masuk rekap. Tanpa penanda waktu, urutan lama (tanggal faktur)
  // tetap dipakai.
  const order = newestFirst
    ? 'last_update desc nulls last, trans_date desc, accurate_id asc'
    : 'trans_date asc, accurate_id asc';

  const pending = await query(
    `select accurate_id,
            number,
            coalesce(items_attempts, 0) as items_attempts,
            to_char(trans_date, 'YYYY-MM-DD') as trans_date
       from invoices
      where branch = $1
        and ${ITEM_PENDING_SQL}
        ${ranged ? 'and trans_date between $3::date and $4::date' : ''}
      order by ${order}
      limit $2`,
    params
  );

  if (!pending.length) return { branch, processed: 0, failed: 0, remaining: 0 };

  const session = await getSession(branch);
  let processed = 0;
  let failed = 0;

  for (const invoice of pending) {
    if (stopAt && Date.now() >= stopAt) break;

    try {
      const detail = await fetchInvoiceDetail(session, invoice.number);
      await replaceItems(branch, invoice.accurate_id, detail.items);
      await query(
        `update invoices
            set items_synced_at = now(),
                items_attempts = 0,
                items_error = null,
                items_error_at = null
          where branch = $1 and accurate_id = $2`,
        [branch, invoice.accurate_id]
      );
      processed += 1;
    } catch (error) {
      const attempt = Number(invoice.items_attempts ?? 0) + 1;
      let missing = isMissingInvoice(error);

      // Pesan Accurate bisa ambigu ("Faktur Penjualan tidak tepat."). Setelah
      // batas percobaan, faktur diperiksa ke daftar faktur pada tanggalnya:
      // kalau nomornya tidak ada di sana, fakturnya memang sudah dihapus.
      let listed = true;
      if (!missing && attempt >= ITEM_MAX_ATTEMPTS) {
        listed = await invoiceStillListed(session, invoice.number, invoice.trans_date);
        missing = !listed;
      }

      // Faktur yang sudah tidak ada tidak mungkin ditemukan lagi. Hapus dari
      // cache supaya tidak jadi peringatan abadi; kalau Accurate hanya salah
      // sesaat, tarikan daftar faktur berikutnya memasukkannya lagi.
      if (missing) {
        try {
          await removeInvoice(branch, invoice.accurate_id, invoice.number);
          processed += 1;
        } catch (dbError) {
          failed += 1;
          console.warn('invoice-missing-remove-failed', branch, dbError?.message ?? dbError);
        }
        continue;
      }

      failed += 1;

      // Catat percobaan gagal supaya faktur bermasalah berhenti menyandera
      // hitungan "sementara" setelah beberapa putaran.
      const note = listed && attempt >= ITEM_MAX_ATTEMPTS ? ' — faktur masih terdaftar di daftar faktur Accurate.' : '';
      try {
        await query(
          `update invoices
              set items_attempts = coalesce(items_attempts, 0) + 1,
                  items_error = $3,
                  items_error_at = now()
            where branch = $1 and accurate_id = $2`,
          [branch, invoice.accurate_id, `${describeItemError(error)}${note}`]
        );
      } catch (dbError) {
        console.warn('items-error-record-failed', branch, dbError?.message ?? dbError);
      }
    }
  }

  const remaining = await query(
    `select count(*)::int as count
       from invoices
      where branch = $1
        and ${ITEM_PENDING_SQL}
        ${ranged ? 'and trans_date between $2::date and $3::date' : ''}`,
    ranged ? [branch, from, to] : [branch]
  );

  await touchState(branch, 'items', {
    watermark: null,
    status: failed ? 'partial' : 'ok',
    error: failed ? `${failed} faktur gagal pada putaran terakhir.` : null
  });

  return { branch, processed, failed, remaining: remaining[0]?.count ?? 0 };
}

export function todayIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
}
