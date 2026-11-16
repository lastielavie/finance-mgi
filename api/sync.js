// Endpoint sinkronisasi cache Postgres.
//
// Dilindungi SYNC_SECRET karena menulis ke database, bukan endpoint publik
// seperti /api/report. Satu permintaan hanya mengerjakan satu potong tanggal
// (chunkDays) supaya tetap di bawah batas durasi fungsi; pemanggil mengulang
// memakai nextFrom.

import { timingSafeEqual } from 'node:crypto';
import { listBranches } from '../lib/accurate.js';
import { mapWithConcurrency } from '../lib/fanout.js';
import {
  claimSyncSlot,
  getBackfillCursor,
  syncInvoiceRange,
  syncInvoiceItems,
  syncOutstanding,
  todayIso
} from '../lib/sync.js';
import { hasDatabase } from '../lib/db.js';

const BRANCH_CONCURRENCY = 2;
const ITEM_CONCURRENCY = 20;
const MAX_CHUNK_DAYS = 14;
const DEFAULT_BACKFILL_FROM = process.env.SYNC_BACKFILL_FROM ?? '2026-10-01';

// Cron malam (00:00 WIB) menyambung dirinya sendiri selama antrean rincian
// belum habis. Satu invocation tetap di bawah maxDuration; rantai berhenti saat
// selesai, saat tidak ada kemajuan, atau saat batas hop tercapai.
const TAIL_DAYS = 7;
const NIGHTLY_HEADER_MINUTES = 30;
// Penyegaran header dibatasi supaya fase item selalu kebagian waktu; sisanya
// dikejar hop berikutnya atau autosync saat aplikasi dibuka.
const HEADER_BUDGET_MS = 18_000;
const CHAIN_MAX_HOPS = Math.max(1, Number(process.env.SYNC_CHAIN_MAX_HOPS) || 25);
const CHAIN_TIMEOUT_MS = 3_000;

function describeError(error) {
  return {
    code: error?.code ?? 'SYNC_FAILED',
    message: error?.message ?? 'Sinkronisasi gagal.',
    detail: error?.detail ?? String(error)
  };
}

// Satu invocation hanya boleh hidup di bawah maxDuration, jadi sisa pekerjaan
// diteruskan ke invocation berikutnya. Permintaan anak dikirim lebih dulu, lalu
// kita berhenti menunggu setelah beberapa detik — invocation anak tetap berjalan
// sendiri sampai selesai.
async function scheduleNextHop(req, { hop, from, to, budgetMs }) {
  const proto = String(req.headers['x-forwarded-proto'] ?? 'https').split(',')[0].trim() || 'https';
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  if (!host) return false;

  const headers = {};
  if (req.headers.authorization) {
    headers.authorization = req.headers.authorization;
  } else {
    const secret = process.env.SYNC_SECRET ?? process.env.CRON_SECRET;
    if (!secret) return false;
    headers['x-sync-secret'] = secret;
  }

  const params = new URLSearchParams({
    mode: 'auto',
    from,
    to,
    budgetMs: String(budgetMs),
    hop: String(hop)
  });

  try {
    await fetch(`${proto}://${host}/api/sync?${params}`, {
      headers,
      signal: AbortSignal.timeout(CHAIN_TIMEOUT_MS)
    });
    return true;
  } catch (error) {
    // Timeout justru keadaan normal: invocation anak bekerja ~45 detik, jadi
    // koneksi ditutup lebih dulu sementara pekerjaannya tetap jalan.
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return true;

    console.warn('chain-hop-failed', hop, error?.message ?? error);
    return false;
  }
}

function isAuthorized(req) {
  const secrets = [process.env.SYNC_SECRET, process.env.CRON_SECRET].filter(Boolean);
  if (!secrets.length) return { ok: false, status: 503, error: 'SYNC_SECRET_NOT_SET' };

  const header = req.headers?.['x-sync-secret'] ?? req.headers?.authorization ?? '';
  const provided = Buffer.from(String(header).replace(/^Bearer\s+/i, ''));

  const matches = secrets.some((secret) => {
    const expected = Buffer.from(secret);
    return provided.length === expected.length && timingSafeEqual(provided, expected);
  });

  if (!matches) return { ok: false, status: 401, error: 'SYNC_UNAUTHORIZED' };
  return { ok: true };
}

function parseIsoDate(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));

  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return text;
}

function addDays(iso, days) {
  const time = Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

function selectBranches(value) {
  const all = listBranches();
  const requested = String(value ?? '').trim();

  if (!requested || requested === '*') return all;

  const ids = new Set(requested.split(',').map((id) => id.trim()).filter(Boolean));
  return all.filter((branch) => ids.has(branch.id));
}

async function runInvoices(branches, from, to, chunkDays) {
  const chunkEnd = addDays(from, chunkDays - 1) < to ? addDays(from, chunkDays - 1) : to;

  const results = await mapWithConcurrency(branches, BRANCH_CONCURRENCY, async (branch) => {
    if (!branch.configured) {
      return { branch: branch.id, error: { code: 'BRANCH_NOT_CONFIGURED', message: 'Kredensial cabang belum lengkap.' } };
    }

    try {
      return await syncInvoiceRange({ branch: branch.id, from, to: chunkEnd });
    } catch (error) {
      return { branch: branch.id, error: describeError(error) };
    }
  });

  return {
    mode: 'invoices',
    from,
    to: chunkEnd,
    nextFrom: chunkEnd < to ? addDays(chunkEnd, 1) : null,
    results
  };
}

async function runOutstanding(branches) {
  const results = await mapWithConcurrency(branches, BRANCH_CONCURRENCY, async (branch) => {
    if (!branch.configured) {
      return { branch: branch.id, error: { code: 'BRANCH_NOT_CONFIGURED', message: 'Kredensial cabang belum lengkap.' } };
    }

    try {
      return await syncOutstanding({ branch: branch.id });
    } catch (error) {
      return { branch: branch.id, error: describeError(error) };
    }
  });

  return { mode: 'outstanding', results };
}

async function runItems(branches, limit) {
  const results = await mapWithConcurrency(branches, BRANCH_CONCURRENCY, async (branch) => {
    if (!branch.configured) {
      return { branch: branch.id, error: { code: 'BRANCH_NOT_CONFIGURED', message: 'Kredensial cabang belum lengkap.' } };
    }

    try {
      return await syncInvoiceItems({ branch: branch.id, limit });
    } catch (error) {
      return { branch: branch.id, error: describeError(error) };
    }
  });

  return { mode: 'items', results };
}

// Mode auto: segarkan header beberapa hari terakhir, lanjutkan backfill dari
// cursor tersimpan sampai `to`, lalu kikis antrean item. Satu invocation tidak
// pernah mengulang potongan yang sudah selesai; sisanya diteruskan ke invocation
// berikutnya lewat rantai cron.
async function runAuto(branches, from, to, budgetMs, { refreshHeaders = false } = {}) {
  const started = Date.now();
  const left = () => budgetMs - (Date.now() - started);
  const headerStopAt = started + HEADER_BUDGET_MS;
  const state = new Map();
  const events = [];
  let chunks = 0;

  for (const branch of branches) {
    state.set(branch.id, {
      branch: branch.id,
      configured: branch.configured,
      cursor: from,
      invoicesDone: false,
      itemsRemaining: null,
      itemsPulled: 0
    });
  }

  for (const branch of branches) {
    const entry = state.get(branch.id);

    if (!branch.configured) {
      entry.error = { code: 'BRANCH_NOT_CONFIGURED', message: 'Kredensial cabang belum lengkap.' };
      entry.invoicesDone = true;
      entry.itemsRemaining = 0;
      continue;
    }

    if (left() <= 0) break;

    // Faktur yang diedit perlu dideteksi dari lastUpdate sebelum rinciannya
    // ditarik, jadi header 7 hari terakhir disegarkan lebih dulu. Klaim waktu
    // mencegah hop berikutnya mengulang tarikan yang sama.
    if (refreshHeaders && Date.now() < headerStopAt) {
      try {
        if (await claimSyncSlot(branch.id, 'nightly', NIGHTLY_HEADER_MINUTES)) {
          const tailFrom = addDays(to, -(TAIL_DAYS - 1));
          const start = tailFrom > from ? tailFrom : from;
          if (start <= to) {
            events.push(await syncInvoiceRange({ branch: branch.id, from: start, to, job: 'nightly' }));
            chunks += 1;
          }
        }
      } catch (error) {
        entry.error = describeError(error);
      }
    }

    if (left() <= 0) break;

    const saved = await getBackfillCursor(branch.id);
    let cursor = saved ? addDays(saved, 1) : from;
    if (cursor < from) cursor = from;

    while (cursor <= to && left() > 0) {
      const chunkEnd = addDays(cursor, MAX_CHUNK_DAYS - 1) < to ? addDays(cursor, MAX_CHUNK_DAYS - 1) : to;

      try {
        events.push(await syncInvoiceRange({ branch: branch.id, from: cursor, to: chunkEnd, job: 'backfill' }));
        chunks += 1;
        cursor = addDays(chunkEnd, 1);
        entry.cursor = cursor > to ? to : cursor;
      } catch (error) {
        entry.error = describeError(error);
        break;
      }
    }

    entry.invoicesDone = cursor > to;
    entry.cursor = cursor > to ? to : cursor;
  }

  let stagnant = 0;
  const deadline = started + budgetMs;
  const queue = branches.filter((branch) => branch.configured);

  while (left() > 0 && stagnant < 2) {
    let progressed = false;

    // Tiap cabang punya token dan host sendiri, jadi beberapa cabang boleh
    // menarik item bersamaan tanpa menabrak batas 8 request/detik per token.
    await mapWithConcurrency(queue, ITEM_CONCURRENCY, async (branch) => {
      if (left() <= 0) return;

      try {
        // Faktur yang baru diubah didahulukan supaya hasil edit cepat masuk
        // rekap, bukan tertahan di belakang antrean lama.
        const result = await syncInvoiceItems({ branch: branch.id, limit: 100, deadline, newestFirst: true });
        const entry = state.get(branch.id);
        entry.itemsRemaining = result.remaining;
        entry.itemsPulled += result.processed;
        if (result.processed > 0) progressed = true;
      } catch (error) {
        state.get(branch.id).error = describeError(error);
      }
    });

    if (!progressed) stagnant += 1;
  }

  const configured = [...state.values()].filter((entry) => entry.configured);
  const done = configured.every((entry) => entry.invoicesDone && entry.itemsRemaining === 0);
  const pulled = configured.reduce((sum, entry) => sum + entry.itemsPulled, 0);

  return { mode: 'auto', from, to, budgetMs, done, pulled, chunks, branches: [...state.values()], events };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');

  if (!hasDatabase()) {
    res.status(503).json({
      error: 'DATABASE_NOT_CONFIGURED',
      detail: 'Isi DATABASE_URL dengan connection string Neon/Vercel Postgres.'
    });
    return;
  }

  const auth = isAuthorized(req);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error, detail: 'Kirim header x-sync-secret yang cocok dengan SYNC_SECRET.' });
    return;
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    res.status(405).json({ error: 'METHOD_NOT_ALLOWED', detail: 'Gunakan POST, atau GET untuk cron mode auto.' });
    return;
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const isCron = req.method === 'GET';
  const mode = isCron ? 'auto' : String(body.mode ?? 'invoices').trim();
  const branchParam = body.branch ?? req.query?.branch;
  const branches = selectBranches(branchParam);

  if (!branches.length) {
    res.status(400).json({ error: 'BRANCH_NOT_FOUND', detail: 'Tidak ada cabang yang cocok dengan parameter branch.' });
    return;
  }

  try {
    if (mode === 'auto') {
      const from = parseIsoDate(body.from ?? req.query?.from ?? DEFAULT_BACKFILL_FROM);
      const to = parseIsoDate(body.to ?? req.query?.to ?? todayIso());
      const rawBudget = Number(body.budgetMs ?? req.query?.budgetMs ?? process.env.SYNC_BUDGET_MS);
      const budgetMs = Math.max(5_000, Math.min(Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : 45_000, 54_000));
      const hop = Math.max(0, Math.min(Number(req.query?.hop) || 0, 1_000));

      if (!from || !to) {
        res.status(400).json({ error: 'DATE_INVALID', detail: 'from dan to harus tanggal YYYY-MM-DD.' });
        return;
      }
      if (from > to) {
        res.status(400).json({ error: 'DATE_ORDER', detail: 'Tanggal awal tidak boleh melewati tanggal akhir.' });
        return;
      }

      // Cron malam menyegarkan header 7 hari terakhir dulu, lalu menarik item.
      // Hanya di hop pertama: hop lanjutan fokus mengikis antrean rincian.
      const result = await runAuto(branches, from, to, budgetMs, { refreshHeaders: isCron && hop === 0 });

      // Lanjut hanya kalau masih ada sisa dan putaran ini benar-benar bergerak.
      // Hop pertama selalu boleh menyambung supaya bagian item tetap kebagian
      // jatah waktu walau header menghabiskan budget.
      const progress = result.pulled + result.chunks;
      const canChain = isCron && hop < CHAIN_MAX_HOPS && (hop === 0 || progress > 0);

      if (!result.done && canChain) {
        const nextHop = hop + 1;
        const scheduled = await scheduleNextHop(req, { hop: nextHop, from, to, budgetMs });
        result.nextHop = scheduled ? nextHop : null;
      } else if (!result.done) {
        result.stopped = hop >= CHAIN_MAX_HOPS ? 'hop-limit' : 'no-progress';
      }

      res.status(200).json(result);
      return;
    }

    if (mode === 'invoices') {
      const from = parseIsoDate(body.from);
      const to = body.to ? parseIsoDate(body.to) : parseIsoDate(todayIso());

      if (!from || !to) {
        res.status(400).json({ error: 'DATE_INVALID', detail: 'from dan to harus tanggal YYYY-MM-DD.' });
        return;
      }
      if (from > to) {
        res.status(400).json({ error: 'DATE_ORDER', detail: 'Tanggal awal tidak boleh melewati tanggal akhir.' });
        return;
      }

      const chunkDays = Math.max(1, Math.min(Number(body.chunkDays) || 7, MAX_CHUNK_DAYS));
      res.status(200).json(await runInvoices(branches, from, to, chunkDays));
      return;
    }

    if (mode === 'outstanding') {
      res.status(200).json(await runOutstanding(branches));
      return;
    }

    if (mode === 'items') {
      res.status(200).json(await runItems(branches, body.limit));
      return;
    }

    res.status(400).json({
      error: 'MODE_UNKNOWN',
      detail: `Mode "${mode}" tidak dikenal. Pakai invoices, outstanding, atau items.`
    });
  } catch (error) {
    res.status(500).json({ error: 'SYNC_FAILED', detail: describeError(error) });
  }
}
