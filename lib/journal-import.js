// Impor Jurnal Umum ke Accurate langsung dari Jurnal BSI.
// Dipanggil api/invoices.js lewat action "journal-preview" / "journal-confirm"
// supaya tidak menambah Serverless Function (batas Hobby = 12).

import { getSession, accuratePost, ApiError } from './accurate.js';

const BULK_SIZE = 20;

function describeError(error) {
  if (error instanceof ApiError) return error.detail || error.message;
  return String(error?.message ?? error);
}

function toAccurateDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? '').trim());
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value ?? '').trim();
}

function buildDocuments(rawDocuments) {
  const documents = [];
  const errors = [];

  for (const item of Array.isArray(rawDocuments) ? rawDocuments : []) {
    const date = String(item?.date ?? '').trim();
    const rows = Array.isArray(item?.rows) ? item.rows : [];
    if (!date) continue;

    // Setiap HEADER menandai satu transaksi. Jadi satu tanggal bisa menghasilkan
    // beberapa jurnal terpisah, bukan satu jurnal dengan banyak baris campuran.
    const groups = [];
    let current = null;
    for (const row of rows) {
      if (Array.isArray(row) && row[0] === 'HEADER') {
        current = { memo: String(row[4] ?? '').trim(), detail: [] };
        groups.push(current);
        continue;
      }
      if (Array.isArray(row) && row[0] === 'ACCOUNT') {
        if (!current) {
          current = { memo: '', detail: [] };
          groups.push(current);
        }
        current.detail.push({
          accountNo: String(row[1] ?? '').trim(),
          amountType: String(row[3] ?? '').toUpperCase() === 'CREDIT' ? 'CREDIT' : 'DEBIT',
          amount: Number(row[4]) || 0,
          memo: String(row[10] ?? '').trim()
        });
      }
    }

    const transDate = toAccurateDate(date);
    groups.forEach((group) => {
      const detail = group.detail.filter((line) => line.accountNo && line.amount > 0);
      if (!detail.length) return;

      const debit = detail.filter((line) => line.amountType === 'DEBIT').reduce((sum, line) => sum + line.amount, 0);
      const credit = detail.filter((line) => line.amountType === 'CREDIT').reduce((sum, line) => sum + line.amount, 0);
      if (Math.abs(debit - credit) > 1) {
        errors.push({ date, reason: `${group.memo || 'Jurnal'}: debit ${debit} tidak seimbang dengan kredit ${credit}.` });
        return;
      }

      documents.push({
        date,
        transDate,
        description: group.memo || `Jurnal BSI ${transDate}`,
        detail,
        debit,
        credit
      });
    });
  }

  return { documents, errors };
}

export async function handleJournalImport(res, body) {
  const branch = String(body.branch ?? '').trim();
  const action = String(body.action ?? 'journal-preview').toLowerCase();
  const startedAt = Date.now();

  if (!branch) {
    res.status(400).json({ error: 'BRANCH_REQUIRED', detail: 'Cabang wajib diisi.' });
    return;
  }
  if (action !== 'journal-preview' && action !== 'journal-confirm') {
    res.status(400).json({ error: 'ACTION_INVALID', detail: 'action harus journal-preview atau journal-confirm.' });
    return;
  }
  if (action === 'journal-confirm' && body.confirm !== true) {
    res.status(400).json({ error: 'CONFIRM_REQUIRED', detail: 'Konfirmasi belum dicentang.' });
    return;
  }

  const { documents, errors } = buildDocuments(body.documents);
  if (!documents.length) {
    res.status(400).json({ error: 'JOURNAL_EMPTY', detail: 'Tidak ada jurnal yang siap diimpor.', errors });
    return;
  }

  const checked = documents.map((document) => ({ ...document, existing: false }));

  if (action === 'journal-preview') {
    res.status(200).json({
      action,
      branch,
      documents: checked,
      errors,
      summary: {
        transactions: checked.length,
        lines: checked.reduce((sum, document) => sum + document.detail.length, 0),
        totalDebit: checked.reduce((sum, document) => sum + document.debit, 0),
        duplicate: 0
      }
    });
    return;
  }

  try {
    const session = await getSession(branch);

    const ready = checked;
    const skipped = errors;

    const posted = [];
    const postErrors = [];
    for (let index = 0; index < ready.length; index += BULK_SIZE) {
      const batch = ready.slice(index, index + BULK_SIZE);

      if (Date.now() - startedAt > 40_000) {
        postErrors.push({
          dates: batch.map((document) => document.date),
          reason: 'Waktu fungsi hampir habis; batch ini dilewati. Jalankan kembali untuk batch berikutnya.'
        });
        continue;
      }

      const data = batch.map((document) => ({
        transDate: document.transDate,
        description: document.description,
        detailJournalVoucher: document.detail
      }));

      try {
        const payload = await accuratePost(session, 'journal-voucher/bulk-save.do', { data }, { timeoutMs: 45_000 });
        posted.push({ dates: batch.map((document) => document.date), result: payload?.d ?? null });
      } catch (error) {
        const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
        postErrors.push({
          dates: batch.map((document) => document.date),
          reason: timedOut
            ? 'Accurate butuh waktu terlalu lama. Cek dulu Jurnal Umum di Accurate sebelum mengulang.'
            : describeError(error)
        });
      }
    }

    res.status(200).json({
      action,
      branch,
      posted,
      postErrors,
      skipped,
      summary: {
        requested: documents.length,
        created: posted.reduce((sum, batch) => sum + batch.dates.length, 0),
        skipped: skipped.length,
        failedBatches: postErrors.length
      }
    });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    res.status(status).json({
      error: error instanceof ApiError ? error.code : 'JOURNAL_IMPORT_FAILED',
      detail: describeError(error)
    });
  }
}
