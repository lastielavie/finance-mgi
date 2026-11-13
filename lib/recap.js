// Rekap penjualan per barang dari cache invoice_items.
//
// Satu query untuk semua cabang: faktur dipilih dari rentang tanggal, lalu
// baris barang dicocokkan dengan kata kunci (nama atau kode). Cabang yang
// rentangnya belum tercakup cache ditandai `covered: false` dan tidak dihitung,
// supaya angka setengah jadi tidak tampil seolah lengkap.

import { hasDatabase, query } from './db.js';
import { cacheCoverage, CACHE_MIN_DATE } from './cache.js';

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
     and items_synced_at is null
   group by branch`;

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

export async function readItemRecap({ branches, from, to, keywords }) {
  const covered = await cacheCoverage(branches.map((branch) => branch.id), from, to);
  const coveredIds = branches.filter((branch) => covered.get(branch.id)).map((branch) => branch.id);
  const nameById = new Map(branches.map((branch) => [branch.id, branch.name]));

  const items = new Map();
  const numberSets = new Map();
  const allInvoices = new Set();
  let totalValue = 0;

  if (hasDatabase() && coveredIds.length) {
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
  }

  const pending = new Map();
  if (hasDatabase() && coveredIds.length) {
    const rows = await query(PENDING_SQL, [coveredIds, from, to]);
    for (const row of rows) pending.set(row.branch, Number(row.count ?? 0));
  }

  const numbers = {};
  for (const [branch, set] of numberSets) numbers[branch] = [...set];

  return {
    items: [...items.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id')),
    numbers,
    totals: { total: totalValue, invoices: allInvoices.size },
    branches: branches.map((branch) => ({
      id: branch.id,
      name: branch.name,
      covered: covered.get(branch.id) === true,
      pendingItems: covered.get(branch.id) ? pending.get(branch.id) ?? 0 : 0
    })),
    uncovered: branches.filter((branch) => !covered.get(branch.id)).map((branch) => branch.name),
    cacheSince: CACHE_MIN_DATE
  };
}
