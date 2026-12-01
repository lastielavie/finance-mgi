// Penarikan faktur pembelian beserta rincian itemnya, per cabang.
//
// Sumbernya sama dengan laporan "Rincian Faktur Pembelian" di Accurate:
// purchase-invoice/list.do untuk daftar faktur dalam rentang tanggal, lalu
// purchase-invoice/detail.do per faktur untuk baris barangnya. Nama kategori
// tidak ikut di detail faktur, jadi diambil sekali lewat item-category/list.do
// dan dipetakan dari detailItem.item.itemCategoryId.
//
// Accurate membatasi 8 request per detik dan 8 proses paralel per token.
// Setiap permintaan diberi jarak minimal 125 ms per host (satu host = satu
// database cabang), dan konkurensi detail dijaga di bawah 8.

import { accurateGet, ApiError } from './accurate.js';
import { mapWithConcurrency } from './fanout.js';

const positiveNumber = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const PURCHASE_DETAIL_CONCURRENCY = Math.min(
  positiveNumber('ACCURATE_PURCHASE_CONCURRENCY', 6),
  8
);

const PAGE_SIZE = 100;
const REQUESTS_PER_SECOND = Math.min(positiveNumber('ACCURATE_REQUESTS_PER_SECOND', 8), 8);
const MIN_INTERVAL_MS = Math.ceil(1000 / REQUESTS_PER_SECOND);
const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 300;
// Lebih pendek dari batas umum supaya tiga percobaan masih muat di maxDuration.
const REQUEST_TIMEOUT_MS = 8_000;

const STATUS_LABELS = {
  PAID: 'Lunas',
  UNPAID: 'Belum Lunas',
  PARTIAL: 'Sebagian'
};

// Batas jumlah faktur per permintaan muat ulang. Browser memecah daftar yang
// lebih panjang menjadi beberapa permintaan.
export const MAX_RETRY_INVOICE_IDS = 200;

// "12, 34,12" -> ['12', '34']. Kosong berarti tidak ada id; teks yang bukan
// angka ditolak supaya nilai aneh tidak diteruskan ke Accurate.
export function parseInvoiceIdsParam(value) {
  const text = String(value ?? '').trim();
  if (!text) return [];

  const ids = [...new Set(text.split(',').map((id) => id.trim()).filter(Boolean))];
  if (ids.some((id) => !/^\d{1,20}$/.test(id))) return null;
  return ids;
}

const slots = new Map();

async function waitForSlot(session) {
  const key = session.host;
  const now = Date.now();
  const target = Math.max(now, (slots.get(key) ?? 0) + MIN_INTERVAL_MS);
  slots.set(key, target);

  const wait = target - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

function isTransient(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    if (error.status !== null && error.status >= 500) return true;
    return false;
  }

  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getWithRetry(session, endpoint, params, timeoutMs = REQUEST_TIMEOUT_MS) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);

    try {
      return await accurateGet(session, endpoint, params, { timeoutMs });
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(RETRY_BASE_MS * 2 ** attempt);
    }
  }

  throw lastError;
}

const accurateDate = (iso) => iso.split('-').reverse().join('/');

export const isoFromAccurate = (value) => {
  const text = String(value ?? '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;

  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : '';
};

// Nama kategori dipakai apa adanya, sama seperti yang tertulis di database
// Accurate cabang itu (bisa "SPAREPART" atau "Sparepart").
export function toPurchaseRows(invoice, categories) {
  const date = isoFromAccurate(invoice.transDate) || isoFromAccurate(invoice.transDateView);
  const number = invoice.number ?? '';
  const vendor = invoice.vendor?.name ?? '';
  const status = invoice.statusName || STATUS_LABELS[invoice.status] || '';
  const items = Array.isArray(invoice.detailItem) ? invoice.detailItem : [];

  return items.map((item) => ({
    date,
    number,
    category: categories.get(String(item.item?.itemCategoryId ?? '')) ?? '',
    code: item.item?.no ?? '',
    name: item.detailName || item.item?.name || '',
    quantity: Number(item.quantity ?? 0),
    price: Number(item.unitPrice ?? 0),
    vendor,
    status
  }));
}

async function listPurchaseInvoices(session, from, to) {
  const fromAccurate = accurateDate(from);
  const toAccurate = accurateDate(to);
  const invoices = [];
  let page = 1;

  while (true) {
    const payload = await getWithRetry(session, 'purchase-invoice/list.do', {
      'sp.page': page,
      'sp.pageSize': PAGE_SIZE,
      fields: 'id,number,transDate,vendor,totalAmount,status,statusName,primeOwing,dueDate',
      'filter.transDate.op': 'BETWEEN',
      'filter.transDate.val[0]': fromAccurate,
      'filter.transDate.val[1]': toAccurate
    });

    const batch = Array.isArray(payload.d) ? payload.d : [];
    invoices.push(...batch);

    const pageCount = Number(payload.sp?.pageCount ?? 0);
    if (!batch.length || page >= pageCount) break;
    page += 1;
  }

  return invoices;
}

async function fetchCategoryMap(session) {
  const categories = new Map();
  let page = 1;

  while (true) {
    const payload = await getWithRetry(session, 'item-category/list.do', {
      'sp.page': page,
      'sp.pageSize': 200,
      fields: 'id,name'
    });

    const batch = Array.isArray(payload.d) ? payload.d : [];
    for (const category of batch) categories.set(String(category.id), category.name ?? '');

    const pageCount = Number(payload.sp?.pageCount ?? 0);
    if (!batch.length || page >= pageCount) break;
    page += 1;
  }

  return categories;
}

async function fetchPurchaseDetail(session, id) {
  const payload = await getWithRetry(session, 'purchase-invoice/detail.do', { id }, REQUEST_TIMEOUT_MS);
  const invoice = payload?.d ?? {};

  if (!invoice.number) {
    throw new ApiError('PURCHASE_INVOICE_NOT_FOUND', `Faktur pembelian ${id} tidak ditemukan.`);
  }

  return invoice;
}

// Menarik detail sekumpulan faktur. Satu faktur bermasalah tidak membatalkan
// yang lain; kegagalannya dikembalikan sebagai `problems`.
async function fetchDetails(session, entries) {
  const categories = await fetchCategoryMap(session).catch(() => new Map());

  const results = await mapWithConcurrency(
    entries,
    PURCHASE_DETAIL_CONCURRENCY,
    async (entry) => {
      try {
        const invoice = await fetchPurchaseDetail(session, entry.id);
        return { rows: toPurchaseRows(invoice, categories) };
      } catch (error) {
        return {
          rows: [],
          problem: {
            id: entry.id,
            number: entry.number ?? String(entry.id),
            message:
              error instanceof ApiError
                ? error.message
                : `Gagal menarik rincian faktur ${entry.number ?? entry.id}.`
          }
        };
      }
    }
  );

  const rows = [];
  const problems = [];
  for (const result of results) {
    rows.push(...result.rows);
    if (result.problem) problems.push(result.problem);
  }

  return { rows, problems, categoryCount: categories.size };
}

// Mengembalikan baris siap tampil plus daftar faktur yang gagal ditarik,
// supaya satu faktur bermasalah tidak membatalkan seluruh cabang.
export async function fetchPurchaseInvoiceRows(session, { from, to }) {
  const invoices = await listPurchaseInvoices(session, from, to);

  if (!invoices.length) {
    return { rows: [], invoices: [], problems: [], categoryCount: 0 };
  }

  const { rows, problems, categoryCount } = await fetchDetails(session, invoices);
  return { rows, invoices, problems, categoryCount };
}

// Muat ulang hanya faktur yang gagal, dipakai tombol "Muat ulang yang gagal".
export async function fetchPurchaseInvoiceRowsByIds(session, ids) {
  const entries = [...new Set((ids ?? []).map((id) => String(id).trim()).filter(Boolean))].map((id) => ({
    id
  }));

  if (!entries.length) {
    return { rows: [], invoices: [], problems: [], categoryCount: 0 };
  }

  const { rows, problems, categoryCount } = await fetchDetails(session, entries);
  return { rows, invoices: entries, problems, categoryCount };
}

export async function fetchPurchaseInvoiceDetail(session, number, id = '') {
  const target = String(number ?? '').trim();
  if (!target) throw new ApiError('PURCHASE_INVOICE_NOT_FOUND', 'Nomor faktur pembelian kosong.');

  let invoice;

  if (id) {
    invoice = await fetchPurchaseDetail(session, id);
    if (String(invoice.number ?? '').trim() !== target) {
      throw new ApiError('PURCHASE_INVOICE_NOT_FOUND', `Faktur pembelian ${target} tidak ditemukan.`);
    }
  } else {
    let page = 1;
    let entry = null;

    while (!entry) {
      const payload = await getWithRetry(session, 'purchase-invoice/list.do', {
        'sp.page': page,
        'sp.pageSize': PAGE_SIZE,
        fields: 'id,number'
      });
      const batch = Array.isArray(payload.d) ? payload.d : [];
      entry = batch.find((invoice) => String(invoice.number ?? '').trim() === target) ?? null;

      const pageCount = Number(payload.sp?.pageCount ?? 0);
      if (!batch.length || page >= pageCount) break;
      page += 1;
    }

    if (!entry?.id) {
      throw new ApiError('PURCHASE_INVOICE_NOT_FOUND', `Faktur pembelian ${target} tidak ditemukan.`);
    }

    invoice = await fetchPurchaseDetail(session, entry.id);
  }
  const items = (Array.isArray(invoice.detailItem) ? invoice.detailItem : []).map((item) => ({
    code: item.item?.no ?? '',
    name: item.detailName ?? item.item?.name ?? '',
    quantity: Number(item.quantity ?? 0),
    unit: item.availableItemUnitName ?? item.itemUnit?.name ?? '',
    price: Number(item.unitPrice ?? 0),
    discount: Number(item.itemCashDiscount ?? 0),
    discountPercent: item.itemDiscPercent ?? '',
    total: Number(item.totalPrice ?? 0)
  }));

  return {
    invoice: {
      number: invoice.number,
      customer: invoice.vendor?.name ?? '',
      date: invoice.transDateView ?? invoice.transDate ?? '',
      subtotal: Number(invoice.subTotal ?? invoice.totalAmount ?? 0),
      discount: Number(invoice.cashDiscount ?? 0),
      discountPercent: invoice.cashDiscPercent ?? '',
      total: Number(invoice.totalAmount ?? 0),
      owing: Number(invoice.primeOwing ?? 0)
    },
    items
  };
}

export { accurateDate };
