// Daftar pemasok dan ubah nama pemasok di Accurate.id, dipakai api/invoices.js
// lewat field `action` (`vendor-list` dan `vendor-rename`).
// Memakai endpoint vendor/list.do dan vendor/save.do per cabang.

import { getSession, accurateGet, accuratePost, ApiError } from './accurate.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 50;
const MAX_NAME_LENGTH = 255;

function describeError(error) {
  if (error instanceof ApiError) return error.detail || error.message;
  return String(error?.message ?? error);
}

function errorStatus(error) {
  if (error instanceof ApiError) {
    if (error.code === 'BRANCH_NOT_CONFIGURED') return 503;
    if (error.code === 'ACCURATE_API_REJECTED') return 400;
  }
  return 502;
}

function normalizeVendor(row) {
  return {
    id: Number(row?.id ?? 0),
    no: String(row?.vendorNo ?? row?.no ?? '').trim(),
    name: String(row?.name ?? '').trim(),
    category: String(row?.category?.name ?? row?.categoryName ?? '').trim(),
    email: String(row?.email ?? '').trim(),
    phone: String(row?.mobilePhone || row?.workPhone || '').trim(),
    suspended: Boolean(row?.suspended)
  };
}

async function fetchAllVendors(session, keywords = '') {
  const params = {
    fields: 'id,no,vendorNo,name,category,email,workPhone,mobilePhone,suspended',
    'sp.pageSize': PAGE_SIZE,
    'sp.page': 1
  };
  if (keywords) params['filter.keywords'] = keywords;

  const first = await accurateGet(session, 'vendor/list.do', params);
  const rows = Array.isArray(first?.d) ? [...first.d] : [];
  const pageCount = Math.min(Number(first?.sp?.pageCount ?? 1), MAX_PAGES);

  for (let page = 2; page <= pageCount; page += 1) {
    const payload = await accurateGet(session, 'vendor/list.do', {
      ...params,
      'sp.page': page
    });
    if (Array.isArray(payload?.d)) rows.push(...payload.d);
  }

  return rows
    .map(normalizeVendor)
    .filter((vendor) => Number.isInteger(vendor.id) && vendor.id > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));
}

async function buildVendorSaveBody(session, id, name) {
  const body = { id, name };

  try {
    const detailPayload = await accurateGet(session, 'vendor/detail.do', { id });
    const detail = detailPayload?.d ?? {};
    const vendorNo = String(detail.vendorNo ?? detail.no ?? '').trim();
    if (vendorNo) body.vendorNo = vendorNo;

    for (let i = 1; i <= 10; i += 1) {
      const key = `charField${i}`;
      const value = detail[key];
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        body[key] = String(value);
      }
    }
  } catch {
    // Jika detail gagal ditarik, tetap lanjut dengan id + name.
  }

  return body;
}

function extractRequiredCharFields(message) {
  const indices = new Set();
  const regex = /Atribut Karakter\s+(\d+)/gi;
  let match;
  while ((match = regex.exec(String(message ?? ''))) !== null) {
    const num = Number(match[1]);
    if (num >= 1 && num <= 10) indices.add(num);
  }
  return [...indices];
}

export async function handleVendors(res, body) {
  const action = String(body?.action ?? '').toLowerCase();
  const branch = String(body?.branch ?? '').trim();

  if (!branch) {
    res.status(400).json({ error: 'BRANCH_REQUIRED', detail: 'Pilih cabang terlebih dahulu.' });
    return;
  }

  try {
    const session = await getSession(branch);

    if (action === 'vendor-list') {
      const keywords = String(body?.keywords ?? '').trim();
      const vendors = await fetchAllVendors(session, keywords);
      res.status(200).json({ action, branch, vendors, total: vendors.length });
      return;
    }

    if (action === 'vendor-rename') {
      const id = Number(body?.id);
      const name = String(body?.name ?? '').trim();

      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'VENDOR_ID_INVALID', detail: 'ID pemasok tidak valid.' });
        return;
      }
      if (!name) {
        res.status(400).json({ error: 'VENDOR_NAME_REQUIRED', detail: 'Nama pemasok baru wajib diisi.' });
        return;
      }
      if (name.length > MAX_NAME_LENGTH) {
        res.status(400).json({
          error: 'VENDOR_NAME_TOO_LONG',
          detail: `Nama pemasok maksimal ${MAX_NAME_LENGTH} karakter.`
        });
        return;
      }

      const saveBody = await buildVendorSaveBody(session, id, name);
      let payload;
      try {
        payload = await accuratePost(session, 'vendor/save.do', saveBody, { timeoutMs: 25_000 });
      } catch (error) {
        const missingFields =
          error instanceof ApiError && error.code === 'ACCURATE_API_REJECTED'
            ? extractRequiredCharFields(error.detail || error.message)
            : [];
        const unfilled = missingFields.filter((num) => !String(saveBody[`charField${num}`] ?? '').trim());
        if (!unfilled.length) throw error;

        for (const num of unfilled) saveBody[`charField${num}`] = '-';
        payload = await accuratePost(session, 'vendor/save.do', saveBody, { timeoutMs: 25_000 });
      }
      const savedName = String(payload?.d?.r?.name ?? payload?.d?.name ?? name).trim() || name;

      res.status(200).json({
        action,
        branch,
        id,
        name: savedName,
        result: payload?.d ?? null
      });
      return;
    }

    if (action === 'vendor-create') {
      const rawNames = Array.isArray(body?.names)
        ? body.names
        : body?.name !== undefined
          ? [body.name]
          : [];
      const names = [...new Set(rawNames.map((item) => String(item ?? '').trim()).filter(Boolean))];

      if (!names.length) {
        res.status(400).json({ error: 'VENDOR_NAME_REQUIRED', detail: 'Minimal satu nama pemasok wajib diisi.' });
        return;
      }
      if (names.length > 50) {
        res.status(400).json({ error: 'VENDOR_BATCH_TOO_LARGE', detail: 'Maksimal 50 pemasok per permintaan.' });
        return;
      }

      const tooLong = names.find((name) => name.length > MAX_NAME_LENGTH);
      if (tooLong) {
        res.status(400).json({
          error: 'VENDOR_NAME_TOO_LONG',
          detail: `Nama pemasok maksimal ${MAX_NAME_LENGTH} karakter.`
        });
        return;
      }

      const existing = await fetchAllVendors(session);
      const activeNames = new Set(existing.filter((v) => !v.suspended).map((v) => v.name));
      const knownRequiredCharFields = new Set();

      const created = [];
      const skipped = [];
      const errors = [];

      for (const name of names) {
        if (activeNames.has(name)) {
          skipped.push({ name, reason: 'Sudah ada dan aktif di cabang ini.' });
          continue;
        }

        const saveBody = { name };
        for (const num of knownRequiredCharFields) saveBody[`charField${num}`] = '-';

        try {
          let payload;
          try {
            payload = await accuratePost(session, 'vendor/save.do', saveBody, { timeoutMs: 25_000 });
          } catch (error) {
            const missingFields =
              error instanceof ApiError && error.code === 'ACCURATE_API_REJECTED'
                ? extractRequiredCharFields(error.detail || error.message)
                : [];
            const unfilled = missingFields.filter((num) => !String(saveBody[`charField${num}`] ?? '').trim());
            if (!unfilled.length) throw error;

            for (const num of unfilled) {
              knownRequiredCharFields.add(num);
              saveBody[`charField${num}`] = '-';
            }
            payload = await accuratePost(session, 'vendor/save.do', saveBody, { timeoutMs: 25_000 });
          }

          const saved = payload?.d?.r ?? payload?.d ?? {};
          activeNames.add(name);
          created.push({
            name: String(saved.name ?? name).trim() || name,
            id: Number(saved.id ?? 0) || null,
            no: String(saved.vendorNo ?? saved.no ?? '').trim()
          });
        } catch (error) {
          errors.push({ name, reason: describeError(error) });
        }
      }

      res.status(200).json({
        action,
        branch,
        created,
        skipped,
        errors
      });
      return;
    }

    res.status(400).json({ error: 'ACTION_UNKNOWN', detail: `Aksi "${action}" tidak dikenal.` });
  } catch (error) {
    res.status(errorStatus(error)).json({
      error: error instanceof ApiError ? error.code : 'VENDOR_FAILED',
      detail: describeError(error)
    });
  }
}
