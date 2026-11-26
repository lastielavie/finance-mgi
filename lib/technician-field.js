// Field teknisi tiap cabang belum tentu sama. Accurate API hanya membuka
// kunci charField1..10, bukan labelnya, jadi field dipelajari sekali saat
// cabang dipakai lalu disimpan di Neon. Cabang yang belum punya kredensial DB
// masih memakai cache memori + charField3 sebagai default.

import { hasDatabase, query } from './db.js';
import { technicianFieldFor, technicianCandidates } from './sales-return.js';

const TABLE = 'technician_field_map';
let tableReady = null;
const memory = new Map();

const NOT_A_NAME = /^(n\/?a|cash|qris|edc|transfer|transfer bank|service|penjualan|ritel|retail|promo|umum|lainnya|-)$/i;
const NAME_SHAPE = /^[A-Za-z][A-Za-z .'-]*$/;

async function ensureTable() {
  if (!hasDatabase()) return false;
  if (!tableReady) {
    tableReady = query(
      `create table if not exists ${TABLE} (
        branch text primary key,
        field text not null,
        sample_value text,
        source text not null default 'auto',
        updated_at timestamptz not null default now()
      )`
    )
      .then(() => true)
      .catch(() => false);
  }
  return tableReady;
}

export async function readTechnicianField(branch) {
  const slug = String(branch ?? '').trim();
  if (!slug) return null;

  const cached = memory.get(slug);
  if (cached && Date.now() - cached.at < 30 * 24 * 60 * 60 * 1000) return cached;

  if (!(await ensureTable())) return null;
  try {
    const rows = await query(
      `select field, sample_value, source from ${TABLE} where branch = $1`,
      [slug]
    );
    if (!rows.length || !rows[0].field) return null;
    const found = {
      field: String(rows[0].field),
      sample: String(rows[0].sample_value ?? ''),
      source: String(rows[0].source ?? 'auto'),
      at: Date.now()
    };
    memory.set(slug, found);
    return found;
  } catch {
    return null;
  }
}

export async function rememberTechnicianField(branch, field, sample = '', source = 'auto') {
  const slug = String(branch ?? '').trim();
  const name = String(field ?? '').trim();
  if (!slug || !name) return;

  memory.set(slug, { field: name, sample: String(sample ?? ''), source, at: Date.now() });
  if (!(await ensureTable())) return;

  try {
    await query(
      `insert into ${TABLE} (branch, field, sample_value, source, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (branch) do update set
         field = excluded.field,
         sample_value = excluded.sample_value,
         source = excluded.source,
         updated_at = now()`,
      [slug, name, String(sample ?? ''), source]
    );
  } catch {
    // Cache gagal ditulis tidak boleh menggagalkan penarikan data.
  }
}

export function detectTechnicianField(invoice) {
  const candidates = technicianCandidates(invoice).sort((a, b) => {
    const ai = Number(/(\d+)/.exec(a.name)?.[1] ?? 99);
    const bi = Number(/(\d+)/.exec(b.name)?.[1] ?? 99);
    return ai - bi;
  });

  const looksLikeName = (value) =>
    NAME_SHAPE.test(value) && value.includes(' ') && !NOT_A_NAME.test(value.trim());

  return (
    candidates.find((pair) => pair.name.toLowerCase() === 'charfield3' && looksLikeName(pair.value)) ??
    candidates.find((pair) => looksLikeName(pair.value)) ??
    null
  );
}

export async function forgetTechnicianField(branch) {
  const slug = String(branch ?? '').trim();
  if (!slug) return;

  memory.delete(slug);
  if (!(await ensureTable())) return;
  try {
    await query(`delete from ${TABLE} where branch = $1`, [slug]);
  } catch {
    // Gagal menghapus cache tidak boleh menggagalkan penarikan data.
  }
}

// Hanya pilihan manual yang disimpan. Deteksi otomatis sengaja tidak
// dipersisten: satu faktur bisa saja kosong di charField3 sehingga deteksi
// memilih field kasir, lalu field itu salah dipakai untuk semua faktur lain.
export async function resolveTechnicianField(branch, invoice, hint = '') {
  const explicit = String(hint ?? '').trim();
  if (explicit) {
    const sample = technicianCandidates(invoice).find(
      (pair) => pair.name.toLowerCase() === explicit.toLowerCase()
    )?.value ?? '';
    await rememberTechnicianField(branch, explicit, sample, 'manual');
    return { field: explicit, sample, source: 'manual' };
  }

  // Baris lama hasil deteksi otomatis (source auto/default) diabaikan — itu
  // yang menyebabkan charField4 kasir terpakai untuk semua faktur cimanggis.
  const saved = await readTechnicianField(branch);
  if (saved && saved.source === 'manual') {
    const sample = technicianCandidates(invoice).find(
      (pair) => pair.name.toLowerCase() === saved.field.toLowerCase()
    )?.value;
    if (sample) return { ...saved, sample };
  }

  const configured = technicianFieldFor(branch);
  const configuredSample = technicianCandidates(invoice).find(
    (pair) => pair.name.toLowerCase() === configured.toLowerCase()
  )?.value;
  if (configuredSample) return { field: configured, sample: configuredSample, source: 'default' };

  const detected = detectTechnicianField(invoice);
  if (detected) return { field: detected.name, sample: detected.value, source: 'auto' };

  return { field: configured, sample: '', source: 'default' };
}
