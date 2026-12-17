// Data rekening teknisi yang bisa diubah dari web, disimpan di Neon
// supaya sinkron antar perangkat/browser. Satu baris per teknisi
// (kunci = nama ternormalisasi). Tabel dibuat otomatis saat pertama
// dipakai; db/schema.sql juga mendeklarasikannya.
//
// Daftar efektif di browser: baris server bila pernah disimpan, selain
// itu data bawaan aplikasi (lib/bagi-hasil-rekening.js).

import { hasDatabase, query } from './db.js';
import { kunciRekening } from './bagi-hasil-rekening.js';

const TABLE = 'bagi_hasil_rekening';
let readyFor = null;
let tableReady = null;

async function ensureTable(q) {
  if (readyFor !== q) {
    readyFor = q;
    tableReady = q(
      `create table if not exists ${TABLE} (
         nama text primary key,
         nama_tampil text not null,
         norek text not null,
         updated_at timestamptz not null default now(),
         updated_by text
       )`
    ).then(() => true).catch(() => false);
  }
  return tableReady;
}

const digitsOnly = (value) => String(value ?? '').replace(/\D/g, '');

// Validasi + normalisasi daftar dari editor. Baris tanpa nama dilewati.
// Nama sama (abaikan huruf/spasi) dengan norek berbeda, atau satu norek
// untuk dua nama, dilaporkan sebagai masalah — nomor rekening ambigu
// berbahaya untuk tujuan transfer.
export function validateRekeningRows(rows) {
  if (!Array.isArray(rows)) {
    return { rows: [], problems: ['Daftar rekening harus berupa array.'] };
  }
  const problems = [];
  const byKey = new Map();
  const byNorek = new Map();

  rows.forEach((r, i) => {
    const nama = String(r?.nama ?? '').trim().replace(/\s+/g, ' ');
    if (!nama) return;
    const norek = digitsOnly(r?.norek);
    if (!/^\d{8,20}$/.test(norek)) {
      problems.push(`Baris ${i + 1} (${nama}): nomor rekening harus 8-20 digit angka.`);
      return;
    }
    const key = kunciRekening(nama);
    const existing = byKey.get(key);
    if (existing && existing.norek !== norek) {
      problems.push(`Nama "${nama}" muncul dua kali dengan nomor rekening berbeda.`);
      return;
    }
    const holder = byNorek.get(norek);
    if (holder && holder !== key) {
      problems.push(`Nomor rekening ${norek} dipakai dua nama (${holder} dan ${nama}).`);
      return;
    }
    byKey.set(key, { nama, norek });
    byNorek.set(norek, key);
  });

  return {
    rows: [...byKey.values()].sort((a, b) => a.nama.localeCompare(b.nama, 'id')),
    problems
  };
}

// Membaca seluruh daftar. Null bila database tidak tersedia; rows kosong
// + updatedAt null berarti belum pernah disinkron ke server.
export async function readRekening({ queryFn } = {}) {
  const q = queryFn ?? query;
  if (!queryFn && !hasDatabase()) return null;
  if (!(await ensureTable(q))) return null;
  const rows = await q(
    `select nama, nama_tampil, norek, updated_at from ${TABLE} order by nama_tampil`,
    []
  );
  let updatedAt = null;
  for (const row of rows ?? []) {
    const t = row.updated_at ? new Date(row.updated_at).toISOString() : null;
    if (t && (!updatedAt || t > updatedAt)) updatedAt = t;
  }
  return {
    rows: (rows ?? []).map((row) => ({ nama: row.nama_tampil, norek: row.norek })),
    updatedAt
  };
}

// Menulis ulang seluruh daftar (replace-all): upsert yang ada, hapus yang
// sudah tidak ada. Melempar Error berproperti `problems` bila tidak valid.
export async function writeRekening(rowsInput, { updatedBy = 'admin', queryFn } = {}) {
  const { rows, problems } = validateRekeningRows(rowsInput);
  if (problems.length) {
    const err = new Error(problems.join(' '));
    err.problems = problems;
    throw err;
  }
  const q = queryFn ?? query;
  if (!queryFn && !hasDatabase()) {
    throw new Error('DATABASE_URL belum diisi, data rekening tidak bisa disimpan ke server.');
  }
  if (!(await ensureTable(q))) {
    throw new Error('Tabel data rekening tidak bisa dibuat di database.');
  }
  const existing = (await q(`select nama from ${TABLE}`, [])) ?? [];
  const newKeys = new Set(rows.map((r) => kunciRekening(r.nama)));
  for (const row of rows) {
    await q(
      `insert into ${TABLE} (nama, nama_tampil, norek, updated_by, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (nama) do update
         set nama_tampil = excluded.nama_tampil,
             norek = excluded.norek,
             updated_by = excluded.updated_by,
             updated_at = now()`,
      [kunciRekening(row.nama), row.nama, row.norek, updatedBy]
    );
  }
  for (const oldRow of existing) {
    if (!newKeys.has(oldRow.nama)) {
      await q(`delete from ${TABLE} where nama = $1`, [oldRow.nama]);
    }
  }
  return { rows, updatedAt: new Date().toISOString() };
}
