// Logika pelunasan faktur, dipakai api/invoices.js lewat field `action`.
// Satu nomor faktur = satu Penerimaan Penjualan. Semua dokumen memakai akun
// kas/bank yang sama dan dikirim lewat /api/sales-receipt/bulk-save.do.
// Dua tahap: preview untuk memeriksa hasil lookup, lalu confirm yang mengulang
// pengecekan piutang sebelum menulis ke Accurate.

import { getSession, accurateGet, accuratePost, ApiError } from './accurate.js';
import { fetchInvoiceDetail, waitForSlot } from './invoice.js';

const MAX_NUMBERS = 200;
const BULK_SIZE = 100;

function normalizeNumbers(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? '').split(/[\n,;]+/);
  const seen = new Set();
  const result = [];

  for (const item of list) {
    const number = String(item ?? '').replace(/^["']|["']$/g, '').trim();
    if (!number || seen.has(number.toUpperCase())) continue;
    seen.add(number.toUpperCase());
    result.push(number);
  }

  return result.slice(0, MAX_NUMBERS);
}

function describeError(error) {
  if (error instanceof ApiError) return error.detail || error.message;
  return String(error?.message ?? error);
}

async function customerByDetail(session, id) {
  if (!id) return '';
  try {
    await waitForSlot(session);
    const payload = await accurateGet(session, 'customer/detail.do', { id });
    const customer = payload?.d ?? {};
    return String(customer.no ?? customer.customerNo ?? '').trim();
  } catch {
    return '';
  }
}

// Sebagian database hanya mengembalikan customer.id (angka) di detail faktur,
// sedangkan sales-receipt membutuhkan customerNo ("C.xxxxx"). Tukarkan dulu lewat
// customer/detail.do. Kalau tetap kosong, cari berdasarkan nama yang eksak.
async function resolveCustomerNo(session, invoice) {
  const given = String(invoice.customerNo ?? '').trim();
  if (given && !/^\d+$/.test(given)) return given;
  if (given) {
    const resolved = await customerByDetail(session, given);
    if (resolved) return resolved;
  }

  const name = String(invoice.customer ?? '').trim();
  if (!name) return '';
  try {
    await waitForSlot(session);
    const payload = await accurateGet(session, 'customer/list.do', {
      fields: 'id,no,name',
      'filter.keywords.op': 'EQUAL',
      'filter.keywords.val': name,
      'sp.pageSize': 5
    });
    const rows = Array.isArray(payload?.d) ? payload.d : [];
    const exact = rows.filter((row) => String(row.name ?? '').toUpperCase() === name.toUpperCase());
    if (exact.length !== 1) return '';
    const no = String(exact[0].no ?? exact[0].customerNo ?? '').trim();
    return no || customerByDetail(session, exact[0].id);
  } catch {
    return '';
  }
}

async function lookupInvoices(session, numbers) {
  const rows = [];
  const errors = [];

  for (const number of numbers) {
    try {
      const detail = await fetchInvoiceDetail(session, number);
      const invoice = detail.invoice ?? {};
      const owing = Number(invoice.owing ?? 0);
      const customerNo = await resolveCustomerNo(session, invoice);

      if (!customerNo) {
        errors.push({ number, reason: 'Nomor pelanggan tidak ditemukan pada faktur ini.' });
        continue;
      }
      if (owing <= 0) {
        errors.push({ number, reason: 'Faktur sudah lunas / tidak ada piutang.', customer: invoice.customer ?? '' });
        continue;
      }

      rows.push({
        number: invoice.number || number,
        customer: invoice.customer ?? '',
        customerNo,
        owing,
        date: invoice.date ?? ''
      });
    } catch (error) {
      errors.push({ number, reason: describeError(error) });
    }
  }

  return { rows, errors };
}

export async function handleSettle(res, body) {
  const branch = String(body.branch ?? '').trim();
  const bankNo = String(body.bankNo ?? '').trim();
  const transDate = String(body.transDate ?? '').trim();
  const action = String(body.action ?? 'preview').toLowerCase();
  const numbers = normalizeNumbers(body.numbers);

  if (!branch || !bankNo || !transDate) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Parameter branch, bankNo, dan transDate wajib diisi.'
    });
    return;
  }
  if (!numbers.length) {
    res.status(400).json({ error: 'NUMBER_EMPTY', detail: 'Masukkan minimal satu nomor faktur.' });
    return;
  }
  if (action !== 'preview' && action !== 'confirm') {
    res.status(400).json({ error: 'ACTION_INVALID', detail: 'action harus preview atau confirm.' });
    return;
  }
  if (action === 'confirm' && body.confirm !== true) {
    res.status(400).json({ error: 'CONFIRM_REQUIRED', detail: 'Konfirmasi eksekusi belum dicentang.' });
    return;
  }

  try {
    const session = await getSession(branch);
    const { rows, errors } = await lookupInvoices(session, numbers);

    if (action === 'preview') {
      res.status(200).json({
        action,
        branch,
        bankNo,
        transDate,
        rows,
        errors,
        summary: {
          found: rows.length,
          failed: errors.length,
          totalOwing: rows.reduce((sum, row) => sum + row.owing, 0)
        }
      });
      return;
    }

    // confirm: data diambil ulang di atas, jadi piutang yang sudah berubah
    // tidak ikut dibayar dua kali.
    const description = String(body.description ?? '').trim();
    const paymentMethod = String(body.paymentMethod ?? '').trim();
    const batches = [];
    for (let index = 0; index < rows.length; index += BULK_SIZE) {
      batches.push(rows.slice(index, index + BULK_SIZE));
    }

    const posted = [];
    const postErrors = [];
    for (const batch of batches) {
      const data = batch.map((row) => {
        const entry = {
          bankNo,
          // chequeAmount = "Nilai Pembayaran" di form Accurate. Kalau 0, Accurate
          // menolak dengan "Nilai Pembayaran tidak mencukupi..." meskipun
          // detailInvoice sudah berisi nominal.
          chequeAmount: row.owing,
          customerNo: row.customerNo,
          transDate,
          detailInvoice: [{ invoiceNo: row.number, paymentAmount: row.owing }]
        };
        if (description) entry.description = description;
        if (paymentMethod) entry.paymentMethod = paymentMethod;
        return entry;
      });

      try {
        const payload = await accuratePost(session, 'sales-receipt/bulk-save.do', { data });
        posted.push({ count: batch.length, numbers: batch.map((row) => row.number), result: payload?.d ?? null });
      } catch (error) {
        postErrors.push({ numbers: batch.map((row) => row.number), reason: describeError(error) });
      }
    }

    res.status(200).json({
      action,
      branch,
      bankNo,
      transDate,
      posted,
      postErrors,
      skipped: errors,
      summary: {
        requested: numbers.length,
        created: posted.reduce((sum, batch) => sum + batch.count, 0),
        skipped: errors.length,
        failedBatches: postErrors.length
      }
    });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    res.status(status).json({
      error: error instanceof ApiError ? error.code : 'SETTLE_FAILED',
      detail: describeError(error)
    });
  }
}
