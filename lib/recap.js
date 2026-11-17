// Rekap penjualan per barang dari cache invoice_items.
//
// Satu query untuk semua cabang: faktur dipilih dari rentang tanggal, lalu
// baris barang dicocokkan dengan kata kunci (nama atau kode). Cabang yang
// rentangnya belum tercakup cache ditandai `covered: false` dan tidak dihitung,
// supaya angka setengah jadi tidak tampil seolah lengkap.

import { hasDatabase, query } from './db.js';
import { cacheCoverage, cacheWatermarks, refreshCoverage, CACHE_MIN_DATE } from './cache.js';
import { syncInvoiceItems, ensureInvoiceSchema, ITEM_PENDING_SQL, ITEM_STUCK_SQL } from './sync.js';
import { mapWithConcurrency } from './fanout.js';

const MAX_KEYWORDS = 5;
const MAX_KEYWORD_LENGTH = 40;

// Beberapa kata kunci dipisah titik koma atau baris baru; hasilnya digabung
// (union), bukan harus cocok semua.
export function parseKeywords(raw) {
  const seen = new Set();
  const words = [];

  for (const part of String(raw ?? '').split(/[;\n]+/)) {
    const word = part.trim().slice(0, MAX_KEYWORD_LENGTH);
    if (!word) continue;

    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);

    if (words.length >= MAX_KEYWORDS) break;
  }

  return words;
}

const SUMMARY_SQL = `select i.branch,
         lower(btrim(coalesce(it.name, ''))) as name_key,
         (array_agg(it.name order by length(it.name) desc))[1] as name,
         (array_agg(it.code order by it.code nulls last))[1] as code,
         coalesce(it.unit, '') as unit,
         sum(it.quantity)::numeric as quantity,
         sum(it.total)::numeric as total,
         count(distinct i.number)::int as invoices,
         array_agg(distinct i.number)::text[] as numbers
    from invoices i
    join invoice_items it
      on it.branch = i.branch and it.accurate_id = i.accurate_id
   where i.branch = any($1::text[])
     and i.trans_date between $2::date and $3::date
     and exists (
           select 1
             from unnest($4::text[]) as kw(word)
            where strpos(lower(coalesce(it.name, '')), kw.word) > 0
               or strpos(lower(coalesce(it.code, '')), kw.word) > 0
         )
   group by i.branch, lower(btrim(coalesce(it.name, ''))), coalesce(it.unit, '')
   order by sum(it.total) desc, lower(btrim(coalesce(it.name, ''))), i.branch`;

const PENDING_SQL = `select branch, count(*)::int as count
    from invoices
   where branch = any($1::text[])
     and trans_date between $2::date and $3::date
     and ${ITEM_PENDING_SQL}
   group by branch`;

// Faktur yang sudah dicoba beberapa kali tapi tetap gagal. Dikeluarkan dari
// hitungan "belum tersinkron" supaya tag sementara tidak menyala selamanya,
// tetapi disebut di panel beserta nomornya agar bisa diperiksa manual.
const STUCK_SQL = `select branch, number, items_error
    from invoices
   where branch = any($1::text[])
     and trans_date between $2::date and $3::date
     and ${ITEM_STUCK_SQL}
   order by branch, number
   limit 200`;

// Nilai dan qty barang yang cocok per faktur, dipakai daftar faktur supaya
// kolom Barang, Qty, Harga satuan, dan Total harga berisi barangnya saja, bukan
// total faktur penuh.
const MATCH_SQL = `select i.branch,
         i.number,
         sum(it.quantity)::numeric as quantity,
         sum(it.total)::numeric as total,
         string_agg(distinct it.name, ' + ') as names
    from invoices i
    join invoice_items it
      on it.branch = i.branch and it.accurate_id = i.accurate_id
   where i.branch = any($1::text[])
     and i.trans_date between $2::date and $3::date
     and exists (
           select 1
             from unnest($4::text[]) as kw(word)
            where strpos(lower(coalesce(it.name, '')), kw.word) > 0
               or strpos(lower(coalesce(it.code, '')), kw.word) > 0
         )
   group by i.branch, i.number`;

// Rincian per hari, hanya dipakai saat rentang lebih dari satu tanggal.
const DAILY_SQL = `select i.branch,
         i.trans_date::text as date,
         lower(btrim(coalesce(it.name, ''))) as name_key,
         (array_agg(it.name order by length(it.name) desc))[1] as name,
         coalesce(it.code, '') as code,
         coalesce(it.unit, '') as unit,
         sum(it.quantity)::numeric as quantity,
         sum(it.total)::numeric as total
    from invoices i
    join invoice_items it
      on it.branch = i.branch and it.accurate_id = i.accurate_id
   where i.branch = any($1::text[])
     and i.trans_date between $2::date and $3::date
     and exists (
           select 1
             from unnest($4::text[]) as kw(word)
            where strpos(lower(coalesce(it.name, '')), kw.word) > 0
               or strpos(lower(coalesce(it.code, '')), kw.word) > 0
         )
   group by i.branch, i.trans_date, lower(btrim(coalesce(it.name, ''))), coalesce(it.code, ''), coalesce(it.unit, '')
   order by name_key, i.trans_date, code
   limit 4001`;

// Batas baris rincian harian. Kalau kata kunci terlalu luas sampai melewati
// batas ini, rincian harian dilewati supaya respons tetap ringan.
const DAILY_LIMIT = 4000;

// Gabungkan rincian per cabang menjadi bentuk yang dipakai panel: satu entri
// per nama barang, berisi total tiap hari beserta rincian kodenya.
function groupByDay(rows) {
  const byName = new Map();

  for (const row of rows) {
    const byDate = byName.get(row.name_key) ?? new Map();
    const day = byDate.get(row.date) ?? { date: row.date, quantity: 0, total: 0, codes: new Map() };
    const codeKey = `${row.code}|${row.unit}`;
    const entry = day.codes.get(codeKey) ?? { code: row.code, unit: row.unit, quantity: 0, total: 0 };

    entry.quantity += Number(row.quantity ?? 0);
    entry.total += Number(row.total ?? 0);
    day.quantity += Number(row.quantity ?? 0);
    day.total += Number(row.total ?? 0);
    day.codes.set(codeKey, entry);
    byDate.set(row.date, day);
    byName.set(row.name_key, byDate);
  }

  const days = {};
  for (const [key, byDate] of byName) {
    days[key] = [...byDate.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((day) => {
        const codes = [...day.codes.values()].sort(
          (a, b) => b.total - a.total || a.code.localeCompare(b.code) || a.unit.localeCompare(b.unit)
        );

        return {
          date: day.date,
          quantity: day.quantity,
          total: day.total,
          units: [...new Set(codes.map((code) => code.unit).filter(Boolean))].sort(),
          codes
        };
      });
  }

  return days;
}

// Neon mengembalikan text[] sebagai array; bentuk string ditangani sebagai
// jaring pengaman kalau driver berubah.
function toStringArray(value) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
    return value
      .slice(1, -1)
      .split(',')
      .map((part) => part.replace(/^"|"$/g, ''))
      .filter(Boolean);
  }
  return [];
}

async function readPending(branchIds, from, to) {
  const pending = new Map();
  const rows = await query(PENDING_SQL, [branchIds, from, to]);
  for (const row of rows) pending.set(row.branch, Number(row.count ?? 0));
  return pending;
}

async function readStuck(branchIds, from, to) {
  const stuck = new Map();
  const rows = await query(STUCK_SQL, [branchIds, from, to]);

  for (const row of rows) {
    const list = stuck.get(row.branch) ?? [];
    list.push({ number: row.number, error: row.items_error ?? '' });
    stuck.set(row.branch, list);
  }

  return stuck;
}

const SYNC_PER_BRANCH = 120;
const SYNC_BUDGET = 700;
const SYNC_CONCURRENCY = 12;
const COVERAGE_BUDGET_MS = 8_000;
const ITEMS_DEADLINE_MS = 45_000; // dihitung dari awal permintaan

// Tarik rincian barang yang belum ada, hanya untuk cabang dan rentang yang
// sedang dibuka. Dibatasi waktu dan jumlah supaya rekap tetap di bawah batas
// fungsi serverless; sisanya dilaporkan sebagai peringatan agar pengguna bisa
// mengulang dan melanjutkan penarikan.
async function fillMissingItems(branchList, pending, from, to, deadline) {
  const targets = branchList
    .filter((branch) => branch.configured !== false && (pending.get(branch.id) ?? 0) > 0)
    .sort((a, b) => (pending.get(a.id) ?? 0) - (pending.get(b.id) ?? 0));
  if (!targets.length) return null;

  // Antrean kecil diselesaikan lebih dulu; sisa jatah diberikan ke antrean
  // berikutnya sampai batas total habis.
  let left = SYNC_BUDGET;
  const limits = new Map();
  for (const branch of targets) {
    const need = Math.min(pending.get(branch.id) ?? 0, SYNC_PER_BRANCH);
    const take = Math.min(need, left);
    if (take > 0) limits.set(branch.id, take);
    left -= take;
  }

  const results = await mapWithConcurrency(targets, SYNC_CONCURRENCY, async (branch) => {
    if (!limits.has(branch.id)) return { branch: branch.id, processed: 0, failed: 0, skipped: true };

    try {
      return await syncInvoiceItems({
        branch: branch.id,
        limit: limits.get(branch.id),
        deadline,
        from,
        to,
        newestFirst: true
      });
    } catch (error) {
      return { branch: branch.id, processed: 0, failed: 0, error: String(error?.message ?? error) };
    }
  });

  return {
    branches: limits.size,
    processed: results.reduce((sum, result) => sum + (result?.processed ?? 0), 0),
    failed: results.reduce((sum, result) => sum + (result?.failed ?? 0), 0),
    skipped: results.filter((result) => result?.skipped).length
  };
}

export async function readItemRecap({ branches, from, to, keywords, sync = true }) {
  const started = Date.now();
  const ids = branches.map((branch) => branch.id);
  let covered = await cacheCoverage(ids, from, to);

  // Rekap bisa dibuka tanpa didahului tarikan laporan, jadi cache hari
  // berjalan belum tentu terbentuk. Segarkan ekor rentang dulu supaya tanggal
  // hari ini tidak tampil kosong seolah tidak ada penjualan.
  if (sync && from >= CACHE_MIN_DATE) {
    const uncovered = branches.filter((branch) => !covered.get(branch.id) && branch.configured !== false);
    if (uncovered.length) {
      await refreshCoverage(
        uncovered.map((branch) => branch.id),
        from,
        to,
        started + COVERAGE_BUDGET_MS
      );
      covered = await cacheCoverage(ids, from, to);
    }
  }

  const coveredIds = branches.filter((branch) => covered.get(branch.id)).map((branch) => branch.id);
  const nameById = new Map(branches.map((branch) => [branch.id, branch.name]));

  const items = new Map();
  const numberSets = new Map();
  const matches = {};
  const allInvoices = new Set();
  let days = {};
  let totalValue = 0;
  let pending = new Map();
  let stuck = new Map();
  let syncInfo = null;

  if (hasDatabase() && coveredIds.length) {
    // Kolom pencatat percobaan rincian baru ada setelah ALTER idempoten di
    // lib/sync.js; pastikan dulu supaya query antrean tidak gagal pada
    // database yang baru pertama kali memakai versi ini.
    await ensureInvoiceSchema();

    // Isi dulu rincian barang yang belum tersinkron pada rentang ini. Cron
    // harian tidak selalu sempat, sedangkan rekap harus akurat saat dibuka.
    pending = await readPending(coveredIds, from, to);
    const missing = [...pending.values()].reduce((sum, count) => sum + count, 0);

    if (sync && missing > 0) {
      syncInfo = await fillMissingItems(
        branches.filter((branch) => covered.get(branch.id) === true),
        pending,
        from,
        to,
        started + ITEMS_DEADLINE_MS
      );
      // Hitung ulang kalau ada yang berhasil maupun yang gagal: percobaan yang
      // gagal bisa mengubah status faktur menjadi "gagal berulang".
      if (syncInfo && (syncInfo.processed || syncInfo.failed)) {
        pending = await readPending(coveredIds, from, to);
      }
    }

    stuck = await readStuck(coveredIds, from, to);

    // strpos dipakai supaya `%` dan `_` tetap dianggap huruf biasa, bukan wildcard.
    const needles = keywords.map((keyword) => keyword.toLowerCase());
    const rows = await query(SUMMARY_SQL, [coveredIds, from, to, needles]);

    for (const row of rows) {
      const unit = row.unit ?? '';
      const key = `${row.name_key}|${unit}`;
      const entry = items.get(key) ?? {
        name: row.name ?? '',
        code: row.code ?? '',
        unit,
        quantity: 0,
        total: 0,
        invoices: 0,
        branches: []
      };

      const quantity = Number(row.quantity ?? 0);
      const total = Number(row.total ?? 0);
      const invoices = Number(row.invoices ?? 0);

      entry.quantity += quantity;
      entry.total += total;
      entry.invoices += invoices;
      entry.branches.push({
        id: row.branch,
        name: nameById.get(row.branch) ?? row.branch,
        quantity,
        total,
        invoices
      });

      if (!entry.code && row.code) entry.code = row.code;
      if ((row.name ?? '').length > entry.name.length) entry.name = row.name;

      items.set(key, entry);
      totalValue += total;

      const numbers = numberSets.get(row.branch) ?? new Set();
      for (const number of toStringArray(row.numbers)) {
        numbers.add(number);
        allInvoices.add(`${row.branch}|${number}`);
      }
      numberSets.set(row.branch, numbers);
    }

    const matchRows = await query(MATCH_SQL, [coveredIds, from, to, needles]);
    for (const row of matchRows) {
      const bucket = matches[row.branch] ?? {};
      bucket[row.number] = {
        quantity: Number(row.quantity ?? 0),
        total: Number(row.total ?? 0),
        names: row.names ?? ''
      };
      matches[row.branch] = bucket;
    }

    // Rincian harian hanya berguna kalau rentangnya lebih dari satu tanggal.
    if (from !== to) {
      const dailyRows = await query(DAILY_SQL, [coveredIds, from, to, needles]);
      if (dailyRows.length <= DAILY_LIMIT) days = groupByDay(dailyRows);
    }
  }

  const numbers = {};
  for (const [branch, set] of numberSets) numbers[branch] = [...set];

  const uncoveredBranches = branches.filter((branch) => !covered.get(branch.id));
  const marks = uncoveredBranches.length ? await cacheWatermarks(uncoveredBranches.map((branch) => branch.id)) : new Map();

  return {
    items: [...items.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id')),
    numbers,
    matches,
    days,
    totals: { total: totalValue, invoices: allInvoices.size },
    branches: branches.map((branch) => {
      const failed = covered.get(branch.id) ? stuck.get(branch.id) ?? [] : [];
      return {
        id: branch.id,
        name: branch.name,
        covered: covered.get(branch.id) === true,
        pendingItems: covered.get(branch.id) ? pending.get(branch.id) ?? 0 : 0,
        failedItems: failed.length,
        failedDetails: failed.slice(0, 3).map((entry) => ({
          number: entry.number,
          error: entry.error
        })),
        cacheThrough: covered.get(branch.id) ? null : marks.get(branch.id) ?? null
      };
    }),
    uncovered: uncoveredBranches.map((branch) => branch.name),
    cacheSince: CACHE_MIN_DATE,
    sync: syncInfo
  };
}
