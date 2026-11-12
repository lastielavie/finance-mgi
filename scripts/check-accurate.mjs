// Uji koneksi satu cabang tanpa membuka dashboard.
//
// Pakai:
//   node --env-file=.env.local scripts/check-accurate.mjs <slug>
//   node --env-file=.env.local scripts/check-accurate.mjs <slug> sales-invoice/list.do
//
// Skrip ini tidak pernah mencetak API token, Signature Secret, App Key, atau
// nilai rahasia lain. Yang tampil hanya status, host, dan nama kolom balasan.

import { getSession, listBranches, accurateGet } from '../lib/accurate.js';

const slug = process.argv[2];
const endpoint = process.argv[3];

if (!slug) {
  console.error('Pakai: node --env-file=.env.local scripts/check-accurate.mjs <slug> [endpoint]');
  console.error('Contoh: node --env-file=.env.local scripts/check-accurate.mjs trial sales-invoice/list.do');
  process.exit(1);
}

const branch = listBranches().find((item) => item.id === slug);
if (!branch) {
  console.error(`Cabang "${slug}" tidak ada di ACCURATE_BRANCHES.`);
  const known = listBranches().map((item) => item.id);
  console.error(known.length ? `Slug yang terbaca: ${known.join(', ')}` : 'ACCURATE_BRANCHES kosong atau env belum dimuat.');
  process.exit(1);
}

console.log(`Cabang: ${branch.name} (${branch.id})`);

if (!branch.configured) {
  const key = slug.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  console.error('Status: kredensial belum lengkap.');
  console.error(`Isi ACCURATE_BRANCH_${key}_API_TOKEN dan ACCURATE_SIGNATURE_SECRET di .env.local.`);
  console.error(`Opsional: ACCURATE_APP_KEY dan ACCURATE_BRANCH_${key}_DB_ID untuk memastikan token cocok dengan database.`);
  process.exit(1);
}

let session;
try {
  session = await getSession(slug);
  console.log('API token: ok');
  console.log(`Host database: ${session.host}`);
  if (session.database.id !== null) {
    console.log(`Database: ${session.database.id}${session.database.alias ? ` ${session.database.alias}` : ''}`);
  }
  if (session.application) console.log(`Aplikasi: ${session.application}`);
  if (session.tokenType) console.log(`Jenis token: ${session.tokenType}`);
} catch (error) {
  console.error(`Gagal: ${error.code ?? error.name ?? 'ERROR'} ${error.message}`);
  if (error.detail) console.error(`Detail: ${error.detail}`);
  process.exit(1);
}

if (!endpoint) {
  console.log('Endpoint data tidak diuji. Tambahkan path sebagai argumen ketiga kalau ingin mencoba satu endpoint.');
  process.exit(0);
}

try {
  const payload = await accurateGet(session, endpoint);
  console.log(`Endpoint ${endpoint}: ok`);
  console.log(`Kunci balasan: ${Object.keys(payload).join(', ') || 'tidak ada'}`);

  const rows = payload.d;
  if (Array.isArray(rows)) {
    console.log(`Jumlah baris: ${rows.length}`);
    const first = rows[0];
    if (first && typeof first === 'object') {
      console.log(`Kunci baris pertama: ${Object.keys(first).join(', ')}`);
    }
  }

  if (payload.sp) console.log(`Paging: ${JSON.stringify(payload.sp)}`);
} catch (error) {
  console.error(`Gagal: ${error.code ?? error.name ?? 'ERROR'} ${error.message}`);
  if (error.detail) console.error(`Detail: ${error.detail}`);
  process.exit(1);
}
