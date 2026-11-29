// Penarikan rincian item satu faktur, dipakai endpoint satuan dan batch.
//
// Accurate membatasi 8 request per detik dan 8 proses paralel per token.
// Setiap permintaan diberi jarak minimal 125 ms per host (satu host = satu
// database cabang), dan konkurensi tiap batch dijaga di bawah 8.

import { accurateGet, ApiError } from './accurate.js';

const positiveNumber = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

export const INVOICE_BATCH_SIZE = 50;
export const INVOICE_CONCURRENCY = Math.min(positiveNumber('ACCURATE_INVOICE_CONCURRENCY', 6), 8);

const REQUESTS_PER_SECOND = Math.min(positiveNumber('ACCURATE_REQUESTS_PER_SECOND', 8), 8);
const MIN_INTERVAL_MS = Math.ceil(1000 / REQUESTS_PER_SECOND);
const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 300;
// Lebih pendek dari batas umum supaya tiga percobaan masih muat di maxDuration.
const REQUEST_TIMEOUT_MS = 8_000;

const slots = new Map();

export async function waitForSlot(session) {
  const key = session.host;
  const now = Date.now();
  const target = Math.max(now, (slots.get(key) ?? 0) + MIN_INTERVAL_MS);
  slots.set(key, target);

  const wait = target - now;
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

export function isTransient(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    if (error.status !== null && error.status >= 500) return true;
    return false;
  }

  // Timeout dari AbortSignal.timeout dan gangguan jaringan.
  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function toInvoiceResult(payload, number) {
  const invoice = payload?.d ?? {};

  if (!invoice.number) {
    throw new ApiError('INVOICE_NOT_FOUND', `Faktur ${number} tidak ditemukan di database cabang ini.`);
  }

  const items = (Array.isArray(invoice.detailItem) ? invoice.detailItem : []).map((item) => {
    const total = Number(item.totalPrice ?? 0);
    const gross = Number(item.grossAmount ?? 0);
    const discount = Number(item.itemCashDiscount ?? 0) || Math.max(0, gross - total);

    return {
      code: item.item?.no ?? '',
      name: item.detailName ?? item.item?.name ?? '',
      quantity: Number(item.quantity ?? 0),
      unit: item.availableItemUnitName ?? item.itemUnit?.name ?? '',
      price: Number(item.unitPrice ?? 0),
      discount,
      discountPercent: item.itemDiscPercent ?? '',
      total
    };
  });

  return {
    invoice: {
      number: invoice.number,
      customer: invoice.customer?.name ?? '',
      customerNo: invoice.customer?.no ?? invoice.customer?.customerNo ?? invoice.customer?.number
        ?? invoice.customerNo ?? invoice.customer?.id ?? '',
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

export async function fetchInvoiceDetail(session, number) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);

    try {
      const payload = await accurateGet(session, 'sales-invoice/detail.do', { number }, { timeoutMs: REQUEST_TIMEOUT_MS });
      return toInvoiceResult(payload, number);
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(RETRY_BASE_MS * 2 ** attempt);
    }
  }

  throw lastError;
}
