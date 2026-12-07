// COA per cabang langsung dari Accurate, plus pemetaan peran akun.
//
// Alur: browser minta /api/coa?branch=... -> kalau cache Postgres masih segar
// (< COA_TTL_MINUTES, default 12 jam) pakai itu, kalau tidak tarik
// glaccount/list.do lalu simpan. Kalau Accurate sedang gagal, cache lama tetap
// dipakai dan ditandai stale. Browser juga menyimpan salinan COA per cabang,
// dan halaman jurnal memanaskannya sebelum cabang dipilih.
//
// Yang disimpan hanya kode, nama, tipe akun, dan penanda induk/detail.
// Tidak ada token, tidak ada saldo, tidak ada data transaksi.

import { accurateGet, getSession, listBranches } from './accurate.js';
import { hasDatabase, query } from './db.js';

export const ALL_ROLES = [
  'KAS', 'BSI_OPS', 'EDC', 'QRIS', 'BELANJA', 'ADMIN_BANK', 'OV', 'AR',
  'JASA_QC_DEBIT', 'JASA_QC_KREDIT'
];

// Peran yang dipakai laporan Daily kas & bank. Dipakai scripts/coa-seed.mjs.
export const DAILY_ROLES = ['KAS', 'QRIS', 'EDC', 'BSI_OPS', 'OV', 'AR'];

const PAGE_SIZE = 100;
// COA jarang berubah; default 12 jam supaya pilih cabang tidak menunggu
// Accurate. Tombol "Muat ulang COA" memaksa refresh=1 saat ada akun baru.
const DEFAULT_TTL_MINUTES = 720;
// Cache lama masih menyimpan penanda induk hasil deteksi prefix. Paksa satu
// kali refresh setelah perubahan aturan ini.
const PARENT_RULE_VERSION_AT = Date.parse('2026-11-30T00:00:00Z');

const memoryCache = new Map();

function ttlMs() {
  const minutes = Number(process.env.COA_TTL_MINUTES ?? DEFAULT_TTL_MINUTES);
  return (Number.isFinite(minutes) && minutes > 0 ? minutes : DEFAULT_TTL_MINUTES) * 60 * 1000;
}

export function codeKey(code) {
  return String(code ?? '').replace(/\D/g, '');
}

// Induk hanya dianggap induk kalau Accurate yang menandai. Deteksi berdasarkan
// awalan kode (mis. 210216 vs 210216-103) terlalu agresif dan menyembunyikan
// akun detail yang sebenarnya bisa dipakai di jurnal.
export function markParents(accounts) {
  return accounts
    .map((account) => ({
      ...account,
      isParent: Boolean(account.isParent ?? account.is_parent ?? false)
    }))
    .sort((left, right) => left.code.localeCompare(right.code, 'id', { numeric: true }));
}

export function sortAccounts(accounts) {
  return [...accounts].sort((left, right) => left.code.localeCompare(right.code, 'id', { numeric: true }));
}

// ---------- tarik dari Accurate ----------

export async function fetchCoaFromAccurate(branchId) {
  const session = await getSession(branchId);
  const collected = [];

  for (let page = 1; ; page += 1) {
    const payload = await accurateGet(session, 'glaccount/list.do', {
      fields: 'id,no,name,accountType,isParent',
      'sp.pageSize': PAGE_SIZE,
      'sp.page': page
    });

    const rows = Array.isArray(payload.d) ? payload.d : [];
    for (const row of rows) {
      const code = String(row.no ?? '').trim();
      const name = String(row.name ?? '').trim();
      if (!code || !name) continue;
      collected.push({
        code,
        name,
        accountType: row.accountType ?? null,
        isParent: Boolean(row.isParent ?? row.is_parent ?? false)
      });
    }

    const pageCount = Number(payload.sp?.pageCount ?? 1);
    if (!rows.length || page >= pageCount) break;
  }

  if (!collected.length) {
    throw new Error('Accurate mengembalikan daftar akun kosong untuk cabang ini.');
  }

  // Kode ganda bisa muncul di database yang pernah diimpor ulang; simpan yang pertama.
  const seen = new Set();
  const unique = collected.filter((account) => {
    if (seen.has(account.code)) return false;
    seen.add(account.code);
    return true;
  });

  return markParents(unique);
}

// ---------- cache Postgres ----------

async function readAccounts(branchId) {
  const rows = await query(
    `select code, name, account_type, is_parent, fetched_at
       from coa_accounts
      where branch = $1
      order by code`,
    [branchId]
  );
  if (!rows.length) return null;
  const fetchedAt = rows.reduce(
    (latest, row) => (new Date(row.fetched_at) > new Date(latest) ? row.fetched_at : latest),
    rows[0].fetched_at
  );
  return {
    fetchedAt: new Date(fetchedAt),
    accounts: sortAccounts(rows.map((row) => ({
      code: row.code,
      name: row.name,
      accountType: row.account_type,
      isParent: Boolean(row.is_parent)
    })))
  };
}

async function writeAccounts(branchId, accounts) {
  const chunkSize = 100;
  for (let start = 0; start < accounts.length; start += chunkSize) {
    const chunk = accounts.slice(start, start + chunkSize);
    const values = [];
    const params = [];
    chunk.forEach((account, index) => {
      const base = index * 5;
      values.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5})`);
      params.push(branchId, account.code, account.name, account.accountType ?? null, account.isParent);
    });
    await query(
      `insert into coa_accounts (branch, code, name, account_type, is_parent)
       values ${values.join(', ')}
       on conflict (branch, code) do update
         set name = excluded.name,
             account_type = excluded.account_type,
             is_parent = excluded.is_parent,
             fetched_at = now()`,
      params
    );
  }

  const codes = accounts.map((account) => account.code);
  const placeholders = codes.map((_, index) => `$${index + 2}`).join(', ');
  await query(
    `delete from coa_accounts
      where branch = $1
        and code not in (${placeholders})`,
    [branchId, ...codes]
  );
}

// ---------- peran akun ----------

const ROLE_RULES = {
  KAS: {
    primary: /kas\s*di\s*kasir|kas\s*di\s*tangan|uang\s*cash\s*di\s*kasir/i
  },
  BSI_OPS: {
    primary: /bsi\s*ops/i,
    pickBranch: true,
    reject: /penampungan|gross\s*profit|investor/i
  },
  EDC: {
    primary: /edc.*bsi|bsi.*edc/i,
    fallback: /^edc\b|\bedc\b/i,
    reject: /bri|bca|mandiri|bni/i
  },
  QRIS: {
    primary: /^qris$/i,
    fallback: /qris/i,
    reject: /bri|bca|mandiri|lama|dana|gopay|shopee/i
  },
  BELANJA: {
    primary: /bsi.*belanja|belanja.*bsi/i,
    reject: /bca|bri|mandiri/i
  },
  ADMIN_BANK: {
    primary: /bank\s*charges\s*\(\s*beban\s*admin\s*bank\s*\)/i,
    fallback: /beban\s*adm\.?\s*bank|bank\s*charges|administrasi\s*bank/i,
    reject: /pajak/i
  },
  OV: {
    primary: /kas\s*ov\b/i
  },
  AR: {
    primary: /kas\s*ar\b/i
  },
  // Akun untuk jurnal otomatis "jasa qc" dari Faktur penjualan.
  JASA_QC_DEBIT: {
    primary: /pendapatan\s+jasa\s+qc/i,
    fallback: /jasa\s+qc/i,
    reject: /hutang|garansi/i
  },
  JASA_QC_KREDIT: {
    primary: /hutang\s+garansi/i,
    fallback: /garansi/i,
    reject: /pendapatan/i
  }
};

function branchTokens(branchName) {
  const generic = new Set(['mflash', 'flash', 'pt', 'mgi', 'cabang', 'store', 'toko', 'go', 'the']);
  return String(branchName ?? '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 4 && !generic.has(token));
}

function scoreCandidate(account, rule, tokens) {
  const name = String(account.name ?? '');
  if (rule.reject && rule.reject.test(name)) return -1;
  if (!rule.primary.test(name)) return 0;
  let score = 1;
  if (rule.pickBranch) {
    const lowered = name.toLowerCase();
    if (tokens.some((token) => lowered.includes(token))) score += 5;
  }
  return score;
}

// Tebakan per peran. confidence 'high' hanya kalau satu kandidat jelas menang;
// selain itu kandidat dikembalikan semua supaya manusia yang memilih.
export function detectRoles(accounts, branchName = '') {
  const leaves = accounts.filter((account) => !account.isParent);
  const tokens = branchTokens(branchName);
  const result = {};

  for (const [role, rule] of Object.entries(ROLE_RULES)) {
    let candidates = leaves
      .map((account) => ({ account, score: scoreCandidate(account, rule, tokens) }))
      .filter((item) => item.score > 0)
      .sort((left, right) => right.score - left.score);

    let matchedPrimary = candidates.length > 0;
    if (!matchedPrimary && rule.fallback) {
      candidates = leaves
        .filter((account) => rule.fallback.test(account.name) && !(rule.reject && rule.reject.test(account.name)))
        .map((account) => ({ account, score: 1 }));
      matchedPrimary = candidates.length > 0;
    }

    if (!candidates.length) {
      result[role] = { code: null, name: null, confidence: 'none', candidates: [] };
      continue;
    }

    const best = candidates[0];
    const tied = candidates.filter((item) => item.score === best.score);
    const unique = tied.length === 1;
    result[role] = {
      code: unique ? best.account.code : null,
      name: unique ? best.account.name : null,
      confidence: unique ? 'high' : 'low',
      candidates: candidates.map((item) => ({ code: item.account.code, name: item.account.name }))
    };
  }

  return result;
}

function normalizeName(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export async function readRoles(branchId) {
  if (!hasDatabase()) return {};
  const rows = await query(
    'select role, code, account_name, source, updated_at from coa_roles where branch = $1',
    [branchId]
  );
  const roles = {};
  for (const row of rows) {
    roles[row.role] = {
      code: row.code,
      accountName: row.account_name,
      source: row.source,
      updatedAt: row.updated_at
    };
  }
  return roles;
}

export async function readRolesForBranches(branchIds) {
  if (!branchIds.length || !hasDatabase()) return new Map();
  const rows = await query(
    `select branch, role, code, account_name
       from coa_roles
      where branch = any(string_to_array($1, ',')::text[])`,
    [branchIds.join(',')]
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.branch)) map.set(row.branch, {});
    map.get(row.branch)[row.role] = { code: row.code, accountName: row.account_name };
  }
  return map;
}

export async function writeRoles(branchId, roles, source = 'manual') {
  if (!hasDatabase()) {
    throw new Error('DATABASE_URL belum diisi, pemetaan peran tidak bisa disimpan.');
  }
  const entries = Object.entries(roles ?? {}).filter(([role]) => ALL_ROLES.includes(role));
  for (const [role, value] of entries) {
    const code = String(value?.code ?? value ?? '').trim();
    if (!code) {
      await query('delete from coa_roles where branch = $1 and role = $2', [branchId, role]);
      continue;
    }
    await query(
      `insert into coa_roles (branch, role, code, account_name, source, updated_at)
       values ($1, $2, $3, $4, $5, now())
       on conflict (branch, role) do update
         set code = excluded.code,
             account_name = excluded.account_name,
             source = excluded.source,
             updated_at = now()`,
      [branchId, role, code, value?.name ?? value?.accountName ?? null, source]
    );
  }
}

function roleState(role, saved, detected, accountMap) {
  const savedEntry = saved?.[role];
  if (savedEntry?.code) {
    const account = accountMap.get(savedEntry.code);
    if (!account) {
      return { code: savedEntry.code, name: savedEntry.accountName, status: 'missing' };
    }
    if (account.isParent) {
      return { code: account.code, name: account.name, status: 'parent' };
    }
    if (savedEntry.accountName && normalizeName(savedEntry.accountName) !== normalizeName(account.name)) {
      return { code: account.code, name: account.name, status: 'renamed', previousName: savedEntry.accountName };
    }
    return { code: account.code, name: account.name, status: 'ok' };
  }

  const guess = detected?.[role];
  if (guess?.confidence === 'high' && guess.code) {
    return { code: guess.code, name: guess.name, status: 'detected', candidates: guess.candidates };
  }
  if (guess?.candidates?.length) {
    return { code: null, name: null, status: 'ambiguous', candidates: guess.candidates };
  }
  return { code: null, name: null, status: 'none' };
}

// ---------- pintu utama ----------

export async function getCoa(branch, { refresh = false } = {}) {
  if (!branch?.id) throw new Error('Cabang belum dipilih.');

  let snapshot = null;
  let source = 'accurate';
  let stale = false;

  if (hasDatabase()) {
    snapshot = await readAccounts(branch.id);
  } else {
    const cached = memoryCache.get(branch.id);
    if (cached) snapshot = { ...cached };
  }

  const fetchedAt = snapshot ? new Date(snapshot.fetchedAt).getTime() : 0;
  const fresh = snapshot && fetchedAt >= PARENT_RULE_VERSION_AT
    && Date.now() - fetchedAt < ttlMs();

  if (!refresh && fresh) {
    source = 'cache';
  } else {
    try {
      const accounts = await fetchCoaFromAccurate(branch.id);
      snapshot = { accounts, fetchedAt: new Date() };
      source = 'accurate';
      if (hasDatabase()) await writeAccounts(branch.id, accounts);
      else memoryCache.set(branch.id, snapshot);
    } catch (error) {
      if (!snapshot?.accounts?.length) throw error;
      stale = true;
      source = 'stale';
    }
  }

  const accounts = snapshot.accounts;
  const accountMap = new Map(accounts.map((account) => [account.code, account]));
  const [saved, detected] = await Promise.all([
    readRoles(branch.id),
    Promise.resolve(detectRoles(accounts, branch.name))
  ]);

  const roles = {};
  for (const role of ALL_ROLES) {
    roles[role] = roleState(role, saved, detected, accountMap);
  }

  const panelRoles = Array.isArray(branch.panelRoles) && branch.panelRoles.length
    ? branch.panelRoles
    : ALL_ROLES;

  return {
    branch: { id: branch.id, name: branch.name },
    fetchedAt: snapshot.fetchedAt,
    source,
    stale,
    ttlMinutes: ttlMs() / 60000,
    accounts,
    roles,
    detected,
    // null berarti panel memakai semua peran seperti biasa.
    panelRoles: Array.isArray(branch.panelRoles) ? branch.panelRoles : null,
    // OV dan AR memang tidak ada di semua cabang, jadi status "tidak ada
    // kandidat" untuk keduanya bukan alasan menahan konfirmasi.
    needsConfirmation: panelRoles.filter((role) => {
      const status = roles[role].status;
      if (status === 'ok' || status === 'detected') return false;
      if (status === 'none' && (role === 'OV' || role === 'AR')) return false;
      return true;
    })
  };
}

export function findBranch(branchId) {
  return listBranches({ includeJournalOnly: true }).find((branch) => branch.id === branchId) ?? null;
}
