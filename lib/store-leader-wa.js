// Nomor WhatsApp Store Leader per cabang, disimpan di Neon supaya semua
// perangkat admin memakai daftar yang sama. Satu baris per cabang (id cabang
// dari ACCURATE_BRANCHES sebagai kunci), nomor sudah dinormalisasi ke 62…
//
// Tabel dibuat otomatis saat pertama dipakai (create if not exists), sama
// seperti bagi_hasil_tarif; db/schema.sql juga mendeklarasikannya.

import { hasDatabase, query } from './db.js';
import { isValidWaPhone, normalizeWaPhone } from './ar-wa.js';

const TABLE = 'store_leader_wa';
let readyFor = null;
let tableReady = null;

async function ensureTable(q) {
  if (readyFor !== q) {
    readyFor = q;
    tableReady = q(
      `create table if not exists ${TABLE} (
         branch text primary key,
         branch_name text not null,
         phone text not null,
         updated_at timestamptz not null default now(),
         updated_by text
       )`
    ).then(() => true).catch(() => false);
  }
  return tableReady;
}

// Baris dengan nomor kosong dilewati, jadi menghapus satu cabang cukup dengan
// mengirim daftar tanpa cabang itu. Nomor tidak valid ditolak dengan pesan
// yang menyebut cabangnya, bukan disimpan dalam bentuk setengah jadi.
export function validateStoreLeaderRows(rows) {
  if (!Array.isArray(rows)) {
    return { rows: [], problems: ['Daftar nomor Store Leader harus berupa array.'] };
  }

  const problems = [];
  const byBranch = new Map();

  rows.forEach((row, index) => {
    const branch = String(row?.branch ?? '').trim();
    if (!branch) return;

    const rawPhone = String(row?.phone ?? '').trim();
    if (!rawPhone) return;

    const phone = normalizeWaPhone(rawPhone);
    const name = String(row?.name ?? row?.branchName ?? branch).trim() || branch;

    if (!isValidWaPhone(phone)) {
      problems.push(`Baris ${index + 1} (${name}): nomor ${rawPhone} tidak valid.`);
      return;
    }

    byBranch.set(branch, { branch, name, phone });
  });

  return { rows: [...byBranch.values()], problems };
}

const toRow = (row) => ({
  branch: row.branch,
  name: row.branch_name,
  phone: row.phone,
  updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null
});

// null = database tidak tersedia atau tabel gagal dibuat (pemanggil memakai
// keadaan "belum bisa disimpan" di UI).
export async function readStoreLeaderWa({ queryFn } = {}) {
  const q = queryFn ?? query;
  if (!queryFn && !hasDatabase()) return null;
  if (!(await ensureTable(q))) return null;

  const rows = await q(
    `select branch, branch_name, phone, updated_at from ${TABLE} order by branch_name`,
    []
  );

  let updatedAt = null;
  for (const row of rows ?? []) {
    const stamp = row.updated_at ? new Date(row.updated_at).toISOString() : null;
    if (stamp && (!updatedAt || stamp > updatedAt)) updatedAt = stamp;
  }

  return { rows: (rows ?? []).map(toRow), updatedAt };
}

// Replace-all: upsert yang ada, hapus cabang yang tidak lagi dikirim.
export async function writeStoreLeaderWa(rowsInput, { updatedBy = 'admin', queryFn } = {}) {
  const { rows, problems } = validateStoreLeaderRows(rowsInput);
  if (problems.length) {
    const error = new Error(problems.join(' '));
    error.problems = problems;
    throw error;
  }

  const q = queryFn ?? query;
  if (!queryFn && !hasDatabase()) {
    throw new Error('DATABASE_URL belum diisi, nomor Store Leader tidak bisa disimpan ke server.');
  }
  if (!(await ensureTable(q))) {
    throw new Error('Tabel nomor Store Leader tidak bisa dibuat di database.');
  }

  const existing = (await q(`select branch from ${TABLE}`, [])) ?? [];
  const nextBranches = new Set(rows.map((row) => row.branch));

  for (const row of rows) {
    await q(
      `insert into ${TABLE} (branch, branch_name, phone, updated_by, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (branch) do update
         set branch_name = excluded.branch_name,
             phone = excluded.phone,
             updated_by = excluded.updated_by,
             updated_at = now()`,
      [row.branch, row.name, row.phone, updatedBy]
    );
  }

  for (const old of existing) {
    if (!nextBranches.has(old.branch)) {
      await q(`delete from ${TABLE} where branch = $1`, [old.branch]);
    }
  }

  return {
    rows: rows.map((row) => ({
      branch: row.branch,
      name: row.name,
      phone: row.phone,
      updatedAt: new Date().toISOString()
    })),
    updatedAt: new Date().toISOString()
  };
}
