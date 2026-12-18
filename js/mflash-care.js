// Tool MFlash Care: satu halaman untuk rekap jasa qc, jurnal per tanggal,
// XLSX jurnal, dan TXT Bulk Transfer. Tidak bergantung pada halaman lain.

import {
  fetchBranches, fetchReport, fetchItemRecap, fetchCoa, saveCoaRoles, importJournal
} from './api.js';
import { dateFieldMarkup, initDatePickers, syncDatePickers } from './date-picker.js';
import { downloadBlob } from './tool-shared.js';
import { manualJournalToRows } from '../lib/journal-core.js';
import { buildCareRows, buildBulkTxt, findOpsAccount } from '../lib/bulk-care.js';

const STORE_KEY = 'mgi.mflash-care.v1';
const BRANCH_PREF_KEY = 'finance-mgi.branches';

const MONTH_KEY = {
  jan: 0, feb: 1, mar: 2, apr: 3,
  mei: 4, may: 4, jun: 5, jul: 6,
  agu: 7, aug: 7, sep: 8, okt: 9, oct: 9,
  nov: 10, des: 11, dec: 11
};

let root = null;
let els = {};
let controller = null;
let floatingEls = [];

const state = {
  from: '', to: '', branches: [], keyword: 'jasa qc',
  groups: [], bulkRows: [], activeBulkTab: '', fileId: '', uploadDate: '',
  imported: new Set(),
  status: 'idle', message: '', busy: false
};

let massImporting = false;

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Sama dengan lib/recap.js, tapi lokal supaya tidak mengimpor modul server.
function parseKeywords(raw) {
  const seen = new Set();
  const words = [];
  for (const part of String(raw ?? '').split(/[;\n]+/)) {
    const word = part.trim().slice(0, 40);
    if (!word) continue;
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);
    if (words.length >= 5) break;
  }
  return words;
}

function dateKey(value) {
  const text = String(value ?? '').trim();
  let match = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(text);
  if (match) {
    const month = MONTH_KEY[match[2].toLowerCase().slice(0, 3)] ?? 0;
    return Date.UTC(Number(match[3]), month, Number(match[1]));
  }
  match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (match) return Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  return Number.MAX_SAFE_INTEGER;
}

function toIso(value) {
  const key = dateKey(value);
  if (!Number.isFinite(key) || key === Number.MAX_SAFE_INTEGER) return '';
  return new Date(key).toISOString().slice(0, 10);
}

function todayIso() {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function fileDateLabel(iso) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(iso)) ? iso.slice(8, 10) + '-' + iso.slice(5, 7) + '-' + iso.slice(0, 4) : 'nodate';
}

// Tool ini sengaja tidak menyimpan pekerjaan. Data hanya hidup selama halaman
// dibuka; kalau keluar atau refresh, semua kembali kosong.
function resetState() {
  state.from = '';
  state.to = '';
  state.branches = [];
  state.keyword = 'jasa qc';
  state.groups = [];
  state.bulkRows = [];
  state.activeBulkTab = '';
  state.fileId = '';
  state.uploadDate = todayIso();
  state.imported = new Set();
  state.status = 'idle';
  state.message = 'Siap.';
  state.busy = false;
}

function writeStore() {
  // Tidak ada penyimpanan. Fungsi ini dipertahankan supaya pemanggil lama
  // tidak perlu diubah, tetapi hanya menghapus data lama bila masih ada.
  try { localStorage.removeItem(STORE_KEY); } catch { /* abaikan */ }
}

function readStoredBranches() {
  try {
    const parsed = JSON.parse(localStorage.getItem(BRANCH_PREF_KEY) ?? 'null');
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

function saveStoredBranches(ids) {
  const unique = [...new Set((ids ?? []).map(String))];
  try {
    if (unique.length) localStorage.setItem(BRANCH_PREF_KEY, JSON.stringify(unique));
    else localStorage.removeItem(BRANCH_PREF_KEY);
  } catch { /* localStorage diblokir: abaikan */ }
}

function setStatus(message, busy = false) {
  state.message = message;
  state.busy = busy;

  // Selalu cari elemen di DOM saat dipanggil: Modal/loading dipindah ke body
  // dan render() mengganti seluruh isi root, jadi referensi lama mudah basi.
  const status = document.getElementById('mcStatus');
  if (status) {
    status.textContent = message;
    status.dataset.tone = busy ? 'busy' : '';
  }
  const loading = document.getElementById('mcLoading');
  if (loading) loading.hidden = !busy;
  const loadingText = document.getElementById('mcLoadingText');
  if (loadingText) loadingText.textContent = message;

  const run = document.getElementById('mcRun');
  if (run) run.disabled = busy;
  const makeBulk = document.getElementById('mcMakeBulk');
  if (makeBulk) makeBulk.disabled = busy || !state.groups.length;
  const txt = document.getElementById('mcTxt');
  if (txt) txt.disabled = busy || !state.bulkRows.length;
}

function pageMarkup() {
  const branches = state.branches.length
    ? state.branches
    : [];
  const branchOptions = (els.allBranches ?? []).map((branch) => `
    <label><input type="checkbox" name="mc-branch" value="${esc(branch.id)}"${branches.includes(branch.id) ? ' checked' : ''}> ${esc(branch.name || branch.id)}</label>
  `).join('') || '<span class="mc-muted">Daftar cabang belum dimuat.</span>';

  return `<div class="mflash-care detail">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">MFlash Care</h1>
      </div>
    </div>
    <div class="detail__body">
      <section class="panel mc-panel">
        <form class="filters mc-filters" id="mcForm" novalidate>
          ${dateFieldMarkup('from', 'Dari tanggal', state.from)}
          ${dateFieldMarkup('to', 'Sampai tanggal', state.to)}
          <button type="button" class="btn-icon mc-settings" data-action="mc-accounts" title="Pengaturan akun per cabang" aria-label="Pengaturan akun per cabang"><span class="hi hi--settings" style="width:18px;height:18px" aria-hidden="true"></span></button>
          <div class="field field--wide">
            <label class="field__label" for="mcKeyword">Nama barang</label>
            <input class="field__input" id="mcKeyword" name="mcKeyword" type="search" value="${esc(state.keyword)}" placeholder="mis. jasa qc" autocomplete="off" spellcheck="false">
            <p class="field__hint">Default <strong>jasa qc</strong>, tetap bisa diubah.</p>
          </div>
          <div class="field field--wide">
            <span class="field__label">Cabang</span>
            <div class="branch-picker" id="mcBranches">${branchOptions}</div>
            <div class="branch-picker__actions">
              <button type="button" class="btn btn--quiet btn--small" data-action="mc-all">Pilih semua</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="mc-none">Kosongkan</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="mc-save-branches">Simpan</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="mc-load-branches">Muat tersimpan</button>
            </div>
          </div>
          <div class="filters__actions">
            <button type="submit" class="btn" id="mcRun">Tarik data</button>
            <button type="button" class="btn btn--quiet" id="mcReset" data-action="mc-reset">Reset</button>
          </div>
        </form>
        <p class="mc-status" id="mcStatus" role="status" aria-live="polite">Siap.</p>
      </section>

      <section class="panel mc-panel">
        <div class="mc-panel__head">
          <h2>1. Rekap &amp; Jurnal</h2>
        </div>
        <div id="mcJournal">${journalMarkup()}</div>
        <div class="mc-section-foot">
          <button type="button" class="btn" id="mcMakeBulk" data-action="mc-bulk">Buat Bulk Transfer</button>
        </div>
      </section>

      <section class="panel mc-panel">
        <div class="mc-panel__head"><h2>2. Bulk Transfer — MFLASH CARE</h2></div>
        <div class="mc-params">
          <label>Upload File ID <input class="field__input" id="mcFileId" value="${esc(state.fileId)}"></label>
          <label>Upload Date ${dateFieldMarkup('mcUploadDate', 'Upload Date', state.uploadDate, { id: 'mcUploadDate' })}</label>
          <span class="mc-summary" id="mcBulkSummary">${bulkSummaryMarkup()}</span>
          <button type="button" class="btn" id="mcTxt" data-action="mc-txt">Unduh TXT</button>
        </div>
        <div id="mcBulkTable">${bulkTableMarkup()}</div>
      </section>

    </div>

    <div id="mcAccountsModal" class="mc-modal" hidden>
      <div class="mc-modal__card">
        <div class="mc-modal__head">
          <strong>Pengaturan akun per cabang</strong>
          <button type="button" class="btn-icon" data-action="mc-accounts-close" aria-label="Tutup">&times;</button>
        </div>
        <p class="field__hint">Diisi sekali per cabang. Akun dipakai sebagai Debit/Kredit jurnal otomatis.</p>
        <div id="mcAccounts">${accountsMarkup()}</div>
        <button type="button" class="btn" data-action="mc-save-roles">Simpan akun</button>
      </div>
    </div>

    <div id="mcImportModal" class="mc-modal" hidden>
      <div class="mc-modal__card mc-modal__card--success">
        <div class="mc-modal__head">
          <strong id="mcImportTitle">Impor jurnal berhasil</strong>
          <button type="button" class="btn-icon" data-action="mc-import-close" aria-label="Tutup">&times;</button>
        </div>
        <p class="field__hint" id="mcImportDetail"></p>
        <button type="button" class="btn" data-action="mc-import-close">Tutup</button>
      </div>
    </div>

    <div id="mcConfirmModal" class="mc-modal" hidden>
      <div class="mc-modal__card">
        <div class="mc-modal__head">
          <strong>Jurnalkan semua cabang?</strong>
          <button type="button" class="btn-icon" data-action="mc-confirm-close" aria-label="Tutup">&times;</button>
        </div>
        <div class="field__hint" id="mcConfirmDetail"></div>
        <div class="mc-confirm-actions">
          <button type="button" class="btn btn--quiet" data-action="mc-confirm-close">Batal</button>
          <button type="button" class="btn" data-action="mc-confirm-yes">Ya, jurnalkan semua</button>
        </div>
      </div>
    </div>

    <div id="mcLoading" class="mc-loading" hidden>
      <div class="mc-loading__box"><span class="mc-spinner"></span><span id="mcLoadingText">Menarik data…</span></div>
    </div>
  </div>`;
}

function journalMarkup() {
  if (!state.groups.length) return '<p class="mc-muted">Belum ada rekap. Isi tanggal/cabang lalu klik <strong>Tarik data</strong>.</p>';
  const readyGroups = state.groups.filter((group) => (group.entries ?? []).some((entry) => entry.lines?.length));
  const pendingCount = readyGroups.filter((group) => !state.imported.has(group.id)).length;
  const importedCount = readyGroups.length - pendingCount;
  const toolbar = `<div class="mc-journal-actions">
      <button type="button" class="btn" data-action="mc-import-all"${!pendingCount || massImporting ? ' disabled' : ''}>${
        massImporting ? 'Menjurnalkan…' : pendingCount ? `Jurnalkan Semua Cabang (${pendingCount})` : 'Semua Cabang Terjurnal'
      }</button>
      <span class="mc-muted">${importedCount}/${readyGroups.length} cabang terimpor</span>
    </div>`;
  return toolbar + state.groups.map((group) => {
    const entries = group.entries ?? [];
    const total = entries.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
    const rows = entries.map((entry, index) => `
      <tr>
        <td>${esc(entry.date || '-')}</td>
        <td><input class="mc-input" data-entry="${esc(group.id)}" data-index="${index}" data-field="memo" value="${esc(entry.memo)}"></td>
        <td><input class="mc-input" data-entry="${esc(group.id)}" data-index="${index}" data-field="amount" inputmode="decimal" value="${esc(entry.amount)}"></td>
        <td class="mc-locked" title="${esc(group.debit || '')}">${esc(group.debit || '-')}</td>
        <td class="mc-locked" title="${esc(group.credit || '')}">${esc(group.credit || '-')}</td>
        <td class="mc-import-cell">
          <button type="button" class="btn-icon mc-import" data-action="mc-import" data-branch="${esc(group.id)}" title="Impor jurnal ke Accurate" aria-label="Impor jurnal ke Accurate untuk ${esc(group.name)}"${state.imported.has(group.id) ? ' disabled' : ''}><span class="hi hi--database" style="width:16px;height:16px" aria-hidden="true"></span></button>
          ${state.imported.has(group.id) ? '<span class="mc-import-ok" title="Sudah diimpor ke Accurate" aria-label="Sudah diimpor">&check;</span>' : ''}
        </td>
      </tr>`).join('');

    return `<div class="mc-branch">
      <div class="mc-branch__head"><strong>${esc(group.name)}</strong><span>Rp ${formatNumber(total)}</span></div>
      ${rows
        ? `<div class="table-wrap"><table class="data-table"><thead><tr>
            <th>Tanggal</th><th>Keterangan</th><th>Nominal</th><th>Debit</th><th>Kredit</th><th></th>
          </tr></thead><tbody>${rows}</tbody></table></div>`
        : '<p class="mc-muted">Tidak ada barang yang cocok untuk cabang ini.</p>'}
      ${!group.debit || !group.credit
        ? '<p class="mc-warn">Akun JASA_QC_DEBIT / JASA_QC_KREDIT belum diisi untuk cabang ini.</p>'
        : ''}
    </div>`;
  }).join('');
}

function bulkSummaryMarkup() {
  const result = buildBulkTxt({ fileId: state.fileId, date: state.uploadDate, rows: state.bulkRows });
  return `Num of Record <strong>${result.numRecord}</strong> · Total Amount <strong>Rp ${formatNumber(result.totalAmt)}</strong>`;
}

function bulkTableMarkup() {
  if (!state.bulkRows.length) return '<p class="mc-muted">Belum ada baris Bulk. Klik <strong>Buat Bulk Transfer</strong>.</p>';

  const codes = [...new Set(state.bulkRows.map((row) => row.group).filter(Boolean))];
  const tabs = codes.map((code) => {
    const group = state.groups.find((item) => findOpsAccount(item.name || item.id)?.code === code);
    return { code, name: group?.name ?? code };
  });
  if (!tabs.some((tab) => tab.code === state.activeBulkTab)) state.activeBulkTab = tabs[0]?.code ?? '';

  const rows = state.bulkRows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.group === state.activeBulkTab);
  const tabMarkup = tabs.map((tab) => `
    <button type="button" class="mc-tab${tab.code === state.activeBulkTab ? ' active' : ''}" data-action="mc-bulk-tab" data-code="${esc(tab.code)}">${esc(tab.name)} <small>${state.bulkRows.filter((row) => row.group === tab.code).length}</small></button>
  `).join('');

  return `<div class="mc-tabs" role="tablist">${tabMarkup}</div>
    <div class="table-wrap mc-bulk-table"><table class="data-table"><thead><tr>
      <th>Transaksi</th><th>Sumber &rarr; Tujuan</th><th>Penerima</th><th>Nominal</th><th></th>
    </tr></thead><tbody>${rows.map(({ row, index }) => `
      <tr>
        <td><span class="mc-bulk-kind">${esc(row.subject)}</span><small>${esc(row.type)}</small></td>
        <td class="mc-bulk-route" title="${esc(row.srcAcct)} → ${esc(row.dest)}">${esc(row.srcAcct)} <span>&rarr;</span> ${esc(row.dest)}</td>
        <td class="mc-bulk-benef" title="${esc(row.benefName)}">${esc(row.benefName)}</td>
        <td><input class="mc-input" data-bulk="${index}" inputmode="decimal" value="${esc(row.amount ?? '')}"></td>
        <td><button type="button" class="btn btn--quiet btn--small" data-action="mc-drop-bulk" data-index="${index}" title="Hapus baris" aria-label="Hapus baris">&times;</button></td>
      </tr>`).join('')}</tbody></table></div>`;
}

function accountsMarkup() {
  if (!state.groups.length) return '<p class="mc-muted">Tarik data dulu untuk melihat cabang.</p>';
  return state.groups.map((group) => `
    <div class="mc-account-row">
      <strong>${esc(group.name)}</strong>
      <label>Debit <input class="mc-input" data-role-branch="${esc(group.id)}" data-role="JASA_QC_DEBIT" value="${esc(group.debit || '')}" placeholder="Kode akun"></label>
      <label>Kredit <input class="mc-input" data-role-branch="${esc(group.id)}" data-role="JASA_QC_KREDIT" value="${esc(group.credit || '')}" placeholder="Kode akun"></label>
    </div>`).join('');
}

const formatNumber = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat('id-ID').format(number) : '';
};

function render() {
  if (!root) return;
  for (const node of floatingEls) node.remove();
  floatingEls = [];

  root.innerHTML = pageMarkup();
  els = {};
  for (const node of root.querySelectorAll('[id]')) els[node.id] = node;

  // Modal dan loading dipindah ke body supaya tidak tertimpa picker cabang.
  for (const node of [els.accountsModal, els.importModal, els.loading]) {
    if (node) floatingEls.push(document.body.appendChild(node));
  }

  initDatePickers(root);
  syncDatePickers(root);
  setStatus(state.message, state.busy);
}

function groupByDate(rows, matches) {
  const dateIndex = 1;
  const numberIndex = 0;
  const groups = new Map();
  for (const row of rows ?? []) {
    if (!Array.isArray(row)) continue;
    const date = String(row[dateIndex] ?? '').trim();
    if (!groups.has(date)) groups.set(date, { date, amount: 0 });
    const match = matches.get(String(row[numberIndex] ?? ''));
    if (match) groups.get(date).amount += Number(match.total) || 0;
  }
  return [...groups.values()].sort((left, right) => dateKey(left.date) - dateKey(right.date));
}

async function loadData() {
  if (state.busy) return;
  if (!state.from || !state.to) {
    setStatus('Pilih tanggal dulu.');
    return;
  }
  if (!state.branches.length) {
    setStatus('Pilih minimal satu cabang.');
    return;
  }
  const keywords = parseKeywords(state.keyword);
  if (!keywords.length) {
    setStatus('Isi nama barang, misalnya jasa qc.');
    return;
  }

  setStatus('Menarik daftar faktur dan rekap barang…', true);
  render();
  try {
    const [report, recap] = await Promise.all([
      fetchReport('faktur-penjualan', '*', { from: state.from, to: state.to }, state.branches),
      fetchItemRecap({ branches: state.branches, from: state.from, to: state.to, q: state.keyword })
    ]);

    const sourceGroups = (report.groups ?? []).filter((group) => !group.error);
    const groups = [];
    for (const [index, group] of sourceGroups.entries()) {
      setStatus(`Menarik COA ${index + 1}/${sourceGroups.length}: ${group.name}`, true);
      const matches = new Map(Object.entries(recap.matches?.[group.id] ?? {}));
      let coa = null;
      try { coa = await fetchCoa(group.id); } catch { /* dipakai pengaturan manual nanti */ }
      const roles = coa?.roles ?? {};
      const debit = String(roles.JASA_QC_DEBIT?.code ?? '');
      const credit = String(roles.JASA_QC_KREDIT?.code ?? '');
      const entries = groupByDate(group.rows, matches)
        .map((day) => ({
          date: toIso(day.date),
          memo: 'adj jasa qc',
          amount: Math.round(Number(day.amount) || 0)
        }))
        .filter((entry) => entry.date && entry.amount > 0)
        .map((entry) => ({
          ...entry,
          lines: debit && credit
            ? [
              { accountCode: debit, side: 'DB', amount: entry.amount },
              { accountCode: credit, side: 'CR', amount: entry.amount }
            ]
            : []
        }));

      groups.push({
        id: group.id, name: group.name, entries,
        debit, credit, accounts: coa?.accounts ?? []
      });
    }

    setStatus('Menyusun jurnal per tanggal…', true);
    state.groups = groups;
    state.bulkRows = [];
    state.activeBulkTab = '';
    writeStore();
    setStatus(`Selesai: ${groups.length} cabang, ${groups.reduce((sum, item) => sum + item.entries.length, 0)} tanggal.`);
    render();
  } catch (error) {
    setStatus(error?.detail || error?.message || 'Gagal menarik data.');
    render();
  }
}

function syncForm() {
  if (!els.mcForm) return;
  const data = new FormData(els.mcForm);
  state.from = String(data.get('from') ?? '');
  state.to = String(data.get('to') ?? '');
  state.keyword = String(data.get('mcKeyword') ?? '').trim();
  state.branches = data.getAll('mc-branch').map(String);
  if (!state.keyword) state.keyword = 'jasa qc';
}

function readyEntries(group) {
  return (group.entries ?? []).filter((entry) => entry.lines?.length);
}

function pendingImportGroups() {
  return state.groups.filter((group) => !state.imported.has(group.id) && readyEntries(group).length);
}

function skippedImportGroups() {
  return state.groups
    .filter((group) => !state.imported.has(group.id) && !readyEntries(group).length)
    .map((group) => ({
      name: group.name,
      reason: (group.entries ?? []).length ? 'akun Debit/Kredit belum diisi' : 'tidak ada jurnal'
    }));
}

// Impor satu cabang. Mengembalikan hasil terstruktur tanpa mengubah
// status/modal, supaya dipakai jalur satuan maupun massal.
async function importOneBranch(group) {
  const documents = [];
  for (const entry of group.entries ?? []) {
    if (!entry.lines?.length) continue;
    try {
      const rows = manualJournalToRows(
        { date: entry.date, memo: entry.memo, lines: entry.lines },
        { accounts: group.accounts ?? [] }
      );
      documents.push({ date: entry.date, rows });
    } catch (error) {
      return {
        ok: false,
        kind: 'build',
        created: 0,
        requested: 0,
        failures: [`Jurnal ${entry.date} belum siap diimpor: ${error.message}`]
      };
    }
  }
  if (!documents.length) {
    return {
      ok: false,
      kind: 'empty',
      created: 0,
      requested: 0,
      failures: [`Tidak ada jurnal yang siap diimpor untuk ${group.name}.`]
    };
  }

  try {
    const data = await importJournal(
      { branch: group.id, documents, confirm: true },
      'journal-confirm'
    );
    const summary = data.summary ?? {};
    const failures = [...(data.postErrors ?? []), ...(data.skipped ?? [])]
      .map((item) => `${(item.dates ?? [item.date]).join(', ')} — ${item.reason}`);
    if (summary.created === summary.requested && !failures.length) {
      state.imported.add(group.id);
      return { ok: true, created: summary.created ?? 0, requested: summary.requested ?? 0, failures: [] };
    }
    return {
      ok: false,
      kind: 'partial',
      created: summary.created ?? 0,
      requested: summary.requested ?? 0,
      failures
    };
  } catch (error) {
    return {
      ok: false,
      kind: 'failed',
      created: 0,
      requested: documents.length,
      failures: [error?.detail || error?.message || 'Gagal mengimpor jurnal ke Accurate.']
    };
  }
}

async function importBranch(branchId) {
  if (state.busy || massImporting) return;
  const group = state.groups.find((item) => item.id === branchId);
  if (!group) return;

  setStatus(`Mengimpor jurnal ${group.name} ke Accurate…`, true);
  const result = await importOneBranch(group);

  if (result.kind === 'build' || result.kind === 'empty' || result.kind === 'failed') {
    setStatus(result.failures[0]);
  } else if (result.ok) {
    setStatus(`${group.name}: ${result.created} transaksi berhasil diimpor ke Accurate.`);
  } else {
    setStatus(
      `${group.name}: berhasil ${result.created} dari ${result.requested} transaksi.${result.failures.length ? ` ${result.failures.join('; ')}` : ''}`
    );
  }
  render();
  if (result.ok) {
    const modal = document.getElementById('mcImportModal');
    const title = document.getElementById('mcImportTitle');
    const detail = document.getElementById('mcImportDetail');
    if (title) title.textContent = 'Impor jurnal berhasil';
    if (detail) detail.textContent = `${group.name}: ${result.created} dari ${result.requested} transaksi berhasil ditulis ke Accurate.`;
    if (modal) modal.hidden = false;
  }
}

function showImportSummary(results) {
  const modal = document.getElementById('mcImportModal');
  const title = document.getElementById('mcImportTitle');
  const detail = document.getElementById('mcImportDetail');
  if (!modal || !title || !detail) return;
  title.textContent = 'Hasil jurnal massal';
  detail.innerHTML = results
    .map((result) => `<span class="mc-import-result${result.ok ? '' : ' mc-import-result--fail'}">${result.ok ? '✓' : '✗'} ${esc(result.name)} — ${result.created}/${result.requested} transaksi${
      result.failures?.length ? `<span class="mc-import-result__err">${esc(result.failures.join('; '))}</span>` : ''
    }</span>`)
    .join('');
  modal.hidden = false;
}

// Satu klik untuk semua cabang yang belum terjurnalkan. Berurutan per
// cabang (aman untuk batas Accurate per host); cabang yang gagal tidak
// menghentikan cabang berikutnya dan tetap bisa diulang.
async function importAllBranches() {
  if (state.busy || massImporting) return;
  const pending = pendingImportGroups();
  if (!pending.length) {
    setStatus('Tidak ada cabang yang siap dijurnalkan.');
    render();
    return;
  }

  massImporting = true;
  const results = [];
  try {
    for (const [index, group] of pending.entries()) {
      setStatus(`Mengimpor ${group.name} (${index + 1}/${pending.length}) ke Accurate…`, true);
      const result = await importOneBranch(group);
      results.push({ name: group.name, ...result });
      render();
    }
  } finally {
    massImporting = false;
  }

  const okCount = results.filter((result) => result.ok).length;
  setStatus(`Selesai: ${okCount}/${results.length} cabang berhasil dijurnalkan ke Accurate.`);
  render();
  showImportSummary(results);
}

function openConfirmImportAll() {
  const pending = pendingImportGroups();
  if (!pending.length) {
    setStatus('Tidak ada cabang yang siap dijurnalkan.');
    render();
    return;
  }
  const totalDocs = pending.reduce((sum, group) => sum + readyEntries(group).length, 0);
  const totalAmt = pending.reduce(
    (sum, group) => sum + readyEntries(group).reduce((acc, entry) => acc + Number(entry.amount || 0), 0),
    0
  );
  const skipped = skippedImportGroups();
  const detail = document.getElementById('mcConfirmDetail');
  if (detail) {
    detail.innerHTML = `<p><strong>${pending.length} cabang</strong>, ${totalDocs} transaksi, total Rp ${formatNumber(totalAmt)} akan ditulis ke Accurate sekarang, satu per satu.</p>${
      skipped.length
        ? `<p class="mc-warn">Dilewati: ${skipped.map((item) => `${esc(item.name)} (${esc(item.reason)})`).join(', ')}.</p>`
        : ''
    }`;
  }
  const modal = document.getElementById('mcConfirmModal');
  if (modal) modal.hidden = false;
}

function makeBulk() {
  const amounts = new Map();
  for (const group of state.groups) {
    const ops = findOpsAccount(group.name || group.id);
    const total = (group.entries ?? []).reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
    if (ops && total > 0) amounts.set(ops.code, total);
  }
  state.bulkRows = buildCareRows(state.groups.map((group) => ({ id: group.id, name: group.name })), amounts);
  state.activeBulkTab = '';
  writeStore();
  setStatus(`Bulk dibuat: ${state.bulkRows.length} baris dari ${state.groups.length} cabang.`);
  render();
}

function downloadBulk() {
  if (!state.fileId) {
    setStatus('Isi Upload File ID dulu.');
    render();
    return;
  }
  const result = buildBulkTxt({ fileId: state.fileId, date: state.uploadDate, rows: state.bulkRows });
  if (!result.numRecord) {
    setStatus('Belum ada baris Bulk.');
    render();
    return;
  }
  const name = `bulk_${state.fileId || 'care'}_${fileDateLabel(state.uploadDate)}.txt`;
  downloadBlob(new Blob([result.text], { type: 'text/plain;charset=utf-8' }), name);
  setStatus(`TXT diunduh: ${result.numRecord} transaksi, total Rp ${formatNumber(result.totalAmt)}.`);
  render();
}

async function saveRoles() {
  if (state.busy) return;
  setStatus('Menyimpan akun per cabang…', true);
  render();
  try {
    for (const group of state.groups) {
      const debit = root.querySelector(`[data-role-branch="${CSS.escape(group.id)}"][data-role="JASA_QC_DEBIT"]`)?.value.trim() ?? '';
      const credit = root.querySelector(`[data-role-branch="${CSS.escape(group.id)}"][data-role="JASA_QC_KREDIT"]`)?.value.trim() ?? '';
      if (!debit && !credit) continue;
      await saveCoaRoles(group.id, { JASA_QC_DEBIT: debit, JASA_QC_KREDIT: credit });
      group.debit = debit;
      group.credit = credit;
      for (const entry of group.entries ?? []) {
        entry.lines = debit && credit
          ? [
            { accountCode: debit, side: 'DB', amount: entry.amount },
            { accountCode: credit, side: 'CR', amount: entry.amount }
          ]
          : [];
      }
    }
    writeStore();
    if (els.accountsModal) els.accountsModal.hidden = true;
    setStatus('Akun per cabang tersimpan.');
    render();
  } catch (error) {
    setStatus(error?.detail || error?.message || 'Gagal menyimpan akun.');
    render();
  }
}

export function renderMflashCarePage(container) {
  disposeMflashCarePage();
  root = container;
  els = {};
  resetState();
  render();

  controller = new AbortController();
  const on = (node, type, handler) => node?.addEventListener(type, handler, { signal: controller.signal });

  on(root, 'submit', (event) => {
    if (event.target.id !== 'mcForm') return;
    event.preventDefault();
    syncForm();
    void loadData();
  });
  on(root, 'click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'mc-reset') {
      state.from = ''; state.to = ''; state.branches = []; state.keyword = 'jasa qc';
      state.groups = []; state.bulkRows = []; state.activeBulkTab = '';
      state.fileId = ''; state.uploadDate = '';
      writeStore();
      setStatus('Reset. Pilihan cabang tersimpan tetap ada.');
      render();
    } else if (action === 'mc-all' || action === 'mc-none') {
      const checked = action === 'mc-all';
      for (const input of root.querySelectorAll('input[name="mc-branch"]')) input.checked = checked;
    } else if (action === 'mc-save-branches') {
      const ids = [...root.querySelectorAll('input[name="mc-branch"]:checked')].map((input) => input.value);
      if (!ids.length) {
        setStatus('Pilih minimal satu cabang sebelum disimpan.');
        render();
        return;
      }
      saveStoredBranches(ids);
      setStatus(`Pilihan ${ids.length} cabang tersimpan.`);
    } else if (action === 'mc-load-branches') {
      const saved = readStoredBranches();
      if (!saved) {
        setStatus('Belum ada pilihan cabang yang tersimpan.');
        render();
        return;
      }
      const wanted = new Set(saved);
      for (const input of root.querySelectorAll('input[name="mc-branch"]')) input.checked = wanted.has(input.value);
      state.branches = [...wanted];
      writeStore();
      setStatus(`Pilihan ${saved.length} cabang dimuat.`);
    } else if (action === 'mc-accounts') {
      const modal = document.getElementById('mcAccountsModal');
      if (modal) modal.hidden = false;
    } else if (action === 'mc-accounts-close') {
      const modal = document.getElementById('mcAccountsModal');
      if (modal) modal.hidden = true;
    } else if (action === 'mc-import-close') {
      const modal = document.getElementById('mcImportModal');
      if (modal) modal.hidden = true;
    } else if (action === 'mc-bulk-tab') {
      state.activeBulkTab = button.dataset.code ?? '';
      render();
    } else if (action === 'mc-drop-bulk') {
      state.bulkRows.splice(Number(button.dataset.index), 1);
      writeStore();
      const summary = document.getElementById('mcBulkSummary');
      if (summary) summary.innerHTML = bulkSummaryMarkup();
      render();
    } else if (action === 'mc-import') void importBranch(button.dataset.branch);
    else if (action === 'mc-import-all') openConfirmImportAll();
    else if (action === 'mc-confirm-close') {
      const modal = document.getElementById('mcConfirmModal');
      if (modal) modal.hidden = true;
    } else if (action === 'mc-confirm-yes') {
      const modal = document.getElementById('mcConfirmModal');
      if (modal) modal.hidden = true;
      void importAllBranches();
    }
    else if (action === 'mc-bulk') makeBulk();
    else if (action === 'mc-txt') downloadBulk();
    else if (action === 'mc-save-roles') void saveRoles();
  });
  on(document, 'click', (event) => {
    if (event.target.id === 'mcAccountsModal' || event.target.id === 'mcImportModal' || event.target.id === 'mcConfirmModal') {
      event.target.hidden = true;
    }
  });
  on(root, 'input', (event) => {
    const input = event.target;
    if (input.id === 'mcFileId') { state.fileId = input.value.trim(); writeStore(); }
    if (input.id === 'mcUploadDate') {
      state.uploadDate = input.value;
      const summary = document.getElementById('mcBulkSummary');
      if (summary) summary.innerHTML = bulkSummaryMarkup();
      writeStore();
    }
    if (input.dataset.bulk !== undefined) {
      const row = state.bulkRows[Number(input.dataset.bulk)];
      if (row) row.amount = input.value;
      const summary = document.getElementById('mcBulkSummary');
      if (summary) summary.innerHTML = bulkSummaryMarkup();
    }
    const branch = input.dataset.entry;
    if (branch) {
      const group = state.groups.find((item) => item.id === branch);
      const entry = group?.entries?.[Number(input.dataset.index)];
      if (!entry) return;
      const field = input.dataset.field;
      if (field === 'memo') entry.memo = input.value;
      if (field === 'amount') {
        entry.amount = Number(input.value.replace(/\./g, '')) || 0;
        entry.lines = entry.lines.map((line) => ({ ...line, amount: entry.amount }));
      }
      writeStore();
    }
  });
  setStatus(state.message);
  void loadBranches();
}

async function loadBranches() {
  try {
    els.allBranches = await fetchBranches();
    const picker = els.mcBranches;
    if (!picker) return;
    picker.innerHTML = els.allBranches.map((branch) => `
      <label><input type="checkbox" name="mc-branch" value="${esc(branch.id)}"${state.branches.includes(branch.id) ? ' checked' : ''}> ${esc(branch.name || branch.id)}</label>
    `).join('');
  } catch (error) {
    setStatus(error?.message || 'Gagal memuat daftar cabang.');
  }
}

export function disposeMflashCarePage() {
  controller?.abort();
  controller = null;
  for (const node of floatingEls) node.remove();
  floatingEls = [];
  writeStore();
  resetState();
  root = null;
  els = {};
}
