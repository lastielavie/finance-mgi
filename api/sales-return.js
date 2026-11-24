// Tarik retur penjualan dari Accurate untuk satu cabang.
//
// GET /api/sales-return?branch=<slug>&number=<nomor>
//   opsional: technicianField=<nama custom field>, debug=1
//
// Nomor boleh nomor retur maupun nomor faktur asli; pencarian keduanya
// dilakukan di lib/sales-return.js.

import { getSession, ApiError } from '../lib/accurate.js';
import { requireSession } from '../lib/auth.js';
import {
  resolveSalesReturn,
  hydrateReturns,
  hydrateCategories,
  fetchInvoiceRaw,
  toSalesReturnResult
} from '../lib/sales-return.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const branch = String(req.query.branch ?? '').trim();
  const number = String(req.query.number ?? '').trim();
  const technicianField = String(req.query.technicianField ?? '').trim();
  const debug = String(req.query.debug ?? '').toLowerCase() === '1';

  if (!branch || !number) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Parameter branch dan number wajib diisi.'
    });
    return;
  }

  try {
    const session = await getSession(branch);
    let resolved = await resolveSalesReturn(session, number);
    resolved = await hydrateReturns(session, resolved);
    resolved = await hydrateCategories(session, resolved);

    // detail.do sudah menyisipkan faktur asli di `invoice`. Pakai itu dulu
    // supaya teknisi tetap terbaca walau pemanggilan faktur terpisah gagal.
    const invoiceNumber = resolved.invoiceNumber || number;
    const embedded = (resolved.returns ?? []).find((entry) => entry.doc?.invoice)?.doc.invoice ?? null;
    const invoice = embedded ?? (await fetchInvoiceRaw(session, invoiceNumber));

    res.status(200).json(
      toSalesReturnResult({ branch, input: number, resolved, invoice, technicianField, debug })
    );
  } catch (error) {
    if (error instanceof ApiError && error.code === 'SALES_RETURN_NOT_FOUND') {
      res.status(404).json({ error: error.code, detail: error.message, note: error.detail });
      return;
    }

    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    res.status(status).json({
      error: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
      detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
    });
  }
}
