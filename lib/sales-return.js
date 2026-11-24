// Penarikan Retur Penjualan Accurate dan pemetaannya ke kebutuhan dashboard:
// item kategori jasa yang ter-retur + teknisi yang tercatat di custom field faktur.
//
// Endpoint yang dipakai:
//   sales-return/detail.do  — nomor retur / id retur
//   sales-return/list.do    — pencarian retur dari nomor faktur asli
//   sales-invoice/detail.do — custom field teknisi pada faktur asli
//
// Input user cuma satu nomor. Karena retur dan faktur punya nomor berbeda,
// pencarian dilakukan dua tahap: coba sebagai nomor retur, lalu sebagai nomor
// faktur. Keduanya dibatasi supaya satu permintaan tidak berubah jadi ratusan
// panggilan Accurate.

import { accurateGet, ApiError, envKey } from './accurate.js';
import { waitForSlot, isTransient, sleep } from './invoice.js';

const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 300;
const REQUEST_TIMEOUT_MS = 8_000;
const CANDIDATE_LIMIT = 20;

const FIELD_KEYS = ['name', 'fieldName', 'label', 'customFieldName', 'fieldLabel', 'title'];
const VALUE_KEYS = ['value', 'stringValue', 'fieldValue', 'text', 'val', 'display'];

const text = (value) => String(value ?? '').trim();
const norm = (value) => text(value).toLowerCase().replace(/\s+/g, '');

async function get(session, path, params) {
  let lastError;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    await waitForSlot(session);
    try {
      return await accurateGet(session, path, params, { timeoutMs: REQUEST_TIMEOUT_MS });
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || attempt === MAX_ATTEMPTS - 1) throw error;
      await sleep(RETRY_BASE_MS * 2 ** attempt);
    }
  }

  throw lastError;
}

async function tryReturnByNumber(session, number) {
  try {
    const payload = await get(session, 'sales-return/detail.do', { number });
    const doc = payload?.d;
    if (doc && (text(doc.number) || doc.id)) return doc;
    return null;
  } catch (error) {
    // Nomor yang diketik user bisa jadi nomor faktur, bukan nomor retur.
    // Kesalahan disimpan untuk pesan akhir bila pencarian kedua juga gagal.
    if (error instanceof ApiError) return { error: describe(error) };
    throw error;
  }
}

function describe(error) {
  return error instanceof ApiError
    ? error.detail ?? error.message
    : String(error?.message ?? error);
}

async function findReturnsByInvoice(session, number) {
  const payload = await get(session, 'sales-return/list.do', {
    'filter.keywords.op': 'CONTAIN',
    'filter.keywords.val': number,
    fields: 'id,number,invoiceNumber,transDate,customer',
    'sp.page': 1,
    'sp.pageSize': 100
  });
  const rows = Array.isArray(payload?.d) ? payload.d : [];

  // `fields` tidak didukung semua database; yang lolos langsung dipakai.
  const direct = rows.filter((row) => norm(row.invoiceNumber) === norm(number));
  if (direct.length) return direct.map((row) => ({ doc: null, number: text(row.number), id: row.id }));

  const candidates = rows.slice(0, CANDIDATE_LIMIT);
  const details = await Promise.all(
    candidates.map(async (row) => {
      try {
        const doc = await get(session, 'sales-return/detail.do', { id: row.id });
        return doc?.d ?? null;
      } catch {
        return null;
      }
    })
  );

  return details
    .filter((doc) => doc && norm(doc.invoice?.number ?? doc.invoiceNumber) === norm(number))
    .map((doc) => ({ doc, number: text(doc.number), id: doc.id }));
}

export async function fetchInvoiceRaw(session, number) {
  if (!number) return null;
  try {
    const payload = await get(session, 'sales-invoice/detail.do', { number });
    return payload?.d ?? null;
  } catch {
    return null;
  }
}

export async function resolveSalesReturn(session, input) {
  const number = text(input);
  const attempts = [];

  const byNumber = await tryReturnByNumber(session, number);
  if (byNumber && !(byNumber instanceof ApiError) && !byNumber.error) {
    return {
      matchedBy: 'returnNumber',
      number,
      invoiceNumber: text(byNumber.invoice?.number ?? byNumber.invoiceNumber),
      returns: [{ doc: byNumber, number: text(byNumber.number), id: byNumber.id }],
      attempts
    };
  }
  if (byNumber?.error) attempts.push({ step: 'returnNumber', detail: byNumber.error });

  const matches = await findReturnsByInvoice(session, number);
  if (!matches.length) {
    throw new ApiError(
      'SALES_RETURN_NOT_FOUND',
      `Tidak ada retur penjualan untuk "${number}".`,
      attempts.length
        ? attempts.map((item) => `${item.step}: ${item.detail}`).join(' | ')
        : `Nomor "${number}" bukan nomor retur dan tidak ditemukan sebagai nomor faktur pada retur man pun.`
    );
  }

  return {
    matchedBy: 'invoiceNumber',
    number,
    invoiceNumber: number,
    returns: matches,
    attempts
  };
}

/* ---------- custom field teknisi ---------- */

function plainValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return text(value);
  for (const key of VALUE_KEYS) {
    if (value[key] !== undefined && value[key] !== null && typeof value[key] !== 'object') return text(value[key]);
  }
  if (Array.isArray(value.values)) return value.values.map(plainValue).filter(Boolean).join(', ');
  return '';
}

function fieldName(entry) {
  if (!entry || typeof entry !== 'object') return '';
  for (const key of FIELD_KEYS) if (text(entry[key])) return text(entry[key]);
  return '';
}

function collectPairs(node, pairs, inheritedName = '') {
  if (!node || typeof node !== 'object') return;

  if (Array.isArray(node)) {
    node.forEach((entry) => collectPairs(entry, pairs, inheritedName));
    return;
  }

  const name = fieldName(node) || inheritedName;
  const value = plainValue(node);
  if (value) pairs.push({ name, value });

  for (const [key, val] of Object.entries(node)) {
    if (FIELD_KEYS.includes(key) || VALUE_KEYS.includes(key)) continue;
    if (!/custom|teknisi|technician/i.test(key)) continue;
    if (val && typeof val === 'object') collectPairs(val, pairs, key);
    else pairs.push({ name: key, value: plainValue(val) });
  }
}

export function customFieldPairs(invoice) {
  if (!invoice || typeof invoice !== 'object') return [];
  const pairs = [];

  for (const [key, value] of Object.entries(invoice)) {
    if (!/custom|teknisi|technician/i.test(key)) continue;
    if (value && typeof value === 'object') collectPairs(value, pairs, key);
    else pairs.push({ name: key, value: plainValue(value) });
  }

  // Beberapa database mengirim custom field di dalam objek "customField" tapi
  // isinya peta { "Teknisi": "Budi" }, bukan array. collectPairs sudah menangani
  // bentuk itu lewat kunci yang cocok di dalam objek.
  return pairs.filter((pair) => pair.value);
}

// Accurate API tidak mengekspos label custom field, hanya kunci charField1..10.
// Di database MFlash, charField3 berisi nama teknisi (charField4 berisi kasir).
// Cabang lain bisa beda: ACCURATE_TECHNICIAN_FIELD_<SLUG> > ACCURATE_TECHNICIAN_FIELD
// > charField3. Parameter technicianField di UI/API selalu menang.
const DEFAULT_TECHNICIAN_FIELD = 'charField3';

export function technicianFieldFor(branch = '') {
  const perBranch = branch
    ? process.env[`ACCURATE_TECHNICIAN_FIELD_${envKey(String(branch))}`]
    : '';
  return String(perBranch || process.env.ACCURATE_TECHNICIAN_FIELD || DEFAULT_TECHNICIAN_FIELD).trim();
}

export function technicianCandidates(invoice) {
  if (!invoice || typeof invoice !== 'object') return [];
  return Object.entries(invoice)
    .filter(([key, value]) => /^(charField\d+|customField\d*)$/i.test(key))
    .filter(([, value]) => text(value) && text(value).toUpperCase() !== 'N/A')
    .map(([key, value]) => ({ name: key, value: text(value) }));
}

export function extractTechnician(invoice, hint = '') {
  const wanted = norm(hint);
  const preferred = norm(wanted || technicianFieldFor());
  const candidates = technicianCandidates(invoice);
  const pairs = customFieldPairs(invoice);

  let match = candidates.find((pair) => norm(pair.name) === preferred);
  if (!match && wanted) match = candidates.find((pair) => norm(pair.name).includes(preferred));
  if (!match && wanted) {
    match = pairs.find((pair) => norm(pair.name) === wanted || norm(pair.name).includes(wanted));
  }
  if (!match) match = pairs.find((pair) => /teknisi|technician/i.test(pair.name));
  if (!match && pairs.length === 1) match = pairs[0];

  let technician = match?.value ?? '';
  let field = match?.name ?? '';

  if (!technician) {
    for (const key of ['description', 'notes', 'remark', 'remark1', 'remark2']) {
      const found = /teknisi\s*[:=]\s*([^\n,;]+)/i.exec(text(invoice?.[key]));
      if (found) {
        technician = text(found[1]);
        field = key;
        break;
      }
    }
  }

  return { technician, field };
}

/* ---------- kategori barang ---------- */

// Detail retur hanya membawa itemCategoryId, bukan nama kategori. Peta ini
// diambil sekali per host dan dipakai ulang selama satu proses serverless.
const categoryMaps = new Map();
const CATEGORY_TTL_MS = 30 * 60 * 1000;

async function categoryMap(session) {
  const cached = categoryMaps.get(session.host);
  if (cached && Date.now() - cached.at < CATEGORY_TTL_MS) return cached.map;

  const map = new Map();
  try {
    const payload = await get(session, 'item-category/list.do', {
      fields: 'id,name',
      'sp.pageSize': 500
    });
    for (const row of Array.isArray(payload?.d) ? payload.d : []) {
      if (row.id !== null && row.id !== undefined && text(row.name)) map.set(String(row.id), text(row.name));
    }
  } catch {
    // Biarkan peta kosong: item tetap dinilai dari itemType / nama item.
  }

  categoryMaps.set(session.host, { map, at: Date.now() });
  return map;
}

// Nama kategori yang dipakai filter diambil dari master Barang & Jasa, bukan
// dari nama item. Detail retur hanya membawa itemCategoryId, jadi tiap item
// dilengkapi dari item/detail.do (dapat itemCategory.name dan itemType).
const itemMasters = new Map();
const ITEM_TTL_MS = CATEGORY_TTL_MS;

async function itemMaster(session, id) {
  if (!id) return null;
  let cache = itemMasters.get(session.host);
  if (!cache) {
    cache = new Map();
    itemMasters.set(session.host, cache);
  }

  const key = String(id);
  if (cache.has(key)) return cache.get(key);

  let entry = null;
  try {
    const payload = await get(session, 'item/detail.do', { id });
    const detail = payload?.d ?? {};
    entry = {
      name: text(detail.name),
      category: text(detail.itemCategory?.name ?? detail.itemCategoryName),
      itemType: text(detail.itemType)
    };
  } catch {
    // Item master gagal dibaca: kategori tetap dicoba dari peta kategori.
  }

  cache.set(key, entry);
  return entry;
}

export async function hydrateCategories(session, resolved) {
  const itemIds = new Set();
  for (const entry of resolved.returns ?? []) {
    for (const line of entry.doc?.detailItem ?? []) {
      const id = line.item?.id ?? line.itemId;
      if (id !== null && id !== undefined) itemIds.add(String(id));
    }
  }

  const masters = new Map();
  await Promise.all(
    [...itemIds].map(async (id) => {
      const master = await itemMaster(session, id);
      if (master) masters.set(id, master);
    })
  );

  return { ...resolved, itemMasters: masters, categoryNames: await categoryMap(session) };
}

/* ---------- item retur ---------- */

function firstText(source, paths) {
  for (const path of paths) {
    const value = path.split('.').reduce((acc, key) => acc?.[key], source);
    if (value === null || value === undefined || typeof value === 'object') continue;
    if (text(value)) return text(value);
  }
  return '';
}

function itemInfo(line, categoryNames, itemMasters) {
  const item = line?.item ?? line?.itemDetail ?? {};
  const total = Number(line.totalPrice ?? line.total ?? line.grossAmount ?? 0);
  const gross = Number(line.grossAmount ?? 0);
  const itemId = firstText(item, ['id']) || firstText(line, ['itemId']);
  const categoryId = firstText(item, ['itemCategoryId']) || firstText(line, ['itemCategoryId']);
  const master = itemMasters?.get(String(itemId));

  return {
    code: firstText(item, ['no', 'itemNo', 'code']) || text(line.itemNo),
    name: text(line.detailName) || firstText(item, ['name', 'detailName']) || master?.name || '',
    category:
      firstText(item, ['itemCategory.name', 'itemCategoryName', 'category.name', 'categoryName']) ||
      firstText(line, [
        'itemCategory.name',
        'itemCategoryName',
        'category.name',
        'categoryName'
      ]) ||
      master?.category ||
      categoryNames?.get(String(categoryId)) ||
      '',
    itemType: firstText(item, ['itemType', 'type']) || firstText(line, ['itemType']) || master?.itemType || '',
    quantity: Number(line.quantity ?? 0),
    price: Number(line.unitPrice ?? line.price ?? 0),
    discount: Number(line.itemCashDiscount ?? 0) || Math.max(0, gross - total),
    total
  };
}

// Satu-satunya penentu adalah Kategori Barang dari master Barang & Jasa
// (item/detail.do). itemType SERVICE tidak dipakai sebagai pengganti: item
// "PENGIRIMAN PESANAN" juga bertipe SERVICE tapi kategorinya bukan JASA.
export function isJasaItem(info) {
  const category = norm(info.category);
  return category.includes('jasa') || category.includes('service');
}

export function toSalesReturnResult({
  branch,
  input,
  resolved,
  invoice,
  technicianField = '',
  technicianSource = '',
  debug = false
}) {
  const matchedReturns = resolved.returns ?? [];
  const categoryNames = resolved.categoryNames;
  const itemMasters = resolved.itemMasters;
  const notes = [];
  const returns = matchedReturns.map((entry) => {
    const doc = entry.doc ?? {};
    const allItems = (Array.isArray(doc.detailItem) ? doc.detailItem : []).map((line) =>
      itemInfo(line, categoryNames, itemMasters)
    );
    const jasaItems = allItems.filter(isJasaItem);

    if (!allItems.length) {
      notes.push(`Retur ${entry.number || '-'} tidak memuat rincian item (misalnya retur uang muka).`);
    } else if (!jasaItems.length) {
      notes.push(`Retur ${entry.number || '-'} tidak memuat item kategori jasa.`);
    }

    return {
      number: text(entry.number || doc.number),
      invoiceNumber: text(doc.invoice?.number || doc.invoiceNumber || resolved.invoiceNumber),
      date: text(doc.transDateView ?? doc.transDate),
      customer: text(doc.customer?.name),
      total: Number(doc.totalAmount ?? doc.total ?? 0),
      items: jasaItems.map((item) => ({
        ...item,
        amount: item.total - item.discount
      }))
    };
  });

  if (returns.some((entry) => entry.items.some((item) => !item.category && !item.itemType))) {
    notes.push('Ada item tanpa kategori dari master Barang & Jasa; periksa kategori item di Accurate.');
  }

  const { technician, field } = extractTechnician(invoice, technicianField);
  if (!technician) notes.push('Nama teknisi tidak ditemukan pada custom field faktur.');

  const items = returns.flatMap((entry) =>
    entry.items.map((item) => ({
      returnNumber: entry.number,
      name: item.name,
      category: item.category,
      code: item.code,
      quantity: item.quantity,
      price: item.price,
      discount: item.discount,
      amount: item.amount
    }))
  );

  const result = {
    branch,
    input,
    matchedBy: resolved.matchedBy,
    invoice: {
      number: text(resolved.invoiceNumber || invoice?.number),
      customer: text(
        invoice?.customer?.name ||
          matchedReturns.find((entry) => text(entry.doc?.customer?.name))?.doc.customer.name
      ),
      date: text(invoice?.transDateView ?? invoice?.transDate),
      technician,
      technicianField: field
    },
    returns: returns.map(({ items: _items, ...rest }) => rest),
    items,
    total: items.reduce((sum, item) => sum + Number(item.amount || 0), 0),
    notes
  };

  if (debug) {
    result.debug = {
      attempts: resolved.attempts ?? [],
      returnPayloads: matchedReturns.map((entry) => entry.doc ?? null),
      invoicePayload: invoice ?? null,
      technicianSource,
      itemMasters: resolved.itemMasters ? Object.fromEntries(resolved.itemMasters) : {},
      technicianFields: technicianCandidates(invoice),
      technicianPairs: customFieldPairs(invoice)
    };
  }

  return result;
}

// detail.do belum tentu dipanggil untuk pencarian lewat nomor faktur (field
// `fields` pada list.do sering sudah cukup). Ambil detail yang belum ada di sini
// supaya rincian item tetap lengkap.
export async function hydrateReturns(session, resolved) {
  const needsDetail = (resolved.returns ?? []).filter((entry) => !entry.doc);
  if (!needsDetail.length) return resolved;

  const hydrated = await Promise.all(
    needsDetail.map(async (entry) => {
      try {
        const payload = await get(session, 'sales-return/detail.do', { id: entry.id });
        return { ...entry, doc: payload?.d ?? null };
      } catch (error) {
        return { ...entry, doc: { number: entry.number, _error: describe(error) } };
      }
    })
  );

  const byId = new Map(hydrated.map((entry) => [String(entry.id), entry]));
  return {
    ...resolved,
    returns: resolved.returns.map((entry) => byId.get(String(entry.id)) ?? entry)
  };
}
