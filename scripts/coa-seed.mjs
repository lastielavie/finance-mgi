// Isi tabel coa_roles dari pemetaan lama (lib/coa-map.js), sekali saja.
//
// Tujuannya: angka laporan Daily kas & bank tidak bergerak saat rilis. Setelah
// baris ini ada, api/daily.js membaca coa_roles; lib/coa-map.js tinggal jaring
// pengaman sampai semua cabang dikonfirmasi di halaman Jurnal.
//
// Pemakaian:
//   node --env-file=.env.local scripts/coa-seed.mjs --schema
//   node --env-file=.env.local scripts/coa-seed.mjs --dry
//   node --env-file=.env.local scripts/coa-seed.mjs --branch=cimanggis --verify
//   node --env-file=.env.local scripts/coa-seed.mjs --force
//
// --force menimpa peran yang sudah dikonfirmasi manual. Jangan dipakai setelah
// halaman Jurnal dipakai, kecuali memang ingin kembali ke nilai lama.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COA_MAP } from '../lib/coa-map.js';
import { listBranches } from '../lib/accurate.js';
import { db, hasDatabase } from '../lib/db.js';
import { fetchCoaFromAccurate, readRoles, writeRoles } from '../lib/coa.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const ROLE_MAP = {
  kas: 'KAS',
  qris: 'QRIS',
  edc: 'EDC',
  bsi: 'BSI_OPS',
  ov: 'OV',
  ar: 'AR'
};

const arg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  const match = process.argv.find((item) => item.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
};

const hasFlag = (name) => process.argv.includes(`--${name}`);

const log = (event) => console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));

const normalize = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

async function applySchema() {
  const text = await readFile(join(root, 'db', 'schema.sql'), 'utf8');
  // Komentar dibuang dulu, baru dipecah per ';'. Kalau dipecah dulu, tanda ';'
  // di dalam komentar memotong statement jadi dua dan sisanya bukan SQL valid.
  const statements = text
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);

  for (const statement of statements) await db().query(statement);
  log({ event: 'schema-applied', statements: statements.length });
}

async function verifyBranch(branch, expected) {
  const accounts = await fetchCoaFromAccurate(branch.id);
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  const problems = [];
  for (const [role, entry] of Object.entries(expected)) {
    const account = byCode.get(entry.code);
    if (!account) {
      problems.push(`${role}: ${entry.code} tidak ada lagi di COA`);
    } else if (normalize(account.name) !== normalize(entry.name)) {
      problems.push(`${role}: ${entry.code} bernama "${account.name}" (dulu "${entry.name}")`);
    }
  }
  return problems;
}

async function main() {
  if (!hasDatabase()) {
    console.error('DATABASE_URL belum diisi. Tanpa database, pemetaan peran tidak bisa disimpan.');
    process.exit(1);
  }

  if (hasFlag('schema')) await applySchema();

  const only = arg('branch');
  const dry = hasFlag('dry');
  const force = hasFlag('force');
  const verify = hasFlag('verify');
  const known = new Map(listBranches().map((branch) => [branch.id, branch]));

  const targets = Object.entries(COA_MAP)
    .filter(([slug]) => !only || slug === only)
    .filter(([slug]) => known.has(slug));

  const unknown = Object.keys(COA_MAP).filter((slug) => !known.has(slug) && (!only || slug === only));
  for (const slug of unknown) log({ event: 'skip', branch: slug, reason: 'tidak ada di ACCURATE_BRANCHES' });

  if (!targets.length) {
    console.error(only ? `Cabang "${only}" tidak ada di lib/coa-map.js.` : 'Tidak ada cabang untuk di-seed.');
    process.exit(1);
  }

  let written = 0;
  let skipped = 0;

  for (const [slug, mapping] of targets) {
    const existing = await readRoles(slug);
    const payload = {};
    const kept = [];
    const renamed = [];

    // Nama diambil dari COA live, bukan dari coa-map.js yang bisa basi. Kalau
    // nama lama disimpan apa adanya, halaman Jurnal menandainya "renamed" dan
    // minta konfirmasi padahal akunnya sama.
    let byCode = new Map();
    try {
      const accounts = await fetchCoaFromAccurate(slug);
      byCode = new Map(accounts.map((account) => [account.code, account]));
    } catch (error) {
      log({ event: 'coa-gagal', branch: slug, detail: error.message });
    }

    for (const [key, role] of Object.entries(ROLE_MAP)) {
      const entry = mapping[key];
      if (!entry?.code) continue;
      if (existing[role]?.source === 'manual' && !force) {
        kept.push(role);
        continue;
      }
      const live = byCode.get(entry.code);
      payload[role] = { code: entry.code, name: live?.name ?? entry.name };
      if (live && normalize(live.name) !== normalize(entry.name)) {
        renamed.push({ role, code: entry.code, from: entry.name, to: live.name });
      }
    }

    if (renamed.length) log({ event: 'name-dari-coa', branch: slug, roles: renamed });

    if (kept.length) {
      skipped += kept.length;
      log({ event: 'keep-manual', branch: slug, roles: kept });
    }

    const count = Object.keys(payload).length;
    if (!count) {
      log({ event: 'skip', branch: slug, reason: 'semua peran sudah dikonfirmasi manual' });
      continue;
    }

    if (dry) {
      log({ event: 'dry-run', branch: slug, roles: payload });
      written += count;
      continue;
    }

    await writeRoles(slug, payload, 'seed');
    written += count;
    log({ event: 'seeded', branch: slug, roles: Object.keys(payload) });

    if (verify) {
      const branch = known.get(slug);
      try {
        const problems = await verifyBranch(branch, payload);
        log({
          event: 'verify',
          branch: slug,
          status: problems.length ? 'beda' : 'cocok',
          problems
        });
      } catch (error) {
        log({ event: 'verify', branch: slug, status: 'gagal', detail: error.message });
      }
    }
  }

  log({ event: 'done', branches: targets.length, rolesWritten: written, rolesKept: skipped, dry });
}

main().catch((error) => {
  console.error(error.stack ?? error.message);
  process.exit(1);
});
