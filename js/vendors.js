// Halaman List Pemasok: pilih cabang, tampilkan daftar pemasok dari Accurate.id,
// cari pemasok, dan ubah nama pemasok langsung ke Accurate (vendor/save.do).

import { fetchBranches, fetchVendors, renameVendor } from './api.js';
import { escapeHtml } from './tool-shared.js';

const BRANCHES_PREF_KEY = 'finance-mgi.branches';

let els = {};
let controller = null;
let loadRunId = 0;
let activeBranch = '';
let vendors = [];
let editingId = null;
let savingId = null;
let editDraft = '';

export function renderVendorsPage(container) {
  disposeVendorsPage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;

  controller = new AbortController();
  const on = (element, type, handler) =>
    element?.addEventListener(type, handler, { signal: controller.signal });

  on(els.branchSelect, 'change', () => {
    const branch = String(els.branchSelect.value ?? '').trim();
    if (branch) {
      rememberBranch(branch);
      loadVendorList(branch);
    } else {
      activeBranch = '';
      vendors = [];
      editingId = null;
      els.result.hidden = true;
      clearMessage();
    }
  });

  on(els.btnRefresh, 'click', () => {
    const branch = String(els.branchSelect?.value ?? '').trim();
    if (!branch) {
      showMessage('Pilih cabang terlebih dahulu.', 'warn');
      return;
    }
    loadVendorList(branch);
  });

  on(els.searchInput, 'input', () => {
    renderTable();
  });

  on(els.tableWrap, 'click', handleTableClick);
  on(els.tableWrap, 'keydown', handleTableKeydown);

  loadBranches();
}

export function disposeVendorsPage() {
  controller?.abort();
  controller = null;
  loadRunId += 1;
  els = {};
  activeBranch = '';
  vendors = [];
  editingId = null;
  savingId = null;
  editDraft = '';
}

function readStoredBranch() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(BRANCHES_PREF_KEY) ?? 'null');
    if (Array.isArray(parsed) && parsed.length) return String(parsed[0]);
  } catch {
    // abaikan localStorage yang diblokir
  }
  return '';
}

function rememberBranch(branch) {
  try {
    if (branch) window.localStorage.setItem(BRANCHES_PREF_KEY, JSON.stringify([branch]));
  } catch {
    // abaikan
  }
}

async function loadBranches() {
  const branches = await fetchBranches();
  if (!els.branchSelect) return;

  const available = branches.filter((branch) => branch.configured && !branch.journalOnly);
  const saved = readStoredBranch();

  els.branchSelect.innerHTML = [
    '<option value="">Pilih cabang…</option>',
    ...available.map(
      (branch) => `<option value="${escapeHtml(branch.id)}">${escapeHtml(branch.name)}</option>`
    )
  ].join('');

  if (!available.length) {
    els.hint.textContent = 'Belum ada cabang dengan kredensial Accurate. Isi ACCURATE_BRANCHES di server.';
    return;
  }

  if (saved && available.some((branch) => branch.id === saved)) {
    els.branchSelect.value = saved;
    loadVendorList(saved);
  }
}

async function loadVendorList(branch) {
  const currentRun = ++loadRunId;
  activeBranch = branch;
  editingId = null;
  savingId = null;
  setBusy(true);
  showMessage('Menarik daftar pemasok dari Accurate…', 'loading');

  try {
    const payload = await fetchVendors(branch);
    if (currentRun !== loadRunId) return;

    vendors = payload.vendors ?? [];
    els.result.hidden = false;
    clearMessage();
    renderTable();
  } catch (error) {
    if (currentRun !== loadRunId) return;
    vendors = [];
    els.result.hidden = true;
    showMessage(error?.detail || error?.message || 'Gagal menarik daftar pemasok.', 'error');
  } finally {
    if (currentRun === loadRunId) setBusy(false);
  }
}

function filteredVendors() {
  const query = String(els.searchInput?.value ?? '').trim().toLowerCase();
  if (!query) return vendors;
  return vendors.filter((vendor) =>
    [vendor.name, vendor.no, vendor.category, vendor.phone, vendor.email]
      .some((value) => String(value ?? '').toLowerCase().includes(query))
  );
}

function renderTable() {
  if (!els.tableWrap) return;

  const rows = filteredVendors();
  if (els.countInfo) {
    els.countInfo.textContent =
      rows.length === vendors.length
        ? `${vendors.length} pemasok`
        : `Menampilkan ${rows.length} dari ${vendors.length} pemasok`;
  }

  if (!vendors.length) {
    els.tableWrap.innerHTML = '<p class="vn-empty">Belum ada data pemasok pada cabang ini.</p>';
    return;
  }

  if (!rows.length) {
    els.tableWrap.innerHTML = '<p class="vn-empty">Tidak ada pemasok yang cocok dengan pencarian.</p>';
    return;
  }

  els.tableWrap.innerHTML = `
    <table class="vn-table">
      <thead>
        <tr>
          <th scope="col">#</th>
          <th scope="col">Kode</th>
          <th scope="col">Nama Pemasok</th>
          <th scope="col">Kategori</th>
          <th scope="col">Kontak</th>
          <th scope="col" class="vn-col-action">Aksi</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((vendor, index) => rowMarkup(vendor, index)).join('')}
      </tbody>
    </table>`;

  if (editingId !== null) {
    const input = els.tableWrap.querySelector(`input[data-edit-id="${editingId}"]`);
    if (input) {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }
  }
}

function rowMarkup(vendor, index) {
  const isEditing = editingId === vendor.id;
  const isSaving = savingId === vendor.id;
  const contact = [vendor.phone, vendor.email].filter(Boolean).join(' · ') || '—';
  const suspendedBadge = vendor.suspended
    ? ' <span class="vn-badge">Nonaktif</span>'
    : '';

  const nameCell = isEditing
    ? `<div class="vn-edit-cell">
         <input
           type="text"
           class="vn-edit-input"
           data-edit-id="${vendor.id}"
           value="${escapeHtml(editDraft)}"
           maxlength="255"
           aria-label="Nama pemasok baru"
           ${isSaving ? 'disabled' : ''}
         >
       </div>`
    : `<span class="vn-name">${escapeHtml(vendor.name || '—')}</span>${suspendedBadge}`;

  const actionCell = isEditing
    ? `<div class="vn-actions">
         <button type="button" class="btn btn--primary btn--small" data-action="save-vendor" data-id="${vendor.id}" ${isSaving ? 'disabled' : ''}>
           ${isSaving ? 'Menyimpan…' : 'Simpan'}
         </button>
         <button type="button" class="btn btn--quiet btn--small" data-action="cancel-edit" data-id="${vendor.id}" ${isSaving ? 'disabled' : ''}>
           Batal
         </button>
       </div>`
    : `<button type="button" class="btn btn--small" data-action="edit-vendor" data-id="${vendor.id}" ${savingId !== null ? 'disabled' : ''}>
         Ubah nama
       </button>`;

  return `
    <tr data-vendor-id="${vendor.id}"${isEditing ? ' class="vn-row--editing"' : ''}>
      <td class="vn-num">${index + 1}</td>
      <td class="vn-code">${escapeHtml(vendor.no || '—')}</td>
      <td>${nameCell}</td>
      <td>${escapeHtml(vendor.category || '—')}</td>
      <td class="vn-contact">${escapeHtml(contact)}</td>
      <td class="vn-col-action">${actionCell}</td>
    </tr>`;
}

function handleTableClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button || savingId !== null) return;

  const action = button.dataset.action;
  const id = Number(button.dataset.id);
  const vendor = vendors.find((item) => item.id === id);
  if (!vendor) return;

  if (action === 'edit-vendor') {
    editingId = id;
    editDraft = vendor.name;
    clearMessage();
    renderTable();
    return;
  }

  if (action === 'cancel-edit') {
    editingId = null;
    editDraft = '';
    clearMessage();
    renderTable();
    return;
  }

  if (action === 'save-vendor') {
    submitRename(vendor);
  }
}

function handleTableKeydown(event) {
  const input = event.target.closest('input[data-edit-id]');
  if (!input || savingId !== null) return;

  if (event.key === 'Enter') {
    event.preventDefault();
    const id = Number(input.dataset.editId);
    const vendor = vendors.find((item) => item.id === id);
    if (vendor) submitRename(vendor);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    editingId = null;
    editDraft = '';
    clearMessage();
    renderTable();
  }
}

async function submitRename(vendor) {
  const input = els.tableWrap?.querySelector(`input[data-edit-id="${vendor.id}"]`);
  const nextName = String(input?.value ?? editDraft).trim();
  editDraft = nextName;

  if (!nextName) {
    showMessage('Nama pemasok tidak boleh kosong.', 'warn');
    input?.focus();
    return;
  }

  if (nextName === vendor.name) {
    editingId = null;
    editDraft = '';
    clearMessage();
    renderTable();
    return;
  }

  const branch = activeBranch;
  const previousName = vendor.name;
  savingId = vendor.id;
  showMessage(`Menyimpan perubahan nama "${previousName}" ke Accurate…`, 'loading');
  renderTable();

  try {
    const response = await renameVendor(branch, vendor.id, nextName);
    if (activeBranch !== branch) return;

    const savedName = String(response?.name ?? nextName).trim() || nextName;
    vendor.name = savedName;
    vendors.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));

    editingId = null;
    savingId = null;
    editDraft = '';
    renderTable();
    showMessage(`Nama pemasok "${previousName}" berhasil diubah menjadi "${savedName}".`, 'success');
  } catch (error) {
    if (activeBranch !== branch) return;
    savingId = null;
    renderTable();
    showMessage(error?.detail || error?.message || 'Gagal mengubah nama pemasok.', 'error');
  }
}

function setBusy(busy) {
  if (els.branchSelect) els.branchSelect.disabled = busy;
  if (els.btnRefresh) els.btnRefresh.disabled = busy;
  if (els.searchInput) els.searchInput.disabled = busy;
}

function showMessage(text, tone = 'info') {
  if (!els.message) return;
  els.message.textContent = text;
  els.message.className = `vn-message vn-message--${tone}`;
  els.message.hidden = false;
}

function clearMessage() {
  if (!els.message) return;
  els.message.textContent = '';
  els.message.hidden = true;
}

function pageMarkup() {
  return `<div class="detail vendors-page">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">List Pemasok</h1>
      </div>
    </div>
    <div class="detail__body">
      <section class="panel vn-panel">
        <p class="panel-desc">Lihat daftar pemasok per cabang langsung dari Accurate.id, cari pemasok, dan ubah namanya.</p>
        <div class="vn-controls">
          <label class="vn-field">
            <span>Cabang</span>
            <select id="branchSelect" class="vn-input"></select>
          </label>
          <label class="vn-field vn-field--grow">
            <span>Cari pemasok</span>
            <input id="searchInput" class="vn-input" type="search" autocomplete="off" placeholder="Cari nama, kode, kategori, atau kontak…">
          </label>
          <button id="btnRefresh" class="btn btn--primary" type="button">Muat ulang</button>
        </div>
        <p id="hint" class="vn-hint"></p>
        <p id="message" class="vn-message" role="status" aria-live="polite" hidden></p>
      </section>

      <section class="panel vn-result" id="result" hidden>
        <div class="vn-result__head">
          <h2>Daftar pemasok</h2>
          <span id="countInfo" class="vn-count"></span>
        </div>
        <div id="tableWrap" class="vn-table-wrap"></div>
      </section>
    </div>
  </div>`;
}
