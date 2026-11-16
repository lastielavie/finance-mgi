// Sinkron ringan saat aplikasi dibuka.
//
// Menyegarkan header faktur beberapa hari terakhir dan rincian barang yang
// masih tertunda, untuk semua cabang yang dikonfigurasi. Supaya tidak menabrak
// batas Accurate dan durasi fungsi, setiap cabang dikunci 5 menit di
// sync_state (job 'autosync'): pembukaan berikutnya dalam rentang itu hanya
// membaca cache.

import { listBranches } from '../lib/accurate.js';
import { hasDatabase, query } from '../lib/db.js';
import { mapWithConcurrency } from '../lib/fanout.js';
import { syncInvoiceItems, syncInvoiceRange, todayIso } from '../lib/sync.js';
import { requireSession } from '../lib/auth.js';

const LOCK_MINUTES = 5;
const TAIL_DAYS = 7;
const HEADER_BUDGET_MS = 22_000;
const TOTAL_BUDGET_MS = 42_000;
const HEADER_CONCURRENCY = 4;
const CLAIM_CONCURRENCY = 8;
// Batas Accurate dihitung per token/cabang, jadi fase item boleh berjalan untuk
// semua cabang sekaligus supaya setiap cabang sempat menarik faktur terbarunya.
const ITEM_CONCURRENCY = 20;
const ITEM_LIMIT = 15;

const shiftDays = (iso, days) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

function selectBranches(value) {
  const all = listBranches();
  const raw = String(value ?? '').trim();
  if (!raw || raw === '*') return all;

  const ids = new Set(raw.split(',').map((id) => id.trim()).filter(Boolean));
  return all.filter((branch) => ids.has(branch.id));
}

// Klaim atomik per cabang. Baris sync_state dipakai sebagai kunci sekaligus
// penanda "sudah disegarkan beberapa menit lalu", jadi dua tab atau dua
// instance fungsi tidak menarik data yang sama bersamaan.
async function claim(branch) {
  const rows = await query(
    `insert into sync_state (branch, job, last_run_at, last_status, last_error)
     values ($1, 'autosync', now(), 'running', null)
     on conflict (branch, job) do update set
       last_run_at = now(),
       last_status = 'running',
       last_error = null
       where sync_state.last_run_at is null
          or sync_state.last_run_at < now() - make_interval(mins => $2)
     returning 1`,
    [branch, LOCK_MINUTES]
  );

  return rows.length > 0;
}

async function finish(branch, status, error = null) {
  try {
    await query(
      `update sync_state
          set last_status = $2, last_error = $3
        where branch = $1 and job = 'autosync'`,
      [branch, status, error ? String(error).slice(0, 1000) : null]
    );
  } catch (failure) {
    // Status hanya catatan; kegagalan menulisnya tidak boleh membatalkan sync.
    console.warn('autosync-status-failed', branch, failure?.message ?? failure);
  }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!(await requireSession(req, res))) return;

  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan POST atau GET.' });
    return;
  }

  if (!hasDatabase()) {
    res.status(503).json({ error: 'DATABASE_NOT_CONFIGURED', detail: 'DATABASE_URL belum diisi.' });
    return;
  }

  const started = Date.now();
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const branches = selectBranches(body.branches ?? req.query?.branches).filter((branch) => branch.configured);

  if (!branches.length) {
    res.status(200).json({ from: null, to: null, ran: 0, skipped: 0, results: [], items: [] });
    return;
  }

  const today = todayIso();
  const to = today;
  const from = shiftDays(today, -TAIL_DAYS);

  const claimed = [];
  await mapWithConcurrency(branches, CLAIM_CONCURRENCY, async (branch) => {
    try {
      if (await claim(branch.id)) claimed.push(branch.id);
    } catch (error) {
      // Gagal mengunci tidak boleh memblokir pembukaan aplikasi.
      console.warn('autosync-claim-failed', branch.id, error?.message ?? error);
    }
  });

  const results = [];
  const items = [];
  const headerErrors = new Map();

  if (claimed.length) {
    const headerDeadline = started + HEADER_BUDGET_MS;

    await mapWithConcurrency(claimed, HEADER_CONCURRENCY, async (branch) => {
      if (Date.now() >= headerDeadline) {
        results.push({ branch, skipped: 'budget' });
        return;
      }

      try {
        const result = await syncInvoiceRange({ branch, from, to, job: 'invoices' });
        results.push({ branch, seen: result.seen, written: result.written });
      } catch (error) {
        results.push({ branch, error: String(error?.message ?? error) });
        headerErrors.set(branch, error?.detail ?? error?.message ?? error);
      }
    });

    const itemDeadline = started + TOTAL_BUDGET_MS;

    await mapWithConcurrency(claimed, ITEM_CONCURRENCY, async (branch) => {
      if (Date.now() >= itemDeadline) {
        await finish(branch, 'partial');
        return;
      }

      try {
        // Tanpa batas tanggal: antrean rincian yang tertunda ikut dikikis,
        // termasuk faktur Oktober yang belum sempat ditarik. Faktur yang baru
        // diubah Accurate didahulukan supaya hasil edit cepat tampil.
        const result = await syncInvoiceItems({
          branch,
          limit: ITEM_LIMIT,
          deadline: itemDeadline,
          newestFirst: true
        });
        items.push({ branch, processed: result.processed, remaining: result.remaining });
        await finish(
          branch,
          headerErrors.has(branch) ? 'error' : result.remaining > 0 ? 'partial' : 'ok',
          headerErrors.get(branch) ?? null
        );
      } catch (error) {
        items.push({ branch, error: String(error?.message ?? error) });
        await finish(branch, 'error', headerErrors.get(branch) ?? error?.detail ?? error?.message ?? error);
      }
    });
  }

  res.status(200).json({
    from,
    to,
    ran: results.filter((result) => !result.error && !result.skipped).length,
    changed: results.reduce((sum, result) => sum + Number(result.written ?? 0), 0) +
      items.reduce((sum, item) => sum + Number(item.processed ?? 0), 0),
    skipped: branches.length - claimed.length,
    results,
    items
  });
}
