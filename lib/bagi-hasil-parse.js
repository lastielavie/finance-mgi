// Parser berkas penjualan untuk Bagi Hasil Teknisi: port dari _potongan_berkas
// dan baca_mentah di app.py Python. XLSX dibaca dengan readXlsxWorkbook yang
// sudah ada (multi-sheet); CSV/CSV.GZ diparse di sini tanpa pustaka tambahan.
// Keluaran mentah bentuknya baris objek berkunci nama kolom sumber, lengkap
// dengan __BERKAS__/__BAGIAn__ seperti Python, siap masuk pipeline core
// (dedupMentah -> bersihkanBaris -> hitungTarif).

import { readXlsxWorkbook } from './xlsx-read.js';
import {
  ALIAS_CABANG_AWAL,
  CABANG_KANONIK,
  KOLOM_DIPAKAI,
  LABEL_TANPA_CABANG,
  SALES_REQUIRED,
  cabangDariKolom,
  deteksiCabangBagian,
} from './bagi-hasil-core.js';

const SHEET_SAMPAH = new Set(['pivot', 'pivottable', 'sheet n', 'pivot table']);

function decodeTeks(bytes) {
  return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
}

async function gunzipBytes(bytes) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('Browser ini tidak mendukung dekompresi .gz');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new globalThis.DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Parser CSV kecil: dukungan tanda kutip dan pemisah , ; \t terdeteksi dari
// baris pertama (pandas Python hanya mendukung koma; deteksi di sini adalah
// penyetelan sadar untuk berkas Excel Indonesia yang sering memakai titik koma).
export function parseCsvText(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const barisPertama = src.split(/\r?\n/).find((l) => l.trim() !== '') ?? '';
  let pemisah = ',';
  let terbaik = -1;
  for (const cand of [',', ';', '\t']) {
    const n = barisPertama.split(cand).length - 1;
    if (n > terbaik) { terbaik = n; pemisah = cand; }
  }
  const rows = [];
  let row = [];
  let field = '';
  let dalamKutip = false;
  const penuh = () => { row.push(field); field = ''; };
  const simpanBaris = () => { penuh(); rows.push(row); row = []; };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (dalamKutip) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else dalamKutip = false;
      } else field += ch;
    } else if (ch === '"') {
      dalamKutip = true;
    } else if (ch === pemisah) {
      penuh();
    } else if (ch === '\n') {
      simpanBaris();
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field !== '' || row.length) simpanBaris();
  return rows.filter((r) => r.some((c) => String(c).trim() !== ''));
}

function matrixKeBagian(matrix) {
  const rowsCells = (matrix ?? []).filter((r) => Array.isArray(r) && r.some((c) => c !== null && c !== ''));
  if (!rowsCells.length) return null;
  const headerRow = rowsCells[0];
  const headers = [];
  const seen = new Set();
  headerRow.forEach((v, idx) => {
    const name = String(v ?? '').replace(/^\uFEFF/, '').trim();
    headers[idx] = name && !seen.has(name) ? name : '';
    if (name) seen.add(name);
  });
  while (headers.length && headers[headers.length - 1] === '') headers.pop();
  const rows = [];
  for (const cells of rowsCells.slice(1)) {
    const obj = {};
    headers.forEach((h, idx) => { if (h) obj[h] = cells[idx] ?? ''; });
    rows.push(obj);
  }
  if (!rows.length) return null;
  return { headers: headers.filter(Boolean), rows };
}

async function bagianDariCsv(namaBerkas, bytes) {
  const matrix = parseCsvText(decodeTeks(bytes));
  const bagian = matrixKeBagian(matrix);
  if (!bagian) throw new Error(`${namaBerkas}: tidak ada baris data transaksi`);
  return [{ namaSheet: '', ...bagian }];
}

// Meniru _potongan_berkas Python: yields per sheet untuk XLSX, satu bagian
// untuk CSV/CSV.GZ. Sheet pivot dibuang.
export async function potonganDariBerkas(namaBerkas, bytes) {
  const nama = String(namaBerkas ?? '');
  const lower = nama.toLowerCase();
  if (lower.endsWith('.gz')) {
    return bagianDariCsv(nama, await gunzipBytes(bytes));
  }
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    return bagianDariCsv(nama, bytes);
  }
  const wb = await readXlsxWorkbook(bytes);
  const bagian = [];
  for (const sheetName of wb.sheetNames) {
    if (SHEET_SAMPAH.has(String(sheetName).trim().toLowerCase())) continue;
    const matrix = (wb.sheets[sheetName] ?? []).map((row) => row.map((c) => c?.v ?? null));
    const b = matrixKeBagian(matrix);
    if (b) bagian.push({ namaSheet: sheetName, ...b });
  }
  return bagian;
}

// Meniru baca_mentah Python untuk satu berkas: validasi kolom wajib, pilih
// kolom yang dipakai, dan selesaikan cabang per bagian (kolom -> sheet ->
// nama berkas -> manual/diabaikan sebagai beragam).
export function mentahDariPotongan(namaBerkas, bagianList, { kanonik = CABANG_KANONIK, alias = ALIAS_CABANG_AWAL } = {}) {
  const mentah = [];
  const catatan = [];
  const gagal = [];
  for (const bagian of bagianList ?? []) {
    const kurang = SALES_REQUIRED.filter((k) => !bagian.headers.includes(k));
    if (kurang.length) {
      if ((bagianList ?? []).length === 1) {
        gagal.push({ nama: namaBerkas, pesan: `${namaBerkas}: kolom tidak ditemukan — ${kurang.join(', ')}` });
      }
      continue;
    }
    const rows = bagian.rows.map((r) => {
      const out = {};
      for (const k of KOLOM_DIPAKAI) if (k in r) out[k] = r[k];
      return out;
    });
    const adaKolomCabang = bagian.headers.includes('CABANG');
    const det = deteksiCabangBagian({
      cabangKolom: adaKolomCabang ? cabangDariKolom(rows.map((r) => r.CABANG)) : '',
      adaKolomCabang,
      adaNilaiCabang: adaKolomCabang && rows.some((r) => r.CABANG !== null && r.CABANG !== undefined && String(r.CABANG).trim() !== ''),
      namaSheet: bagian.namaSheet,
      namaBerkas,
      kanonik,
      alias,
    });
    if (det.cabang) for (const r of rows) r.CABANG = det.cabang;
    for (const r of rows) {
      r.__BERKAS__ = namaBerkas;
      r.__BAGIAN__ = bagian.namaSheet;
    }
    mentah.push(...rows);
    catatan.push({
      Berkas: namaBerkas,
      Bagian: bagian.namaSheet || '—',
      Cabang: det.cabang ?? (det.beragam ? '(beragam)' : LABEL_TANPA_CABANG),
      Dari: det.asal,
      Catatan: det.keterangan,
      Baris: rows.length,
    });
  }
  return { mentah, catatan, gagal };
}

// Titik masuk parser: satu berkas -> mentah + catatan + gagal.
export async function bacaBerkasPenjualan(namaBerkas, bytes, opsi = {}) {
  let bagian;
  try {
    bagian = await potonganDariBerkas(namaBerkas, bytes);
  } catch (err) {
    return { mentah: [], catatan: [], gagal: [{ nama: namaBerkas, pesan: `${namaBerkas}: ${err?.message ?? err}` }], bagian: [] };
  }
  if (!bagian.length) {
    return { mentah: [], catatan: [], gagal: [{ nama: namaBerkas, pesan: `${namaBerkas}: tidak ada baris data transaksi` }], bagian: [] };
  }
  const { mentah, catatan, gagal } = mentahDariPotongan(namaBerkas, bagian, opsi);
  // bagian[0] dipertahankan untuk sheet Rincian pada ekspor Excel (posisional).
  return { mentah, catatan, gagal, bagian };
}
