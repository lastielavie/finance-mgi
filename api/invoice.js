import { getSession, ApiError } from '../lib/accurate.js';
import { fetchInvoiceDetail } from '../lib/invoice.js';
import { fetchPurchaseInvoiceDetail } from '../lib/purchase.js';
import { requireSession } from '../lib/auth.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const branch = String(req.query.branch ?? '').trim();
  const number = String(req.query.number ?? '').trim();
  const type = String(req.query.type ?? '').trim().toLowerCase();
  const id = String(req.query.id ?? '').trim();

  if (!branch || !number) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Parameter branch dan number wajib diisi.'
    });
    return;
  }

  if (type === 'purchase' && id && !/^\d{1,20}$/.test(id)) {
    res.status(400).json({
      error: 'PURCHASE_INVOICE_ID_INVALID',
      detail: 'ID faktur pembelian harus berupa angka.'
    });
    return;
  }

  try {
    const session = await getSession(branch);
    const result = type === 'purchase'
      ? await fetchPurchaseInvoiceDetail(session, number, id)
      : await fetchInvoiceDetail(session, number);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof ApiError &&
      (error.code === 'INVOICE_NOT_FOUND' || error.code === 'PURCHASE_INVOICE_NOT_FOUND')) {
      res.status(404).json({ error: error.code, detail: error.message });
      return;
    }

    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    res.status(status).json({
      error: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
      detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
    });
  }
}
