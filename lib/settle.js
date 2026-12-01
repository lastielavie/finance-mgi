// Logika pelunasan faktur, dipakai api/invoices.js lewat field `action`.
// Satu nomor faktur = satu Penerimaan Penjualan. Semua dokumen memakai akun
// kas/bank yang sama dan dikirim lewat /api/sales-receipt/bulk-save.do.
// Dua tahap: preview untuk memeriksa hasil lookup, lalu confirm yang mengulang
// pengecekan piutang sebelum menulis ke Accurate.

import { getSession, accurateGet, accuratePost, ApiError } from './accurate.js';
import { fetchInvoiceDetail, waitForSlot, INVOICE_CONCURRENCY } from './invoice.js';
import { mapWithConcurrency } from './fanout.js';

const MAX_NUMBERS = 200;
const BULK_SIZE = 20;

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
async function resolveCustomerNo(session, invoice, cache) {
  const given = String(invoice.customerNo ?? '').trim();
  if (given && !/^\d+$/.test(given)) {
    return given;
  }
  if (given) {
    if (!cache.customerIds.has(given)) cache.customerIds.set(given, customerByDetail(session, given));
    const resolved = await cache.customerIds.get(given);
    if (resolved) return resolved;
  }

  const name = String(invoice.customer ?? '').trim();
  if (!name) return '';
  if (cache.customerNames.has(name)) return cache.customerNames.get(name);
  const pending = (async () => {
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
  })();
  cache.customerNames.set(name, pending);
  return pending;
}

async function lookupInvoices(session, numbers) {
  const rows = [];
  const errors = [];
  const cache = {
    customerIds: new Map(),
    customerNames: new Map()
  };

  // Parallel ringan: waitForSlot() di fetchInvoiceDetail tetap menjaga batas
  // 8 request/detik Accurate, tapi latency jaringan tidak dijalankan berurutan.
  const results = await mapWithConcurrency(numbers, INVOICE_CONCURRENCY, async (number) => {
    try {
      const detail = await fetchInvoiceDetail(session, number);
      const invoice = detail.invoice ?? {};
      const owing = Number(invoice.owing ?? 0);
      const customerNo = await resolveCustomerNo(session, invoice, cache);

      if (!customerNo) return { error: { number, reason: 'Nomor pelanggan tidak ditemukan pada faktur ini.' } };
      if (owing <= 0) {
        return { error: { number, reason: 'Faktur sudah lunas / tidak ada piutang.', customer: invoice.customer ?? '' } };
      }

      return {
        row: {
          number: invoice.number || number,
          customer: invoice.customer ?? '',
          customerNo,
          owing,
          date: invoice.date ?? ''
        }
      };
    } catch (error) {
      return { error: { number, reason: describeError(error) } };
    }
  });

  results.forEach((result) => {
    if (result?.row) rows.push(result.row);
    else if (result?.error) errors.push(result.error);
  });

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

  const startedAt = Date.now();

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

      // Hobby maxDuration = 60 detik. Kalau lookup sudah makan banyak waktu,
      // jangan memulai batch baru yang pasti terpotong fungsi.
      if (Date.now() - startedAt > 40_000) {
        postErrors.push({
          numbers: batch.map((row) => row.number),
          reason: 'Waktu fungsi hampir habis; batch ini dilewati. Coba lagi dalam beberapa batch kecil.'
        });
        continue;
      }

      try {
        // bulk-save banyak dokumen jauh lebih lama dari GET biasa. Default
        // accuratePost cuma 20 detik, jadi 52 faktur selalu terputus.
        const payload = await accuratePost(session, 'sales-receipt/bulk-save.do', { data }, { timeoutMs: 45_000 });
        posted.push({ count: batch.length, numbers: batch.map((row) => row.number), result: payload?.d ?? null });
      } catch (error) {
        const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        postErrors.push({
          numbers: batch.map((row) => row.number),
          reason: timedOut
            ? 'Accurate butuh waktu terlalu lama menyimpan batch ini. Cek dulu di Accurate sebelum mengulang — kemungkinan sebagian sudah tersimpan.'
            : describeError(error)
        });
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
