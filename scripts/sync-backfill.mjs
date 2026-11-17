// Backfill dan sinkronisasi cache dari terminal.
//
// Contoh:
//   node --env-file=.env.local scripts/sync-backfill.mjs --schema
//   node --env-file=.env.local scripts/sync-backfill.mjs --from=2026-10-01 --to=2026-11-13
//   node --env-file=.env.local scripts/sync-backfill.mjs --mode=outstanding --no-items
//
// Skrip ini memanggil lib/sync.js langsung, jadi tidak terkena batas durasi
// fungsi serverless. Tetap idempotent: menjalankan ulang hanya menulis baris
// yang berubah.

import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { listBranches } from '../lib/accurate.js';
import { db, hasDatabase } from '../lib/db.js';
import { syncInvoiceRange, syncInvoiceItems, syncOutstanding, todayIso } from '../lib/sync.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, fallback = '') {
  const prefix = `--${name}=`;
  const match = process.argv.find((item) => item.startsWith(prefix));
  return match ? match.slice(prefix.length) : fallback;
}

const hasFlag = (name) => process.argv.includes(`--${name}`);

function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function log(event) {
  console.log(JSON.stringify({ at: new Date().toISOString(), ...event }));
}

async function applySchema() {
  const text = await readFile(join(root, 'db', 'schema.sql'), 'utf8');
  // Komentar dibuang dulu, baru dipecah per ';'. Kalau dipecah dulu, tanda ';'
  // di dalam komentar memotong statement jadi dua dan sisanya bukan SQL valid.
  const statements = text
    .replace(/--[^\n]*/g, '')
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);

  for (const statement of statements) {
    await db().query(statement);
  }

  log({ event: 'schema-applied', statements: statements.length });
}

function parseIso(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

async function backfillBranch(branch, from, to, chunkDays) {
  let cursor = from;

  while (cursor <= to) {
    const chunkEnd = addDays(cursor, chunkDays - 1) < to ? addDays(cursor, chunkDays - 1) : to;
    const result = await syncInvoiceRange({ branch: branch.id, from: cursor, to: chunkEnd });
    log({ event: 'invoices', ...result });
    cursor = addDays(chunkEnd, 1);
  }
}

async function backfillItems(branch) {
  let stagnant = 0;

  while (true) {
    const result = await syncInvoiceItems({ branch: branch.id, limit: 25 });
    log({ event: 'items', ...result });

    if (result.remaining === 0) return;

    if (result.processed === 0) {
      stagnant += 1;
      if (stagnant >= 3) {
        log({ event: 'items-stopped', branch: branch.id, remaining: result.remaining });
        return;
      }
    } else {
      stagnant = 0;
    }
  }
}

async function main() {
  if (!hasDatabase()) {
    console.error('DATABASE_URL belum diisi. Tambahkan connection string Neon/Vercel Postgres.');
    process.exit(1);
  }

  if (hasFlag('schema') || hasFlag('schema-only')) await applySchema();
  if (hasFlag('schema-only')) {
    log({ event: 'schema-only' });
    return;
  }

  const mode = arg('mode', 'all');
  const from = parseIso(arg('from', '2026-10-01'));
  const to = parseIso(arg('to', todayIso()));
  const chunkDays = Math.max(1, Math.min(Number(arg('chunk-days', '7')) || 7, 31));
  const withItems = !hasFlag('no-items');
  const requested = arg('branch');

  if (!from || !to) {
    console.error('--from dan --to harus tanggal YYYY-MM-DD.');
    process.exit(1);
  }

  if (from > to) {
    console.error('--from tidak boleh melewati --to.');
    process.exit(1);
  }

  const all = listBranches();
  const ids = requested
    ? new Set(
        requested
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
      )
    : null;
  const branches = ids ? all.filter((branch) => ids.has(branch.id)) : all;

  if (!branches.length) {
    console.error(`Tidak ada cabang yang cocok dengan "${requested}".`);
    process.exit(1);
  }

  log({ event: 'start', mode, from, to, chunkDays, branches: branches.map((branch) => branch.id), withItems });

  let failed = 0;

  for (const branch of branches) {
    if (!branch.configured) {
      log({ event: 'branch-skipped', branch: branch.id, reason: 'kredensial belum lengkap' });
      failed += 1;
      continue;
    }

    try {
      if (mode === 'all' || mode === 'invoices') {
        await backfillBranch(branch, from, to, chunkDays);
      }

      // Mode outstanding tidak ikut default: laporan Faktur penjualan belum
      // lunas tetap menarik langsung dari Accurate. Jalankan eksplisit kalau
      // nanti piutang ingin di-cache juga.
      if (mode === 'outstanding') {
        log({ event: 'outstanding', ...(await syncOutstanding({ branch: branch.id })) });
      }

      if (withItems && (mode === 'all' || mode === 'items')) {
        await backfillItems(branch);
      }
    } catch (error) {
      failed += 1;
      log({
        event: 'branch-failed',
        branch: branch.id,
        code: error?.code ?? null,
        message: error?.message ?? String(error),
        detail: error?.detail ?? null
      });
    }
  }

  log({ event: 'done', failed });
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
