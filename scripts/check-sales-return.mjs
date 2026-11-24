// Uji penarikan retur penjualan dari terminal tanpa membuka dashboard.
//
// Pakai:
//   node --env-file=.env.local scripts/check-sales-return.mjs <slug> <nomor>
//   node --env-file=.env.local scripts/check-sales-return.mjs cimanggis MF-FP.0120
//   node --env-file=.env.local scripts/check-sales-return.mjs cimanggis SRT.2026.11.00002 charField4
//
// Nomor boleh nomor retur maupun nomor faktur. Argumen ketiga dipakai bila
// teknisi tidak tersimpan di charField3 (lihat ACCURATE_TECHNICIAN_FIELD).

import { getSession, listBranches, ApiError } from '../lib/accurate.js';
import {
  resolveSalesReturn,
  hydrateReturns,
  hydrateCategories,
  fetchInvoiceRaw,
  toSalesReturnResult
} from '../lib/sales-return.js';
import { resolveTechnicianField } from '../lib/technician-field.js';

const [slug, input, technicianField = ''] = process.argv.slice(2);

if (!slug || !input) {
  console.error('Pakai: node --env-file=.env.local scripts/check-sales-return.mjs <slug> <nomor> [technicianField]');
  const known = listBranches().map((branch) => branch.id);
  console.error(known.length ? `Cabang terbaca: ${known.join(', ')}` : 'ACCURATE_BRANCHES kosong atau env belum dimuat.');
  process.exit(1);
}

const branch = listBranches().find((item) => item.id === slug);
if (!branch) {
  console.error(`Cabang "${slug}" tidak ada di ACCURATE_BRANCHES.`);
  process.exit(1);
}
if (!branch.configured) {
  console.error(`Kredensial cabang "${slug}" belum lengkap.`);
  process.exit(1);
}

try {
  const session = await getSession(slug);
  let resolved = await resolveSalesReturn(session, input);
  resolved = await hydrateReturns(session, resolved);
  resolved = await hydrateCategories(session, resolved);

  const embedded = (resolved.returns ?? []).find((entry) => entry.doc?.invoice)?.doc.invoice ?? null;
  const invoice = embedded ?? (await fetchInvoiceRaw(session, resolved.invoiceNumber || input));
  const technician = await resolveTechnicianField(slug, invoice, technicianField);

  const result = toSalesReturnResult({
    branch: slug,
    input,
    resolved,
    invoice,
    technicianField: technician.field,
    technicianSource: technician.source,
    debug: true
  });

  console.log(`Cabang: ${branch.name} (${slug})`);
  console.log(`Pencarian: ${result.input} -> ${result.matchedBy === 'returnNumber' ? 'nomor retur' : 'nomor faktur'}`);
  console.log(`Faktur: ${result.invoice.number || '-'} | Pelanggan: ${result.invoice.customer || '-'} | ${result.invoice.date || '-'}`);
  console.log(`Teknisi: ${result.invoice.technician || '-'} (dari ${result.invoice.technicianField || '-'}, sumber: ${technician.source})`);
  console.log(`Retur: ${result.returns.map((entry) => entry.number).join(', ') || '-'}`);
  console.log('Item jasa:');
  for (const item of result.items) {
    console.log(`  - ${item.name} [${item.category || '-'}] qty ${item.quantity} = ${item.amount}`);
  }
  console.log(`Total: ${result.total}`);
  if (result.notes.length) console.log(`Catatan: ${result.notes.join(' | ')}`);
  console.log(`Field teknisi tersedia: ${result.debug.technicianFields.map((f) => `${f.name}=${f.value}`).join(' | ') || '-'}`);
} catch (error) {
  console.error(`Gagal: ${error instanceof ApiError ? error.code : error.name} ${error.message}`);
  if (error.detail) console.error(`Detail: ${error.detail}`);
  process.exit(1);
}
