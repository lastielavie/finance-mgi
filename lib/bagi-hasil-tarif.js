// Tarif khusus per teknisi untuk Bagi Hasil Teknisi, disimpan di Neon
// supaya perubahan dari editor tersinkron antar perangkat/browser.
// Satu baris per teknisi (kunci = nama ternormalisasi); tarif disimpan
// sebagai JSONB berisi persen per kategori (null = ikut tarif umum).
// Tabel dibuat otomatis saat pertama dipakai (create if not exists),
// sama seperti technician_field_map; db/schema.sql juga mendeklarasikannya.

import { hasDatabase, query } from './db.js';
import { KATEGORI_ORDER, namaRapi } from './bagi-hasil-core.js';

const TABLE = 'bagi_hasil_tarif';
let readyFor = null;
let tableReady = null;

async function ensureTable(q) {
  if (readyFor !== q) {
    readyFor = q;
    tableReady = q(
      `create table if not exists ${TABLE} (
         nama text primary key,
         nama_tampil text not null,
         tarif jsonb not null default '{}'::jsonb,
         updated_at timestamptz not null default now(),
         updated_by text
       )`
    ).then(() => true).catch(() => false);
  }
  return tableReady;
}

// Validasi + normalisasi daftar dari editor. Baris tanpa nama dilewati
// (seperti editor Python); nama yang sama (abaikan huruf/spasi) terakhir
// yang menang. Nilai tarif harus null/kosong atau angka 0-100.
export function validateTarifKhusus(rows) {
  if (!Array.isArray(rows)) {
    return { rows: [], problems: ['Daftar tarif khusus harus berupa array.'] };
  }
  const problems = [];
  const byKey = new Map();
  rows.forEach((r, i) => {
    const nama = String(r?.['Nama Teknisi'] ?? '').trim();
    if (!nama) return;
    const tarif = {};
    for (const k of KATEGORI_ORDER) {
      const v = r[k];
      if (v === null || v === undefined || v === '') {
        tarif[k] = null;
        continue;
      }
      const n = Number(v);
      if (!Number.isFinite(n) || n < 0 || n > 100) {
        problems.push(`Baris ${i + 1} (${nama}): tarif ${k} harus 0-100 atau kosong.`);
        tarif[k] = null;
      } else {
        tarif[k] = n;
      }
    }
    byKey.set(namaRapi(nama), { nama, tarif });
  });
  return { rows: [...byKey.values()], problems };
}

function keBarisEditor(row) {
  const tarif = typeof row.tarif === 'string' ? JSON.parse(row.tarif) : (row.tarif ?? {});
  const out = { 'Nama Teknisi': row.nama_tampil };
  for (const k of KATEGORI_ORDER) out[k] = tarif[k] ?? null;
  return out;
}

// Membaca seluruh daftar. Mengembalikan null bila database tidak tersedia
// (pemanggil memakai cadangan lokal), atau {rows, updatedAt} bila tersedia
// (rows kosong + updatedAt null berarti belum pernah disinkron).
export async function readTarifKhusus({ queryFn } = {}) {
  const q = queryFn ?? query;
  if (!queryFn && !hasDatabase()) return null;
  if (!(await ensureTable(q))) return null;
  const rows = await q(
    `select nama, nama_tampil, tarif, updated_at from ${TABLE} order by nama_tampil`,
    []
  );
  let updatedAt = null;
  for (const row of rows ?? []) {
    const t = row.updated_at ? new Date(row.updated_at).toISOString() : null;
    if (t && (!updatedAt || t > updatedAt)) updatedAt = t;
  }
  return { rows: (rows ?? []).map(keBarisEditor), updatedAt };
}

// Menulis ulang seluruh daftar (replace-all): upsert yang ada, hapus yang
// sudah tidak ada. Melempar Error berproperti `problems` bila tidak valid.
export async function writeTarifKhusus(rowsInput, { updatedBy = 'admin', queryFn } = {}) {
  const { rows, problems } = validateTarifKhusus(rowsInput);
  if (problems.length) {
    const err = new Error(problems.join(' '));
    err.problems = problems;
    throw err;
  }
  const q = queryFn ?? query;
  if (!queryFn && !hasDatabase()) {
    throw new Error('DATABASE_URL belum diisi, tarif khusus tidak bisa disimpan ke server.');
  }
  if (!(await ensureTable(q))) {
    throw new Error('Tabel tarif khusus tidak bisa dibuat di database.');
  }
  const existing = (await q(`select nama from ${TABLE}`, [])) ?? [];
  const newKeys = new Set(rows.map((r) => namaRapi(r.nama)));
  for (const row of rows) {
    await q(
      `insert into ${TABLE} (nama, nama_tampil, tarif, updated_by, updated_at)
       values ($1, $2, $3::jsonb, $4, now())
       on conflict (nama) do update
         set nama_tampil = excluded.nama_tampil,
             tarif = excluded.tarif,
             updated_by = excluded.updated_by,
             updated_at = now()`,
      [namaRapi(row.nama), row.nama, JSON.stringify(row.tarif), updatedBy]
    );
  }
  for (const fixRow of existing) {
    if (!newKeys.has(fixRow.nama)) {
      await q(`delete from ${TABLE} where nama = $1`, [fixRow.nama]);
    }
  }
  return {
    rows: rows.map((r) => ({
      'Nama Teknisi': r.nama,
      ...Object.fromEntries(KATEGORI_ORDER.map((k) => [k, r.tarif[k] ?? null])),
    })),
    updatedAt: new Date().toISOString(),
  };
}
