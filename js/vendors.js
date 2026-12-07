// Halaman List Pemasok: pilih cabang, otomatis tampilkan pemasok aktif yang
// sama persis atau mirip dengan 16 Master Supplier, ubah nama langsung ke
// Accurate (vendor/save.do), serta dialog daftar Master Supplier.

import { fetchBranches, fetchVendors, renameVendor, createVendors } from './api.js';
import { escapeHtml, copyToClipboard, flashSuccess } from './tool-shared.js';

const BRANCHES_PREF_KEY = 'finance-mgi.branches';

export const MASTER_SUPPLIERS = Object.freeze([
  { name: 'BOSS SPAREPART', aliases: ['boss sparepart', 'bos sparepart'] },
  { name: 'COMPONENT SHOP', aliases: ['component shop', 'komponen shop'] },
  { name: 'DGIP (PT. DISTRIBUTOR GADGET INDONESIA)', aliases: ['dgip', 'distributor gadget'] },
  { name: 'DRAGON ASIA SPAREPART', aliases: ['dragon asia'] },
  { name: 'JURAGAN HANDPHONE PGC', aliases: ['juragan handphone', 'juragan hp'] },
  { name: 'LAPTOP MURAH JAKARTA', aliases: ['laptop murah'] },
  { name: 'MEGATECH', aliases: ['megatech', 'mega tech'] },
  { name: 'MULIA PONSEL', aliases: ['mulia ponsel'] },
  { name: 'NEXLINK', aliases: ['nexlink'] },
  { name: 'PT INDIGITAL TRADING - MTECH, NYK', aliases: ['indigital', 'mtech', 'm tech', 'nyk'] },
  { name: 'PT OASE TEKNOLOGI ASIA BANDUNG (OLIKE)', aliases: ['oase teknologi', 'oase', 'olike'] },
  { name: 'PT. WOOK GLOBAL TECHNOLOGY (ROBOT-VIVAN-GAMEN)', aliases: ['wook', 'robot', 'vivan', 'gamen'] },
  { name: 'SPOTLITE', aliases: ['spotlite', 'spot lite', 'spotlight'] },
  { name: 'TECHNOGROSIR', aliases: ['technogrosir', 'techno grosir', 'teknogrosir'] },
  { name: 'VGEN INDONESIA', aliases: ['vgen', 'v gen'] },
  { name: 'WIJAYA COMPUTER', aliases: ['wijaya computer', 'wijaya komputer'] }
]);

const GENERIC_TOKENS = new Set([
  'pt', 'cv', 'ud', 'tbk', 'toko', 'indonesia', 'global', 'teknologi',
  'technology', 'asia', 'bandung', 'jakarta', 'trading', 'sparepart', 'sperpats',
  'computer', 'komputer', 'ponsel', 'gadget', 'murah', 'shop', 'distributor',
  'laptop', 'laptops', 'handphone', 'hanphone'
]);

let els = {};
let controller = null;
let loadRunId = 0;
let activeBranch = '';
let vendors = [];
let viewFilter = 'matched'; // 'matched' | 'active' | 'all'
let editingId = null;
let savingId = null;
let editDraft = '';
let masterCreating = false;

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

  on(els.btnMaster, 'click', openMasterDialog);
  on(els.btnCloseMaster, 'click', () => els.masterDialog?.close());
  on(els.masterTopBar, 'click', handleMasterDialogClick);
  on(els.masterList, 'click', handleMasterDialogClick);

  on(els.searchInput, 'input', () => {
    renderTable();
  });

  on(els.filterTabs, 'click', (event) => {
    const tab = event.target.closest('button[data-filter]');
    if (!tab) return;
    viewFilter = tab.dataset.filter;
    renderFilterTabs();
    renderTable();
  });

  on(els.missingSummary, 'click', (event) => {
    const pill = event.target.closest('button[data-missing-master]');
    if (!pill) return;
    const masterName = pill.dataset.missingMaster ?? '';
    const keyword =
      normalizeText(masterName)
        .split(' ')
        .find((token) => token.length >= 3 && !GENERIC_TOKENS.has(token)) ?? masterName;
    viewFilter = 'active';
    if (els.searchInput) els.searchInput.value = keyword;
    renderFilterTabs();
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
  els.masterDialog?.close();
  els = {};
  activeBranch = '';
  vendors = [];
  viewFilter = 'matched';
  editingId = null;
  savingId = null;
  editDraft = '';
  masterCreating = false;
}

function normalizeText(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function compactText(value) {
  return normalizeText(value).replace(/\s+/g, '');
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + cost);
      diag = temp;
    }
  }
  return prev[b.length];
}

export function matchMasterSupplier(vendorName) {
  const raw = String(vendorName ?? '').trim();
  if (!raw) return null;

  for (const master of MASTER_SUPPLIERS) {
    if (raw === master.name) return { kind: 'exact', master: master.name };
  }

  const norm = normalizeText(raw);
  const compact = compactText(raw);
  if (!norm) return null;

  for (const master of MASTER_SUPPLIERS) {
    if (norm === normalizeText(master.name) || compact === compactText(master.name)) {
      return { kind: 'similar', master: master.name };
    }
  }

  for (const master of MASTER_SUPPLIERS) {
    for (const alias of master.aliases) {
      const aliasNorm = normalizeText(alias);
      const aliasCompact = compactText(alias);
      if (
        (aliasNorm && norm.includes(aliasNorm)) ||
        (aliasCompact.length >= 4 && compact.includes(aliasCompact))
      ) {
        return { kind: 'similar', master: master.name };
      }
    }
  }

  const vendorTokens = norm.split(' ').filter((token) => token.length >= 4 && !GENERIC_TOKENS.has(token));
  for (const master of MASTER_SUPPLIERS) {
    const masterTokens = normalizeText(master.name)
      .split(' ')
      .filter((token) => token.length >= 4 && !GENERIC_TOKENS.has(token));
    for (const vt of vendorTokens) {
      for (const mt of masterTokens) {
        if (vt === mt || (vt.length >= 5 && mt.length >= 5 && levenshtein(vt, mt) <= 1)) {
          return { kind: 'similar', master: master.name };
        }
      }
    }
  }

  return null;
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

    vendors = (payload.vendors ?? []).map((vendor) => ({
      ...vendor,
      match: matchMasterSupplier(vendor.name)
    }));
    els.result.hidden = false;
    clearMessage();
    renderFilterTabs();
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

function exactMatchedMasters() {
  return new Set(
    vendors
      .filter((vendor) => !vendor.suspended && vendor.match?.kind === 'exact')
      .map((vendor) => vendor.match.master)
  );
}

function effectiveMatch(vendor, matchedMasters = exactMatchedMasters()) {
  if (!vendor.match) return null;
  if (vendor.match.kind === 'similar' && matchedMasters.has(vendor.match.master)) {
    return null;
  }
  return vendor.match;
}

function vendorsByTab(tab = viewFilter, matchedMasters = exactMatchedMasters()) {
  if (tab === 'matched') {
    return vendors.filter((vendor) => !vendor.suspended && Boolean(effectiveMatch(vendor, matchedMasters)));
  }
  if (tab === 'active') return vendors.filter((vendor) => !vendor.suspended);
  return vendors;
}

function matchRank(vendor, matchedMasters) {
  const match = effectiveMatch(vendor, matchedMasters);
  if (match?.kind === 'exact') return 0;
  if (match?.kind === 'similar') return 1;
  return 2;
}

function filteredVendors(matchedMasters = exactMatchedMasters()) {
  const base = vendorsByTab(viewFilter, matchedMasters);
  const query = String(els.searchInput?.value ?? '').trim().toLowerCase();
  const list = query
    ? base.filter((vendor) => {
        const match = effectiveMatch(vendor, matchedMasters);
        return [vendor.name, vendor.no, vendor.category, vendor.phone, vendor.email, match?.master]
          .some((value) => String(value ?? '').toLowerCase().includes(query));
      })
    : [...base];

  return list.sort((a, b) => {
    const rankDiff = matchRank(a, matchedMasters) - matchRank(b, matchedMasters);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name, 'id', { sensitivity: 'base' });
  });
}

function renderMissingSummary(matchedMasters = exactMatchedMasters()) {
  if (!els.missingSummary) return;
  const missing = MASTER_SUPPLIERS.filter((master) => !matchedMasters.has(master.name));

  if (!missing.length) {
    els.missingSummary.className = 'vn-missing vn-missing--done';
    els.missingSummary.innerHTML = `<span>Semua <strong>${MASTER_SUPPLIERS.length}</strong> Master Supplier sudah sesuai.</span>`;
    return;
  }

  els.missingSummary.className = 'vn-missing';
  els.missingSummary.innerHTML = `
    <span class="vn-missing__label">Belum sesuai (${missing.length}/${MASTER_SUPPLIERS.length}):</span>
    <div class="vn-missing__pills">
      ${missing
        .map(
          (master) => `<button
            type="button"
            class="vn-missing__pill"
            data-missing-master="${escapeHtml(master.name)}"
            title="Cari di Semua Aktif"
          >${escapeHtml(master.name)}</button>`
        )
        .join('')}
    </div>`;
}

function renderFilterTabs() {
  if (!els.filterTabs) return;
  const matchedMasters = exactMatchedMasters();
  const matched = vendorsByTab('matched', matchedMasters);
  const active = vendorsByTab('active', matchedMasters);

  const tabs = [
    { id: 'matched', label: `Aktif · Cocok & Mirip (${matched.length})` },
    { id: 'active', label: `Semua Aktif (${active.length})` },
    { id: 'all', label: `Semua (${vendors.length})` }
  ];

  els.filterTabs.innerHTML = tabs
    .map(
      (tab) => `<button
        type="button"
        class="vn-tab${viewFilter === tab.id ? ' is-active' : ''}"
        data-filter="${tab.id}"
      >${escapeHtml(tab.label)}</button>`
    )
    .join('');
}

function renderTable() {
  if (!els.tableWrap) return;

  const matchedMasters = exactMatchedMasters();
  renderMissingSummary(matchedMasters);

  const tabRows = vendorsByTab(viewFilter, matchedMasters);
  const rows = filteredVendors(matchedMasters);
  const exactCount = tabRows.filter((v) => effectiveMatch(v, matchedMasters)?.kind === 'exact').length;
  const similarCount = tabRows.filter((v) => effectiveMatch(v, matchedMasters)?.kind === 'similar').length;

  if (els.countInfo) {
    const summaryParts = [];
    if (viewFilter === 'matched') {
      summaryParts.push(`${exactCount} sama persis`, `${similarCount} mirip`);
    }
    const countText =
      rows.length === tabRows.length
        ? `${tabRows.length} pemasok`
        : `Menampilkan ${rows.length} dari ${tabRows.length} pemasok`;
    els.countInfo.textContent = summaryParts.length
      ? `${countText} · ${summaryParts.join(' · ')}`
      : countText;
  }

  if (!tabRows.length) {
    els.tableWrap.innerHTML =
      viewFilter === 'matched'
        ? '<p class="vn-empty">Tidak ada pemasok aktif yang sama atau mirip dengan Master Supplier. Coba tab <strong>Semua Aktif</strong> untuk mencari manual.</p>'
        : '<p class="vn-empty">Belum ada data pemasok pada cabang ini.</p>';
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
        ${rows.map((vendor, index) => rowMarkup(vendor, index, matchedMasters)).join('')}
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

function rowMarkup(vendor, index, matchedMasters) {
  const isEditing = editingId === vendor.id;
  const isSaving = savingId === vendor.id;
  const contact = [vendor.phone, vendor.email].filter(Boolean).join(' · ') || '—';
  const suspendedBadge = vendor.suspended
    ? ' <span class="vn-badge">Nonaktif</span>'
    : '';
  const match = effectiveMatch(vendor, matchedMasters);

  let matchHint = '';
  if (!isEditing && match) {
    matchHint =
      match.kind === 'exact'
        ? '<div class="vn-match vn-match--exact">Sama persis dengan Master Supplier</div>'
        : `<div class="vn-match vn-match--similar">Mirip: <strong>${escapeHtml(match.master)}</strong></div>`;
  }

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
    : `<span class="vn-name">${escapeHtml(vendor.name || '—')}</span>${suspendedBadge}${matchHint}`;

  let actionCell;
  if (isEditing) {
    actionCell = `<div class="vn-actions">
      <button type="button" class="btn btn--primary btn--small" data-action="save-vendor" data-id="${vendor.id}" ${isSaving ? 'disabled' : ''}>
        ${isSaving ? 'Menyimpan…' : 'Simpan'}
      </button>
      <button type="button" class="btn btn--quiet btn--small" data-action="cancel-edit" data-id="${vendor.id}" ${isSaving ? 'disabled' : ''}>
        Batal
      </button>
    </div>`;
  } else {
    const quickBtn =
      match?.kind === 'similar'
        ? `<button type="button" class="btn btn--primary btn--small" data-action="apply-master" data-id="${vendor.id}" title="Samakan nama ke ${escapeHtml(match.master)}" ${savingId !== null ? 'disabled' : ''}>
             ${isSaving ? 'Menyimpan…' : 'Samakan'}
           </button>`
        : '';
    const editBtnClass = match?.kind === 'exact' ? 'btn btn--quiet btn--small' : 'btn btn--small';
    actionCell = `<div class="vn-actions">
      ${quickBtn}
      <button type="button" class="${editBtnClass}" data-action="edit-vendor" data-id="${vendor.id}" ${savingId !== null ? 'disabled' : ''}>
        Ubah nama
      </button>
    </div>`;
  }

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
    const input = els.tableWrap?.querySelector(`input[data-edit-id="${vendor.id}"]`);
    submitRename(vendor, String(input?.value ?? editDraft).trim());
    return;
  }

  if (action === 'apply-master' && vendor.match?.master) {
    submitRename(vendor, vendor.match.master);
  }
}

function handleTableKeydown(event) {
  const input = event.target.closest('input[data-edit-id]');
  if (!input || savingId !== null) return;

  if (event.key === 'Enter') {
    event.preventDefault();
    const id = Number(input.dataset.editId);
    const vendor = vendors.find((item) => item.id === id);
    if (vendor) submitRename(vendor, String(input.value ?? '').trim());
  } else if (event.key === 'Escape') {
    event.preventDefault();
    editingId = null;
    editDraft = '';
    clearMessage();
    renderTable();
  }
}

async function submitRename(vendor, nextName) {
  editDraft = nextName;

  if (!nextName) {
    showMessage('Nama pemasok tidak boleh kosong.', 'warn');
    els.tableWrap?.querySelector(`input[data-edit-id="${vendor.id}"]`)?.focus();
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
    vendor.match = matchMasterSupplier(savedName);
    vendors.sort((a, b) => a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }));

    editingId = null;
    savingId = null;
    editDraft = '';
    renderFilterTabs();
    renderTable();
    showMessage(`Nama pemasok "${previousName}" berhasil diubah menjadi "${savedName}".`, 'success');
  } catch (error) {
    if (activeBranch !== branch) return;
    savingId = null;
    renderTable();
    showMessage(error?.detail || error?.message || 'Gagal mengubah nama pemasok.', 'error');
  }
}

function missingMasterNamesForCreate() {
  if (!activeBranch) return [];
  const activeVendors = vendors.filter((v) => !v.suspended);
  return MASTER_SUPPLIERS.filter((master) => {
    const hasExact = activeVendors.some((v) => v.match?.kind === 'exact' && v.match.master === master.name);
    const hasSimilar = activeVendors.some((v) => v.match?.kind === 'similar' && v.match.master === master.name);
    return !hasExact && !hasSimilar;
  }).map((master) => master.name);
}

function showMasterMessage(text, tone = 'info') {
  if (!els.masterMessage) return;
  els.masterMessage.textContent = text;
  els.masterMessage.className = `vn-message vn-message--${tone}`;
  els.masterMessage.hidden = false;
}

function clearMasterMessage() {
  if (!els.masterMessage) return;
  els.masterMessage.textContent = '';
  els.masterMessage.hidden = true;
}

function renderMasterDialog() {
  if (!els.masterList) return;

  const activeVendors = vendors.filter((v) => !v.suspended);
  const hasBranchData = Boolean(activeBranch);
  const toCreate = missingMasterNamesForCreate();

  if (els.masterTopBar) {
    if (hasBranchData && toCreate.length) {
      els.masterTopBar.hidden = false;
      els.masterTopBar.innerHTML = `
        <span class="vn-master-top__info">${toCreate.length} pemasok belum ada di cabang ini.</span>
        <button type="button" class="btn btn--primary btn--small" data-master-action="create-all" ${masterCreating ? 'disabled' : ''}>
          ${masterCreating ? 'Membuat…' : `Buat semua yang belum ada (${toCreate.length})`}
        </button>`;
    } else {
      els.masterTopBar.hidden = true;
      els.masterTopBar.innerHTML = '';
    }
  }

  els.masterList.innerHTML = MASTER_SUPPLIERS.map((master, index) => {
    const hasExact = activeVendors.some((v) => v.match?.kind === 'exact' && v.match.master === master.name);
    const hasSimilar = activeVendors.some((v) => v.match?.kind === 'similar' && v.match.master === master.name);
    const isMissing = hasBranchData && !hasExact && !hasSimilar;

    let statusBadge = '';
    if (hasBranchData) {
      if (hasExact) statusBadge = '<span class="vn-match vn-match--exact">Sudah sesuai</span>';
      else if (hasSimilar) statusBadge = '<span class="vn-match vn-match--similar">Ada yang mirip</span>';
      else statusBadge = '<span class="vn-match vn-match--missing">Belum ada di cabang ini</span>';
    }

    return `
      <li class="vn-master-item">
        <span class="vn-master-num">${index + 1}.</span>
        <div class="vn-master-info">
          <div class="vn-master-name">${escapeHtml(master.name)}</div>
          ${statusBadge}
        </div>
        <div class="vn-actions">
          ${isMissing ? `<button type="button" class="btn btn--primary btn--small" data-master-action="create-one" data-name="${escapeHtml(master.name)}" ${masterCreating ? 'disabled' : ''}>Buat</button>` : ''}
          <button type="button" class="btn btn--small" data-master-action="copy" data-name="${escapeHtml(master.name)}">Salin</button>
          ${activeVendors.length ? `<button type="button" class="btn btn--quiet btn--small" data-master-action="filter" data-name="${escapeHtml(master.name)}">Cari</button>` : ''}
        </div>
      </li>`;
  }).join('');
}

function openMasterDialog() {
  if (!els.masterDialog) return;
  clearMasterMessage();
  renderMasterDialog();
  els.masterDialog.showModal();
}

function handleMasterDialogClick(event) {
  const button = event.target.closest('button[data-master-action]');
  if (!button) return;

  const action = button.dataset.masterAction;
  const name = button.dataset.name ?? '';

  if (action === 'copy') {
    copyToClipboard(name);
    flashSuccess(button);
    return;
  }

  if (action === 'filter') {
    if (els.searchInput) els.searchInput.value = name;
    els.masterDialog?.close();
    renderTable();
    return;
  }

  if (action === 'create-one' && name && !masterCreating) {
    runCreateVendors([name]);
    return;
  }

  if (action === 'create-all' && !masterCreating) {
    const names = missingMasterNamesForCreate();
    if (names.length) runCreateVendors(names);
  }
}

async function runCreateVendors(names) {
  const branch = activeBranch;
  if (!branch || !names.length) return;

  masterCreating = true;
  renderMasterDialog();
  showMasterMessage(
    names.length === 1
      ? `Membuat pemasok "${names[0]}" di Accurate…`
      : `Membuat ${names.length} pemasok di Accurate…`,
    'loading'
  );

  try {
    const result = await createVendors(branch, names);
    if (activeBranch !== branch) return;

    const createdCount = result?.created?.length ?? 0;
    const skippedCount = result?.skipped?.length ?? 0;
    const errors = Array.isArray(result?.errors) ? result.errors : [];

    await loadVendorList(branch);
    masterCreating = false;
    renderMasterDialog();

    if (errors.length) {
      const firstErr = errors[0];
      showMasterMessage(
        `${createdCount} dibuat, ${errors.length} gagal (${firstErr.name}: ${firstErr.reason}).`,
        createdCount ? 'warn' : 'error'
      );
    } else if (createdCount) {
      const extra = skippedCount ? ` (${skippedCount} dilewati karena sudah ada)` : '';
      showMasterMessage(`${createdCount} pemasok berhasil dibuat di Accurate.${extra}`, 'success');
    } else {
      showMasterMessage('Semua pemasok yang dipilih sudah ada di cabang ini.', 'info');
    }
  } catch (error) {
    if (activeBranch !== branch) return;
    masterCreating = false;
    renderMasterDialog();
    showMasterMessage(error?.detail || error?.message || 'Gagal membuat pemasok.', 'error');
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
        <p class="panel-desc">Otomatis menampilkan pemasok berstatus <strong>aktif</strong> yang namanya <strong>sama persis</strong> atau <strong>mirip</strong> dengan Master Supplier agar mudah disamakan di Accurate.id.</p>
        <div class="vn-controls">
          <label class="vn-field">
            <span>Cabang</span>
            <select id="branchSelect" class="vn-input"></select>
          </label>
          <label class="vn-field vn-field--grow">
            <span>Cari pemasok</span>
            <input id="searchInput" class="vn-input" type="search" autocomplete="off" placeholder="Cari nama, kode, kategori, atau Master Supplier…">
          </label>
          <div class="vn-toolbar-btns">
            <button id="btnMaster" class="btn" type="button">Master Supplier (${MASTER_SUPPLIERS.length})</button>
            <button id="btnRefresh" class="btn btn--primary" type="button">Muat ulang</button>
          </div>
        </div>
        <p id="hint" class="vn-hint"></p>
        <p id="message" class="vn-message" role="status" aria-live="polite" hidden></p>
      </section>

      <section class="panel vn-result" id="result" hidden>
        <div class="vn-result__head">
          <div id="filterTabs" class="vn-tabs" role="tablist" aria-label="Filter pemasok"></div>
          <span id="countInfo" class="vn-count"></span>
        </div>
        <div id="missingSummary" class="vn-missing"></div>
        <div id="tableWrap" class="vn-table-wrap"></div>
      </section>
    </div>

    <dialog id="masterDialog" class="dialog vn-master-dialog" aria-labelledby="masterDialogTitle">
      <div class="dialog__head">
        <h2 id="masterDialogTitle" class="dialog__title">Master Supplier (${MASTER_SUPPLIERS.length})</h2>
        <button id="btnCloseMaster" type="button" class="dialog__close" aria-label="Tutup dialog">Tutup</button>
      </div>
      <div class="dialog__body">
        <p class="vn-master-desc">Daftar nama baku pemasok sesuai ketentuan reward supplier.</p>
        <div id="masterTopBar" class="vn-master-top" hidden></div>
        <p id="masterMessage" class="vn-message vn-master-msg" role="status" aria-live="polite" hidden></p>
        <ol id="masterList" class="vn-master-list"></ol>
      </div>
    </dialog>
  </div>`;
}
