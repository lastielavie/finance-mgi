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

const INVOICE_FIELDS = 'id,number,transDate,transDateView,customer,totalAmount,primeOwing,totalPayment,statusName,age';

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
    age: Number.isFinite(Number(age)) ? Number(age) : null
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
  'age'
];

const INVOICE_CHANGED = [
  'number',
  'trans_date',
  'customer',
  'total_amount',
  'owing',
  'payment',
  'status',
  'age'
]
  .map((column) => `invoices.${column} is distinct from excluded.${column}`)
  .join('\n    or ');

async function upsertInvoices(branch, rows) {
  let written = 0;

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
        row.age
      );
      tuples.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10})`);
    }

    const text = `insert into invoices (${INVOICE_COLUMNS.join(', ')})
      values ${tuples.join(', ')}
      on conflict (branch, accurate_id) do update set
        ${INVOICE_COLUMNS.slice(2).map((column) => `${column} = excluded.${column}`).join(',\n        ')},
        synced_at = now()
      where ${INVOICE_CHANGED}
      returning 1`;

    const result = await query(text, params);
    written += result.length;
  }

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

// Mengisi rincian item untuk faktur yang belum punya item. Dipanggil berulang
// sampai `remaining` nol. `deadline` (epoch ms) membuat fungsi berhenti sendiri
// sebelum invocation Vercel kehabisan waktu, jadi tidak perlu menunggu timeout.
export async function syncInvoiceItems({ branch, limit = 20, deadline = null, from = null, to = null }) {
  assertDatabase();

  // Satu faktur bisa memakai beberapa percobaan retry. Sisakan ruang supaya
  // faktur terakhir tidak memulai tarikan yang tidak mungkin selesai.
  const SAFETY_MS = 12_000;
  const stopAt = deadline ? deadline - SAFETY_MS : null;

  // Rentang opsional: rekap barang hanya perlu mengisi faktur pada rentang
  // yang sedang dibuka, bukan menunggu antrean lama di depannya.
  const ranged = Boolean(from && to);
  const params = ranged ? [branch, Math.max(1, Math.min(Number(limit) || 20, 50)), from, to] : [branch, Math.max(1, Math.min(Number(limit) || 20, 50))];

  const pending = await query(
    `select accurate_id, number
       from invoices
      where branch = $1
        and items_synced_at is null
        ${ranged ? 'and trans_date between $3::date and $4::date' : ''}
      order by trans_date asc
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
      await query('update invoices set items_synced_at = now() where branch = $1 and accurate_id = $2', [
        branch,
        invoice.accurate_id
      ]);
      processed += 1;
    } catch (error) {
      failed += 1;

      // Faktur yang sudah tidak ada di Accurate tidak akan pernah berhasil;
      // tandai selesai supaya tidak menjadi antrean abadi.
      if (error instanceof ApiError && error.code === 'INVOICE_NOT_FOUND') {
        await query('update invoices set items_synced_at = now() where branch = $1 and accurate_id = $2', [
          branch,
          invoice.accurate_id
        ]);
      }
    }
  }

  const remaining = await query(
    `select count(*)::int as count
       from invoices
      where branch = $1
        and items_synced_at is null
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
