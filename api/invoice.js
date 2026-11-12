import { getSession, accurateGet, ApiError } from '../lib/accurate.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan GET.' });
    return;
  }

  const branch = String(req.query.branch ?? '').trim();
  const number = String(req.query.number ?? '').trim();

  if (!branch || !number) {
    res.status(400).json({
      error: 'PARAMETER_MISSING',
      detail: 'Parameter branch dan number wajib diisi.'
    });
    return;
  }

  try {
    const session = await getSession(branch);
    const payload = await accurateGet(session, 'sales-invoice/detail.do', { number });
    const invoice = payload.d ?? {};

    if (!invoice.number) {
      res.status(404).json({
        error: 'INVOICE_NOT_FOUND',
        detail: `Faktur ${number} tidak ditemukan di database cabang ini.`
      });
      return;
    }

    const items = (Array.isArray(invoice.detailItem) ? invoice.detailItem : []).map((item) => ({
      code: item.item?.no ?? '',
      name: item.detailName ?? item.item?.name ?? '',
      quantity: Number(item.quantity ?? 0),
      unit: item.availableItemUnitName ?? item.itemUnit?.name ?? '',
      price: Number(item.unitPrice ?? 0),
      total: Number(item.totalPrice ?? 0)
    }));

    res.status(200).json({
      invoice: {
        number: invoice.number,
        customer: invoice.customer?.name ?? '',
        date: invoice.transDateView ?? invoice.transDate ?? '',
        total: Number(invoice.totalAmount ?? 0)
      },
      items
    });
  } catch (error) {
    const status = error instanceof ApiError && error.code === 'BRANCH_NOT_CONFIGURED' ? 503 : 502;
    res.status(status).json({
      error: error instanceof ApiError ? error.code : 'ACCURATE_UNKNOWN',
      detail: error instanceof ApiError ? error.detail ?? error.message : String(error?.message ?? error)
    });
  }
}
