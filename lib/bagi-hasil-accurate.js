// Tarik Rincian Faktur Penjualan langsung dari Accurate untuk halaman Bagi
// Hasil Teknisi.
//
// Alurnya sama dengan laporan "Rincian Faktur Penjualan" di Accurate: daftar
// faktur dalam rentang tanggal diambil lewat sales-invoice/list.do, lalu
// rincian item tiap faktur lewat sales-invoice/detail.do. Nama kategori barang
// tidak ikut di detail faktur, jadi dipetakan dari item-category/list.do
// (sama seperti lib/purchase.js).
//
// Dua tahap dipisah supaya tetap muat di batas waktu Vercel: daftar nomor
// faktur diambil sekali, lalu rincian ditarik per batch maksimal 50 nomor
// (browser memecah daftar yang lebih panjang).
//
// Custom field Accurate hanya terbuka sebagai charField1..10. Field teknisi
// memakai pemetaan yang sudah ada (lib/technician-field.js: pilihan manual,
// ACCURATE_TECHNICIAN_FIELD_<SLUG>, lalu charField3). Field lain (kerusakan,
// merk, tipe, admin) tidak bisa ditebak dari API, jadi diisi lewat parameter
// `fields` dari UI atau environment ACCURATE_BAGI_HASIL_*_FIELD[_<SLUG>].

import { accurateGet, ApiError, envKey } from './accurate.js';
import { waitForSlot, isTransient, sleep } from './invoice.js';
import { mapWithConcurrency } from './fanout.js';
import { extractTechnician } from './sales-return.js';
import { resolveTechnicianField } from './technician-field.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 80;
const MAX_RANGE_DAYS = 92;
const DETAIL_CONCURRENCY = 6;
const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 300;
const REQUEST_TIMEOUT_MS = 8_000;
const CATEGORY_TTL_MS = 30 * 60 * 1000;

// Batas nomor faktur per permintaan, sama dengan POST /api/invoices.
export const SALES_BATCH_SIZE = 50;

const text = (value) => String(value ?? '').trim();
const numberOrZero = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const FIELD_RE = /^(charField(?:10|[1-9])|customField\d*)$/i;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

const accurateDate = (iso) => iso.split('-').reverse().join('/');

export const isoFromAccurate = (value) => {
  const raw = text(value);
  if (ISO_RE.test(raw)) return raw;
  const match = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(raw);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : '';
};

// Rentang dibatasi supaya satu tarikan tidak berubah menjadi ribuan panggilan
// detail. Batas ini juga menjaga jumlah batch yang harus dijalankan browser.
export function validateRange(from, to) {
  if (!ISO_RE.test(String(from ?? '')) || !ISO_RE.test(String(to ?? ''))) {
    return 'Tanggal awal dan akhir wajib berformat YYYY-MM-DD.';
  }
  const awal = Date.parse(`${from}T00:00:00Z`);
  const akhir = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(awal) || !Number.isFinite(akhir)) return 'Tanggal tidak valid.';
  if (awal > akhir) return 'Tanggal awal harus sebelum atau sama dengan tanggal akhir.';
  if ((akhir - awal) / 86_400_000 > MAX_RANGE_DAYS) {
    return `Rentang tanggal maksimal ${MAX_RANGE_DAYS + 1} hari.`;
  }
  return '';
}

function configuredField(kind, branch) {
  const perBranch = process.env[`ACCURATE_BAGI_HASIL_${kind}_FIELD_${envKey(String(branch))}`];
  return text(perBranch || process.env[`ACCURATE_BAGI_HASIL_${kind}_FIELD`]);
}

// Nama field custom yang dipakai. Nilai dari UI menang, lalu environment,
// dan hanya kunci charField/customField yang diterima supaya input user tidak
// bisa menyuruh server membaca properti sembarang.
export function resolveFieldMap(fields = {}, branch = '') {
  const pick = (kind, key) => {
    const raw = text(fields?.[key]) || configuredField(kind, branch);
    return FIELD_RE.test(raw) ? raw : '';
  };
  // Field teknisi dari UI menjadi hint untuk lib/technician-field.js. Bila
  // kosong, modul itu sendiri memakai ACCURATE_TECHNICIAN_FIELD_<SLUG> lalu
  // charField3, jadi tidak perlu environment terpisah di sini.
  const teknisi = text(fields?.teknisi);
  return {
    teknisi: FIELD_RE.test(teknisi) ? teknisi : '',
    teknisiFinal: pick('TEKNISI_FINAL', 'teknisiFinal'),
    kerusakan: pick('KERUSAKAN', 'kerusakan'),
    merk: pick('MERK', 'merk'),
    tipe: pick('TIPE', 'tipe'),
    admin: pick('ADMIN', 'admin'),
    penyerah: pick('PENYERAH', 'penyerah')
  };
}

function firstText(source, paths) {
  for (const path of paths) {
    const value = path.split('.').reduce((acc, key) => acc?.[key], source);
    if (value === null || value === undefined || typeof value === 'object') continue;
    if (text(value)) return text(value);
  }
  return '';
}

function customValue(source, field) {
  if (!field || !source) return '';
  const direct = source[field];
  if (direct !== undefined && direct !== null && typeof direct !== 'object') return text(direct);
  return firstText(source, [`customField.${field}`, `customFields.${field}`, `custom_field.${field}`]);
}

/* ---------- HTTP dengan retry (pola lib/purchase.js) ---------- */

function isTransientLocal(error) {
  if (error instanceof ApiError) {
    if (error.status === 429) return true;
    if (error.status !== null && error.status >= 500) return true;
    return false;
  }
  return error?.name === 'TimeoutError' || error?.name === 'AbortError' || error instanceof TypeError;
}

async function getWithRetry(session, endpoint, params) {
  let lastError;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);
    try {
      return await accurateGet(session, endpoint, params, { timeoutMs: REQUEST_TIMEOUT_MS });
    } catch (error) {
      lastError = error;
      if (!isTransientLocal(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(RETRY_BASE_MS * 2 ** attempt);
    }
  }
  throw lastError;
}

export function describeAccurateError(error) {
  return error instanceof ApiError
    ? error.detail ?? error.message
    : String(error?.message ?? error);
}

/* ---------- daftar faktur ---------- */

export async function listSalesInvoices(session, { from, to }) {
  const invoices = [];
  const seen = new Set();
  let page = 1;

  while (true) {
    const payload = await getWithRetry(session, 'sales-invoice/list.do', {
      'sp.page': page,
      'sp.pageSize': PAGE_SIZE,
      fields: 'id,number,transDate',
      'filter.transDate.op': 'BETWEEN',
      'filter.transDate.val[0]': accurateDate(from),
      'filter.transDate.val[1]': accurateDate(to)
    });

    const batch = Array.isArray(payload?.d) ? payload.d : [];
    for (const row of batch) {
      const number = text(row?.number);
      if (!number || seen.has(number)) continue;
      seen.add(number);
      invoices.push({ id: row?.id ?? '', number, date: isoFromAccurate(row?.transDate) });
    }

    const pageCount = Number(payload?.sp?.pageCount ?? 0);
    if (!batch.length || page >= pageCount) break;
    if (page >= MAX_PAGES) {
      throw new ApiError(
        'SALES_TOO_LARGE',
        'Faktur pada rentang ini terlalu banyak untuk satu tarikan.',
        `Melebihi ${MAX_PAGES * PAGE_SIZE} faktur. Persempit rentang tanggal.`
      );
    }
    page += 1;
  }

  return invoices;
}

/* ---------- kategori barang ---------- */

const categoryCache = new Map();

async function categoryMap(session) {
  const cached = categoryCache.get(session.host);
  if (cached && Date.now() - cached.at < CATEGORY_TTL_MS) return cached.map;

  const map = new Map();
  let page = 1;
  while (true) {
    const payload = await getWithRetry(session, 'item-category/list.do', {
      'sp.page': page,
      'sp.pageSize': 200,
      fields: 'id,name'
    });
    const batch = Array.isArray(payload?.d) ? payload.d : [];
    for (const row of batch) {
      if (row?.id === null || row?.id === undefined) continue;
      map.set(String(row.id), text(row.name));
    }
    const pageCount = Number(payload?.sp?.pageCount ?? 0);
    if (!batch.length || page >= pageCount) break;
    page += 1;
  }

  categoryCache.set(session.host, { map, at: Date.now() });
  return map;
}

/* ---------- pemetaan faktur -> kolom Rincian Faktur Penjualan ---------- */

function lineInfo(line, categories) {
  const item = line?.item ?? line?.itemDetail ?? {};
  const categoryId = item?.itemCategoryId ?? line?.itemCategoryId;
  const quantity = numberOrZero(line?.quantity);
  const price = numberOrZero(line?.unitPrice ?? line?.price);
  const total = line?.totalPrice !== undefined
    ? numberOrZero(line.totalPrice)
    : Math.max(0, quantity * price - numberOrZero(line?.itemCashDiscount));
  const buyPrice = numberOrZero(item?.buyPrice ?? item?.itemCost ?? line?.buyPrice);

  return {
    code: text(item?.no ?? line?.itemNo),
    name: text(line?.detailName) || text(item?.name),
    category:
      firstText(item, ['itemCategory.name', 'itemCategoryName']) ||
      firstText(line, ['itemCategory.name', 'itemCategoryName']) ||
      text(categories.get(String(categoryId ?? ''))),
    quantity,
    price,
    total: total || Math.max(0, quantity * price),
    buyPrice: buyPrice || ''
  };
}

export function toBagiHasilRows(invoice, categories, { technicianField = '', fieldMap = {} } = {}) {
  if (!invoice || typeof invoice !== 'object') return [];

  const items = Array.isArray(invoice.detailItem) ? invoice.detailItem : [];
  const headerTechnician = extractTechnician(invoice, technicianField).technician;
  const headerFinal = customValue(invoice, fieldMap.teknisiFinal);
  const headerDamage = customValue(invoice, fieldMap.kerusakan);
  const headerBrand = customValue(invoice, fieldMap.merk);
  const headerType = customValue(invoice, fieldMap.tipe);
  const admin = customValue(invoice, fieldMap.admin);
  const penyerah = customValue(invoice, fieldMap.penyerah);

  const day = text(invoice.transDate) || text(invoice.transDateView);
  const number = text(invoice.number);
  const customer = invoice.customer ?? {};
  const categoryCustomer = firstText(invoice, [
    'customer.category.name',
    'customer.categoryName',
    'customer.customerCategory.name'
  ]);
  const salesCategory = firstText(invoice, [
    'salesCategory.name',
    'salesCategoryName',
    'category.name',
    'categoryName'
  ]);

  return items.map((line) => {
    const info = lineInfo(line, categories);
    // Sebagian database menyimpan teknisi di custom field per baris; pakai itu
    // bila ada, kalau tidak ikuti teknisi faktur.
    const lineTechnician = extractTechnician(line, technicianField).technician;
    const technician = lineTechnician || headerTechnician;

    return {
      'TGL FAKTUR': day,
      'NO FAKTUR': number,
      'Nomor # Pengiriman Pesanan': firstText(invoice, [
        'deliveryOrder.number',
        'salesOrder.number',
        'shipment.number'
      ]),
      'Tanggal Pengiriman Pesanan': firstText(invoice, [
        'deliveryOrder.transDate',
        'salesOrder.transDate',
        'shipment.transDate'
      ]),
      'KATEGORI PELANGGAN': categoryCustomer,
      'ID PELANGGAN': firstText(customer, ['no', 'customerNo', 'number', 'id']),
      'NAMA CUSTOMER': text(customer.name),
      'NAMA ADMIN': admin,
      'KATEGORI PENJUALAN': salesCategory,
      'KATEGORI BARANG': info.category,
      'NAMA TEKNISI': technician,
      'NAMA TEKNISI (FINAL)': customValue(line, fieldMap.teknisiFinal) || headerFinal || technician,
      'YANG MENYERAHKAN/MENJUAL': penyerah,
      'KERUSAKAN UTAMA': customValue(line, fieldMap.kerusakan) || headerDamage,
      'MERK UNIT': customValue(line, fieldMap.merk) || headerBrand,
      'TIPE UNIT': customValue(line, fieldMap.tipe) || headerType,
      'KODE BARANG': info.code,
      'NAMA BARANG': info.name,
      'HARGA BELI': info.buyPrice,
      QTY: info.quantity,
      '@HARGA': info.price,
      'TOTAL HARGA': info.total,
      'Nama Default Penjual Pelanggan Faktur Penjualan': firstText(invoice, [
        'salesman.name',
        'salesmanName',
        'salesman'
      ])
    };
  });
}

async function fetchInvoice(session, number) {
  const payload = await getWithRetry(session, 'sales-invoice/detail.do', { number });
  const invoice = payload?.d ?? {};
  if (!invoice?.number) {
    throw new ApiError('INVOICE_NOT_FOUND', `Faktur ${number} tidak ditemukan di database cabang ini.`);
  }
  return invoice;
}

/* ---------- handler API ---------- */

export async function handleBagiHasilAccurate(res, body, session) {
  const action = String(body?.action ?? '').toLowerCase();

  if (action === 'bagi-hasil-list') {
    const from = text(body?.from);
    const to = text(body?.to);
    const invalid = validateRange(from, to);
    if (invalid) {
      res.status(400).json({ error: 'RANGE_INVALID', detail: invalid });
      return;
    }

    const invoices = await listSalesInvoices(session, { from, to });
    res.status(200).json({ from, to, count: invoices.length, invoices });
    return;
  }

  const numbers = Array.isArray(body?.numbers)
    ? [...new Set(body.numbers.map((number) => text(number)).filter(Boolean))]
    : [];

  if (!numbers.length) {
    res.status(400).json({ error: 'PARAMETER_MISSING', detail: 'Body wajib memuat numbers minimal satu nomor faktur.' });
    return;
  }
  if (numbers.length > SALES_BATCH_SIZE) {
    res.status(400).json({
      error: 'BATCH_TOO_LARGE',
      detail: `Maksimal ${SALES_BATCH_SIZE} nomor faktur per permintaan.`
    });
    return;
  }

  const fieldMap = resolveFieldMap(body?.fields ?? {}, body?.branch ?? '');
  const categories = await categoryMap(session).catch(() => new Map());

  // Kegagalan satu faktur tidak membatalkan batch: baris yang berhasil tetap
  // dikembalikan, faktur bermasalah masuk ke `problems`.
  const results = await mapWithConcurrency(numbers, DETAIL_CONCURRENCY, async (number) => {
    try {
      return { number, invoice: await fetchInvoice(session, number) };
    } catch (error) {
      return { number, error: describeAccurateError(error) };
    }
  });

  const firstInvoice = results.find((result) => result.invoice)?.invoice ?? null;
  let technicianField = fieldMap.teknisi;
  if (firstInvoice) {
    try {
      technicianField = (await resolveTechnicianField(body?.branch ?? '', firstInvoice, fieldMap.teknisi)).field;
    } catch {
      // Pemetaan tersimpan gagal dibaca: extractTechnician tetap punya default.
    }
  }

  const rows = [];
  const problems = [];
  let tanpaRincian = 0;
  for (const result of results) {
    if (result.error) {
      problems.push({ number: result.number, message: result.error });
      continue;
    }
    const mapped = toBagiHasilRows(result.invoice, categories, { technicianField, fieldMap });
    if (!mapped.length) {
      // Faktur tanpa item (mis. uang muka) tidak dianggap gagal; laporan
      // Accurate juga tidak memuatnya sebagai baris rincian.
      tanpaRincian += 1;
      continue;
    }
    rows.push(...mapped);
  }

  res.status(200).json({
    branch: body?.branch ?? '',
    technicianField,
    fields: fieldMap,
    invoices: results.length - problems.length - tanpaRincian,
    tanpaRincian,
    rows,
    problems
  });
}
