// Bagi Hasil Teknisi: upload berkas penjualan -> hitung omzet jasa & bagi
// hasil per teknisi (logika di lib/bagi-hasil-core.js, parser di
// lib/bagi-hasil-parse.js). Port dari dashboard Streamlit bagi-hasil.

import {
  BULAN_NAMES,
  KATEGORI_ORDER,
  LABEL_TANPA_CABANG,
  LABEL_TANPA_TEKNISI,
  KOLOM_TARIF_KHUSUS,
  bersihkanBaris,
  daftarPeriodeGaji,
  dedupMentah,
  deteksiCabangBagian,
  filterJasa,
  formatRp,
  hitungTarif,
  labelPeriode,
  namaBerkasUnduhan,
  pengaturanBawaan,
  rekapCabang,
  rekapTeknisiCabang,
  ringkasanKpi,
} from '../lib/bagi-hasil-core.js';
import { bacaBerkasPenjualan, parseCsvText } from '../lib/bagi-hasil-parse.js';
import { buildBagiHasilWorkbook } from '../lib/bagi-hasil-export.js';
import { REKENING_TEKNISI, cekRekening, kunciRekening } from '../lib/bagi-hasil-rekening.js';
import { readXlsxWorkbook } from '../lib/xlsx-read.js';
import { readZipText } from '../lib/docx.js';
import { fetchBagiHasilInvoices, fetchBagiHasilRekening, fetchBagiHasilRows, fetchBranches, saveBagiHasilRekening } from './api.js';
import { dateFieldMarkup, initDatePickers, syncDatePickers } from './date-picker.js';
import { escapeHtml } from './tool-shared.js';

const SETTINGS_KEY = 'finance-mgi.bagi-hasil-settings.v1';
const ACC_PREF_KEY = 'finance-mgi.bagi-hasil-accurate.v1';
const ACC_BATCH = 50;

// Kolom Rincian Faktur Penjualan yang dihasilkan tarikan Accurate, mengikuti
// urutan ekspor Accurate supaya sheet Rincian tetap sama bentuknya.
const ACC_HEADERS = [
  'TGL FAKTUR', 'NO FAKTUR', 'Nomor # Pengiriman Pesanan', 'Tanggal Pengiriman Pesanan',
  'KATEGORI PELANGGAN', 'ID PELANGGAN', 'NAMA CUSTOMER', 'NAMA ADMIN',
  'KATEGORI PENJUALAN', 'KATEGORI BARANG', 'NAMA TEKNISI', 'NAMA TEKNISI (FINAL)',
  'YANG MENYERAHKAN/MENJUAL', 'KERUSAKAN UTAMA', 'MERK UNIT', 'TIPE UNIT',
  'KODE BARANG', 'NAMA BARANG', 'HARGA BELI', 'QTY', '@HARGA', 'TOTAL HARGA',
  'Nama Default Penjual Pelanggan Faktur Penjualan',
];

let root = null;
let els = {};
let controller = null;
let mentah = [];
let catatanBerkas = [];
let gagalBerkas = [];
let manualCabang = new Map();
let cleanedRows = [];
let firstBagian = null;
let hitung = null;
let lastFilter = null;
let nDedupDibuang = 0;
let settings = loadSettings();
let khususDirty = false;
let syncTimer = 0;
let syncSeq = 0;
let lastSyncedJson = '';
let branches = [];
let sumberTeks = '';
let accBusy = false;
// Daftar rekening efektif: data bawaan aplikasi, diganti daftar server
// bila server punya simpanan. Perubahan hanya berlaku setelah Simpan.
let rekeningList = REKENING_TEKNISI.map((r) => ({ ...r }));
let rekeningDirty = false;
let rekeningSeq = 0;
let khususTab = 'semua';

function loadSettings() {
  const bawaan = pengaturanBawaan();
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return bawaan;
    const p = JSON.parse(raw);
    return {
      ...bawaan, ...p,
      tarif: { ...bawaan.tarif, ...(p.tarif ?? {}) },
      polaKecuali: Array.isArray(p.polaKecuali) ? p.polaKecuali : bawaan.polaKecuali,
      cabangAcuanKerusakan: Array.isArray(p.cabangAcuanKerusakan) ? p.cabangAcuanKerusakan : bawaan.cabangAcuanKerusakan,
      tabelKhusus: Array.isArray(p.tabelKhusus) ? p.tabelKhusus : bawaan.tabelKhusus,
    };
  } catch {
    return bawaan;
  }
}

// Sinkronisasi tarif khusus ke Neon (lewat /api/bagi-hasil-tarif).
// localStorage tetap menjadi cache/fallback bila server tidak tersedia.
function setSyncStatus(teks) {
  const el = $('bhSyncStatus');
  if (el) el.textContent = teks;
}

function markKhususChanged() {
  khususDirty = true;
  saveSettings();
  setSyncStatus('Menyimpan ke server…');
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => { void pushKhususKeServer(); }, 800);
}

async function pushKhususKeServer() {
  const payload = JSON.stringify({ rows: settings.tabelKhusus });
  if (payload === lastSyncedJson) {
    setSyncStatus('Sudah tersinkron.');
    return;
  }
  const seq = ++syncSeq;
  try {
    const res = await fetch('/api/bagi-hasil-tarif', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: controller?.signal,
    });
    const data = await res.json().catch(() => null);
    if (seq !== syncSeq) return;
    if (res.ok && data?.available) {
      lastSyncedJson = payload;
      khususDirty = false;
      const jam = data.updatedAt
        ? new Date(data.updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
        : '';
      setSyncStatus(`Tersimpan di Neon${jam ? ` • ${jam}` : ''}`);
    } else {
      setSyncStatus('Server tidak tersedia — tarif tersimpan lokal saja.');
    }
  } catch {
    if (seq === syncSeq) setSyncStatus('Server tidak tersedia — tarif tersimpan lokal saja.');
  }
}

async function syncKhususDariServer() {
  try {
    const res = await fetch('/api/bagi-hasil-tarif', { signal: controller?.signal });
    if (!res.ok) return;
    const data = await res.json().catch(() => null);
    if (!data?.available || !Array.isArray(data.rows)) {
      setSyncStatus('Mode lokal — sinkron server tidak tersedia.');
      return;
    }
    if (khususDirty) return;
    if (data.rows.length || data.updatedAt) {
      settings.tabelKhusus = data.rows;
      lastSyncedJson = JSON.stringify({ rows: data.rows });
      saveSettings();
      renderKhusus();
      if (hitung) recomputeHits();
      const jam = data.updatedAt
        ? new Date(data.updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
        : '';
      setSyncStatus(`Sinkron dari Neon${jam ? ` • ${jam}` : ''}`);
    } else if ((settings.tabelKhusus ?? []).length) {
      setSyncStatus('Sinkron awal ke server…');
      lastSyncedJson = '';
      void pushKhususKeServer();
    }
  } catch {
    setSyncStatus('Mode lokal — sinkron server tidak tersedia.');
  }
}

function setRekeningStatus(text) {
  const el = $('bhRekSyncStatus');
  if (el) el.textContent = text;
}

function setRekeningMessage(text) {
  const el = $('bhRekMsg');
  if (!el) return;
  el.hidden = !text;
  el.textContent = text ?? '';
}

function renderRekening() {
  const body = $('bhRekDataBody');
  if (!body) return;
  const q = String($('bhRekCari')?.value ?? '').trim().toLowerCase();
  const sorted = rekeningList
    .map((entry, idx) => ({ ...entry, idx }))
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
  const visible = q
    ? sorted.filter((entry) => `${entry.nama} ${entry.norek}`.toLowerCase().includes(q))
    : sorted;
  body.innerHTML = visible
    .map(
      (entry) => `<tr>
        <td><input type="text" class="field__input" data-rek-nama="${entry.idx}" value="${escapeHtml(entry.nama)}" autocomplete="off"></td>
        <td><input type="text" inputmode="numeric" class="field__input" data-rek-norek="${entry.idx}" value="${escapeHtml(entry.norek)}" autocomplete="off"></td>
        <td><button type="button" class="btn btn--quiet btn--small" data-rek-del="${entry.idx}">Hapus</button></td>
      </tr>`
    )
    .join('');
  const count = $('bhRekCount');
  if (count) {
    count.textContent = q
      ? `${visible.length} dari ${rekeningList.length} teknisi cocok.`
      : `${rekeningList.length} teknisi terdaftar.${rekeningDirty ? ' Belum tersimpan — klik Simpan ke Server.' : ''}`;
  }
  const barInfo = $('bhRekBarInfo');
  if (barInfo) {
    barInfo.textContent = `${rekeningList.length} teknisi${rekeningDirty ? ' • belum tersimpan' : ' • tersinkron'}`;
  }
}

async function loadRekeningDariServer() {
  const mine = ++rekeningSeq;
  try {
    const data = await fetchBagiHasilRekening();
    if (mine !== rekeningSeq) return;
    if (!data?.available || !Array.isArray(data.rows)) {
      setRekeningStatus('Mode lokal — data bawaan dipakai; sinkron server tidak tersedia.');
      renderRekening();
      return;
    }
    if (data.rows.length) {
      rekeningList = data.rows.map((r) => ({ nama: String(r.nama ?? ''), norek: String(r.norek ?? '') }));
      rekeningDirty = false;
      const jam = data.updatedAt
        ? new Date(data.updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
        : '';
      setRekeningStatus(`Sinkron dari Neon${jam ? ` • ${jam}` : ''}`);
      renderRekening();
    } else {
      // Server masih kosong: unggah data bawaan otomatis (seperti sinkron
      // awal tarif khusus) supaya list tampil dari server sejak awal.
      setRekeningStatus('Sinkron awal data bawaan ke server…');
      renderRekening();
      await saveRekeningKeServer();
    }
  } catch {
    if (mine !== rekeningSeq) return;
    setRekeningStatus('Mode lokal — data bawaan dipakai; sinkron server tidak tersedia.');
    renderRekening();
  }
}

async function saveRekeningKeServer() {
  const mine = ++rekeningSeq;
  setRekeningMessage('');
  setRekeningStatus('Menyimpan ke server…');
  try {
    const data = await saveBagiHasilRekening(rekeningList);
    if (mine !== rekeningSeq) return;
    if (Array.isArray(data?.rows)) {
      rekeningList = data.rows.map((r) => ({ nama: String(r.nama ?? ''), norek: String(r.norek ?? '') }));
    }
    rekeningDirty = false;
    const jam = data?.updatedAt
      ? new Date(data.updatedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
      : '';
    setRekeningStatus(`Tersimpan di server${jam ? ` • ${jam}` : ''}`);
    renderRekening();
  } catch (error) {
    if (mine !== rekeningSeq) return;
    setRekeningStatus('Belum tersimpan.');
    setRekeningMessage(`${error.message}${error.detail ? ` ${error.detail}` : ''}`);
  }
}

function saveSettings() {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // localStorage diblokir: abaikan.
  }
}

const rupiah = (v) => formatRp(v, false);
const persen = (v) => `${(Math.round(Number(v) * 10) / 10).toLocaleString('id-ID')}%`;
const $ = (id) => els[id];

function unduhCsv(namaBerkas, rows) {
  const sel = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '﻿' + rows.map((r) => r.map(sel).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = namaBerkas;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function pageMarkup() {
  const tarifInput = (label, kategori) => `
    <label class="bh-field"><span>${label} (%)</span>
      <input type="number" class="field__input bh-tarif-input" data-kategori="${kategori}" min="0" max="100" step="0.5">
    </label>`;
  return `
  <div class="bh-page detail">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Bagi Hasil Teknisi</h1>
      </div>
    </div>
    <div class="detail__body bh-body">

      <div class="bh-feature-row">
        <div class="bh-panel bh-feature">
          <span class="bh-feature__label"><strong>Pengaturan Tarif</strong> <span class="bh-hint">persentase per kategori</span></span>
          <button type="button" class="btn btn--quiet btn--small" id="bhOpenTarif">Kelola</button>
        </div>
        <div class="bh-panel bh-feature">
          <span class="bh-feature__label"><strong>Tarif Khusus Teknisi</strong> <span class="bh-hint" id="bhKhususBarInfo">memuat…</span></span>
          <button type="button" class="btn btn--quiet btn--small" id="bhOpenKhusus">Kelola</button>
        </div>
        <div class="bh-panel bh-feature">
          <span class="bh-feature__label"><strong>Data Rekening Teknisi</strong> <span class="bh-hint" id="bhRekBarInfo">memuat…</span></span>
          <button type="button" class="btn btn--quiet btn--small" id="bhOpenRekening">Kelola</button>
        </div>
      </div>

      <dialog id="bhRekDialog" class="bh-rek-dialog" aria-labelledby="bhRekDialogTitle">
        <div class="bh-rek-dialog__head">
          <h2 id="bhRekDialogTitle">Data Rekening Teknisi (A/n &amp; No. Rek.)</h2>
          <button type="button" class="btn btn--quiet btn--small" id="bhCloseRekening">Tutup</button>
        </div>
        <div class="bh-rek-dialog__body">
          <p class="bh-desc">Daftar ini mengisi kolom No. Rek. dan A/n pada sheet FINAL secara otomatis. Perubahan hanya berlaku setelah <strong>Simpan ke Server</strong> — setelah itu daftar yang sama dipakai semua perangkat.</p>
          <div class="bh-grid" style="margin-top:10px;">
            <label class="bh-field"><span>Nama teknisi (A/n)</span>
              <input type="text" id="bhRekNamaBaru" class="field__input" placeholder="Nama sesuai rekening" autocomplete="off">
            </label>
            <label class="bh-field"><span>No. Rekening (BSI)</span>
              <input type="text" id="bhRekNorekBaru" class="field__input" inputmode="numeric" placeholder="10 digit" autocomplete="off">
            </label>
          </div>
          <div class="bh-actions">
            <button type="button" class="btn btn--quiet" id="bhAddRekening">Tambah</button>
            <button type="button" class="btn" id="bhSaveRekening">Simpan ke Server</button>
          </div>
          <label class="bh-field" style="margin-top:10px;"><span>Cari nama / no. rekening</span>
            <input type="search" id="bhRekCari" class="field__input" placeholder="Ketik nama atau nomor…" autocomplete="off">
          </label>
          <div class="bh-table-wrap bh-rek-tablewrap" style="margin-top:10px;">
            <table class="bh-table">
              <thead><tr><th>Nama Teknisi (A/n)</th><th>No. Rekening</th><th></th></tr></thead>
              <tbody id="bhRekDataBody"></tbody>
            </table>
          </div>
          <p class="bh-hint" id="bhRekCount" style="margin-top:8px;"></p>
          <p class="bh-hint" id="bhRekSyncStatus" style="margin-top:2px;"></p>
          <div class="bh-message" id="bhRekMsg" hidden></div>
        </div>
      </dialog>

      <section class="bh-panel">
        <h2>Sumber Data Penjualan</h2>
        <p class="bh-desc">Pilih sumber data: unggah berkas penjualan XLSX/CSV, atau tarik langsung dari Accurate berdasarkan cabang dan rentang tanggal. Hanya baris berkategori <strong>JASA</strong> yang dihitung.</p>
        <div class="bh-source-switch">
          <button type="button" class="btn bh-source-btn" data-source="file" aria-pressed="true">Unggah berkas</button>
          <button type="button" class="btn btn--quiet bh-source-btn" data-source="accurate" aria-pressed="false">Tarik dari Accurate</button>
        </div>

        <div id="bhSourceFile" style="margin-top:12px;">
          <div class="bh-grid">
            <label class="bh-field"><span>Berkas penjualan</span>
              <input type="file" id="bhFile" class="field__input" accept=".xlsx,.xlsm,.csv,.gz,.txt">
            </label>
          </div>
        </div>

        <div id="bhSourceAccurate" style="margin-top:12px;" hidden>
          <div class="bh-grid">
            <label class="bh-field"><span>Cabang</span>
              <select id="bhAccBranch" class="field__input"><option value="">Memuat cabang…</option></select>
            </label>
            ${dateFieldMarkup('bhAccFrom', 'Dari tanggal', '', { id: 'bhAccFrom' })}
            ${dateFieldMarkup('bhAccTo', 'Sampai tanggal', '', { id: 'bhAccTo' })}
          </div>
          <details class="bh-acc-fields">
            <summary>Pemetaan field khusus (opsional)</summary>
            <p class="bh-desc" style="margin-top:8px;">Isi nama field Accurate (<code>charField1</code> … <code>charField10</code>) bila teknisi, kerusakan, merk, tipe, atau admin tersimpan di field lain. Kosongkan untuk deteksi otomatis teknisi dan kolom lain dikosongkan.</p>
            <div class="bh-grid">
              <label class="bh-field"><span>Field teknisi</span>
                <input type="text" id="bhAccFieldTeknisi" class="field__input bh-acc-field" placeholder="charField3" autocomplete="off">
              </label>
              <label class="bh-field"><span>Field kerusakan utama</span>
                <input type="text" id="bhAccFieldKerusakan" class="field__input bh-acc-field" placeholder="charField5" autocomplete="off">
              </label>
              <label class="bh-field"><span>Field merk unit</span>
                <input type="text" id="bhAccFieldMerk" class="field__input bh-acc-field" placeholder="charField6" autocomplete="off">
              </label>
              <label class="bh-field"><span>Field tipe unit</span>
                <input type="text" id="bhAccFieldTipe" class="field__input bh-acc-field" placeholder="charField7" autocomplete="off">
              </label>
              <label class="bh-field"><span>Field nama admin</span>
                <input type="text" id="bhAccFieldAdmin" class="field__input bh-acc-field" placeholder="charField4" autocomplete="off">
              </label>
            </div>
          </details>
          <div class="bh-actions">
            <button type="button" class="btn" id="bhAccPull">Tarik sekarang</button>
            <span class="bh-hint" id="bhAccInfo"></span>
          </div>
          <div class="bh-message" id="bhAccStatus" hidden></div>
        </div>

        <div class="bh-grid" style="margin-top:12px;">
          <label class="bh-check"><input type="checkbox" id="bhDedup" checked> Buang kiriman ulang (duplikat)</label>
        </div>
        <p class="bh-hint" id="bhFileStatus">Belum ada sumber data.</p>
        <div class="bh-message bh-message--error" id="bhGagal" hidden></div>
        <div id="bhCatatan" style="margin-top:12px;" hidden>
          <div class="bh-table-wrap"><table class="bh-table">
            <thead><tr><th>Berkas</th><th>Bagian</th><th>Cabang</th><th>Dari</th><th>Catatan</th><th class="bh-num">Baris</th></tr></thead>
            <tbody id="bhCatatanBody"></tbody>
          </table></div>
        </div>
        <div id="bhManual" hidden>
          <p class="bh-desc" style="margin-top:12px;">Bagian berikut belum ketahuan cabangnya — isi manual:</p>
          <div class="bh-grid" id="bhManualForm"></div>
          <div class="bh-actions"><button type="button" class="btn" id="bhManualApply">Terapkan Nama Cabang</button></div>
        </div>
      </section>

      <dialog id="bhTarifDialog" class="bh-rek-dialog bh-rek-dialog--narrow" aria-labelledby="bhTarifDialogTitle">
        <div class="bh-rek-dialog__head">
          <h2 id="bhTarifDialogTitle">Pengaturan Tarif Bagi Hasil</h2>
          <button type="button" class="btn btn--quiet btn--small" id="bhCloseTarif">Tutup</button>
        </div>
        <div class="bh-rek-dialog__body">
        <p class="bh-desc" style="margin-top:8px;">Ubah angka sesuai kebijakan; seluruh perhitungan langsung menyesuaikan. Pengaturan tersimpan di browser ini.</p>
        <div class="bh-grid">
          ${tarifInput('Interface', 'Interface')}
          ${tarifInput('Normal', 'Normal')}
          ${tarifInput('Mati Total', 'Mati Total')}
          ${tarifInput('Promo', 'Promo')}
          <label class="bh-field"><span>Tanpa kata kunci (%)</span>
            <input type="number" id="bhTarifLainnya" class="field__input" min="0" max="100" step="0.5">
          </label>
          <label class="bh-field"><span>Tarif pembanding (%)</span>
            <input type="number" id="bhTarifPembanding" class="field__input" min="0" max="100" step="0.5">
          </label>
        </div>
        <div class="bh-grid">
          <label class="bh-field"><span>Kalau satu nama mengandung 2 kata kunci, yang menang</span>
            <select id="bhPrioritas" class="field__input">
              <option>Normal</option><option>Promo</option><option>Mati Total</option><option>Interface</option>
            </select>
          </label>
          <label class="bh-field"><span>Jasa yang tidak dihitung (satu pola per baris)</span>
            <textarea id="bhPola" class="field__input" spellcheck="false"></textarea>
          </label>
        </div>
        <p class="bh-desc">Cabang yang kualifikasinya dibaca dari KERUSAKAN UTAMA:</p>
        <div id="bhAcuan" style="display:flex; flex-wrap:wrap; gap:8px 16px;"></div>
        <div class="bh-actions"><button type="button" class="btn btn--quiet" id="bhResetTarif">Kembalikan ke tarif awal</button></div>
        </div>
      </dialog>

      <dialog id="bhKhususDialog" class="bh-rek-dialog" aria-labelledby="bhKhususDialogTitle">
        <div class="bh-rek-dialog__head">
          <h2 id="bhKhususDialogTitle">Tarif Khusus per Teknisi</h2>
          <button type="button" class="btn btn--quiet btn--small" id="bhCloseKhusus">Tutup</button>
        </div>
        <div class="bh-rek-dialog__body">
        <p class="bh-desc" style="margin-top:8px;">Teknisi di tabel ini memakai persentase sendiri per kategori; kolom yang dikosongkan ikut tarif umum. Nama dicocokkan sama persis atau lewat awalan.</p>
        <nav class="bh-subtabs" id="bhKhususTabs" aria-label="Kelompok tarif"></nav>
        <div class="bh-table-wrap bh-rek-tablewrap" style="margin-top:10px;">
          <table class="bh-table">
            <thead><tr><th>Nama Teknisi</th><th class="bh-num">Interface (%)</th><th class="bh-num">Normal (%)</th><th class="bh-num">Mati Total (%)</th><th class="bh-num">Promo (%)</th><th class="bh-num">Lainnya (%)</th><th></th></tr></thead>
            <tbody id="bhKhususBody"></tbody>
          </table>
        </div>
        <p class="bh-hint" id="bhKhususCount" style="margin-top:8px;"></p>
        <p class="bh-hint" id="bhSyncStatus" style="margin-top:2px;"></p>
        <div class="bh-actions">
          <button type="button" class="btn btn--quiet" id="bhAddKhusus">Tambah Teknisi</button>
          <button type="button" class="btn btn--quiet" id="bhDownloadKhusus">Unduh Daftar (CSV)</button>
          <label class="bh-check">Ganti dari CSV
            <input type="file" id="bhUploadKhusus" accept=".csv,text/csv">
          </label>
          <button type="button" class="btn btn--quiet" id="bhResetKhusus">Daftar awal</button>
        </div>
        <div class="bh-message" id="bhKhususMsg" hidden></div>
        </div>
      </dialog>

      <section class="bh-panel" id="bhFilters" hidden>
        <h2>Periode &amp; Cabang</h2>
        <div class="bh-grid">
          <label class="bh-field"><span>Periode penggajian (cutoff 24 s/d 23)</span>
            <select id="bhPeriode" class="field__input"></select>
          </label>
          <label class="bh-field"><span>Cabang</span>
            <select id="bhCabangFilter" class="field__input"></select>
          </label>
          <label class="bh-check" style="align-self:end; padding-bottom:10px;">
            <input type="checkbox" id="bhHideNoName"> Sembunyikan baris tanpa nama teknisi
          </label>
        </div>
        <p class="bh-hint" id="bhFilterNote"></p>
        <div class="bh-actions">
          <button type="button" class="btn" id="bhDlXlsx">Unduh Excel (Template + RAW + FINAL)</button>
          <span class="bh-hint" id="bhXlsxStatus"></span>
        </div>
      </section>

      <div id="bhResults" hidden>
        <div class="bh-kpis" id="bhKpis"></div>

        <section class="bh-panel" style="margin-top:12px;">
          <h2>Rekap Bagi Hasil per Teknisi &amp; Cabang</h2>
          <div class="bh-grid" style="margin-top:10px;">
            <label class="bh-field"><span>Cari nama teknisi / cabang</span>
              <input type="text" id="bhRekSearch" class="field__input" placeholder="Ketik nama…">
            </label>
          </div>
          <div class="bh-table-wrap"><table class="bh-table">
            <thead><tr><th>Nama Teknisi</th><th>Cabang</th><th class="bh-num">Baris</th><th class="bh-num">Omzet Jasa</th><th class="bh-num">Bagi Hasil (Aturan)</th><th class="bh-num" id="bhFlatLabel">Pembanding</th><th class="bh-num">Selisih</th><th class="bh-num">Efektif %</th></tr></thead>
            <tbody id="bhRekBody"></tbody>
          </table></div>
          <div class="bh-actions">
            <button type="button" class="btn btn--quiet" id="bhDl1">Unduh Rekap Teknisi per Cabang (CSV)</button>
            <button type="button" class="btn btn--quiet" id="bhDl2">Unduh Rekap per Teknisi (CSV)</button>
          </div>
        </section>

        <section class="bh-panel" style="margin-top:12px;">
          <h2>Rekap per Cabang</h2>
          <div class="bh-table-wrap" style="margin-top:10px;"><table class="bh-table">
            <thead><tr><th>Cabang</th><th class="bh-num">Baris</th><th class="bh-num">Omzet Jasa</th><th class="bh-num">Bagi Hasil (Aturan)</th><th class="bh-num">Pembanding</th><th class="bh-num">Selisih</th><th class="bh-num">Efektif %</th></tr></thead>
            <tbody id="bhRekCabBody"></tbody>
          </table></div>
          <div class="bh-actions"><button type="button" class="btn btn--quiet" id="bhDl3">Unduh Rekap Cabang (CSV)</button></div>
        </section>

        <section class="bh-panel" style="margin-top:12px;">
          <h2>15 Teknisi Teratas</h2>
          <p class="bh-desc">(hitam = aturan, abu = pembanding)</p>
          <div class="bh-bars" id="bhTopBars"></div>
        </section>

        <section class="bh-panel" style="margin-top:12px;">
          <h2>Komposisi Omzet per Tarif</h2>
          <div class="bh-stack" id="bhStack"></div>
          <div class="bh-table-wrap"><table class="bh-table">
            <thead><tr><th>Kategori Tarif</th><th class="bh-num">Omzet</th><th class="bh-num">Bagi Hasil</th><th class="bh-num">Efektif %</th></tr></thead>
            <tbody id="bhKomposisiBody"></tbody>
          </table></div>
        </section>

        <section class="bh-panel" style="margin-top:12px;">
          <h2>Detail Transaksi Jasa</h2>
          <p class="bh-hint" id="bhDetailNote"></p>
          <div class="bh-table-wrap" style="margin-top:10px;"><table class="bh-table">
            <thead><tr><th>Tanggal</th><th>No Faktur</th><th>Cabang</th><th>Teknisi</th><th>Barang</th><th>Tarif</th><th class="bh-num">Total</th><th class="bh-num">Bagi Hasil</th></tr></thead>
            <tbody id="bhDetailBody"></tbody>
          </table></div>
        </section>
      </div>

      <p class="bh-hint" id="bhEmpty">Unggah berkas atau tarik dari Accurate untuk mulai menghitung.</p>
    </div>
  </div>`;
}

function manualKey(r) {
  return `${r.__BERKAS__}|${r.__BAGIAN__ ?? ''}`;
}

function mentahSiap() {
  return mentah.map((r) => {
    const cab = manualCabang.get(manualKey(r));
    return cab ? { ...r, CABANG: cab } : r;
  });
}

function recompute() {
  const siap = mentahSiap();
  const deduped = $('bhDedup').checked ? dedupMentah(siap) : { rows: siap, nDibuang: 0 };
  nDedupDibuang = deduped.nDibuang;
  cleanedRows = bersihkanBaris(deduped.rows);
  hitung = hitungTarif(cleanedRows, settings);
  buildFilterOptions();
  applyFilters();
  renderFileStatus();
}

function recomputeHits() {
  hitung = hitungTarif(cleanedRows, settings);
  buildFilterOptions();
  applyFilters();
}

function renderFileStatus() {
  const el = $('bhFileStatus');
  if (!hitung) { el.textContent = 'Belum ada sumber data.'; return; }
  const cab = new Set(cleanedRows.map((r) => r.CABANG)).size;
  const sumber = sumberTeks || '1 berkas';
  el.textContent = `${sumber} · ${cab} cabang · ${hitung.rows.length.toLocaleString('id-ID')} baris jasa`
    + (nDedupDibuang ? ` · ${nDedupDibuang.toLocaleString('id-ID')} baris duplikat dibuang` : '');
}

function renderCatatan() {
  const wrap = $('bhCatatan');
  wrap.hidden = !catatanBerkas.length;
  $('bhCatatanBody').innerHTML = catatanBerkas.map((c) => {
    const key = `${c.Berkas}|${c.Bagian === '—' ? '' : c.Bagian}`;
    const manual = manualCabang.get(key);
    return `<tr><td>${escapeHtml(c.Berkas)}</td><td>${escapeHtml(c.Bagian)}</td><td>${escapeHtml(manual ?? c.Cabang)}</td><td>${escapeHtml(manual ? 'isian manual' : c.Dari)}</td><td>${escapeHtml(manual ? '' : c.Catatan)}</td><td class="bh-num">${c.Baris.toLocaleString('id-ID')}</td></tr>`;
  }).join('');

  const perlu = catatanBerkas.filter((c) => {
    const key = `${c.Berkas}|${c.Bagian === '—' ? '' : c.Bagian}`;
    return !manualCabang.has(key) && c.Cabang === LABEL_TANPA_CABANG;
  });
  $('bhManual').hidden = !perlu.length;
  $('bhManualForm').innerHTML = perlu.map((c) => {
    const label = c.Berkas + (c.Bagian !== '—' ? ` [${c.Bagian}]` : '');
    const key = `${c.Berkas}|${c.Bagian === '—' ? '' : c.Bagian}`;
    return `<label class="bh-field"><span>${escapeHtml(label)}</span>
      <input type="text" class="field__input bh-manual-input" data-manual-key="${escapeHtml(key)}" placeholder="Nama cabang"></label>`;
  }).join('');
}

function buildFilterOptions() {
  const rows = hitung?.rows ?? [];
  const dates = rows.map((r) => r.TGL).filter(Boolean);
  let periodeList = [];
  if (dates.length) {
    const tMin = dates.reduce((a, b) => (b < a ? b : a));
    const tMax = dates.reduce((a, b) => (b > a ? b : a));
    periodeList = daftarPeriodeGaji(tMin, tMax);
  }
  const prevPeriode = $('bhPeriode').value;
  const opts = ['<option value="all">Semua Periode (tanpa cutoff)</option>']
    .concat(periodeList.map((p) => {
      const v = `${p.tahun}-${String(p.bulan).padStart(2, '0')}`;
      return `<option value="${v}">${escapeHtml(labelPeriode(p.bulan, p.tahun))}</option>`;
    }));
  $('bhPeriode').innerHTML = opts.join('');
  const lastVal = periodeList.length
    ? `${periodeList[periodeList.length - 1].tahun}-${String(periodeList[periodeList.length - 1].bulan).padStart(2, '0')}`
    : 'all';
  $('bhPeriode').value = [...$('bhPeriode').options].some((o) => o.value === prevPeriode) ? prevPeriode : lastVal;

  const prevCab = $('bhCabangFilter').value;
  const cabList = [...new Set(rows.map((r) => r.CABANG))].sort();
  $('bhCabangFilter').innerHTML = ['Semua Cabang', ...cabList]
    .map((c) => `<option>${escapeHtml(c)}</option>`).join('');
  $('bhCabangFilter').value = cabList.includes(prevCab) || prevCab === 'Semua Cabang' ? prevCab : 'Semua Cabang';

  const acuanSet = new Set(['CONDET', ...cabList, ...(settings.cabangAcuanKerusakan ?? [])]);
  $('bhAcuan').innerHTML = [...acuanSet].sort().map((c) => `
    <label class="bh-check"><input type="checkbox" class="bh-acuan-input" value="${escapeHtml(c)}"
      ${(settings.cabangAcuanKerusakan ?? []).includes(c) ? 'checked' : ''}> ${escapeHtml(c)}</label>`).join('');
}

function applyFilters() {
  if (!hitung) return;
  const perVal = $('bhPeriode').value;
  const periode = perVal && perVal !== 'all'
    ? { bulan: Number(perVal.slice(5, 7)), tahun: Number(perVal.slice(0, 4)) }
    : null;
  const cabang = $('bhCabangFilter').value || 'Semua Cabang';
  const { jasa, jasaTampil, periodeTxt, tagFile } = filterJasa(hitung.rows, {
    periode, cabang, sembunyikanTanpaTeknisi: $('bhHideNoName').checked,
  });
  lastFilter = { jasa, jasaTampil, periodeTxt, tagFile, periode, cabang };
  $('bhFilters').hidden = !hitung.rows.length;
  $('bhResults').hidden = !jasa.length;
  $('bhDlXlsx').disabled = !jasa.length;
  $('bhEmpty').hidden = jasa.length > 0;
  $('bhEmpty').textContent = hitung.rows.length
    ? 'Tidak ada transaksi jasa pada periode/cabang tersebut.'
    : 'Unggah berkas atau tarik dari Accurate untuk mulai menghitung.';

  const notes = [];
  notes.push(`Tarif aktif: ${KATEGORI_ORDER.slice(0, 4).map((k) => `${k} ${settings.tarif[k]}%`).join(' · ')} · Lainnya ${settings.tarifLainnya}% · pembanding flat ${settings.tarifPembanding}% · prioritas bentrok: ${settings.prioritas}`);
  if (hitung.nKecuali) notes.push(`Dikecualikan: ${hitung.nKecuali.toLocaleString('id-ID')} baris jasa senilai ${rupiah(hitung.omzetKecuali)} tidak ikut dihitung.`);
  if ((settings.cabangAcuanKerusakan ?? []).length) notes.push(`Acuan KERUSAKAN UTAMA dipakai untuk cabang: ${settings.cabangAcuanKerusakan.join(', ')}.`);
  if (settings.tabelKhusus?.length) {
    const tanpa = hitung.namaKhususTanpaPadanan;
    notes.push(`Tarif khusus: ${settings.tabelKhusus.filter((r) => String(r['Nama Teknisi'] ?? '').trim()).length} teknisi terdaftar, mempengaruhi ${hitung.nKhususTerpengaruh.toLocaleString('id-ID')} baris jasa.`
      + (tanpa.length ? ` Belum ada padanannya di data: ${tanpa.slice(0, 5).join(', ')}${tanpa.length > 5 ? `, dan ${tanpa.length - 5} lainnya` : ''}.` : ''));
  }
  notes.push(`Periode: ${periodeTxt}`);
  $('bhFilterNote').textContent = notes.join(' ');
  $('bhFlatLabel').textContent = `Pembanding ${settings.tarifPembanding}%`;
  renderResults();
}

function renderResults() {
  if (!lastFilter) return;
  const { jasa, jasaTampil } = lastFilter;
  const kpi = ringkasanKpi(jasa);
  const kartu = [
    ['Omzet Jasa', formatRp(kpi.omzet), `${kpi.baris.toLocaleString('id-ID')} baris`, false],
    ['Bagi Hasil (Aturan)', formatRp(kpi.bagiHasil), `${kpi.omzet ? (kpi.bagiHasil / kpi.omzet * 100).toFixed(1).replace('.', ',') : '0'}% dari omzet jasa`, true],
    [`Pembanding Flat ${settings.tarifPembanding}%`, formatRp(kpi.flat), `omzet jasa × ${settings.tarifPembanding}%`, false],
    ['Selisih', formatRp(kpi.selisih), kpi.selisih > 0 ? 'aturan lebih besar' : kpi.selisih < 0 ? 'flat lebih besar' : 'sama', false],
    ['Jumlah Teknisi', kpi.jumlahTeknisi.toLocaleString('id-ID'), `rata-rata ${formatRp(kpi.jumlahTeknisi ? kpi.bagiHasil / kpi.jumlahTeknisi : 0)}/teknisi`, false],
    ['Omzet Tanpa Nama Teknisi', formatRp(kpi.omzetTanpaNama), `${kpi.barisTanpaNama.toLocaleString('id-ID')} baris`, false],
  ];
  $('bhKpis').innerHTML = kartu.map(([label, value, sub, utama]) => `
    <div class="bh-kpi${utama ? ' bh-kpi--utama' : ''}">
      <div class="bh-kpi__label">${escapeHtml(label)}</div>
      <div class="bh-kpi__value">${escapeHtml(value)}</div>
      <div class="bh-kpi__sub">${escapeHtml(sub)}</div>
    </div>`).join('');

  const cari = ($('bhRekSearch').value ?? '').trim().toUpperCase();
  const rek = rekapTeknisiCabang(jasaTampil);
  const rekView = cari
    ? rek.filter((r) => `${r['Nama Teknisi']} ${r.Cabang}`.toUpperCase().includes(cari))
    : rek;
  $('bhRekBody').innerHTML = rekView.length ? rekView.map((r) => `
    <tr><td>${escapeHtml(r['Nama Teknisi'])}</td><td>${escapeHtml(r.Cabang)}</td>
    <td class="bh-num">${r.Baris.toLocaleString('id-ID')}</td><td class="bh-num">${rupiah(r['Omzet Jasa'])}</td>
    <td class="bh-num">${rupiah(r['Bagi Hasil (Aturan)'])}</td><td class="bh-num">${rupiah(r.Pembanding)}</td>
    <td class="bh-num">${rupiah(r.Selisih)}</td><td class="bh-num">${persen(r['Efektif %'])}</td></tr>`).join('')
    : '<tr><td colspan="8">Tidak ada data.</td></tr>';

  $('bhRekCabBody').innerHTML = rekapCabang(jasaTampil).map((r) => `
    <tr><td>${escapeHtml(r.Cabang)}</td><td class="bh-num">${r.Baris.toLocaleString('id-ID')}</td>
    <td class="bh-num">${rupiah(r['Omzet Jasa'])}</td><td class="bh-num">${rupiah(r['Bagi Hasil (Aturan)'])}</td>
    <td class="bh-num">${rupiah(r.Pembanding)}</td><td class="bh-num">${rupiah(r.Selisih)}</td><td class="bh-num">${persen(r['Efektif %'])}</td></tr>`).join('')
    || '<tr><td colspan="7">Tidak ada data.</td></tr>';

  const gabungan = new Map();
  for (const r of jasaTampil) {
    if (!gabungan.has(r.TEKNISI)) gabungan.set(r.TEKNISI, { bh: 0, flat: 0 });
    const g = gabungan.get(r.TEKNISI);
    g.bh += r.BAGI_HASIL; g.flat += r.FLAT;
  }
  const top = [...gabungan.entries()].map(([nama, g]) => ({ nama, ...g }))
    .sort((a, b) => b.bh - a.bh).slice(0, 15);
  const maxBh = Math.max(1, ...top.map((t) => Math.max(t.bh, t.flat)));
  $('bhTopBars').innerHTML = top.length ? top.map((t) => `
    <div class="bh-bar-row">
      <div class="bh-bar-row__name" title="${escapeHtml(t.nama)}">${escapeHtml(t.nama)}</div>
      <div class="bh-bar-track">
        <div class="bh-bar" style="width:${Math.max(1, (t.bh / maxBh) * 100)}%"></div>
        <div class="bh-bar bh-bar--flat" style="width:${Math.max(1, (t.flat / maxBh) * 100)}%"></div>
      </div>
      <div class="bh-bar-row__vals">${formatRp(t.bh)}<br>${formatRp(t.flat)}</div>
    </div>`).join('') : '<p class="bh-hint">Tidak ada data.</p>';

  const warnaStack = ['#171717', '#525252', '#8a8a8a', '#b5b5b5', '#d4d4d4'];
  const perKat = KATEGORI_ORDER.map((kat, i) => {
    const items = jasa.filter((r) => r.TARIF_LABEL === kat);
    return {
      kat, warna: warnaStack[i],
      omzet: items.reduce((a, r) => a + r['TOTAL HARGA'], 0),
      bh: items.reduce((a, r) => a + r.BAGI_HASIL, 0),
    };
  });
  const totalKat = perKat.reduce((a, k) => a + k.omzet, 0) || 1;
  $('bhStack').innerHTML = perKat.map((k) => `<div style="width:${(k.omzet / totalKat) * 100}%; background:${k.warna}" title="${escapeHtml(k.kat)}"></div>`).join('');
  $('bhKomposisiBody').innerHTML = perKat.map((k) => `
    <tr><td><span style="display:inline-block;width:10px;height:10px;border-radius:2px;background:${k.warna};margin-right:6px;"></span>${escapeHtml(k.kat)}</td>
    <td class="bh-num">${rupiah(k.omzet)}</td><td class="bh-num">${rupiah(k.bh)}</td>
    <td class="bh-num">${k.omzet ? persen((k.bh / k.omzet) * 100) : '0%'}</td></tr>`).join('');

  const detail = [...jasaTampil].sort((a, b) => (a.TGL ?? 0) - (b.TGL ?? 0));
  $('bhDetailNote').textContent = detail.length > 200
    ? `Menampilkan 200 pertama dari ${detail.length.toLocaleString('id-ID')} transaksi.`
    : `${detail.length.toLocaleString('id-ID')} transaksi.`;
  $('bhDetailBody').innerHTML = detail.slice(0, 200).map((r) => `
    <tr><td>${r.TGL ? `${r.TGL.getFullYear()}-${String(r.TGL.getMonth() + 1).padStart(2, '0')}-${String(r.TGL.getDate()).padStart(2, '0')}` : '-'}</td>
    <td>${escapeHtml(r['NO FAKTUR'])}</td><td>${escapeHtml(r.CABANG)}</td><td>${escapeHtml(r.TEKNISI)}</td>
    <td>${escapeHtml(r.BARANG)}</td><td>${escapeHtml(r.TARIF_LABEL)} (${persen(r.TARIF * 100)})</td>
    <td class="bh-num">${rupiah(r['TOTAL HARGA'])}</td><td class="bh-num">${rupiah(r.BAGI_HASIL)}</td></tr>`).join('')
    || '<tr><td colspan="8">Tidak ada data.</td></tr>';
}

function syncSettingsInputs() {
  root.querySelectorAll('.bh-tarif-input').forEach((el) => {
    el.value = settings.tarif[el.dataset.kategori] ?? '';
  });
  $('bhTarifLainnya').value = settings.tarifLainnya;
  $('bhTarifPembanding').value = settings.tarifPembanding;
  $('bhPrioritas').value = settings.prioritas;
  $('bhPola').value = (settings.polaKecuali ?? []).join('\n');
  $('bhDedup').checked = true;
}

const tarifSig = (r) =>
  KATEGORI_ORDER.map((k) => {
    const v = r?.[k];
    return v == null || v === '' ? '—' : String(Number(v));
  }).join('/');

const tarifSigLabel = (sig) => {
  if (sig === '20/20/25/—/20') return 'Tarif 20%';
  if (sig === '—/35.5/40.5/—/—') return 'Tarif 35,5%';
  if (sig === '—/—/—/—/—') return 'Belum diatur';
  return `Tarif ${sig.replaceAll('/', ' · ')}`;
};

function renderKhususTabs(rows) {
  const el = $('bhKhususTabs');
  if (!el) return;
  const groups = new Map();
  for (const r of rows) {
    const sig = tarifSig(r);
    groups.set(sig, (groups.get(sig) ?? 0) + 1);
  }
  if (khususTab !== 'semua' && !groups.has(khususTab)) khususTab = 'semua';
  const ordered = [...groups.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = rows.length;
  el.innerHTML = `
    <button type="button" class="bh-subtab${khususTab === 'semua' ? ' bh-subtab--on' : ''}" data-khusus-tab="semua">Semua<span class="bh-subtab-count">${total}</span></button>
    ${ordered.map(([sig, n]) => `<button type="button" class="bh-subtab${khususTab === sig ? ' bh-subtab--on' : ''}" data-khusus-tab="${escapeHtml(sig)}">${escapeHtml(tarifSigLabel(sig))}<span class="bh-subtab-count">${n}</span></button>`).join('')}`;
}

function renderKhusus() {
  const body = $('bhKhususBody');
  const allRows = (settings.tabelKhusus ?? []).map((r, i) => ({ r, i }));
  const namedRows = allRows.filter((entry) => String(entry.r['Nama Teknisi'] ?? '').trim());
  renderKhususTabs(namedRows.map((e) => e.r));
  // Baris tanpa nama selalu tampil (sedang diisi), sisanya sesuai tab aktif.
  const visible = khususTab === 'semua'
    ? allRows
    : allRows.filter(
        (entry) => !String(entry.r['Nama Teknisi'] ?? '').trim() || tarifSig(entry.r) === khususTab
      );
  body.innerHTML = visible.map(({ r, i }) => `
    <tr>
      <td><input type="text" class="field__input bh-khusus-input--nama" data-khusus="${i}" data-field="Nama Teknisi" value="${escapeHtml(r['Nama Teknisi'] ?? '')}"></td>
      ${KATEGORI_ORDER.map((k) => `<td class="bh-num"><input type="number" class="field__input bh-khusus-input" data-khusus="${i}" data-field="${k}" min="0" max="100" step="0.5" value="${r[k] ?? ''}" placeholder="—"></td>`).join('')}
      <td><button type="button" class="bh-del" data-del-khusus="${i}" aria-label="Hapus baris">×</button></td>
    </tr>`).join('') || '<tr><td colspan="7">Tidak ada teknisi pada kelompok tarif ini.</td></tr>';
  const n = namedRows.length;
  $('bhKhususCount').textContent = `${n} teknisi terdaftar di daftar tarif khusus.`;
  const barInfo = $('bhKhususBarInfo');
  if (barInfo) barInfo.textContent = `${n} teknisi terdaftar`;
}

function khususMsg(teks, isError = false) {
  const el = $('bhKhususMsg');
  el.textContent = teks;
  el.classList.toggle('bh-message--error', isError);
  el.hidden = !teks;
}

function unduhRekap(kind) {
  if (!lastFilter) return;
  const { jasaTampil, tagFile } = lastFilter;
  if (kind === 1) {
    const rows = [['Nama Teknisi', 'Cabang', 'Bagi Hasil (Aturan)', 'Omzet Jasa', 'Pembanding', 'Selisih', 'Baris', 'Efektif %']];
    for (const r of rekapTeknisiCabang(jasaTampil)) {
      rows.push([r['Nama Teknisi'], r.Cabang, Math.round(r['Bagi Hasil (Aturan)']), Math.round(r['Omzet Jasa']), Math.round(r.Pembanding), Math.round(r.Selisih), r.Baris, r['Efektif %']]);
    }
    unduhCsv(`bagi_hasil_teknisi_cabang_${tagFile}.csv`, rows);
  } else if (kind === 2) {
    const gab = new Map();
    for (const r of jasaTampil) {
      if (!gab.has(r.TEKNISI)) gab.set(r.TEKNISI, { cabang: new Set(), omzet: 0, bh: 0, flat: 0 });
      const g = gab.get(r.TEKNISI);
      g.cabang.add(r.CABANG); g.omzet += r['TOTAL HARGA']; g.bh += r.BAGI_HASIL; g.flat += r.FLAT;
    }
    const rows = [['Nama Teknisi', 'Cabang', 'Bagi Hasil (Aturan)', 'Omzet Jasa', 'Pembanding', 'Selisih']];
    for (const [nama, g] of [...gab.entries()].sort((a, b) => b[1].bh - a[1].bh)) {
      rows.push([nama, [...g.cabang].sort().join(', '), Math.round(g.bh), Math.round(g.omzet), Math.round(g.flat), Math.round(g.bh - g.flat)]);
    }
    unduhCsv(`bagi_hasil_teknisi_${tagFile}.csv`, rows);
  } else {
    const rows = [['Cabang', 'Bagi Hasil (Aturan)', 'Omzet Jasa', 'Pembanding', 'Selisih', 'Baris', 'Efektif %']];
    for (const r of rekapCabang(jasaTampil)) {
      rows.push([r.Cabang, Math.round(r['Bagi Hasil (Aturan)']), Math.round(r['Omzet Jasa']), Math.round(r.Pembanding), Math.round(r.Selisih), r.Baris, r['Efektif %']]);
    }
    unduhCsv(`bagi_hasil_cabang_${tagFile}.csv`, rows);
  }
}

const isoLocal = (date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

function loadAccPrefs() {
  try {
    const raw = window.localStorage.getItem(ACC_PREF_KEY);
    return raw ? (JSON.parse(raw) ?? {}) : {};
  } catch {
    return {};
  }
}

function accFieldsFromInputs() {
  return {
    teknisi: ($('bhAccFieldTeknisi')?.value ?? '').trim(),
    kerusakan: ($('bhAccFieldKerusakan')?.value ?? '').trim(),
    merk: ($('bhAccFieldMerk')?.value ?? '').trim(),
    tipe: ($('bhAccFieldTipe')?.value ?? '').trim(),
    admin: ($('bhAccFieldAdmin')?.value ?? '').trim(),
  };
}

function saveAccPrefs() {
  try {
    window.localStorage.setItem(ACC_PREF_KEY, JSON.stringify({
      branch: $('bhAccBranch')?.value ?? '',
      fields: accFieldsFromInputs(),
    }));
  } catch {
    // localStorage diblokir: abaikan.
  }
}

function setAccStatus(teks, isError = false) {
  const el = $('bhAccStatus');
  if (!el) return;
  el.textContent = teks;
  el.hidden = !teks;
  el.classList.toggle('bh-message--error', Boolean(isError));
}

function setSource(mode) {
  root?.querySelectorAll('.bh-source-btn').forEach((btn) => {
    const active = btn.dataset.source === mode;
    btn.classList.toggle('btn', active);
    btn.classList.toggle('btn--quiet', !active);
    btn.setAttribute('aria-pressed', String(active));
  });
  if ($('bhSourceFile')) $('bhSourceFile').hidden = mode !== 'file';
  if ($('bhSourceAccurate')) $('bhSourceAccurate').hidden = mode !== 'accurate';
}

async function loadAccBranches() {
  branches = await fetchBranches();
  const select = $('bhAccBranch');
  if (!select) return;

  if (!branches.length) {
    select.innerHTML = '<option value="">Cabang belum tersedia</option>';
    $('bhAccInfo').textContent = 'Daftar cabang belum bisa dimuat dari server.';
    return;
  }

  select.innerHTML = branches
    .map((branch) => `<option value="${escapeHtml(branch.id)}">${escapeHtml(branch.name ?? branch.id)}</option>`)
    .join('');

  const prefs = loadAccPrefs();
  if (prefs.branch && branches.some((branch) => branch.id === prefs.branch)) {
    select.value = prefs.branch;
  }
  const fields = prefs.fields ?? {};
  $('bhAccFieldTeknisi').value = fields.teknisi ?? '';
  $('bhAccFieldKerusakan').value = fields.kerusakan ?? '';
  $('bhAccFieldMerk').value = fields.merk ?? '';
  $('bhAccFieldTipe').value = fields.tipe ?? '';
  $('bhAccFieldAdmin').value = fields.admin ?? '';
}

async function pullAccurate() {
  if (accBusy) return;

  const branch = $('bhAccBranch').value;
  const from = $('bhAccFrom').value;
  const to = $('bhAccTo').value;

  if (!branch) { setAccStatus('Pilih cabang dulu.', true); return; }
  if (!from || !to) { setAccStatus('Isi tanggal awal dan akhir dulu.', true); return; }
  if (from > to) { setAccStatus('Tanggal awal harus sebelum tanggal akhir.', true); return; }

  saveAccPrefs();
  const branchName = branches.find((item) => item.id === branch)?.name ?? branch;
  accBusy = true;
  $('bhAccPull').disabled = true;
  $('bhAccInfo').textContent = '';
  setAccStatus(`Mengambil daftar faktur ${branchName}…`);

  try {
    const daftar = await fetchBagiHasilInvoices(branch, from, to);
    if (!root) return;
    const numbers = [...new Set(
      (Array.isArray(daftar.invoices) ? daftar.invoices : [])
        .map((invoice) => String(invoice.number ?? '').trim())
        .filter(Boolean)
    )];

    if (!numbers.length) {
      setAccStatus(`Tidak ada faktur penjualan ${branchName} pada rentang tersebut.`);
      return;
    }

    const rows = [];
    const problems = [];
    let technicianField = '';
    let tanpaRincian = 0;

    for (let start = 0; start < numbers.length; start += ACC_BATCH) {
      const batch = numbers.slice(start, start + ACC_BATCH);
      const selesai = Math.min(start + ACC_BATCH, numbers.length);
      setAccStatus(`Mengambil rincian faktur ${selesai.toLocaleString('id-ID')} / ${numbers.length.toLocaleString('id-ID')}…`);
      const hasil = await fetchBagiHasilRows(branch, batch, accFieldsFromInputs());
      rows.push(...(Array.isArray(hasil.rows) ? hasil.rows : []));
      problems.push(...(Array.isArray(hasil.problems) ? hasil.problems : []));
      tanpaRincian += Number(hasil.tanpaRincian) || 0;
      technicianField = hasil.technicianField || technicianField;
      if (!root) return;
    }

    if (!root) return;
    const deteksi = deteksiCabangBagian({ namaSheet: branchName, namaBerkas: branchName });
    const cabang = deteksi.cabang || branchName.toUpperCase();
    const namaSumber = `Accurate · ${branchName}`;

    mentah = rows.map((row) => ({
      ...row,
      CABANG: cabang,
      __BERKAS__: namaSumber,
      __BAGIAN__: '',
    }));
    firstBagian = {
      headers: rows.length ? Object.keys(rows[0]) : ACC_HEADERS,
      rows: rows.map((row) => ({ ...row })),
    };
    catatanBerkas = [{
      Berkas: namaSumber,
      Bagian: '—',
      Cabang: cabang,
      Dari: 'tarikan Accurate',
      Catatan: `${from} s/d ${to} · ${numbers.length.toLocaleString('id-ID')} faktur`,
      Baris: mentah.length,
    }];
    gagalBerkas = problems.map((problem) => ({
      nama: namaSumber,
      pesan: `Faktur ${problem.number}: ${problem.message}`,
    }));
    manualCabang = new Map();
    sumberTeks = `${namaSumber} · ${numbers.length.toLocaleString('id-ID')} faktur`;

    const gagalEl = $('bhGagal');
    if (gagalBerkas.length) {
      gagalEl.textContent = gagalBerkas.map((item) => item.pesan).join('\n');
      gagalEl.hidden = false;
    } else {
      gagalEl.hidden = true;
    }

    renderCatatan();

    if (mentah.length) {
      recompute();
      const infoTeknisi = technicianField ? ` Field teknisi: ${technicianField}.` : '';
      setAccStatus(`Selesai: ${rows.length.toLocaleString('id-ID')} baris dari ${numbers.length.toLocaleString('id-ID')} faktur`
        + `${tanpaRincian ? `, ${tanpaRincian.toLocaleString('id-ID')} tanpa rincian` : ''}`
        + `${problems.length ? `, ${problems.length.toLocaleString('id-ID')} faktur gagal` : ''}.${infoTeknisi}`);
    } else {
      hitung = null;
      $('bhFileStatus').textContent = 'Tidak ada baris yang terbaca.';
      setAccStatus('Tidak ada baris yang terbaca dari faktur tersebut.', true);
    }
  } catch (err) {
    setAccStatus(`Gagal menarik data: ${err?.message ?? err}`, true);
  } finally {
    accBusy = false;
    if ($('bhAccPull')) $('bhAccPull').disabled = false;
  }
}

export function renderBagiHasilPage(container) {
  disposeBagiHasilPage();
  root = container;
  root.innerHTML = pageMarkup();
  els = {};
  for (const node of root.querySelectorAll('[id]')) els[node.id] = node;
  controller = new AbortController();
  const on = (node, type, handler) => node?.addEventListener(type, handler, { signal: controller.signal });

  syncSettingsInputs();
  renderKhusus();
  renderCatatan();

  const sekarang = new Date();
  $('bhAccFrom').value = isoLocal(new Date(sekarang.getFullYear(), sekarang.getMonth(), 1));
  $('bhAccTo').value = isoLocal(sekarang);
  initDatePickers(root);
  syncDatePickers(root);
  void loadAccBranches();
  void syncKhususDariServer();
  void loadRekeningDariServer();
  renderRekening();

  on($('bhFile'), 'change', async () => {
    const file = $('bhFile').files?.[0];
    if (!file) return;
    $('bhFileStatus').textContent = `Membaca ${file.name}…`;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const hasil = await bacaBerkasPenjualan(file.name, bytes);
      mentah = hasil.mentah;
      sumberTeks = file.name;
      firstBagian = hasil.bagian?.[0] ?? null;
      catatanBerkas = hasil.catatan;
      gagalBerkas = hasil.gagal;
      manualCabang = new Map();
      const gagalEl = $('bhGagal');
      if (gagalBerkas.length) {
        gagalEl.textContent = gagalBerkas.map((g) => g.pesan).join('\n');
        gagalEl.hidden = false;
      } else {
        gagalEl.hidden = true;
      }
      renderCatatan();
      if (mentah.length) recompute();
      else { hitung = null; $('bhFileStatus').textContent = 'Tidak ada baris yang terbaca.'; }
    } catch (err) {
      $('bhFileStatus').textContent = `Gagal membaca berkas: ${err?.message ?? err}`;
    }
  });

  on($('bhDedup'), 'change', () => { if (mentah.length) recompute(); });

  on($('bhAccPull'), 'click', () => { void pullAccurate(); });

  on($('bhAddRekening'), 'click', () => {
    const nama = String($('bhRekNamaBaru')?.value ?? '').trim().replace(/\s+/g, ' ');
    const norek = String($('bhRekNorekBaru')?.value ?? '').replace(/\D/g, '');
    if (!nama) { setRekeningMessage('Isi nama teknisi (A/n) dulu.'); return; }
    if (!/^\d{8,20}$/.test(norek)) { setRekeningMessage('No. rekening harus 8-20 digit angka.'); return; }
    if (rekeningList.some((r) => kunciRekening(r.nama) === kunciRekening(nama))) {
      setRekeningMessage(`Nama "${nama}" sudah ada di daftar.`);
      return;
    }
    rekeningList.push({ nama, norek });
    rekeningDirty = true;
    $('bhRekNamaBaru').value = '';
    $('bhRekNorekBaru').value = '';
    setRekeningMessage('');
    setRekeningStatus('Belum tersimpan — klik Simpan ke Server.');
    renderRekening();
  });

  on($('bhRekDataBody'), 'input', (event) => {
    const namaInput = event.target.closest?.('[data-rek-nama]');
    const norekInput = event.target.closest?.('[data-rek-norek]');
    const input = namaInput ?? norekInput;
    if (!input) return;
    const entry = rekeningList[Number(input.dataset.rekNama ?? input.dataset.rekNorek)];
    if (!entry) return;
    if (namaInput) entry.nama = namaInput.value;
    else entry.norek = norekInput.value;
    rekeningDirty = true;
    setRekeningStatus('Belum tersimpan — klik Simpan ke Server.');
    const count = $('bhRekCount');
    if (count && !String($('bhRekCari')?.value ?? '').trim()) {
      count.textContent = `${rekeningList.length} teknisi terdaftar. Belum tersimpan — klik Simpan ke Server.`;
    }
  });

  on($('bhRekCari'), 'input', () => renderRekening());

  on($('bhRekDataBody'), 'click', (event) => {
    const button = event.target.closest?.('[data-rek-del]');
    if (!button) return;
    const idx = Number(button.dataset.rekDel);
    const entry = rekeningList[idx];
    if (!entry) return;
    if (!window.confirm(`Hapus rekening ${entry.nama} (${entry.norek}) dari daftar?`)) return;
    rekeningList.splice(idx, 1);
    rekeningDirty = true;
    setRekeningStatus('Belum tersimpan — klik Simpan ke Server.');
    renderRekening();
  });

  on($('bhSaveRekening'), 'click', () => { void saveRekeningKeServer(); });

  on($('bhOpenRekening'), 'click', () => {
    const dialog = $('bhRekDialog');
    if (dialog && !dialog.open) dialog.showModal();
  });

  on($('bhCloseRekening'), 'click', () => $('bhRekDialog')?.close());

  const wireDialog = (openId, dialogId, closeId) => {
    on($(openId), 'click', () => {
      const dialog = $(dialogId);
      if (dialog && !dialog.open) dialog.showModal();
    });
    on($(closeId), 'click', () => $(dialogId)?.close());
    $(dialogId)?.addEventListener('click', (event) => {
      if (event.target === $(dialogId)) $(dialogId).close();
    }, { signal: controller.signal });
  };
  wireDialog('bhOpenTarif', 'bhTarifDialog', 'bhCloseTarif');
  wireDialog('bhOpenKhusus', 'bhKhususDialog', 'bhCloseKhusus');

  on($('bhKhususTabs'), 'click', (event) => {
    const tab = event.target.closest?.('[data-khusus-tab]');
    if (!tab) return;
    khususTab = tab.dataset.khususTab;
    renderKhusus();
  });

  $('bhRekDialog')?.addEventListener('click', (event) => {
    if (event.target === $('bhRekDialog')) $('bhRekDialog').close();
  }, { signal: controller.signal });
  on($('bhAccBranch'), 'change', saveAccPrefs);
  root.querySelectorAll('.bh-acc-field').forEach((el) => on(el, 'change', saveAccPrefs));

  on($('bhManualApply'), 'click', () => {
    let berubah = false;
    root.querySelectorAll('.bh-manual-input').forEach((el) => {
      const v = el.value.trim().toUpperCase();
      if (v) { manualCabang.set(el.dataset.manualKey, v); berubah = true; }
    });
    if (berubah) {
      renderCatatan();
      recompute();
    }
  });

  on(root, 'change', (event) => {
    const t = event.target;
    if (t.classList?.contains('bh-tarif-input')) {
      settings.tarif[t.dataset.kategori] = Number(t.value) || 0;
    } else if (t.id === 'bhTarifLainnya') {
      settings.tarifLainnya = Number(t.value) || 0;
    } else if (t.id === 'bhTarifPembanding') {
      settings.tarifPembanding = Number(t.value) || 0;
    } else if (t.id === 'bhPrioritas') {
      settings.prioritas = t.value;
    } else if (t.id === 'bhPola') {
      settings.polaKecuali = t.value.split('\n').map((s) => s.trim()).filter(Boolean);
    } else if (t.classList?.contains('bh-acuan-input')) {
      const set = new Set(settings.cabangAcuanKerusakan ?? []);
      if (t.checked) set.add(t.value); else set.delete(t.value);
      settings.cabangAcuanKerusakan = [...set];
    } else if (t.id === 'bhPeriode' || t.id === 'bhCabangFilter' || t.id === 'bhHideNoName') {
      applyFilters();
      return;
    } else if (t.dataset?.khusus !== undefined && t.dataset?.field) {
      const idx = Number(t.dataset.khusus);
      const field = t.dataset.field;
      if (field === 'Nama Teknisi') settings.tabelKhusus[idx]['Nama Teknisi'] = t.value;
      else settings.tabelKhusus[idx][field] = t.value === '' ? null : Number(t.value);
      markKhususChanged();
      khususMsg('');
      if (hitung) recomputeHits();
      return;
    } else {
      return;
    }
    saveSettings();
    if (hitung) recomputeHits();
  });

  on(root, 'input', (event) => {
    if (event.target.id === 'bhRekSearch') renderResults();
  });

  on(root, 'click', (event) => {
    const sourceBtn = event.target.closest?.('.bh-source-btn');
    if (sourceBtn) {
      setSource(sourceBtn.dataset.source);
      return;
    }
    const del = event.target.closest?.('[data-del-khusus]');
    if (del) {
      settings.tabelKhusus.splice(Number(del.dataset.delKhusus), 1);
      markKhususChanged();
      renderKhusus();
      if (hitung) recomputeHits();
    }
  });

  on($('bhAddKhusus'), 'click', () => {
    settings.tabelKhusus.push({ 'Nama Teknisi': '', Interface: null, Normal: null, 'Mati Total': null, Promo: null, Lainnya: null });
    markKhususChanged();
    renderKhusus();
    const namaInputs = root.querySelectorAll('.bh-khusus-input--nama');
    namaInputs[namaInputs.length - 1]?.focus();
  });

  on($('bhResetTarif'), 'click', () => {
    const bawaan = pengaturanBawaan();
    settings.tarif = bawaan.tarif;
    settings.tarifLainnya = bawaan.tarifLainnya;
    settings.tarifPembanding = bawaan.tarifPembanding;
    settings.prioritas = bawaan.prioritas;
    settings.polaKecuali = bawaan.polaKecuali;
    settings.cabangAcuanKerusakan = bawaan.cabangAcuanKerusakan;
    saveSettings();
    syncSettingsInputs();
    buildFilterOptions();
    if (hitung) recomputeHits();
  });

  on($('bhResetKhusus'), 'click', () => {
    settings.tabelKhusus = pengaturanBawaan().tabelKhusus;
    markKhususChanged();
    renderKhusus();
    khususMsg('Daftar tarif khusus kembali ke daftar awal.');
    if (hitung) recomputeHits();
  });

  on($('bhDownloadKhusus'), 'click', () => {
    const rows = [KOLOM_TARIF_KHUSUS.slice()];
    for (const r of settings.tabelKhusus ?? []) rows.push(KOLOM_TARIF_KHUSUS.map((k) => r[k] ?? ''));
    unduhCsv('tarif_khusus_teknisi.csv', rows);
  });

  on($('bhUploadKhusus'), 'change', async () => {
    const file = $('bhUploadKhusus').files?.[0];
    if (!file) return;
    try {
      const text = new TextDecoder('utf-8').decode(await file.arrayBuffer());
      const matrix = parseCsvText(text);
      const headers = (matrix[0] ?? []).map((h) => String(h).replace(/^\uFEFF/, '').trim());
      const kurang = KOLOM_TARIF_KHUSUS.filter((k) => !headers.includes(k));
      if (kurang.length) {
        khususMsg(`CSV tidak terbaca: kolom tidak ditemukan — ${kurang.join(', ')}`, true);
        return;
      }
      const idx = Object.fromEntries(headers.map((h, i) => [h, i]));
      settings.tabelKhusus = matrix.slice(1).map((row) => {
        const out = { 'Nama Teknisi': String(row[idx['Nama Teknisi']] ?? '').trim() };
        for (const k of KATEGORI_ORDER) {
          const v = String(row[idx[k]] ?? '').trim();
          out[k] = v === '' ? null : Number(v);
        }
        return out;
      }).filter((r) => r['Nama Teknisi']);
      markKhususChanged();
      renderKhusus();
      khususMsg(`Daftar tarif khusus diganti dari ${file.name} (${settings.tabelKhusus.length} teknisi).`);
      if (hitung) recomputeHits();
    } catch (err) {
      khususMsg(`CSV tidak terbaca: ${err?.message ?? err}`, true);
    }
  });

  on($('bhDl1'), 'click', () => unduhRekap(1));
  on($('bhDl2'), 'click', () => unduhRekap(2));
  on($('bhDl3'), 'click', () => unduhRekap(3));

  on($('bhDlXlsx'), 'click', async () => {
    if (!lastFilter) return;
    const status = $('bhXlsxStatus');
    status.textContent = 'Menyiapkan Excel…';
    try {
      let templateLayout = null;
      try {
        const res = await fetch('assets/bagi-hasil-template.xlsx');
        if (res.ok) {
          const buf = await res.arrayBuffer();
          const wb = await readXlsxWorkbook(buf);
          const headers = (wb.sheets['Rincian Faktur Penjualan']?.[0] ?? []).map((c) => c?.v ?? null);
          const cacheDefinitionXml = await readZipText(buf, 'xl/pivotCache/pivotCacheDefinition1.xml');
          const tableXml = await readZipText(buf, 'xl/pivotTables/pivotTable1.xml');
          const stylesXml = await readZipText(buf, 'xl/styles.xml');
          const dxfsXml = /<dxfs[\s\S]*?<\/dxfs>/.exec(stylesXml ?? '')?.[0];
          if (headers.length && cacheDefinitionXml && tableXml) {
            templateLayout = { headers, cacheDefinitionXml, tableXml, dxfsXml };
          }
        }
      } catch {
        templateLayout = null;
      }
      const berkas = namaBerkasUnduhan({
        jasaTampil: lastFilter.jasaTampil,
        periode: lastFilter.periode,
        cabangFilter: lastFilter.cabang,
      });
      const bytes = await buildBagiHasilWorkbook({
        jasaTampil: lastFilter.jasaTampil,
        settings,
        periodeTxt: lastFilter.periodeTxt,
        namaCabangFile: berkas.namaCabangFile,
        rincian: firstBagian ? { headers: firstBagian.headers, rows: firstBagian.rows } : null,
        templateLayout,
        rekeningList,
      });
      const url = URL.createObjectURL(new Blob([bytes], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }));
      const a = document.createElement('a');
      a.href = url;
      a.download = berkas.namaFile;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const cek = cekRekening((lastFilter.jasaTampil ?? []).map((r) => ({ 'Nama Teknisi': r.TEKNISI })), rekeningList);
      status.textContent = `Excel ${berkas.namaFile} siap. Rekening terisi otomatis untuk ${cek.matched.length} teknisi.` +
        (cek.unmatched.length ? ` Belum ketemu (isi manual): ${cek.unmatched.slice(0, 8).join(', ')}${cek.unmatched.length > 8 ? '…' : ''}.` : '');
    } catch (err) {
      status.textContent = `Gagal membuat Excel: ${err?.message ?? err}`;
    }
  });
}

export function disposeBagiHasilPage() {
  window.clearTimeout(syncTimer);
  syncTimer = 0;
  controller?.abort();
  controller = null;
  root = null;
  els = {};
  mentah = [];
  catatanBerkas = [];
  gagalBerkas = [];
  manualCabang = new Map();
  cleanedRows = [];
  firstBagian = null;
  hitung = null;
  lastFilter = null;
  nDedupDibuang = 0;
  khususDirty = false;
  lastSyncedJson = '';
  branches = [];
  sumberTeks = '';
  accBusy = false;
  rekeningList = REKENING_TEKNISI.map((r) => ({ ...r }));
  rekeningDirty = false;
  rekeningSeq += 1;
  khususTab = 'semua';
}
