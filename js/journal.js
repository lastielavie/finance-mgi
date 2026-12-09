// Halaman Jurnal BSI: statement bank -> review -> template impor Accurate.
//
// Tata letak dan alurnya mengikuti tool Accurate Journal (Pandora Stack):
// kotak tempel, satu baris alat, pil settlement, tab tanggal, tabel transaksi
// dengan kolom COA/memo, dialog koreksi aktual, dan ekspor per tanggal.
// Bedanya: COA dan peran akun diambil dari /api/coa (Accurate live), bukan
// file JSON, dan warna serta tipografinya memakai tema Finance MGI.

import {
  amountsEqual,
  buildJournalRows,
  calculateSettlement,
  classifyTransactions,
  manualJournalToRows,
  manualJournalTotals,
  selectFirstDate
} from '../lib/journal-core.js';
import {
  compactStatementText,
  formatStatementAmount,
  parseCsvStatement,
  parsePastedStatement,
  parseStatementAmount,
  splitPastedBlocks
} from '../lib/statement.js';
import { parseBsiDocx } from '../lib/docx.js';
import { buildJournalWorkbook } from '../lib/journal-export.js';
import { ApiError, fetchAccountBalance, fetchBranches, fetchCoa, importJournal, saveCoaRoles } from './api.js';
import { dateFieldMarkup, initDatePickers, syncDatePickers } from './date-picker.js';
import { GROUPS } from './data.js';

const labels = { edc: 'EDC', qris: 'QRIS', belanja: 'BELANJA', setoranTunai: 'SETORAN TUNAI', biayaAdmin: 'BIAYA ADMIN' };
const roleGroups = [
  ['qris', 'SETORAN QRIS', 'QRIS'],
  ['edc', 'SETORAN EDC', 'EDC'],
  ['belanja', 'CASH FLOW BELANJA', 'BELANJA'],
  ['setoranTunai', 'SETORAN TUNAI', 'KAS'],
  ['biayaAdmin', 'BIAYA ADMIN', 'ADMIN_BANK']
];

const settlementKinds = ['edc', 'qris', 'belanja', 'setoranTunai', 'biayaAdmin'];

const ROLE_ORDER = [
  'BSI_OPS', 'KAS', 'EDC', 'QRIS', 'BELANJA', 'ADMIN_BANK', 'OV', 'AR',
  'JASA_QC_DEBIT', 'JASA_QC_KREDIT'
];
// OV/AR hanya dipakai laporan daily, bukan jurnal BSI, jadi tidak ditampilkan
// di panel ini. Akunnya tetap diselesaikan lewat ROLE_ORDER untuk laporan lain.
const PANEL_ROLES = [
  'BSI_OPS', 'KAS', 'EDC', 'QRIS', 'BELANJA', 'ADMIN_BANK',
  'JASA_QC_DEBIT', 'JASA_QC_KREDIT'
];
const ROLE_HELP = {
  BSI_OPS: 'Akun bank BSI operasional. Wajib: lawan semua baris jurnal.',
  KAS: 'Kas di Kasir. Dipakai untuk setoran tunai dan kolom kas di laporan daily.',
  EDC: 'Akun EDC BSI. Kredit saat ada settlement EDC.',
  QRIS: 'Akun QRIS. Kredit saat ada settlement QRIS.',
  BELANJA: 'Akun BSI Belanja. Debit untuk transfer belanja.',
  ADMIN_BANK: 'Beban admin bank. Debit untuk biaya admin dan MDR EDC/QRIS.',
  OV: 'Kas OV di luar AR. Dipakai laporan daily.',
  AR: 'Kas AR di luar OV. Dipakai laporan daily.',
  JASA_QC_DEBIT: 'Debit untuk jurnal otomatis jasa qc (mis. Pendapatan Jasa QC).',
  JASA_QC_KREDIT: 'Kredit untuk jurnal otomatis jasa qc (mis. Hutang Garansi).'
};
const STATUS_LABEL = {
  ok: 'tersimpan',
  detected: 'tebakan',
  ambiguous: 'perlu dipilih',
  none: 'tidak ada kandidat',
  missing: 'akun hilang',
  renamed: 'nama berubah',
  parent: 'akun induk'
};

// Label tampilan baris; nilai status internal tetap bahasa Inggris supaya
// perbandingan di logika (Saved/Unsaved) tidak ikut berubah.
const ROW_STATUS_LABEL = {
  Saved: 'Tersimpan',
  Unsaved: 'Belum',
  Unused: 'Tak terpakai',
  Manual: 'Manual',
  Ignored: 'Diabaikan'
};

const JOURNAL_MODE_KEY = 'pandorastack_accurate_journal_mode';
const JOURNAL_BRANCH_KEY = 'mgi_journal_branch';
// Antrean cabang yang jurnalnya sudah diunduh, dikirim ke Bulk Care nanti.
const JOURNAL_CARE_QUEUE_KEY = 'mgi_journal_care_queue';
// COA disimpan di browser supaya pilih cabang terasa instan. Umurnya mengikuti
// TTL server yang dikirim di respons (COA_TTL_MINUTES).
const COA_STORE_KEY = 'mgi_journal_coa_v1';
const COA_REVALIDATE_MS = 2 * 60 * 1000;
const coaCache = new Map();
const coaInflight = new Map();
let coaStoreReady = false;

const state = {
  branches: [],
  coa: null,
  coaStatus: 'idle',
  coaError: null,
  selectedRoles: {},
  roleNotice: null,
  busy: '',
  expanded: false,
  branch: '',
  accounts: null,
  documents: [],
  activeDocumentIndex: -1,
  manualJournals: [],
  journalEditId: null,
  manualTarget: '',
  inlineAccountActive: {},
  branchActiveIndex: 0,
  journalMode: 'multi',
  errors: []
};

function emptyClassified() {
  return { edc: [], qris: [], belanja: [], setoranTunai: [], biayaAdmin: [], ignored: [] };
}

function emptySettlements() {
  return { edc: null, qris: null, belanja: null, setoranTunai: null, biayaAdmin: null };
}

function createDocumentState({ fileName = '', fileNames = [], date = '', classified = emptyClassified(), rawRows = [] } = {}) {
  return {
    fileName,
    fileNames: fileNames.length ? fileNames : fileName ? [fileName] : [],
    date,
    rawRows,
    classified,
    manualGross: { edc: '', qris: '' },
    ignoredSettlements: [],
    settlements: emptySettlements(),
    manualEntries: [],
    unsavedRows: [],
    manuallyJournaledRows: [],
    splitDrafts: {},
    inputDrafts: {},
    showAllTransactions: false,
    showSavedTransactions: false,
    showUnsavedTransactions: false,
    journalRows: [],
    accurateBalance: null
  };
}

function currentDocument() {
  return state.documents[state.activeDocumentIndex] || null;
}

function ensureCurrentDocument() {
  let documentState = currentDocument();
  if (!documentState) {
    documentState = createDocumentState();
    state.documents.push(documentState);
    state.activeDocumentIndex = state.documents.length - 1;
  }
  return documentState;
}

Object.defineProperties(state, {
  classified: {
    get: () => currentDocument()?.classified || emptyClassified()
  },
  manualGross: {
    get: () => currentDocument()?.manualGross || { edc: '', qris: '' }
  },
  settlements: {
    get: () => currentDocument()?.settlements || emptySettlements()
  },
  ignoredSettlements: {
    get: () => currentDocument()?.ignoredSettlements || [],
    set: value => { ensureCurrentDocument().ignoredSettlements = value; }
  },
  manualEntries: {
    get: () => currentDocument()?.manualEntries || []
  },
  unsavedRows: {
    get: () => currentDocument()?.unsavedRows || []
  },
  manuallyJournaledRows: {
    get: () => currentDocument()?.manuallyJournaledRows || []
  },
  splitDrafts: {
    get: () => currentDocument()?.splitDrafts || {}
  },
  inputDrafts: {
    get: () => currentDocument()?.inputDrafts || {}
  },
  showAllTransactions: {
    get: () => currentDocument()?.showAllTransactions || false,
    set: value => { ensureCurrentDocument().showAllTransactions = value; }
  },
  showSavedTransactions: {
    get: () => currentDocument()?.showSavedTransactions || false,
    set: value => { ensureCurrentDocument().showSavedTransactions = value; }
  },
  showUnsavedTransactions: {
    get: () => currentDocument()?.showUnsavedTransactions || false,
    set: value => { ensureCurrentDocument().showUnsavedTransactions = value; }
  }
});

// Elemen diambil saat halaman dipasang, bukan saat modul diimpor, supaya
// router Finance bisa melepas dan memasang ulang halaman tanpa sisa listener.
let els = {};
let root = null;
let coaToken = 0;
let uiController = null;

const inlineAccountDropdown = document.createElement('div');
inlineAccountDropdown.className = 'inline-account-dropdown hidden-state';
inlineAccountDropdown.dataset.accountDropdown = 'inline-global';
// Jurnal manual butuh dropdown sendiri: markup dan gayanya sama dengan
// dropdown COA tabel mutasi, tapi daftarnya tidak boleh saling menimpa.
const journalAccountDropdown = document.createElement('div');
journalAccountDropdown.className = 'inline-account-dropdown hidden-state';
journalAccountDropdown.dataset.accountDropdown = 'journal-global';
const exportDropdown = document.createElement('div');
exportDropdown.className = 'export-dropdown hidden-state';

function mountEls(container) {
  root = container;
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;
  document.body.append(els.branchDropdown, inlineAccountDropdown, journalAccountDropdown, exportDropdown);
}

function unmountEls() {
  els.branchDropdown?.remove();
  inlineAccountDropdown.remove();
  journalAccountDropdown.remove();
  exportDropdown.remove();
  els = {};
  root = null;
}

function formatRupiah(value) {
  if (value === null || value === undefined) return '-';
  return `Rp ${formatStatementAmount(value)}`;
}

function formatCopyAmount(value) {
  if (value === null || value === undefined) return '';
  return formatStatementAmount(value);
}

function displayRowAmount(row, withCurrency = false) {
  const amount = formatStatementAmount(row?.amountText || row?.amount);
  return withCurrency ? `Rp ${amount}` : amount;
}

function displayDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '-';
}

function displayDayTab(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '');
  if (!match) return '-';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(match[3])} ${months[Number(match[2]) - 1]}`;
}

function parseManual(value) {
  if (!String(value ?? '').trim()) return undefined;
  try {
    return parseStatementAmount(value);
  } catch {
    return undefined;
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function setErrors(errors) {
  state.errors = errors.filter(Boolean);
  if (!els.errorPanel) return;
  els.errorPanel.innerHTML = state.errors.map(error => `<span class="status-chip status-chip--warn">${escapeHtml(error)}</span>`).join('');
  els.errorPanel.hidden = state.errors.length === 0;
}

function compactDocumentErrors(date, errors) {
  const pending = [];
  const compacted = [];
  for (const error of errors) {
    const match = /^(EDC|QRIS?|BELANJA|SETORAN TUNAI|BIAYA ADMIN) (?:settlement is not valid yet\.|belum punya nominal gross\.)$/.exec(error);
    if (match) {
      pending.push(match[1] === 'QR' ? 'QRIS' : match[1]);
    } else {
      compacted.push(`${displayDayTab(date)}: ${error}`);
    }
  }
  if (pending.length) compacted.unshift(`${displayDayTab(date)}: ${pending.join(', ')}!`);
  return compacted;
}

function matchingBranchChoices(value) {
  const normalized = String(value || '').trim().toLowerCase();
  const branches = state.branches;
  if (!normalized) return branches.slice(0, 40);
  return branches.filter(branch =>
    branch.id.toLowerCase().includes(normalized) || branch.label.toLowerCase().includes(normalized)
  );
}

function positionBranchDropdown() {
  const rect = els.branchSelect.getBoundingClientRect();
  els.branchDropdown.style.setProperty('--branch-dropdown-left', `${rect.left}px`);
  els.branchDropdown.style.setProperty('--branch-dropdown-top', `${rect.bottom + 5}px`);
  els.branchDropdown.style.setProperty('--branch-dropdown-width', `${rect.width}px`);
}

function hideBranchDropdown() {
  els.branchDropdown.classList.add('hidden-state');
  state.branchActiveIndex = 0;
}

function nudgeBranchSelect() {
  els.branchNotice.hidden = false;
  els.branchSelect.classList.remove('branch-select--notice');
  els.branchSelect.classList.add('branch-select--notice');
  els.branchSelect.placeholder = 'Pilih cabang dulu';
  els.branchSelect.focus();
  renderBranchDropdown();
  window.clearTimeout(nudgeBranchSelect.timer);
  nudgeBranchSelect.timer = window.setTimeout(() => {
    els.branchSelect.classList.remove('branch-select--notice');
    els.branchSelect.placeholder = 'Cari cabang';
  }, 1200);
}

function accountLabel(account) {
  return `${account.code} - ${account.name}`;
}

function matchingAccounts(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (!normalized || !state.accounts?.accounts) return [];
  return state.accounts.accounts
    .filter(account => !account.isParent)
    .filter(account => `${account.code} ${account.name}`.toLowerCase().includes(normalized))
    .slice(0, 12);
}

function memoForRoleAccount(account) {
  return roleGroups.find(([, , role]) => account.code === state.accounts?.[role]?.code)?.[1] || '';
}

function renderBranchDropdown(matches = matchingBranchChoices(els.branchSelect.value)) {
  if (!matches.length) {
    els.branchDropdown.innerHTML = '';
    hideBranchDropdown();
    return;
  }

  state.branchActiveIndex = Math.max(0, Math.min(state.branchActiveIndex, matches.length - 1));
  els.branchDropdown.innerHTML = matches.map((branch, index) => `
    <button class="branch-item ${index === state.branchActiveIndex ? 'branch-item--active' : ''}" type="button" data-branch="${escapeHtml(branch.id)}" aria-selected="${index === state.branchActiveIndex}">${escapeHtml(branch.label)}</button>
  `).join('');
  positionBranchDropdown();
  els.branchDropdown.classList.remove('hidden-state');
  els.branchDropdown.querySelector('.branch-item--active')?.scrollIntoView({ block: 'nearest' });
}

// ---------- cache COA di browser ----------

function loadCoaStore() {
  if (coaStoreReady) return;
  coaStoreReady = true;
  try {
    const parsed = JSON.parse(localStorage.getItem(COA_STORE_KEY) ?? 'null');
    for (const [branchId, entry] of Object.entries(parsed ?? {})) {
      if (entry?.data?.accounts?.length && Number(entry.ttlMs) > 0) coaCache.set(branchId, entry);
    }
  } catch { }
}

function saveCoaStore() {
  try {
    localStorage.setItem(COA_STORE_KEY, JSON.stringify(Object.fromEntries(coaCache)));
  } catch { }
}

function cachedCoa(branchId) {
  loadCoaStore();
  const entry = coaCache.get(branchId);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > entry.ttlMs) return null;
  return entry;
}

// Entri kedaluwarsa tetap disimpan. Saat pilih cabang, data lama dipakai dulu
// supaya tidak ada tunggu "memuat COA"; pembaruan jalan di latar belakang.
function staleCoa(branchId) {
  loadCoaStore();
  const entry = coaCache.get(branchId);
  if (!entry) return null;
  return Date.now() - entry.fetchedAt > entry.ttlMs ? entry : null;
}

function rememberCoa(branchId, data) {
  loadCoaStore();
  const ttlMinutes = Number(data?.ttlMinutes) > 0 ? Number(data.ttlMinutes) : 720;
  coaCache.set(branchId, { data, fetchedAt: Date.now(), ttlMs: ttlMinutes * 60 * 1000 });
  saveCoaStore();
}

function applyCoa(branchId, data) {
  state.coa = data;
  state.coaStatus = 'ready';
  state.coaError = null;
  state.selectedRoles = rolesFromCoa(data);
  state.accounts = buildBranchAccounts(branchId, data);
}

// Satu tarikan per cabang pada satu waktu: prefetch dan klik cabang berbagi
// promise yang sama, jadi Accurate tidak dipanggil dua kali.
function requestCoa(branchId, { refresh = false } = {}) {
  if (refresh) return fetchCoa(branchId, { refresh: true });
  const pending = coaInflight.get(branchId);
  if (pending) return pending;
  const job = fetchCoa(branchId).finally(() => {
    if (coaInflight.get(branchId) === job) coaInflight.delete(branchId);
  });
  coaInflight.set(branchId, job);
  return job;
}

// Segarkan cache semua cabang di latar belakang saat halaman dibuka.
// Cabang dengan cache masih segar tidak dipanggil sama sekali; yang
// kedaluwarsa diperbarui satu per satu supaya Accurate tidak dibanjiri.
// Ini yang membuat pilih cabang tetap instan keesokan harinya.
async function warmCoaCache() {
  for (const branch of state.branches) {
    if (!branch.id) continue;
    if (!uiController || uiController.signal.aborted) return;
    if (cachedCoa(branch.id)) continue;
    try {
      const data = await requestCoa(branch.id);
      rememberCoa(branch.id, data);
    } catch {
      // Biarkan pemilihan cabang yang menampilkan error bila memang gagal.
    }
  }
}

async function loadBranch(branchId, { refresh = false } = {}) {
  // Saldo Accurate melekat pada cabang, jadi buang yang lama saat ganti cabang.
  if (state.branch && state.branch !== branchId) {
    state.documents.forEach((doc) => { doc.accurateBalance = null; });
  }
  state.branch = branchId;
  if (!branchId) {
    state.accounts = null;
    state.coa = null;
    state.coaStatus = 'idle';
    return;
  }

  const token = ++coaToken;
  const cached = refresh ? null : (cachedCoa(branchId) || staleCoa(branchId));
  if (cached) {
    applyCoa(branchId, cached.data);
    render();
    // Perbarui diam-diam bila sudah kedaluwarsa atau agak lama.
    if (Date.now() - cached.fetchedAt > COA_REVALIDATE_MS) revalidateCoa(branchId, token);
    return;
  }

  state.coaStatus = 'loading';
  state.coaError = null;
  state.roleNotice = null;
  render();
  try {
    const data = await requestCoa(branchId, { refresh });
    // Cabang bisa diganti saat tarikan masih jalan; jawaban lama dibuang.
    if (token !== coaToken) return;
    rememberCoa(branchId, data);
    applyCoa(branchId, data);
  } catch (error) {
    if (token !== coaToken) return;
    state.coaStatus = 'error';
    state.coaError = error;
    state.accounts = null;
    throw error;
  } finally {
    if (token === coaToken) render();
  }
}

function revalidateCoa(branchId, token) {
  requestCoa(branchId).then((data) => {
    if (token !== coaToken || state.branch !== branchId) return;
    rememberCoa(branchId, data);
    // Jangan menimpa pilihan akun yang sedang diedit di panel peran.
    if (els.rolePanel?.open) return;
    applyCoa(branchId, data);
    recompute();
  }).catch(() => { });
}

async function selectBranchChoice(branch) {
  if (!branch) return;
  // Kotak langsung menunjukkan cabang yang dipilih. COA biasanya sudah siap
  // dari prefetch; kalau belum, tarikannya menyusul di loadBranch.
  els.branchSelect.value = branch.label;
  hideBranchDropdown();
  try { localStorage.setItem(JOURNAL_BRANCH_KEY, branch.id); } catch { }
  await loadBranch(branch.id);
  recompute();
}

function chooseBranchSafely(branch) {
  selectBranchChoice(branch).catch(error => {
    state.accounts = null;
    state.branch = '';
    setErrors([error.message]);
    render();
  });
}

function clearBranchSelection({ focus = true } = {}) {
  coaToken += 1;
  state.branch = '';
  state.accounts = null;
  state.coa = null;
  state.coaStatus = 'idle';
  state.coaError = null;
  state.selectedRoles = {};
  state.roleNotice = null;
  state.branchActiveIndex = 0;
  state.documents.forEach((doc) => { doc.accurateBalance = null; });
  els.branchSelect.value = '';
  hideBranchDropdown();
  hideAllInlineAccountDropdowns();
  hideJournalAccountDropdown();
  if (focus) els.branchSelect.focus();
  recompute();
}

function handleBranchSearch() {
  state.branchActiveIndex = 0;
  const matches = matchingBranchChoices(els.branchSelect.value);
  renderBranchDropdown(matches);

  // Mengetik nama cabang berarti pilihan lama dilepas: akun jangan tertinggal
  // dari cabang yang sudah tidak tampil di kotak.
  if (state.branch) {
    state.branch = '';
    state.accounts = null;
  }
  recompute();
}

function handleBranchKeydown(event) {
  const matches = matchingBranchChoices(els.branchSelect.value);
  if (!matches.length) return;

  if (event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault();
    state.branchActiveIndex = Math.min(matches.length - 1, state.branchActiveIndex + 1);
    renderBranchDropdown(matches);
    return;
  }

  if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault();
    state.branchActiveIndex = Math.max(0, state.branchActiveIndex - 1);
    renderBranchDropdown(matches);
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    chooseBranchSafely(matches[state.branchActiveIndex] || matches[0]);
    return;
  }
}

// ---------- peran akun cabang ----------

function rolesFromCoa(coa) {
  const next = {};
  for (const [role, meta] of Object.entries(coa?.roles ?? {})) {
    if (meta?.code) next[role] = meta.code;
  }
  return next;
}

// Bentuk akun yang dipakai sisa halaman ini: daftar akun detail plus satu
// properti per peran. Nama peran lama (QR, SETORAN_TUNAI) tetap diisi supaya
// logika jurnal dari tool asli tidak perlu diubah.
function buildBranchAccounts(branchId, coa) {
  const accounts = (coa?.accounts ?? []).map((account) => ({
    code: String(account.code ?? ''),
    name: String(account.name ?? ''),
    isParent: Boolean(account.isParent)
  })).filter((account) => account.code && account.name);
  const byCode = new Map(accounts.map((account) => [account.code, account]));
  const resolved = { branch: branchId, accounts };
  for (const role of ROLE_ORDER) {
    const code = state.selectedRoles[role] || coa?.roles?.[role]?.code || '';
    resolved[role] = byCode.get(code) ?? null;
  }
  resolved.SETORAN_TUNAI = resolved.KAS;
  resolved.QR = resolved.QRIS;
  return resolved;
}

function roleMeta(role) {
  return state.coa?.roles?.[role] ?? null;
}

// Cabang khusus Jurnal BSI hanya perlu dua peran. null berarti cabang biasa.
function journalOnlyRoleScope() {
  const fromCoa = state.coa?.panelRoles;
  if (Array.isArray(fromCoa) && fromCoa.length) return fromCoa;
  const branch = state.branches.find((item) => item.id === state.branch);
  if (Array.isArray(branch?.panelRoles) && branch.panelRoles.length) return branch.panelRoles;
  return null;
}

function panelRolesForBranch() {
  return journalOnlyRoleScope() ?? PANEL_ROLES;
}

function roleStatusMarkup(role) {
  const meta = roleMeta(role);
  if (!meta) return '';
  const label = STATUS_LABEL[meta.status] ?? meta.status;
  if (meta.status === 'ok') return `<span class="jbadge jbadge--ok">${escapeHtml(label)}</span>`;
  if (meta.status === 'detected') return `<span class="jbadge jbadge--warn">${escapeHtml(label)}</span>`;
  return `<span class="jbadge jbadge--alert">${escapeHtml(label)}</span>`;
}

function reloadButtonMarkup() {
  return `<button type="button" class="jroles__reload" data-role-action="reload"${state.busy === 'coa' ? ' disabled' : ''}>Muat ulang COA</button>`;
}

function rolePanelMarkup() {
  const title = '<span>COA Pilihan</span>';
  if (!state.branch) {
    return `<summary>${title}<span class="jbadge">pilih cabang dulu</span></summary>`;
  }
  if (state.coaStatus === 'loading') {
    return `<summary>${title}<span class="jbadge">memuat COA…</span></summary>`;
  }
  if (state.coaStatus === 'error') {
    const detail = state.coaError?.detail ?? state.coaError?.message ?? 'Tidak diketahui';
    return `<summary>${title}<span class="jbadge jbadge--alert">COA gagal dimuat</span>${reloadButtonMarkup()}</summary>
      <div class="jroles__body">
        <div class="jnote jnote--error">
          <p>${escapeHtml(detail)}</p>
        </div>
      </div>`;
  }
  if (!state.coa) return '';

  const panelRoles = panelRolesForBranch();
  const cards = panelRoles.map((role) => {
    const meta = roleMeta(role);
    const code = state.selectedRoles[role] ?? meta?.code ?? '';
    const hint = meta?.status === 'ambiguous'
      ? `Kandidat: ${(meta.candidates ?? []).map((candidate) => `${candidate.code} ${candidate.name}`).join(' · ')}`
      : meta?.status === 'renamed'
        ? `Dulu: ${meta.previousName}`
        : '';
    return `<div class="jrole">
      <div class="jrole__head">
        <span class="jrole__name">${escapeHtml(role)}</span>
        ${roleStatusMarkup(role)}
      </div>
      ${comboMarkup(`data-role="${escapeHtml(role)}"`, code, 'Cari kode atau nama akun')}
      <p class="jrole__help">${escapeHtml(ROLE_HELP[role] ?? '')}${hint ? ` — ${escapeHtml(hint)}` : ''}</p>
    </div>`;
  }).join('');

  const pending = (state.coa.needsConfirmation ?? []).filter((role) => panelRoles.includes(role));
  const guesses = panelRoles.filter((role) => roleMeta(role)?.status === 'detected');
  const badge = pending.length
    ? `<span class="jbadge jbadge--alert">${pending.length} perlu dikonfirmasi</span>`
    : guesses.length
      ? `<span class="jbadge jbadge--warn">${guesses.length} tebakan belum disimpan</span>`
      : '<span class="jbadge jbadge--ok">semua tersimpan</span>';
  const notice = state.roleNotice
    ? `<p class="jnote${state.roleNotice.kind === 'error' ? ' jnote--error' : ''}">${escapeHtml(state.roleNotice.text)}</p>`
    : '';
  return `<summary>${title}${badge}${reloadButtonMarkup()}</summary>
    <div class="jroles__body">
      <p class="jroles__hint">Dipilih sekali per cabang, lalu dipakai jurnal dan laporan daily. Akun induk ditolak.</p>
      ${notice}
      <div class="jroles__grid">${cards}</div>
      <div class="jroles__actions">
        <button type="button" class="btn" data-role-action="save"${state.busy === 'save-roles' ? ' disabled' : ''}>
          ${state.busy === 'save-roles' ? 'Menyimpan…' : 'Simpan peran'}
        </button>
      </div>
    </div>`;
}

function renderRolePanel() {
  if (!els.rolePanel) return;
  const markup = rolePanelMarkup();
  els.rolePanel.hidden = !markup;
  els.rolePanel.innerHTML = markup;
  const panelRoles = panelRolesForBranch();
  const pending = (state.coa?.needsConfirmation ?? []).filter((role) => panelRoles.includes(role)).length;
  const guesses = panelRoles.filter((role) => roleMeta(role)?.status === 'detected').length;
  if (pending || guesses) els.rolePanel.open = true;
}

async function saveRoles() {
  if (!state.branch) return;
  state.busy = 'save-roles';
  state.roleNotice = null;
  render();
  try {
    const scope = journalOnlyRoleScope();
    const payload = scope
      ? Object.fromEntries(Object.entries(state.selectedRoles).filter(([role]) => scope.includes(role)))
      : state.selectedRoles;
    const data = await saveCoaRoles(state.branch, payload);
    rememberCoa(state.branch, data);
    state.coa = data;
    state.coaStatus = 'ready';
    state.selectedRoles = rolesFromCoa(data);
    state.accounts = buildBranchAccounts(state.branch, data);
    state.roleNotice = { kind: 'ok', text: 'Peran akun tersimpan dan dipakai jurnal serta laporan daily.' };
    recompute();
  } catch (error) {
    state.roleNotice = { kind: 'error', text: error.detail ?? error.message };
  } finally {
    state.busy = '';
    render();
  }
}

// ---------- pemilih akun: cari kode atau nama ----------

function accountByCode(code) {
  if (!code) return null;
  return (state.coa?.accounts ?? []).find((account) => account.code === code) ?? null;
}

function comboMarkup(attrs, code, placeholder = 'Cari akun') {
  const account = accountByCode(code);
  const text = account ? `${account.code} · ${account.name}` : '';
  return `<div class="jcombo">
    <input class="jinput jcombo__input" type="text" role="combobox" aria-expanded="false"
           aria-autocomplete="list" autocomplete="off" spellcheck="false"
           data-combo-input value="${escapeHtml(text)}" placeholder="${escapeHtml(placeholder)}">
    <button type="button" class="jcombo__clear" data-role-action="combo-clear"
            aria-label="Kosongkan akun"${account ? '' : ' hidden'}>×</button>
    <input type="hidden" ${attrs} value="${escapeHtml(code ?? '')}">
    <ul class="jcombo__list" role="listbox" hidden></ul>
  </div>`;
}

function comboMatches(query) {
  const needle = String(query ?? '').trim().toLowerCase();
  const leaves = (state.coa?.accounts ?? []).filter((account) => !account.isParent);
  const found = needle
    ? leaves.filter((account) => account.code.toLowerCase().includes(needle) || account.name.toLowerCase().includes(needle))
    : leaves;
  return found.slice(0, 60);
}

function openCombo(container, query) {
  const list = container.querySelector('.jcombo__list');
  const input = container.querySelector('[data-combo-input]');
  if (!list || !input) return;
  const matches = comboMatches(query);
  list.innerHTML = matches.length
    ? matches.map((account) => `<li>
        <button type="button" role="option" class="jcombo__option" data-combo-code="${escapeHtml(account.code)}">
          <span class="jcombo__code">${escapeHtml(account.code)}</span>
          <span class="jcombo__name">${escapeHtml(account.name)}</span>
        </button>
      </li>`).join('')
    : '<li class="jcombo__empty">Akun tidak ditemukan.</li>';

  // Daftar dipasang fixed supaya tidak terpotong kontainer yang bisa digulir.
  const rect = input.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, 280), window.innerWidth - 24);
  list.style.width = `${width}px`;
  list.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
  const spaceBelow = window.innerHeight - rect.bottom - 8;
  const spaceAbove = rect.top - 8;
  const openUp = spaceBelow < 200 && spaceAbove > spaceBelow;
  list.style.maxHeight = `${Math.min(260, Math.max(120, openUp ? spaceAbove : spaceBelow))}px`;
  if (openUp) {
    list.style.top = 'auto';
    list.style.bottom = `${window.innerHeight - rect.top + 4}px`;
  } else {
    list.style.bottom = 'auto';
    list.style.top = `${rect.bottom + 4}px`;
  }

  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

function closeCombo(container) {
  const list = container.querySelector('.jcombo__list');
  if (list) list.hidden = true;
  container.querySelector('[data-combo-input]')?.setAttribute('aria-expanded', 'false');
}

function moveCombo(container, step) {
  const options = [...container.querySelectorAll('.jcombo__option')];
  if (!options.length) return;
  let index = options.findIndex((option) => option.classList.contains('is-active'));
  index = index < 0 ? (step > 0 ? 0 : options.length - 1) : (index + step + options.length) % options.length;
  options.forEach((option, position) => option.classList.toggle('is-active', position === index));
  options[index].scrollIntoView({ block: 'nearest' });
}

function activeComboCode(container) {
  const active = container.querySelector('.jcombo__option.is-active')
    ?? container.querySelector('.jcombo__option');
  return active?.dataset.comboCode ?? null;
}

function selectCombo(container, code) {
  const hidden = container.querySelector('input[type="hidden"]');
  const input = container.querySelector('[data-combo-input]');
  const account = accountByCode(code);
  if (hidden) hidden.value = code ?? '';
  if (input) input.value = account ? `${account.code} · ${account.name}` : '';
  const clear = container.querySelector('.jcombo__clear');
  if (clear) clear.hidden = !account;
  closeCombo(container);
  hidden?.dispatchEvent(new Event('change', { bubbles: true }));
}

// Ketikan yang tidak dipilih tidak boleh tertinggal sebagai teks palsu.
function restoreCombo(container) {
  const hidden = container.querySelector('input[type="hidden"]');
  const input = container.querySelector('[data-combo-input]');
  const account = accountByCode(hidden?.value);
  if (input) input.value = account ? `${account.code} · ${account.name}` : '';
  closeCombo(container);
}

function documentHasPendingManual(documentState) {
  const ignored = new Set(documentState.ignoredSettlements || []);
  return settlementKinds.some(kind => !ignored.has(kind) && documentState.settlements[kind]?.needsManualGross);
}

function renderDocumentTabs() {
  const hasDocuments = state.documents.length > 1;
  els.documentTabs.hidden = !hasDocuments;
  if (!hasDocuments) {
    els.documentTabs.innerHTML = '';
    return;
  }
  els.documentTabs.innerHTML = state.documents.map((documentState, index) => {
    const ready = documentState.journalRows.length > 0 && !documentHasPendingManual(documentState);
    return `
      <button class="document-tab ${index === state.activeDocumentIndex ? 'document-tab--active' : ''}" type="button" data-document-index="${index}">
        <span>${displayDayTab(documentState.date)}</span>
        ${ready ? `<small>${checkIcon()}</small>` : ''}
      </button>
    `;
  }).join('');
}

function checkIcon() {
  return `
    <span class="hi hi--check check-icon" style="width:14px;height:14px" aria-hidden="true"></span>
  `;
}

function editIcon() {
  return `
    <span class="hi hi--pencil" style="width:14px;height:14px" aria-hidden="true"></span>
  `;
}

function resetIcon() {
  return `
    <span class="hi hi--refresh" style="width:14px;height:14px" aria-hidden="true"></span>
  `;
}

function renderReviewLine(kind, label, element) {
  if (!state.accounts) {
    element.className = 'status-chip status-chip--muted';
    element.textContent = `${label} -`;
    return;
  }

  const transactions = state.classified[kind];
  const settlement = state.settlements[kind];
  if (state.ignoredSettlements.includes(kind)) {
    element.className = 'status-chip status-chip--muted';
    element.innerHTML = `
      <span>${label} diabaikan</span>
      <button class="status-edit" type="button" data-unignore-kind="${kind}" aria-label="Pulihkan ${label}">
        ${resetIcon()}
      </button>
    `;
    return;
  }
  const hasManualSetoran = kind === 'setoranTunai'
    && state.manualEntries.some(entry =>
      entry.accountCode === state.accounts?.SETORAN_TUNAI?.code && String(entry.type).toUpperCase() === 'CR'
    );
  const hasTransactions = transactions.length > 0 || hasManualSetoran;
  const needsManual = Boolean(settlement?.needsManualGross);
  const ready = hasManualSetoran || (hasTransactions && settlement && !needsManual);

  element.className = `status-chip ${ready ? 'status-chip--ready' : needsManual ? 'status-chip--warn' : 'status-chip--muted'}`;

  if (ready) {
    element.innerHTML = `<span>${label}</span>${checkIcon()}`;
    return;
  }

  if (needsManual) {
    element.innerHTML = `
      <span>${label} ×</span>
      <button class="status-edit" type="button" data-kind="${kind}" aria-label="Koreksi aktual ${label}">
        ${editIcon()}
      </button>
    `;
    return;
  }

  element.textContent = `${label} -`;
}

function activeDocumentRows(documentState = currentDocument()) {
  if (!documentState) return [];
  return [
    ...Object.values(documentState.classified).flat(),
    ...documentState.unsavedRows
  ];
}

function renderSaldoAkhir() {
  const documentState = currentDocument();
  const sourceRows = documentState?.rawRows?.length ? documentState.rawRows : activeDocumentRows(documentState);
  const rows = sourceRows
    .filter(row => row.balance !== null && row.balance !== undefined && row.dateTime)
    .sort((a, b) => String(a.dateTime).localeCompare(String(b.dateTime)));
  const last = rows.at(-1);
  els.saldoAkhirReview.className = `status-chip ${last ? 'status-chip--balance' : 'status-chip--muted'}`;
  els.saldoAkhirReview.textContent = last ? `SALDO AKHIR Rp ${formatStatementAmount(last.balanceText || last.balance)}` : 'SALDO AKHIR -';
}

function lastStatementRow() {
  const documentState = currentDocument();
  const sourceRows = documentState?.rawRows?.length ? documentState.rawRows : activeDocumentRows(documentState);
  return (sourceRows ?? [])
    .filter(row => row.balance !== null && row.balance !== undefined && row.dateTime)
    .sort((a, b) => String(a.dateTime).localeCompare(String(b.dateTime)))
    .at(-1) ?? null;
}

function renderSelisih() {
  const chip = els.selisihReview;
  if (!chip) return;

  const last = lastStatementRow();
  const actual = last ? parseStatementAmount(last.balanceText || last.balance) : null;
  const entry = currentDocument()?.accurateBalance;
  const canCompare =
    last && Number.isFinite(actual) &&
    entry?.status === 'ready' && entry.found && Number.isFinite(entry.amount);

  if (!canCompare) {
    chip.hidden = true;
    return;
  }

  const diff = Math.round((actual - entry.amount) * 100) / 100;
  chip.hidden = false;
  if (diff === 0) {
    chip.className = 'status-chip status-chip--selisih status-chip--selisih-ok';
    chip.textContent = 'BALANCE';
    chip.title = `Saldo mutasi ${formatStatementAmount(actual)} sama dengan Accurate`;
  } else {
    chip.className = 'status-chip status-chip--selisih status-chip--selisih-warn';
    chip.textContent = `Selisih Rp ${formatStatementAmount(Math.abs(diff))}`;
    chip.title = `Mutasi ${formatStatementAmount(actual)} vs Accurate ${formatStatementAmount(entry.amount)}`;
  }
}

// Saldo akhir akun BSI Ops menurut Accurate, disimpan per tanggal supaya
// berpindah tab tanggal tidak kehilangan angka yang sudah ditarik.
function renderCekAccurate() {
  const documentState = currentDocument();
  const entry = documentState?.accurateBalance;
  const chip = els.cekAccurateReview;
  const refresh = els.refreshCekAccurate;
  if (!chip || !refresh) return;

  const code = String(state.accounts?.BSI_OPS?.code ?? '').trim();
  const canFetch = Boolean(documentState && state.branch && code && documentState.date);
  const loading = entry?.status === 'loading';
  refresh.disabled = !canFetch || loading;
  refresh.classList.toggle('status-chip--loading', loading);
  refresh.title = canFetch ? 'Muat ulang saldo Accurate' : 'Pilih cabang dan konfirmasi peran BSI OPS dulu';

  if (entry?.status === 'ready') {
    if (!entry.found || !Number.isFinite(entry.amount)) {
      chip.className = 'status-chip status-chip--cek status-chip--cek-error';
      chip.textContent = 'Cek Accurate: akun tidak ada';
      chip.title = `Akun ${entry.code || code} tidak ditemukan di Neraca Accurate ${documentState.date}`;
    } else {
      chip.className = 'status-chip status-chip--cek status-chip--cek-ready';
      chip.textContent = `Cek Accurate: Rp ${formatStatementAmount(entry.amount)}`;
      const detail = entry.accountName
        ? `${entry.code} - ${entry.accountName} per ${documentState.date}`
        : `Akun ${entry.code} per ${documentState.date}`;
      chip.title = `${detail} • Refresh: muat ulang • Seret: salin angka`;
    }
    return;
  }

  if (loading) {
    chip.className = 'status-chip status-chip--cek status-chip--cek-loading';
    chip.textContent = 'Cek Accurate: memuat…';
    chip.title = 'Menarik saldo dari Accurate';
    return;
  }

  if (entry?.status === 'error') {
    chip.className = 'status-chip status-chip--cek status-chip--cek-error';
    chip.textContent = 'Cek Accurate: gagal';
    chip.title = entry.error || 'Gagal menarik saldo dari Accurate';
    return;
  }

  chip.className = 'status-chip status-chip--cek';
  chip.textContent = 'Cek Accurate: -';
  chip.title = canFetch ? 'Gunakan tombol Refresh untuk menarik saldo dari Accurate' : 'Pilih cabang dan konfirmasi peran BSI OPS dulu';
}

async function loadAccurateBalance() {
  const documentState = currentDocument();
  if (!documentState || documentState.accurateBalance?.status === 'loading') return;

  const branchId = String(state.branch ?? '').trim();
  const code = String(state.accounts?.BSI_OPS?.code ?? '').trim();
  const date = String(documentState.date ?? '').trim();
  if (!branchId || !code || !date) {
    setErrors(['Pilih cabang dan konfirmasi peran BSI OPS dulu sebelum mengecek saldo Accurate.']);
    return;
  }

  documentState.accurateBalance = { status: 'loading' };
  renderCekAccurate();
  renderSelisih();

  try {
    const result = await fetchAccountBalance(branchId, date, code);
    if (currentDocument() !== documentState || state.branch !== branchId) return;
    documentState.accurateBalance = {
      status: 'ready',
      amount: result.amount,
      accountName: result.accountName,
      code: result.code,
      found: result.found,
      fetchedAt: Date.now()
    };
  } catch (error) {
    if (currentDocument() !== documentState || state.branch !== branchId) return;
    documentState.accurateBalance = {
      status: 'error',
      error: error instanceof ApiError ? error.message : String(error?.message ?? error)
    };
  }

  renderCekAccurate();
  renderSelisih();
}

function selectedAccountFromValue(value) {
  const raw = String(value || '').trim();
  const code = raw.includes(' - ')
    ? raw.split(/\s+-\s+/, 1)[0]
    : raw.split(/\s+/, 1)[0];
  return state.accounts?.accounts?.find(account => account.code === code && !account.isParent) || null;
}

function hideInlineAccountDropdown(key) {
  if (inlineAccountDropdown.dataset.activeKey !== key) return;
  inlineAccountDropdown.innerHTML = '';
  inlineAccountDropdown.classList.add('hidden-state');
  delete inlineAccountDropdown.dataset.activeKey;
  delete state.inlineAccountActive[key];
}

function hideAllInlineAccountDropdowns() {
  inlineAccountDropdown.innerHTML = '';
  inlineAccountDropdown.classList.add('hidden-state');
  delete inlineAccountDropdown.dataset.activeKey;
  state.inlineAccountActive = {};
}

function isEditingKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.key.length === 1 || ['Backspace', 'Delete', 'Enter'].includes(event.key);
}

function positionInlineAccountDropdown(input) {
  const rect = input.getBoundingClientRect();
  const preferredHeight = 260;
  const contentHeight = inlineAccountDropdown.scrollHeight || preferredHeight;
  const spaceBelow = window.innerHeight - rect.bottom - 8;
  const spaceAbove = rect.top - 8;
  const openUp = spaceBelow < Math.min(preferredHeight, contentHeight) && spaceAbove > spaceBelow;
  const maxHeight = Math.min(preferredHeight, Math.max(80, openUp ? spaceAbove : spaceBelow));
  const dropdownHeight = Math.min(maxHeight, contentHeight);
  inlineAccountDropdown.style.setProperty('--inline-account-left', `${rect.left}px`);
  inlineAccountDropdown.style.setProperty('--inline-account-top', `${openUp ? Math.max(8, rect.top - dropdownHeight - 5) : rect.bottom + 5}px`);
  inlineAccountDropdown.style.setProperty('--inline-account-width', `${rect.width}px`);
  inlineAccountDropdown.style.setProperty('--inline-account-max-height', `${maxHeight}px`);
}

function renderInlineAccountDropdown(key) {
  const input = els.transactionList.querySelector(`[data-account-key="${key}"]`);
  if (!input) return;

  const matches = matchingAccounts(input.value);
  if (!matches.length) {
    hideInlineAccountDropdown(key);
    return;
  }

  const activeIndex = Math.max(0, Math.min(state.inlineAccountActive[key] || 0, matches.length - 1));
  state.inlineAccountActive[key] = activeIndex;
  inlineAccountDropdown.dataset.activeKey = key;
  inlineAccountDropdown.innerHTML = matches.map((account, index) => `
    <button class="inline-account-item ${index === activeIndex ? 'inline-account-item--active' : ''}" type="button" tabindex="-1" data-inline-account-key="${escapeHtml(key)}" data-account-code="${escapeHtml(account.code)}" aria-selected="${index === activeIndex}">
      <strong>${escapeHtml(account.code)}</strong>
      <span>${escapeHtml(account.name)}</span>
    </button>
  `).join('');
  inlineAccountDropdown.classList.remove('hidden-state');
  positionInlineAccountDropdown(input);
  inlineAccountDropdown.querySelector('.inline-account-item--active')?.scrollIntoView({ block: 'nearest' });
}

function selectInlineAccount(key, account) {
  const input = els.transactionList.querySelector(`[data-account-key="${key}"]`);
  const memo = els.transactionList.querySelector(`[data-memo-key="${key}"]`);
  if (!input || !account) return;
  input.value = accountLabel(account);
  const roleMemo = memoForRoleAccount(account);
  if (roleMemo && memo) memo.value = roleMemo;
  syncInputDraft(key);
  syncSplitBaseDraft(key);
  syncSplitDraftFromEditor(input.closest('[data-split-editor]'));
  hideInlineAccountDropdown(key);

  // Kalau ini main COA dan sedang split mode, fokus ke split COA pertama (-s-1)
  const firstSplitInput = els.transactionList.querySelector(`[data-account-key="${key}-s-1"]`);
  if (firstSplitInput) {
    firstSplitInput.focus();
    firstSplitInput.select?.();
    return;
  }

  // Kalau ini split COA (key format: "{parentKey}-s-{index}"),
  // fokus ke split COA berikutnya. Kalau tidak ada, fokus ke memo.
  const splitMatch = key.match(/^(.+)-s-(\d+)$/);
  if (splitMatch) {
    const parentKey = splitMatch[1];
    const splitIndex = parseInt(splitMatch[2], 10);
    const nextSplitKey = `${parentKey}-s-${splitIndex + 1}`;
    const nextSplitInput = els.transactionList.querySelector(`[data-account-key="${nextSplitKey}"]`);
    if (nextSplitInput) {
      nextSplitInput.focus();
      nextSplitInput.select?.();
      return;
    }
  }

  memo?.focus();
}

function handleInlineAccountKeydown(event, input) {
  if (!state.accounts) {
    event.preventDefault();
    nudgeBranchSelect();
    return;
  }
  const key = input.dataset.accountKey;
  const matches = matchingAccounts(input.value);
  if (!matches.length) return;

  if (event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault();
    const step = event.key === 'PageDown' ? 5 : 1;
    state.inlineAccountActive[key] = Math.min(matches.length - 1, (state.inlineAccountActive[key] || 0) + step);
    renderInlineAccountDropdown(key);
    return;
  }

  if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault();
    const step = event.key === 'PageUp' ? 5 : 1;
    state.inlineAccountActive[key] = Math.max(0, (state.inlineAccountActive[key] || 0) - step);
    renderInlineAccountDropdown(key);
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    selectInlineAccount(key, matches[state.inlineAccountActive[key] || 0] || matches[0]);
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    hideInlineAccountDropdown(key);
  }
}

// ---------- dropdown akun jurnal manual ----------

let journalAccountActive = 0;
// Jurnal hasil "Proses ke jurnal" memakai akun yang dikunci per cabang.
let journalAccountsLocked = false;

function journalAccountInputs() {
  return [...(els.journalLines?.querySelectorAll('.journal-line__account') || [])];
}

function journalAccountInputIndex(input) {
  return journalAccountInputs().indexOf(input);
}

function activeJournalAccountInput() {
  const index = Number(journalAccountDropdown.dataset.activeInput);
  return Number.isInteger(index) ? journalAccountInputs()[index] || null : null;
}

function hideJournalAccountDropdown() {
  journalAccountDropdown.innerHTML = '';
  journalAccountDropdown.classList.add('hidden-state');
  delete journalAccountDropdown.dataset.activeInput;
}

function positionJournalAccountDropdown(input) {
  const rect = input.getBoundingClientRect();
  const preferredHeight = 260;
  const contentHeight = journalAccountDropdown.scrollHeight || preferredHeight;
  const spaceBelow = window.innerHeight - rect.bottom - 8;
  const spaceAbove = rect.top - 8;
  const openUp = spaceBelow < Math.min(preferredHeight, contentHeight) && spaceAbove > spaceBelow;
  const maxHeight = Math.min(preferredHeight, Math.max(80, openUp ? spaceAbove : spaceBelow));
  const dropdownHeight = Math.min(maxHeight, contentHeight);
  journalAccountDropdown.style.setProperty('--inline-account-left', `${rect.left}px`);
  journalAccountDropdown.style.setProperty('--inline-account-top', `${openUp ? Math.max(8, rect.top - dropdownHeight - 5) : rect.bottom + 5}px`);
  journalAccountDropdown.style.setProperty('--inline-account-width', `${rect.width}px`);
  journalAccountDropdown.style.setProperty('--inline-account-max-height', `${maxHeight}px`);
}

function renderJournalAccountDropdown(input) {
  if (!input) return;

  const matches = matchingAccounts(input.value);
  if (!matches.length) {
    hideJournalAccountDropdown();
    return;
  }

  journalAccountActive = Math.max(0, Math.min(journalAccountActive, matches.length - 1));
  journalAccountDropdown.dataset.activeInput = String(journalAccountInputIndex(input));
  journalAccountDropdown.innerHTML = matches.map((account, index) => `
    <button class="inline-account-item ${index === journalAccountActive ? 'inline-account-item--active' : ''}" type="button" tabindex="-1" data-journal-account-code="${escapeHtml(account.code)}" aria-selected="${index === journalAccountActive}">
      <strong>${escapeHtml(account.code)}</strong>
      <span>${escapeHtml(account.name)}</span>
    </button>
  `).join('');
  journalAccountDropdown.classList.remove('hidden-state');
  positionJournalAccountDropdown(input);
  journalAccountDropdown.querySelector('.inline-account-item--active')?.scrollIntoView({ block: 'nearest' });
}

function selectJournalAccount(account) {
  const input = activeJournalAccountInput();
  if (!input || !account) {
    hideJournalAccountDropdown();
    return;
  }

  input.value = accountLabel(account);
  hideJournalAccountDropdown();
  updateJournalTotals();
  // Sama seperti mutasi: setelah akun dipilih, fokus pindah ke kolom berikutnya.
  input.closest('.journal-line')?.querySelector('.journal-line__amount')?.focus();
}

function handleJournalAccountKeydown(event, input) {
  const matches = matchingAccounts(input.value);
  if (!matches.length) return;

  if (event.key === 'ArrowDown' || event.key === 'PageDown') {
    event.preventDefault();
    const step = event.key === 'PageDown' ? 5 : 1;
    journalAccountActive = Math.min(matches.length - 1, journalAccountActive + step);
    renderJournalAccountDropdown(input);
    return;
  }

  if (event.key === 'ArrowUp' || event.key === 'PageUp') {
    event.preventDefault();
    const step = event.key === 'PageUp' ? 5 : 1;
    journalAccountActive = Math.max(0, journalAccountActive - step);
    renderJournalAccountDropdown(input);
    return;
  }

  if (event.key === 'Enter') {
    event.preventDefault();
    selectJournalAccount(matches[journalAccountActive] || matches[0]);
    return;
  }

  if (event.key === 'Escape') {
    // Jangan diteruskan ke dialog: Escape di sini hanya menutup daftar akun.
    event.preventDefault();
    event.stopPropagation();
    hideJournalAccountDropdown();
  }
}

function roleRows() {
  return roleGroups.flatMap(([kind, label, role]) =>
    state.classified[kind].map((row, index) => ({
      row,
      index,
      key: `r-${kind}-${index}`,
      kind,
      label,
      status: state.ignoredSettlements.includes(kind) ? 'Ignored' : 'Saved',
      accountCode: state.accounts?.[role]?.code || '',
      memo: label,
      role: true,
      showStatus: true
    }))
  );
}

function visibleTransactionRows() {
  const unsavedRows = state.unsavedRows.map((row, index) => ({
    row,
    index,
    key: `u-${index}`,
    status: 'Unsaved',
    unsaved: true,
    showStatus: true
  }));
  const manuallyJournaledRows = state.manuallyJournaledRows.map((row, index) => ({
    row,
    index,
    key: `j-${index}`,
    status: 'Manual',
    manualJournal: true,
    showStatus: true
  }));
  const pending = state.classified.ignored.map((row, index) => ({
    row,
    index,
    key: `p-${index}`,
    status: 'Unused',
    showStatus: false
  }));
  const saved = [
    ...roleRows().filter(item => item.status === 'Saved'),
    ...state.manualEntries.map((row, index) => ({
      row,
      index,
      key: `m-${index}`,
      status: 'Saved',
      manual: true,
      showStatus: true
    }))
  ];
  if (state.showUnsavedTransactions) return unsavedRows;
  if (state.showSavedTransactions) return saved;
  if (!state.showAllTransactions) return pending;
  return [
    ...roleRows(),
    ...saved.filter(item => item.manual),
    ...unsavedRows,
    ...manuallyJournaledRows,
    ...pending
  ];
}

const icons = {
  copy: () => '<span class="hi hi--copy" style="width:14px;height:14px" aria-hidden="true"></span>',
  copyDone: () => '<span class="hi hi--check" style="width:14px;height:14px" aria-hidden="true"></span>',
  check: '<span class="hi hi--circle-check" style="width:14px;height:14px" aria-hidden="true"></span>',
  hide: '<span class="hi hi--x" style="width:14px;height:14px" aria-hidden="true"></span>',
  remove: '<span class="hi hi--x" style="width:14px;height:14px" aria-hidden="true"></span>',
  save: '<span class="hi hi--save" style="width:14px;height:14px" aria-hidden="true"></span>',
  split: '<span class="hi hi--plus" style="width:14px;height:14px" aria-hidden="true"></span>',
  unsplit: '<span class="hi hi--minus" style="width:14px;height:14px" aria-hidden="true"></span>'
};

function renderSplitEditor(rowKey, row) {
  const draft = state.splitDrafts[rowKey];
  if (!draft) return '';
  const rows = draft.slice(1);
  const total = rows.reduce((sum, split) => sum + (parseManual(split.amount) || 0), 0);
  const baseAmount = parseManual(draft[0]?.amount) || 0;
  const splitTotal = total + baseAmount;
  const balanceClass = splitTotal === row.amount ? 'transaction-split-balance--ok' : 'transaction-split-balance--warn';
  return `
    <div class="transaction-split-editor" data-split-editor="${escapeHtml(rowKey)}" data-split-total="${escapeHtml(String(row.amount))}">
      ${rows.map((split, index) => {
    const splitIndex = index + 1;
    const splitKey = `${rowKey}-s-${splitIndex}`;
    return `
          <div class="transaction-split-row" data-split-row-index="${index}">
            <div class="transaction-field transaction-split-coa">
              <input class="transaction-coa" data-account-key="${escapeHtml(splitKey)}" placeholder="Cari akun" autocomplete="off" value="${escapeHtml(split.account || '')}">
              <button class="transaction-clear" type="button" data-clear-input title="Kosongkan akun" aria-label="Kosongkan akun">${icons.hide}</button>
            </div>
            <div class="transaction-field transaction-split-amount-wrap">
              <input class="transaction-split-amount" data-split-amount-key="${escapeHtml(splitKey)}" inputmode="decimal" placeholder="Nominal" value="${escapeHtml(split.amount || '')}">
              <button class="transaction-clear" type="button" data-clear-input title="Kosongkan nominal" aria-label="Kosongkan nominal">${icons.hide}</button>
            </div>
            <button class="transaction-split-remove" type="button" data-remove-split-key="${escapeHtml(rowKey)}" data-remove-split-index="${index}" title="Hapus akun pecahan" aria-label="Hapus akun pecahan">${icons.remove}</button>
          </div>
        `;
  }).join('')}
      <div class="transaction-split-footer">
        <span class="transaction-split-summary ${balanceClass}">${formatCopyAmount(splitTotal)} / ${displayRowAmount(row)}</span>
        <button class="transaction-split-add" type="button" data-add-split-key="${escapeHtml(rowKey)}" title="Tambah akun pecahan" aria-label="Tambah akun pecahan">${icons.split}</button>
      </div>
    </div>
  `;
}

function renderTransactionList() {
  const rows = visibleTransactionRows();
  const documentState = currentDocument();
  const hasFile = Boolean(documentState?.fileName || documentState?.date);
  const canEditTransactions = Boolean(state.accounts);
  els.transactionPanel.hidden = !hasFile;

  if (!hasFile) {
    els.transactionList.innerHTML = '';
    return;
  }

  if (!rows.length) {
    els.transactionList.innerHTML = '<div class="transaction-empty">Tidak ada transaksi tersisa.</div>';
    return;
  }

  els.transactionList.innerHTML = `
    <div class="transaction-table-head" aria-hidden="true">
      <span>NO.</span>
      <span>TRANSACTION</span>
      <span>COA</span>
      <span>MEMO</span>
      <span>AMOUNT</span>
      <span>TYPE</span>
      <span></span>
    </div>
    ${rows.map((item, visibleIndex) => {
    const row = item.row;
    const rowKey = item.key || '';
    const isSavedTransaction = String(item.status || '').toLowerCase() === 'saved';
    const canEditRow = canEditTransactions && !item.manualJournal;
    if (isSavedTransaction && state.splitDrafts[rowKey]) {
      delete state.splitDrafts[rowKey];
    }
    const splitDraft = state.splitDrafts[rowKey];
    const baseDraft = splitDraft?.[0];
    const inputDraft = state.inputDrafts[rowKey];
    const firstSplit = item.manual && Array.isArray(row.splits) && row.splits.length ? row.splits[0] : null;
    const accountCode = firstSplit ? firstSplit.accountCode : item.manual ? row.accountCode : item.accountCode;
    const accountValue = inputDraft?.account || baseDraft?.account || (canEditRow && (item.manual || item.role)
      ? accountLabel(state.accounts?.accounts?.find(account => account.code === accountCode) || { code: accountCode, name: '' }).trim()
      : '');
    const memoValue = inputDraft?.memo || (canEditRow ? firstSplit ? row.memo || firstSplit.memo || '' : item.manual ? row.memo || '' : item.role ? item.memo || '' : '' : '');
    const unsavedTarget = item.role ? `r:${item.kind}:${item.index}` : item.manual ? `m:${item.index}` : item.unsaved || item.manualJournal ? '' : `p:${item.index}`;
    const saveAttrs = item.manual
      ? `data-save-manual-index="${item.index}"`
      : item.role
        ? `data-save-role-kind="${item.kind}" data-save-role-index="${item.index}"`
        : item.unsaved
          ? `data-save-unsaved-index="${item.index}"`
          : `data-save-index="${item.index}"`;
    const statusClass = String(item.status || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const description = row.description || '-';
    const rowClass = `transaction-row${item.unsaved ? ' transaction-row--unsaved' : ''}`;
    return `
      <div class="${rowClass} ${state.splitDrafts[rowKey] ? 'transaction-row--split' : ''}">
        <span class="transaction-no">${visibleIndex + 1}</span>
        <div class="transaction-summary"${splitDraft ? ` style="--split-span:${splitDraft.length + 2};"` : ''}>
          <div class="transaction-desc-cell">
            <span class="transaction-desc" title="${escapeHtml(description)}">${escapeHtml(description)}</span>
            ${item.showStatus ? `<span class="transaction-status transaction-status--${escapeHtml(statusClass)}">${escapeHtml(ROW_STATUS_LABEL[item.status] ?? item.status ?? '')}</span>` : ''}
          </div>
          <div class="transaction-meta">
            <span class="transaction-time">${escapeHtml(row.dateTime || '-')}</span>
          </div>
        </div>
        <div class="transaction-field transaction-coa-wrap">
          <input class="transaction-coa ${canEditRow ? '' : 'transaction-input--locked'}" data-account-key="${escapeHtml(rowKey)}" placeholder="Cari akun" autocomplete="off" value="${escapeHtml(accountValue)}" ${canEditRow ? '' : 'readonly data-branch-required="true"'}>
          ${canEditRow ? `<button class="transaction-clear" type="button" data-clear-input title="Kosongkan akun" aria-label="Kosongkan akun">${icons.hide}</button>` : ''}
        </div>
        <div class="transaction-field transaction-memo-wrap" ${splitDraft ? `style="grid-row: span ${Math.max(2, splitDraft.length)};"` : ''}>
          <textarea class="transaction-memo ${canEditRow ? '' : 'transaction-input--locked'}" data-memo-key="${escapeHtml(rowKey)}" placeholder="Memo" ${canEditRow ? '' : 'readonly data-branch-required="true"'}>${escapeHtml(memoValue)}</textarea>
          ${canEditRow ? `<button class="transaction-clear" type="button" data-clear-input title="Kosongkan memo" aria-label="Kosongkan memo">${icons.hide}</button>` : ''}
        </div>
        ${state.splitDrafts[rowKey]
        ? `<div class="transaction-field transaction-split-base-amount">
              <input class="transaction-split-amount" data-split-base-amount-key="${escapeHtml(rowKey)}" inputmode="decimal" placeholder="Nominal" value="${escapeHtml(state.splitDrafts[rowKey][0]?.amount || '')}">
              <button class="transaction-clear" type="button" data-clear-input title="Kosongkan nominal" aria-label="Kosongkan nominal">${icons.hide}</button>
            </div>`
        : `<div class="transaction-net-cell">
              <strong class="transaction-amount">${escapeHtml(displayRowAmount(row, true))}</strong>
              <button class="transaction-icon transaction-copy" type="button" data-copy-amount="${escapeHtml(displayRowAmount(row))}" title="Salin nominal" aria-label="Salin nominal">${icons.copy()}</button>
              ${item.unsaved || item.manualJournal ? `<button class="transaction-icon ${item.manualJournal ? 'transaction-unsaved' : 'transaction-manual-journal'}" type="button" data-manual-journal-index="${item.index}" data-manual-journal-restore="${item.manualJournal}" title="${item.manualJournal ? 'Pulihkan ke belum tersimpan' : 'Tandai sudah dijurnal manual'}" aria-label="${item.manualJournal ? 'Pulihkan ke belum tersimpan' : 'Tandai sudah dijurnal manual'}">${item.manualJournal ? icons.hide : icons.check}</button>` : ''}
              ${unsavedTarget ? `<button class="transaction-icon transaction-unsaved" type="button" data-unsaved-target="${escapeHtml(unsavedTarget)}" title="Pindah ke belum tersimpan" aria-label="Pindah ke belum tersimpan">${icons.hide}</button>` : ''}
            </div>`}
        <span class="transaction-type transaction-type--${escapeHtml(String(row.type || '').toLowerCase())}">${escapeHtml(row.type || '-')}</span>
        <div class="transaction-actions">
          ${item.role || isSavedTransaction || item.manualJournal ? '' : `
            <button class="transaction-action transaction-split-toggle ${state.splitDrafts[rowKey] ? 'transaction-split-toggle--active' : ''}" type="button" title="Pecah akun" aria-label="Pecah akun transaksi" ${canEditTransactions ? '' : 'disabled'} data-split-toggle="${escapeHtml(rowKey)}">${state.splitDrafts[rowKey] ? icons.unsplit : icons.split}</button>
            <button class="transaction-action" type="button" title="Simpan" aria-label="Simpan transaksi" ${canEditTransactions ? '' : 'disabled'} ${saveAttrs}>${icons.save}</button>
          `}
        </div>
        ${item.role || isSavedTransaction || item.manualJournal ? '' : renderSplitEditor(rowKey, row)}
      </div>
    `;
  }).join('')}
  `;
}

// ---------- jurnal manual (bukan dari mutasi bank) ----------

function todayIsoDate() {
  const now = new Date();
  const pad = value => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function accountDisplayText(code) {
  const account = state.accounts?.accounts?.find(item => item.code === code);
  return account ? accountLabel(account) : String(code || '');
}

function ensureDocumentForDate(date) {
  const existing = state.documents.find(documentState => documentState.date === date);
  if (existing) return existing;
  const created = createDocumentState({ date });
  created.manualOnly = true;
  state.documents.push(created);
  return created;
}

function pruneManualOnlyDocuments() {
  const active = currentDocument();
  state.documents = state.documents.filter(documentState =>
    !documentState.manualOnly
    || state.manualJournals.some(entry => entry.date === documentState.date)
  );
  if (!state.documents.length) {
    state.activeDocumentIndex = -1;
    return;
  }
  const index = state.documents.indexOf(active);
  state.activeDocumentIndex = index >= 0 ? index : state.documents.length - 1;
}

function renderManualJournals() {
  if (!els.manualJournalPanel) return;
  const entries = [...state.manualJournals]
    .sort((left, right) => String(left.date).localeCompare(String(right.date)));
  els.manualJournalPanel.hidden = entries.length === 0;
  if (!entries.length) {
    els.manualJournalPanel.innerHTML = '';
    return;
  }

  els.manualJournalPanel.innerHTML = `
    <div class="jmanual__head">
      <span>Jurnal manual</span>
      <small>${entries.length} entri, ikut diekspor</small>
    </div>
    <ul class="jmanual__list">
      ${entries.map(entry => {
    const totals = manualJournalTotals(entry.lines);
    return `<li class="jmanual__item">
          <div class="jmanual__meta">
            <span class="jmanual__date">${escapeHtml(displayDate(entry.date))}</span>
            <span class="jmanual__memo">${escapeHtml(entry.memo || 'Jurnal manual')}</span>
            <span class="jmanual__amount">${escapeHtml(formatRupiah(totals.debit))}</span>
          </div>
          <div class="jmanual__actions">
            <button type="button" data-journal-edit="${escapeHtml(entry.id)}">Ubah</button>
            <button type="button" class="jmanual__delete" data-journal-delete="${escapeHtml(entry.id)}">Hapus</button>
          </div>
        </li>`;
  }).join('')}
    </ul>`;
}

function readJournalLinesFromEditor() {
  return [...els.journalLines.querySelectorAll('.journal-line')].map(row => {
    const account = selectedAccountFromValue(row.querySelector('.journal-line__account').value);
    return {
      accountCode: account?.code ?? '',
      side: row.querySelector('.journal-line__side').value,
      amount: parseManual(row.querySelector('.journal-line__amount').value)
    };
  });
}

function updateJournalTotals() {
  if (!els.journalDebit) return;
  const totals = manualJournalTotals(readJournalLinesFromEditor());
  els.journalDebit.textContent = formatRupiah(totals.debit);
  els.journalCredit.textContent = formatRupiah(totals.credit);

  const difference = Math.round((totals.debit - totals.credit) * 100) / 100;
  els.journalBalance.className = 'journal-balance';
  if (totals.balanced) {
    els.journalBalance.textContent = 'Seimbang';
    els.journalBalance.classList.add('journal-balance--ok');
  } else if (!totals.debit && !totals.credit) {
    els.journalBalance.textContent = 'Isi nominal';
  } else {
    els.journalBalance.textContent = `Selisih ${formatRupiah(Math.abs(difference))}`;
    els.journalBalance.classList.add('journal-balance--warn');
  }
}

function renderJournalLines(lines) {
  hideJournalAccountDropdown();
  els.journalLines.innerHTML = lines.map((line, index) => `
    <div class="journal-line">
      <input class="journal-line__account${journalAccountsLocked ? ' journal-line__account--locked' : ''}" autocomplete="off"
        value="${escapeHtml(line.value ?? '')}" placeholder="Kode atau nama akun"
        aria-label="Akun baris ${index + 1}"${journalAccountsLocked ? ' readonly' : ''}>
      <select class="journal-line__side" aria-label="Tipe baris ${index + 1}">
        <option value="DB"${line.side === 'CR' ? '' : ' selected'}>Debit</option>
        <option value="CR"${line.side === 'CR' ? ' selected' : ''}>Kredit</option>
      </select>
      <input class="journal-line__amount" inputmode="decimal" autocomplete="off"
        value="${escapeHtml(line.amount ?? '')}" placeholder="0"
        aria-label="Nominal baris ${index + 1}">
      <button class="journal-line__remove" type="button" data-remove-journal-line="${index}"
        aria-label="Hapus baris ${index + 1}"${lines.length <= 2 ? ' disabled' : ''}>×</button>
    </div>
  `).join('');
  updateJournalTotals();
}

function journalEditorLines() {
  return readJournalLinesFromEditor().map(line => ({
    value: accountDisplayText(line.accountCode),
    side: line.side,
    amount: formatCopyAmount(line.amount)
  }));
}

function addJournalLine() {
  const lines = journalEditorLines();
  const lastSide = lines.at(-1)?.side === 'DB' ? 'CR' : 'DB';
  lines.push({ value: '', side: lastSide, amount: '' });
  renderJournalLines(lines);
  els.journalLines.querySelector('.journal-line:last-child .journal-line__account')?.focus();
}

function removeJournalLine(index) {
  const lines = journalEditorLines();
  if (lines.length <= 2) return;
  lines.splice(index, 1);
  renderJournalLines(lines);
}

function openJournalDialog(entry = null) {
  if (!state.accounts) return;
  state.journalEditId = entry?.id ?? null;
  journalAccountActive = 0;
  journalAccountsLocked = Boolean(entry?.lockedAccounts);
  els.journalAddLine.hidden = journalAccountsLocked;

  els.journalDialogTitle.textContent = entry ? 'Ubah jurnal manual' : 'Jurnal manual';
  els.journalDate.value = entry?.date || currentDocument()?.date || todayIsoDate();
  syncDatePickers(els.journalDialog);
  els.journalMemo.value = entry?.memo || '';
  els.journalError.hidden = true;
  els.journalError.textContent = '';

  const lines = entry?.lines?.length
    ? entry.lines.map(line => ({
      value: accountDisplayText(line.accountCode),
      side: line.side,
      amount: formatCopyAmount(line.amount)
    }))
    : [{ value: '', side: 'DB', amount: '' }, { value: '', side: 'CR', amount: '' }];

  renderJournalLines(lines);
  els.journalDialog.hidden = false;
  (entry?.lockedAccounts ? els.journalMemo : els.journalDate).focus();
}

function closeJournalDialog() {
  if (!els.journalDialog) return;
  hideJournalAccountDropdown();
  els.journalDialog.hidden = true;
  state.journalEditId = null;
  journalAccountsLocked = false;
  els.journalAddLine.hidden = false;
  if (els.journalError) {
    els.journalError.hidden = true;
    els.journalError.textContent = '';
  }
}

function saveJournalEntry() {
  if (!state.accounts) return;
  const lines = readJournalLinesFromEditor();
  const lockedAccounts = state.manualJournals.some(
    (item) => item.id === state.journalEditId && item.lockedAccounts
  );
  const entry = {
    id: state.journalEditId || `jm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: els.journalDate.value,
    memo: els.journalMemo.value.trim(),
    lines,
    ...(lockedAccounts ? { lockedAccounts: true } : {})
  };

  try {
    // Validasi memakai jalur yang sama dengan ekspor, jadi yang tampil di
    // layar pasti yang akan masuk file.
    manualJournalToRows(entry, state.accounts);
  } catch (error) {
    els.journalError.textContent = error.message;
    els.journalError.hidden = false;
    return;
  }

  const index = state.manualJournals.findIndex(item => item.id === entry.id);
  if (index >= 0) state.manualJournals[index] = entry;
  else state.manualJournals.push(entry);

  ensureDocumentForDate(entry.date);
  state.activeDocumentIndex = state.documents.findIndex(documentState => documentState.date === entry.date);
  closeJournalDialog();
  recompute();
}

function deleteManualJournal(id) {
  const before = state.manualJournals.length;
  state.manualJournals = state.manualJournals.filter(entry => entry.id !== id);
  if (state.manualJournals.length === before) return;
  pruneManualOnlyDocuments();
  recompute();
}

function computeDocument(documentState) {
  const errors = [];
  for (const kind of settlementKinds) {
    try {
      documentState.settlements[kind] = calculateSettlement(kind, documentState.classified[kind], parseManual(documentState.manualGross[kind]));
    } catch (error) {
      documentState.settlements[kind] = null;
      errors.push(`${labels[kind]}: ${error.message}`);
    }
  }

  const manualRows = [];
  try {
    if (state.accounts) {
      for (const entry of state.manualJournals) {
        if (entry.date !== documentState.date) continue;
        manualRows.push(...manualJournalToRows(entry, state.accounts));
      }
    }
  } catch (error) {
    documentState.journalRows = [];
    errors.push(error.message);
    return errors;
  }

  try {
    const ignored = new Set(documentState.ignoredSettlements || []);
    const settlements = settlementKinds.map(kind => ignored.has(kind) ? null : documentState.settlements[kind]).filter(Boolean);
    const pendingSettlements = settlements.filter(settlement => settlement.needsManualGross || settlement.gross === null || settlement.admin === null);
    errors.push(...pendingSettlements.map(settlement => `${settlement.kind.toUpperCase()} settlement is not valid yet.`));
    const statementRows = state.accounts && documentState.date && !pendingSettlements.length
      ? buildJournalRows({ date: documentState.date, accounts: state.accounts, settlements, manualEntries: documentState.manualEntries })
      : [];
    documentState.journalRows = [...statementRows, ...manualRows];
  } catch (error) {
    documentState.journalRows = [];
    errors.push(error.message);
  }
  return errors;
}

function recompute() {
  const errors = [];
  state.documents.forEach(documentState => {
    const documentErrors = computeDocument(documentState);
    errors.push(...compactDocumentErrors(documentState.date, documentErrors));
  });
  setErrors(errors);
  render();
}

function render() {
  const activeDocument = currentDocument();
  const hasFile = state.documents.length > 0;
  const hasRawText = Boolean(els.rawInput.value.trim());
  els.reviewLine.hidden = !hasFile;
  renderDocumentTabs();

  renderReviewLine('qris', 'QRIS', els.qrReview);
  renderReviewLine('edc', 'EDC', els.edcReview);
  renderReviewLine('belanja', 'BELANJA', els.belanjaReview);
  renderReviewLine('setoranTunai', 'SETORAN TUNAI', els.setoranTunaiReview);
  renderReviewLine('biayaAdmin', 'BIAYA ADMIN', els.biayaAdminReview);
  renderSaldoAkhir();
  renderCekAccurate();
  renderSelisih();
  renderTransactionList();
  renderManualJournals();
  renderRolePanel();

  els.manualJournalButton.disabled = !state.accounts;
  els.manualJournalButton.title = state.accounts
    ? 'Tambah jurnal manual'
    : 'Pilih cabang dulu untuk memuat COA';

  const pendingManual = activeDocument ? documentHasPendingManual(activeDocument) : false;

  const activeRowsCount = activeDocument?.journalRows?.length || 0;
  const hasBranch = Boolean(state.branch);
  els.branchNotice.hidden = !hasFile || hasBranch;
  els.branchClear.hidden = !hasBranch && !els.branchSelect.value.trim();
  els.clearButton.disabled = !hasFile && !hasRawText && !state.manualJournals.length;

  let canExport = false;
  if (state.documents.length > 1) {
    canExport = state.documents.some(d => d.journalRows.length > 0 && !documentHasPendingManual(d));
  } else {
    const pendingManual = activeDocument ? documentHasPendingManual(activeDocument) : false;
    canExport = activeRowsCount > 0 && !pendingManual;
  }
  els.exportButton.disabled = !hasBranch || !canExport;
  if (els.importJournalButton) els.importJournalButton.disabled = !hasBranch || !canExport;
  renderCareQueueButton();
}

function updateManualDialog() {
  const settlement = state.settlements[state.manualTarget];
  const actual = parseManual(els.manualActual.value);
  if (!settlement || actual === undefined) {
    els.manualAdmin.textContent = '-';
    els.manualSave.disabled = true;
    return;
  }
  const admin = actual - settlement.net;
  if (admin < 0) {
    els.manualAdmin.textContent = 'Nominal aktual lebih kecil dari nominal masuk';
    els.manualSave.disabled = true;
    return;
  }

  // Persentase fee dihitung dari nominal aktual (gross), sama seperti di
  // Audit Mutasi BSI, supaya labelnya konsisten di dua halaman.
  const percent = actual > 0
    ? ` (${parseFloat(((admin / actual) * 100).toFixed(2)).toString().replace('.', ',')}% dari aktual)`
    : '';
  els.manualAdmin.textContent = `${formatRupiah(admin)}${percent}`;
  els.manualSave.disabled = false;
}

function openManualDialog(kind) {
  const settlement = state.settlements[kind];
  if (!settlement) return;

  state.manualTarget = kind;
  els.manualDialogTitle.textContent = `Koreksi aktual ${labels[kind]}`;
  els.manualRaw.textContent = formatRupiah(settlement.net);
  els.manualActual.value = state.manualGross[kind] || '';
  els.manualDialog.hidden = false;
  updateManualDialog();
  els.manualActual.focus();
}

function closeManualDialog() {
  if (!els.manualDialog) return;
  els.manualDialog.hidden = true;
  state.manualTarget = '';
  els.manualActual.value = '';
  els.manualAdmin.textContent = '-';
}

function resetDocumentState() {
  setErrors([]);
  state.documents = [];
  state.activeDocumentIndex = -1;
  els.showAllTransactions.checked = false;
  els.showSavedTransactions.checked = false;
  els.showUnsavedTransactions.checked = false;
}

function clearMutasi() {
  resetDocumentState();
  // Tombol hapus mengosongkan seluruh halaman: mutasi dan jurnal manual.
  state.manualJournals = [];
  state.manualTarget = '';
  state.branch = '';
  state.accounts = null;
  state.branchActiveIndex = 0;
  state.inlineAccountActive = {};
  els.branchSelect.value = '';
  hideBranchDropdown();
  hideAllInlineAccountDropdowns();
  hideJournalAccountDropdown();
  hideExportDropdown();
  els.docxInput.value = '';
  els.rawInput.value = '';
  els.fileLabel.textContent = 'Unggah';
  closeManualDialog();
  render();
}

function saveManualGross() {
  const kind = state.manualTarget;
  if (!kind) return;
  const value = els.manualActual.value;
  const actual = parseManual(value);
  const settlement = state.settlements[kind];
  if (!settlement || actual === undefined || actual < settlement.net) {
    updateManualDialog();
    return;
  }

  state.manualGross[kind] = value;
  state.ignoredSettlements = state.ignoredSettlements.filter(item => item !== kind);
  closeManualDialog();
  recompute();
}

function ignoreManualSettlement() {
  const kind = state.manualTarget;
  if (!kind) return;
  if (!state.ignoredSettlements.includes(kind)) state.ignoredSettlements = [...state.ignoredSettlements, kind];
  state.manualGross[kind] = '';
  closeManualDialog();
  recompute();
}

function unignoreSettlement(kind) {
  state.ignoredSettlements = state.ignoredSettlements.filter(item => item !== kind);
  recompute();
}

function moveTransactionToUnsaved(target) {
  syncVisibleInputDrafts();
  const [scope, kind, rawIndex] = String(target || '').split(':');
  const index = Number(scope === 'r' ? rawIndex : kind);
  if (!Number.isInteger(index) || index < 0) return;
  const rows = scope === 'p' ? state.classified.ignored
    : scope === 'm' ? state.manualEntries
      : scope === 'r' ? state.classified[kind]
        : null;
  const prefix = scope === 'r' ? `r-${kind}-` : `${scope}-`;
  if (!rows || index >= rows.length) return;
  const [row] = rows.splice(index, 1);
  state.unsavedRows.push(row);
  shiftIndexedDrafts(prefix, index);
  recompute();
}

function toggleManualJournal(index, restore = false) {
  const rows = restore ? state.manuallyJournaledRows : state.unsavedRows;
  if (!Number.isInteger(index) || index < 0 || index >= rows.length) return;
  const [row] = rows.splice(index, 1);
  (restore ? state.unsavedRows : state.manuallyJournaledRows).push(row);
  shiftIndexedDrafts(restore ? 'j-' : 'u-', index);
  recompute();
}

function copyTransactionAmount(button) {
  copyWithFeedback(button, button?.dataset.copyAmount || '', 'Salin nominal');
}

function copyWithFeedback(button, text, defaultTitle = 'Salin') {
  if (!button || !text) return;
  const title = button.dataset.copyTitle || defaultTitle;
  const reset = () => {
    window.clearTimeout(button.copyResetTimer);
    button.copyResetTimer = window.setTimeout(() => {
      button.classList.remove('is-copied', 'is-copy-failed');
      button.innerHTML = icons.copy();
      button.title = title;
      button.setAttribute('aria-label', title);
    }, 1100);
  };
  writeClipboard(text).then(
    () => {
      // Ganti ikon jadi centang dan isi tombol hijau supaya jelas tersalin.
      button.classList.remove('is-copy-failed');
      button.classList.add('is-copied');
      button.innerHTML = icons.copyDone();
      button.title = 'Tersalin';
      button.setAttribute('aria-label', 'Tersalin');
      reset();
    },
    () => {
      button.classList.add('is-copy-failed');
      button.title = 'Gagal menyalin';
      button.setAttribute('aria-label', 'Gagal menyalin');
      reset();
    }
  );
}

async function writeClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Izin clipboard bisa ditolak (mis. jendela tidak fokus); coba cara lama.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Clipboard tidak tersedia');
}

function clearTransactionInput(button) {
  const input = button.closest('.transaction-field')?.querySelector('input, textarea');
  if (!input || input.readOnly || input.disabled) return;
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  if (input.matches('[data-account-key]')) hideInlineAccountDropdown(input.dataset.accountKey);
  input.focus();
}

function toggleSplitDraft(key) {
  if (!key) return;
  if (state.splitDrafts[key]) {
    delete state.splitDrafts[key];
  } else {
    state.splitDrafts[key] = [{}, {}];
    syncSplitBaseDraft(key);
  }
  render();
}

function addSplitDraftRow(key) {
  if (!key) return;
  state.splitDrafts[key] ||= [{}];
  syncSplitDraft(key);
  state.splitDrafts[key].push({});
  render();
}

function removeSplitDraftRow(key, index) {
  syncSplitDraft(key);
  const rows = state.splitDrafts[key];
  if (!rows || rows.length <= 1) return;
  rows.splice(index + 1, 1);
  render();
}

function syncSplitBaseDraft(key) {
  if (!state.splitDrafts[key]) return;
  state.splitDrafts[key][0] ||= {};
  const accountInput = els.transactionList.querySelector(`[data-account-key="${key}"]`);
  const amountInput = els.transactionList.querySelector(`[data-split-base-amount-key="${key}"]`);
  if (accountInput) state.splitDrafts[key][0].account = accountInput.value;
  if (amountInput) state.splitDrafts[key][0].amount = amountInput.value;
}

function syncInputDraft(key) {
  if (!key) return;
  const accountInput = els.transactionList.querySelector(`[data-account-key="${key}"]`);
  const memoInput = els.transactionList.querySelector(`[data-memo-key="${key}"]`);
  if (!accountInput && !memoInput) return;
  const drafts = ensureCurrentDocument().inputDrafts ||= {};
  drafts[key] = {
    account: accountInput?.value || '',
    memo: memoInput?.value || ''
  };
}

function syncVisibleInputDrafts() {
  els.transactionList.querySelectorAll('[data-account-key], [data-memo-key]')
    .forEach(input => syncInputDraft(input.dataset.accountKey || input.dataset.memoKey));
}

function shiftIndexedDrafts(prefix, removedIndex) {
  for (const store of [ensureCurrentDocument().inputDrafts ||= {}, state.splitDrafts]) {
    for (const [key, value] of Object.entries(store)) {
      if (!key.startsWith(prefix)) continue;
      const index = Number(key.slice(prefix.length));
      if (!Number.isInteger(index)) continue;
      if (index === removedIndex) {
        delete store[key];
      } else if (index > removedIndex) {
        delete store[key];
        store[`${prefix}${index - 1}`] = value;
      }
    }
  }
}

function syncSplitBaseAmount(input) {
  const key = input.dataset.splitBaseAmountKey;
  state.splitDrafts[key] ||= [{}];
  state.splitDrafts[key][0] ||= {};
  state.splitDrafts[key][0].amount = input.value;
}

function syncSplitDraft(key) {
  syncSplitBaseDraft(key);
  syncSplitDraftFromEditor(els.transactionList.querySelector(`[data-split-editor="${key}"]`));
}

function syncSplitDraftFromEditor(editor) {
  if (!editor) return;
  const key = editor.dataset.splitEditor;
  syncSplitBaseDraft(key);
  const base = state.splitDrafts[key]?.[0] || {};
  state.splitDrafts[key] = [base, ...Array.from(editor.querySelectorAll('.transaction-split-row')).map((element) => ({
    account: element.querySelector('[data-account-key]')?.value || '',
    amount: element.querySelector('[data-split-amount-key]')?.value || ''
  }))];
}

function refreshSplitSummary(editor) {
  if (!editor) return;
  const totalTarget = Number(editor.dataset.splitTotal || 0);
  const rows = state.splitDrafts[editor.dataset.splitEditor] || [];
  const total = rows.reduce((sum, split) => sum + (parseManual(split.amount) || 0), 0);
  const summary = editor.querySelector('.transaction-split-summary');
  if (!summary) return;
  const isBalanced = amountsEqual(total, totalTarget);
  summary.classList.toggle('transaction-split-balance--ok', isBalanced);
  summary.classList.toggle('transaction-split-balance--warn', !isBalanced);
  summary.textContent = `${formatCopyAmount(total)} / ${formatCopyAmount(totalTarget)}`;
}

function formatSplitAmountInput(input, { commit = false } = {}) {
  const rawValue = String(input.value ?? '');
  if (!rawValue.trim()) {
    input.value = '';
    return;
  }

  const amount = parseManual(rawValue);
  if (amount === undefined) {
    input.value = rawValue.replace(/[^\d,.-]/g, '');
    return;
  }

  input.value = commit ? formatCopyAmount(amount) : rawValue;
}

function readSplitRows(row, key) {
  const editor = els.transactionList.querySelector(`[data-split-editor="${key}"]`);
  if (!editor) return null;
  const baseInput = els.transactionList.querySelector(`[data-split-base-amount-key="${key}"]`);
  const baseAccount = selectedAccountFromValue(els.transactionList.querySelector(`[data-account-key="${key}"]`)?.value);
  const baseMemo = String(els.transactionList.querySelector(`[data-memo-key="${key}"]`)?.value || '').trim();
  const baseAmount = parseManual(baseInput?.value);
  const splitRows = [
    baseAccount && baseMemo && baseAmount ? { accountCode: baseAccount.code, memo: baseMemo, amount: baseAmount } : null,
    ...Array.from(editor.querySelectorAll('.transaction-split-row')).map((element) => {
      const accountInput = element.querySelector('[data-account-key]');
      const amountInput = element.querySelector('[data-split-amount-key]');
      const account = selectedAccountFromValue(accountInput?.value);
      const amount = parseManual(amountInput?.value);
      return account && amount ? { accountCode: account.code, memo: '', amount } : null;
    })
  ].filter(Boolean);
  if (!splitRows.length) return false;
  const total = splitRows.reduce((sum, split) => sum + split.amount, 0);
  if (!amountsEqual(total, row.amount)) return false;
  return splitRows;
}

function manualEntryFromInputs(row, key) {
  const splits = readSplitRows(row, key);
  if (splits === false) return null;
  const entry = {
    type: row.type,
    amount: row.amount,
    description: row.description,
    dateTime: row.dateTime
  };
  if (splits) {
    const memo = String(els.transactionList.querySelector(`[data-memo-key="${key}"]`)?.value || '').trim();
    if (!memo) return null;
    return { ...entry, memo, splits };
  }
  const accountInput = els.transactionList.querySelector(`[data-account-key="${key}"]`);
  const memoInput = els.transactionList.querySelector(`[data-memo-key="${key}"]`);
  const account = selectedAccountFromValue(accountInput?.value);
  const memo = String(memoInput?.value || '').trim();
  if (!account || !memo) return null;
  return { ...entry, accountCode: account.code, memo };
}

function focusNextTransactionCoa(currentKey, preferredKeys = []) {
  window.setTimeout(() => {
    const inputs = Array.from(els.transactionList.querySelectorAll('[data-account-key]'))
      .filter(input => !input.disabled && !input.readOnly);
    if (!inputs.length) return;

    const preferredTarget = preferredKeys
      .map(key => inputs.find(input => input.dataset.accountKey === key))
      .find(Boolean);
    if (preferredTarget) {
      preferredTarget.focus();
      preferredTarget.select?.();
      return;
    }

    const currentIndex = inputs.findIndex(input => input.dataset.accountKey === currentKey);
    const target = currentIndex !== -1
      ? inputs[currentIndex + 1] || inputs[0]
      : inputs[0];

    target?.focus();
    target?.select?.();
  }, 0);
}

function focusNextEditableInput(currentInput) {
  const selector = currentInput.matches('[data-account-key]')
    ? '[data-account-key]'
    : currentInput.matches('[data-memo-key]')
      ? '[data-memo-key]'
      : '[data-split-base-amount-key], [data-split-amount-key]';
  const inputs = Array.from(els.transactionList.querySelectorAll(selector))
    .filter(input => !input.disabled && !input.readOnly);
  const index = inputs.indexOf(currentInput);
  const target = inputs[index + 1];
  target?.focus();
  target?.select?.();
}

// Selector untuk action buttons (– dan save) dan split buttons (remove, add)
const ACTION_BUTTON_SELECTOR = [
  '[data-split-toggle]',
  '[data-save-index]',
  '[data-save-manual-index]',
  '[data-save-unsaved-index]',
  '[data-save-role-kind]',
  '[data-remove-split-key]',
  '[data-add-split-key]'
].join(',');

function navigationCellSelector() {
  return [
    '[data-account-key]',
    '[data-memo-key]',
    '[data-split-base-amount-key]',
    '[data-split-amount-key]',
    '[data-copy-amount]',
    '[data-manual-journal-index]',
    '[data-unsaved-target]',
    '[data-split-toggle]',
    '[data-save-index]',
    '[data-save-manual-index]',
    '[data-save-unsaved-index]',
    '[data-save-role-kind]',
    '[data-remove-split-key]',
    '[data-add-split-key]'
  ].join(',');
}

function navigationCells(selector = navigationCellSelector()) {
  return Array.from(els.transactionList.querySelectorAll(selector))
    .filter(element => !element.disabled && !element.readOnly && element.offsetParent !== null);
}

function navigationColumnSelector(input) {
  if (input.matches('[data-account-key]')) return '[data-account-key]';
  if (input.matches('[data-memo-key]')) return '[data-memo-key]';
  if (input.matches('[data-copy-amount]')) return '[data-copy-amount]';
  if (input.matches('[data-manual-journal-index], [data-unsaved-target]')) return '[data-manual-journal-index], [data-unsaved-target]';
  if (input.matches('[data-split-toggle]')) return '[data-split-toggle]';
  if (input.matches('[data-save-index], [data-save-manual-index], [data-save-unsaved-index], [data-save-role-kind]')) {
    return '[data-save-index], [data-save-manual-index], [data-save-unsaved-index], [data-save-role-kind]';
  }
  if (input.matches('[data-remove-split-key]')) return '[data-remove-split-key]';
  if (input.matches('[data-add-split-key]')) return '[data-add-split-key]';
  return '[data-split-base-amount-key], [data-split-amount-key]';
}

// Navigasi panah kanan/kiri di antara action buttons dalam satu baris/group
function handleActionButtonNavigation(event, button) {
  if (!button.matches(ACTION_BUTTON_SELECTOR)) return false;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return false;

  // Kumpulkan semua action buttons yang visible
  const allButtons = Array.from(els.transactionList.querySelectorAll(ACTION_BUTTON_SELECTOR))
    .filter(el => !el.disabled && el.offsetParent !== null);

  const idx = allButtons.indexOf(button);
  if (idx === -1) return false;

  let target = null;
  if (event.key === 'ArrowRight') target = allButtons[idx + 1] || null;
  else if (event.key === 'ArrowLeft') target = allButtons[idx - 1] || null;
  else if (event.key === 'ArrowDown') target = allButtons[idx + 1] || null;
  else if (event.key === 'ArrowUp') target = allButtons[idx - 1] || null;

  if (!target) return false;
  event.preventDefault();
  target.focus();
  return true;
}

function focusEditableCell(target) {
  target?.focus();
  target?.select?.();
}

function handleCellNavigation(event, currentInput) {
  if (!currentInput || event.ctrlKey || event.metaKey || event.altKey) return false;
  const dropdownOpen = currentInput.matches('[data-account-key]') && !inlineAccountDropdown.classList.contains('hidden-state');
  if (dropdownOpen && ['ArrowUp', 'ArrowDown', 'Enter'].includes(event.key)) return false;

  if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
    const inputs = navigationCells(navigationColumnSelector(currentInput));
    const target = inputs[inputs.indexOf(currentInput) + (event.key === 'ArrowDown' ? 1 : -1)];
    if (!target) return false;
    event.preventDefault();
    focusEditableCell(target);
    return true;
  }

  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return false;
  const isTextField = currentInput.matches('input, textarea');
  const atStart = !isTextField || (currentInput.selectionStart === 0 && currentInput.selectionEnd === 0);
  const atEnd = !isTextField || (currentInput.selectionStart === currentInput.value.length && currentInput.selectionEnd === currentInput.value.length);
  if ((event.key === 'ArrowLeft' && !atStart) || (event.key === 'ArrowRight' && !atEnd)) return false;

  const inputs = navigationCells();
  const target = inputs[inputs.indexOf(currentInput) + (event.key === 'ArrowRight' ? 1 : -1)];
  if (!target) return false;
  event.preventDefault();
  focusEditableCell(target);
  return true;
}

function saveMovedEntry(rows, index, prefix) {
  const row = rows?.[index];
  const key = `${prefix}${index}`;
  const entry = row ? manualEntryFromInputs(row, key) : null;
  if (!entry) return;
  rows.splice(index, 1);
  shiftIndexedDrafts(prefix, index);
  state.manualEntries.push(entry);
  recompute();
  focusNextTransactionCoa(key, [`${prefix}${Math.max(0, index - 1)}`, `${prefix}${index}`]);
}

function saveInlineTransaction(index) {
  saveMovedEntry(state.classified.ignored, index, 'p-');
}

function saveManualEntry(index) {
  const entry = state.manualEntries[index];
  const key = `m-${index}`;
  const nextEntry = entry ? manualEntryFromInputs(entry, key) : null;
  if (!nextEntry) return;

  state.manualEntries[index] = {
    ...entry,
    ...nextEntry
  };
  shiftIndexedDrafts('m-', index);
  recompute();
  focusNextTransactionCoa(key, [`m-${index + 1}`]);
}

function saveUnsavedEntry(index) {
  saveMovedEntry(state.unsavedRows, index, 'u-');
}

function saveRoleEntry(kind, index) {
  saveMovedEntry(state.classified[kind], index, `r-${kind}-`);
}

function appendClassified(target, source) {
  for (const key of Object.keys(target)) {
    target[key].push(...(source[key] || []));
  }
}

function datePart(value) {
  return /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ''))?.[1] || null;
}

function appendRowsForDate(date, rows, fileName) {
  const classified = classifyTransactions(rows);
  let documentState = state.documents.find(item => item.date === date);
  if (documentState) {
    if (!documentState.fileNames.includes(fileName)) {
      documentState.fileNames.push(fileName);
      documentState.fileName = documentState.fileNames.join(', ');
    }
    documentState.rawRows.push(...rows);
    appendClassified(documentState.classified, classified);
    return;
  }
  documentState = createDocumentState({ fileName, date, classified, rawRows: [...rows] });
  state.documents.push(documentState);
}

function appendRowsByDate(rows, fileName) {
  const rowsByDate = new Map();
  for (const row of rows) {
    const date = datePart(row.dateTime);
    if (!date) continue;
    if (!rowsByDate.has(date)) rowsByDate.set(date, []);
    rowsByDate.get(date).push(row);
  }
  if (!rowsByDate.size) throw new Error('Mutasi tidak memuat tanggal transaksi yang valid.');
  for (const [date, rowsForDate] of rowsByDate) appendRowsForDate(date, rowsForDate, fileName);
}

const statementBlockRegex = /(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})[\s\n]+(\S+)[\s\n]+([\s\S]+?)(IDR)[\s\n]+([\d,.]+)[\s\n]+(DB|CR)[\s\n]+([\d,.]+)/g;

function isCsvFile(file) {
  return /\.csv$/i.test(file.name) || file.type === 'text/csv';
}

function isDocxFile(file) {
  return /\.docx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
}

function statementRowsToText(rows) {
  return rows.map((row) => [
    row.dateTime,
    row.ftNumber || '',
    row.description || '',
    row.currency || 'IDR',
    row.amountText || formatStatementAmount(row.amount),
    row.type || '',
    row.balanceText || formatStatementAmount(row.balance)
  ].join('\n')).join('\n');
}

async function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  resetDocumentState();
  els.rawInput.value = '';
  els.fileLabel.textContent = files.length === 1 ? '1 file' : `${files.length} file`;
  render();

  const errors = [];
  const rawTextParts = [];
  try {
    for (const file of files) {
      try {
        if (isCsvFile(file)) {
          const { rows } = parseCsvStatement(await file.text());
          appendRowsByDate(rows, file.name);
          rawTextParts.push(statementRowsToText(rows));
        } else if (isDocxFile(file)) {
          const { rows } = await parseBsiDocx(await file.arrayBuffer());
          // Sama seperti Pandora: DOCX yang memuat beberapa hari hanya
          // diambil hari pertama, sisanya diabaikan.
          const first = selectFirstDate(rows);
          appendRowsForDate(first.date, first.rows, file.name);
          rawTextParts.push(statementRowsToText(first.rows));
        } else {
          throw new Error('Format tidak dikenal. Pakai DOCX atau CSV.');
        }
      } catch (error) {
        errors.push(`${file.name}: ${error.message || 'Statement tidak bisa dibaca.'}`);
      }
    }
    state.documents.sort((a, b) => a.date.localeCompare(b.date));
    state.activeDocumentIndex = state.documents.length ? 0 : -1;
    els.rawInput.value = rawTextParts.filter(Boolean).join('\n');
    els.showAllTransactions.checked = state.showAllTransactions;
    els.showSavedTransactions.checked = state.showSavedTransactions;
    els.showUnsavedTransactions.checked = state.showUnsavedTransactions;
    recompute();
  } catch (error) {
    errors.push(error.message || 'Statement tidak bisa dibaca.');
  }
  if (errors.length) {
    setErrors([...state.errors, ...errors]);
    render();
  }
}

function handleRawInput() {
  const rawText = els.rawInput.value.trim();
  resetDocumentState();
  els.docxInput.value = '';
  els.fileLabel.textContent = 'Unggah';

  if (!rawText) {
    recompute();
    return;
  }

  try {
    let rows = parsePastedStatement(rawText);
    if (!rows.length) {
      // Tempelan bisa juga berupa isi CSV; coba itu sebelum menyerah.
      try {
        rows = parseCsvStatement(rawText).rows;
      } catch {
        rows = [];
      }
    }
    if (!rows.length) throw new Error('Tidak ada baris mutasi yang terbaca dari teks tempel.');
    appendRowsByDate(rows, 'Teks tempel');
    state.documents.sort((a, b) => a.date.localeCompare(b.date));
    state.activeDocumentIndex = state.documents.length ? 0 : -1;
    recompute();
  } catch (error) {
    setErrors([error.message || 'Teks tempel tidak bisa dibaca.']);
    render();
  }
}

// ---------- editor layar penuh ----------

let fsEditor = null;

function rawBlockText(date) {
  const block = splitPastedBlocks(els.rawInput.value).find((item) => item.date === date);
  return block ? block.text.trim() : '';
}

function updateFullscreenGutter() {
  const area = els.fsArea;
  if (!area) return;

  const cs = getComputedStyle(area);
  let lineHeight = Number.parseFloat(cs.lineHeight);
  if (!Number.isFinite(lineHeight)) lineHeight = Number.parseFloat(cs.fontSize) * 1.6;

  // wrap="off": satu baris logis = satu baris visual, jadi nomor bisa lurus.
  const count = area.value.split('\n').length;
  els.fsGutterInner.innerHTML = Array.from({ length: count }, (_, index) =>
    `<div class="fs-edit-gutter-num" style="height:${lineHeight}px;line-height:${lineHeight}px">${index + 1}</div>`
  ).join('');
  els.fsGutterInner.style.paddingTop = cs.paddingTop;
  els.fsGutterInner.style.paddingBottom = cs.paddingBottom;
  els.fsGutter.style.width = `${String(count).length * 9 + 20}px`;
  syncFullscreenScroll();
}

function syncFullscreenScroll() {
  if (!els.fsArea || !els.fsGutterInner) return;
  els.fsGutterInner.style.transform = `translateY(${-els.fsArea.scrollTop}px)`;
}

function setFullscreenMode(showAll) {
  if (!fsEditor) return;
  fsEditor.showAll = showAll;
  const day = fsEditor.date ? displayDayTab(fsEditor.date) : '';

  if (showAll || !fsEditor.date) {
    els.fsArea.value = compactStatementText(els.rawInput.value);
    els.fsTitle.textContent = fsEditor.date ? 'Edit teks - Semua' : 'Edit teks';
  } else {
    els.fsArea.value = compactStatementText(rawBlockText(fsEditor.date));
    els.fsTitle.textContent = `Edit teks - ${day}`;
  }

  if (fsEditor.date) {
    els.fsToggle.textContent = showAll ? `Tampilkan ${day}` : 'Tampilkan semua';
  }
  els.fsArea.focus();
  els.fsArea.setSelectionRange(els.fsArea.value.length, els.fsArea.value.length);
  updateFullscreenGutter();
}

function openRawFullscreen() {
  const documentState = currentDocument();
  const blocks = splitPastedBlocks(els.rawInput.value);
  const scoped = Boolean(
    documentState
    && state.documents.length > 1
    && blocks.some((block) => block.date === documentState.date)
  );

  fsEditor = { date: scoped ? documentState.date : null, showAll: !scoped };
  els.fsToggle.hidden = !scoped;
  els.fsSave.textContent = 'Simpan';
  els.fsSave.classList.remove('saved');
  els.fsArea.placeholder = els.rawInput.placeholder;
  els.fullscreenDialog.showModal();
  document.body.style.overflow = 'hidden';
  setFullscreenMode(!scoped);
}

function closeRawFullscreen() {
  if (els.fullscreenDialog?.open) els.fullscreenDialog.close();
  // Event "close" datang satu task kemudian; kunci gulir dilepas di sini juga
  // supaya halaman tidak tertinggal terkunci kalau event itu tertunda.
  document.body.style.overflow = '';
}

function saveRawFullscreen() {
  if (!fsEditor) return;

  if (fsEditor.date && !fsEditor.showAll) {
    const others = splitPastedBlocks(els.rawInput.value)
      .filter((block) => block.date !== fsEditor.date)
      .map((block) => block.text.trim());
    const blocks = splitPastedBlocks([...others, els.fsArea.value].join('\n'))
      .sort((a, b) => a.date.localeCompare(b.date));
    els.rawInput.value = blocks.map((block) => block.text.trim()).join('\n');
  } else {
    els.rawInput.value = els.fsArea.value;
  }

  els.fsSave.classList.add('saved');
  els.fsSave.textContent = 'Tersimpan ✓';
  handleRawInput();
  window.setTimeout(() => {
    els.fsSave?.classList.remove('saved');
    if (els.fsSave) els.fsSave.textContent = 'Simpan';
    closeRawFullscreen();
  }, 650);
}


function prepareJournalRowsForExport(documentState, mode = state.journalMode) {
  const roleMemo = [
    [/^(?:SETTLEMENT|SETORAN) EDC\b/i, 'SETORAN EDC'],
    [/^(?:SETTLEMENT|SETORAN) QRIS\b/i, 'SETORAN QRIS'],
    [/^CASH FLOW BELANJA\b/i, 'CASH FLOW BELANJA'],
    [/^SETORAN TUNAI\b/i, 'SETORAN TUNAI'],
    [/^BIAYA ADMIN\b/i, 'BIAYA ADMIN']
  ];

  if (mode === 'single') {
    let currentMemo = '';
    const accountRows = [];
    for (const row of documentState.journalRows) {
      if (row[0] === 'HEADER') {
        const headerMemo = String(row[4] || '').trim();
        currentMemo = roleMemo.find(([pattern]) => pattern.test(headerMemo))?.[1] || headerMemo;
        continue;
      }
      if (row[0] !== 'ACCOUNT') continue;
      const accountRow = [...row];
      while (accountRow.length < 11) accountRow.push('');
      accountRow[10] = accountRow[10] || currentMemo;
      accountRows.push(accountRow);
    }
    if (!accountRows.length) throw new Error('Belum ada baris jurnal untuk diekspor.');
    return [
      ['HEADER', '', displayDate(documentState.date), '', `JURNAL ${displayDate(documentState.date)}`],
      ...accountRows
    ];
  }

  // Mode 2 (Default / 'multi'): Pisah Header per Kategori & Transaksi Manual
  const rows = [];
  let currentMemo = '';
  for (const row of documentState.journalRows) {
    if (row[0] === 'HEADER') {
      const headerMemo = String(row[4] || '').trim();
      currentMemo = roleMemo.find(([pattern]) => pattern.test(headerMemo))?.[1] || headerMemo;
      rows.push([...row]);
      continue;
    }
    if (row[0] !== 'ACCOUNT') continue;
    const accountRow = [...row];
    while (accountRow.length < 11) accountRow.push('');
    accountRow[10] = accountRow[10] || currentMemo;
    rows.push(accountRow);
  }
  if (!rows.length) throw new Error('Belum ada baris jurnal untuk diekspor.');
  return rows;
}

function singleJournalRows(documentState) {
  return prepareJournalRowsForExport(documentState, state.journalMode);
}

function readCareQueue() {
  try {
    const parsed = JSON.parse(localStorage.getItem(JOURNAL_CARE_QUEUE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    const unique = new Map();
    for (const item of parsed) {
      const id = String(item?.id ?? item ?? '').trim();
      if (!id) continue;
      const amount = Number(item?.amount ?? 0);
      const prev = unique.get(id);
      unique.set(id, {
        id,
        name: String(item?.name ?? prev?.name ?? ''),
        amount: Number.isFinite(amount) && amount > 0 ? amount : Number(prev?.amount ?? 0)
      });
    }
    return [...unique.values()];
  } catch {
    return [];
  }
}

function writeCareQueue(items) {
  try {
    localStorage.setItem(JOURNAL_CARE_QUEUE_KEY, JSON.stringify(items));
  } catch { /* localStorage diblokir: antrean hanya berlaku untuk halaman ini */ }
  renderCareQueueButton();
}

// Nominal jurnal yang diekspor dipakai sebagai default Bulk Care.
function journalExportTotal(rows) {
  return rows.reduce((sum, row) => {
    if (!Array.isArray(row) || row[0] !== 'ACCOUNT' || String(row[3]).toUpperCase() !== 'DEBIT') return sum;
    const amount = Number(row[4]);
    return Number.isFinite(amount) ? sum + amount : sum;
  }, 0);
}

function markCurrentBranchDone(amount = 0) {
  if (!state.branch) return;
  const branch = state.branches.find((item) => item.id === state.branch);
  const queue = readCareQueue().filter((item) => item.id !== state.branch);
  queue.push({
    id: state.branch,
    name: branch?.name ?? branch?.label ?? state.branch,
    amount: Number(amount) > 0 ? Number(amount) : 0
  });
  writeCareQueue(queue);
}

function renderCareQueueButton() {
  if (!els.careQueueButton) return;
  const count = readCareQueue().length;
  els.careQueueButton.hidden = count === 0;
  els.careQueueButton.textContent = `Ke Bulk Care (${count})`;
  if (els.careQueueClear) els.careQueueClear.hidden = count === 0;
}

function sendCareQueueToBulk() {
  const queue = readCareQueue();
  if (!queue.length) return;
  const branches = queue.map((item) => ({ id: item.id, name: item.name, amount: item.amount }));
  const payload = encodeURIComponent(JSON.stringify({ v: 1, branches }));
  window.open(`#/bulk-transfer?care=${payload}`, '_blank', 'noopener');
}

function downloadWorkbook(bytes, filename) {
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function exportDocumentByDate(documentState) {
  try {
    if (!documentState?.journalRows?.length) throw new Error('Belum ada jurnal aktif untuk diekspor.');
    const rows = singleJournalRows(documentState);
    const filename = `journal-accurate-${state.branch}-${documentState.date}.xlsx`;
    downloadWorkbook(buildJournalWorkbook(rows), filename);
    markCurrentBranchDone(journalExportTotal(rows));
  } catch (error) {
    setErrors([error.message || 'Ekspor gagal.']);
  }
}

async function exportAllDocuments() {
  try {
    const readyDocuments = state.documents.filter(d => d.journalRows.length > 0 && !documentHasPendingManual(d));
    if (!readyDocuments.length) throw new Error('Belum ada tanggal yang siap diekspor.');
    const allRows = [];
    for (const doc of readyDocuments) {
      allRows.push(...singleJournalRows(doc));
    }
    const dates = readyDocuments.map(d => d.date);
    const firstDate = dates[0];
    const lastDate = dates[dates.length - 1];
    const filename = dates.length === 1
      ? `journal-accurate-${state.branch}-${firstDate}.xlsx`
      : `journal-accurate-${state.branch}-${firstDate}_${lastDate}.xlsx`;
    downloadWorkbook(buildJournalWorkbook(allRows), filename);
    markCurrentBranchDone(journalExportTotal(allRows));
  } catch (error) {
    setErrors([error.message || 'Ekspor semua gagal.']);
  }
}

/* ---------- impor jurnal umum langsung ke Accurate ---------- */

function importPayload() {
  const documents = state.documents
    .filter(doc => doc.journalRows.length > 0 && !documentHasPendingManual(doc))
    // Impor selalu pakai mode multi supaya tiap transaksi punya HEADER sendiri.
    .map(doc => ({ date: doc.date, rows: prepareJournalRowsForExport(doc, 'multi') }));
  return { branch: state.branch, documents };
}

let importLoadingTimer = 0;
let importBusy = false;

function showImportLoading(text) {
  if (!els.importLoading) return;
  els.importLoadingText.textContent = text;
  els.importLoadingTime.textContent = '0 detik';
  els.importLoading.hidden = false;
  const startedAt = Date.now();
  window.clearInterval(importLoadingTimer);
  importLoadingTimer = window.setInterval(() => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    els.importLoadingTime.textContent = `${seconds} detik${seconds >= 20 ? ' — jangan tutup halaman' : ''}`;
  }, 1000);
}

function hideImportLoading() {
  window.clearInterval(importLoadingTimer);
  importLoadingTimer = 0;
  if (els.importLoading) els.importLoading.hidden = true;
}

function setImportMessage(text, isError = false) {
  if (!els.importMessage) return;
  els.importMessage.textContent = text || '';
  els.importMessage.hidden = !text;
  els.importMessage.classList.toggle('journal-error--ok', Boolean(text) && !isError);
}

function closeImportDialog() {
  if (els.importDialog) els.importDialog.hidden = true;
  if (els.importDialog) els.importDialog.classList.remove('import-dialog--checking');
  if (els.importDialog) els.importDialog.classList.remove('import-dialog--success');
  if (els.importDialog) els.importDialog.setAttribute('aria-labelledby', 'importDialogTitle');
  if (els.importSuccess) els.importSuccess.hidden = true;
  hideImportLoading();
  setImportMessage('');
}

// Impor langsung: sekali klik tombol di toolbar, jurnal ditulis ke Accurate.
// Dialog yang muncul hanya menampilkan progres dan hasil, bukan konfirmasi.
async function runImport() {
  if (importBusy) return;
  if (!state.branch) { setErrors(['Pilih cabang dulu sebelum mengimpor.']); return; }
  const payload = importPayload();
  if (!payload.documents.length) { setErrors(['Belum ada jurnal yang siap diimpor.']); return; }

  importBusy = true;
  els.importJournalButton.disabled = true;

  els.importDialog.hidden = false;
  els.importDialog.classList.add('import-dialog--checking');
  els.importDialog.classList.remove('import-dialog--success');
  els.importDialog.setAttribute('aria-labelledby', 'importDialogTitle');
  els.importSuccess.hidden = true;
  els.importList.innerHTML = '';
  setImportMessage('');
  showImportLoading('Mengirim jurnal ke Accurate...');

  try {
    const data = await importJournal({ ...payload, confirm: true }, 'journal-confirm');
    const summary = data.summary ?? {};
    const failures = [...(data.postErrors ?? []), ...(data.skipped ?? [])]
      .map(item => `${(item.dates ?? [item.date]).join(', ')} — ${item.reason}`);
    const completed = summary.requested > 0
      && summary.created === summary.requested
      && failures.length === 0;

    if (completed) {
      els.importSuccessTitle.textContent = `Transaksi berhasil ${summary.created} dari ${summary.requested} transaksi`;
      els.importSuccess.hidden = false;
      els.importDialog.classList.add('import-dialog--success');
      els.importDialog.setAttribute('aria-labelledby', 'importSuccessTitle');
      els.importSuccessClose.focus();
    } else {
      setImportMessage(
        `Berhasil ${summary.created ?? 0} dari ${summary.requested ?? 0} transaksi.${failures.length ? `\n${failures.join('\n')}` : ''}`,
        Boolean(summary.failedBatches)
      );
    }
  } catch (error) {
    setImportMessage(error instanceof ApiError ? `${error.message} — ${error.detail ?? ''}` : String(error?.message ?? error), true);
  } finally {
    hideImportLoading();
    if (els.importDialog) {
      els.importDialog.classList.remove('import-dialog--checking');
      render();
    }
    importBusy = false;
  }
}

function hideExportDropdown() {
  exportDropdown.classList.add('hidden-state');
  exportDropdown.innerHTML = '';
}

function showExportDropdown() {
  if (!state.documents.length) return;

  const downloadSvg = `<span class="hi hi--download" style="width:14px;height:14px" aria-hidden="true"></span>`;
  const allSvg = `<span class="hi hi--file" style="width:14px;height:14px" aria-hidden="true"></span>`;

  const readyDocuments = state.documents.filter(d => d.journalRows.length > 0 && !documentHasPendingManual(d));

  const items = state.documents.map(doc => {
    const isReady = doc.journalRows.length > 0 && !documentHasPendingManual(doc);
    if (!isReady) {
      return `<button class="export-dropdown-item export-dropdown-item--disabled" type="button" disabled title="Jurnal belum siap">${downloadSvg}<span>${displayDayTab(doc.date)} (Belum siap)</span></button>`;
    }
    return `<button class="export-dropdown-item" type="button" data-export-date="${escapeHtml(doc.date)}">${downloadSvg}<span>${displayDayTab(doc.date)}</span></button>`;
  });

  const canExportAll = readyDocuments.length > 0;
  const allLabel = readyDocuments.length === state.documents.length
    ? `Unduh semua (${readyDocuments.length} tanggal)`
    : `Unduh semua (${readyDocuments.length}/${state.documents.length} tanggal siap)`;

  exportDropdown.innerHTML = [
    ...items,
    '<div class="export-dropdown-separator" aria-hidden="true"></div>',
    canExportAll
      ? `<button class="export-dropdown-item" type="button" data-export-all="true">${allSvg}<span>${allLabel}</span></button>`
      : `<button class="export-dropdown-item export-dropdown-item--disabled" type="button" disabled>${allSvg}<span>Unduh semua (0 siap)</span></button>`
  ].join('');

  const rect = els.exportButton.getBoundingClientRect();
  exportDropdown.style.top = `${rect.bottom + 6}px`;
  exportDropdown.style.left = `${rect.left}px`;
  exportDropdown.classList.remove('hidden-state');

  const ddRect = exportDropdown.getBoundingClientRect();
  if (ddRect.right > window.innerWidth - 8) {
    exportDropdown.style.left = `${Math.max(8, rect.right - ddRect.width)}px`;
  }
}

function handleExport() {
  if (state.documents.length <= 1) {
    const doc = currentDocument();
    if (doc) exportDocumentByDate(doc);
    return;
  }
  if (!exportDropdown.classList.contains('hidden-state')) {
    hideExportDropdown();
    return;
  }
  showExportDropdown();
}

function prefetchExportLibrary() {
  // Ekspor memakai penulis XLSX sendiri, tidak ada pustaka yang perlu dimuat.
}

function repositionOpenDropdowns() {
  if (!els.branchDropdown.classList.contains('hidden-state')) positionBranchDropdown();
  const key = inlineAccountDropdown.dataset.activeKey;
  const input = key ? els.transactionList.querySelector(`[data-account-key="${key}"]`) : null;
  if (input && !inlineAccountDropdown.classList.contains('hidden-state')) positionInlineAccountDropdown(input);
  if (!journalAccountDropdown.classList.contains('hidden-state')) {
    const journalInput = activeJournalAccountInput();
    if (journalInput) positionJournalAccountDropdown(journalInput);
    else hideJournalAccountDropdown();
  }
  if (!exportDropdown.classList.contains('hidden-state')) hideExportDropdown();
}

function handleTransactionViewToggle(event, activeKey, ...otherViews) {
  state[activeKey] = event.target.checked;
  if (state[activeKey]) {
    for (const [otherKey, otherInput] of otherViews) {
      state[otherKey] = false;
      otherInput.checked = false;
    }
  }
  render();
}

function handleRolePanelClick(event) {
  const trigger = event.target.closest('[data-role-action]');
  if (!trigger) return;
  const action = trigger.dataset.roleAction;
  if (action === 'combo-clear') {
    const container = trigger.closest('.jcombo');
    if (container) selectCombo(container, '');
    return;
  }
  if (action === 'save') {
    saveRoles();
    return;
  }
  if (action === 'reload') {
    // Tombol duduk di dalam <summary>; tanpa ini kliknya ikut membuka panel.
    event.preventDefault();
    event.stopPropagation();
    if (!state.branch) return;
    // Tombol ini untuk akun yang baru ditambah di Accurate, jadi harus
    // menembus cache TTL di server.
    loadBranch(state.branch, { refresh: true }).then(recompute).catch(() => { });
  }
}

// Tempel ke kotak teks langsung diproses, sama seperti tool aslinya. Disetel
// manual supaya tempelan sintetis (uji browser) juga memicu parse.
function handleRawPaste(event) {
  const text = (event.clipboardData || window.clipboardData)?.getData('text') ?? '';
  if (!text) return;
  event.preventDefault();
  const input = els.rawInput;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.setRangeText(text, start, end, 'end');
  handleRawInput();
}

function bindEvents(signal) {
  els.branchSelect.addEventListener('input', handleBranchSearch);
  els.branchSelect.addEventListener('keydown', handleBranchKeydown);
  els.branchClear.addEventListener('click', () => clearBranchSelection());
  els.branchDropdown.addEventListener('mousedown', event => {
    const button = event.target.closest('[data-branch]');
    if (!button) return;
    event.preventDefault();
    const branch = state.branches.find(choice => choice.id === button.dataset.branch);
    chooseBranchSafely(branch);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('.branch-wrapper')) hideBranchDropdown();
  }, { signal });
  window.addEventListener('resize', repositionOpenDropdowns, { signal });
  window.addEventListener('scroll', repositionOpenDropdowns, { capture: true, signal });
  els.docxInput.addEventListener('change', event => handleFiles(event.target.files));
  els.rawInput.addEventListener('input', handleRawInput);
  els.rawInput.addEventListener('paste', handleRawPaste);
  els.fullscreenEdit.addEventListener('click', openRawFullscreen);
  els.fsToggle.addEventListener('click', () => setFullscreenMode(!fsEditor?.showAll));
  els.fsSave.addEventListener('click', saveRawFullscreen);
  els.fsClose.addEventListener('click', closeRawFullscreen);
  els.fsArea.addEventListener('input', updateFullscreenGutter);
  els.fsArea.addEventListener('scroll', syncFullscreenScroll);
  els.fullscreenDialog.addEventListener('close', () => {
    document.body.style.overflow = '';
    fsEditor = null;
    els.rawInput?.focus();
  });
  els.fullscreenDialog.addEventListener('cancel', () => {
    document.body.style.overflow = '';
  });
  els.fullscreenDialog.addEventListener('click', event => {
    if (event.target === els.fullscreenDialog) closeRawFullscreen();
  });
  window.addEventListener('resize', () => {
    if (els.fullscreenDialog?.open) updateFullscreenGutter();
  }, { signal });
  els.rolePanel.addEventListener('click', handleRolePanelClick);
  els.rolePanel.addEventListener('focusin', event => {
    const input = event.target.closest('[data-combo-input]');
    if (input) openCombo(input.closest('.jcombo'), '');
  });
  els.rolePanel.addEventListener('input', event => {
    const input = event.target.closest('[data-combo-input]');
    if (!input) return;
    openCombo(input.closest('.jcombo'), input.value);
  });
  els.rolePanel.addEventListener('keydown', event => {
    const input = event.target.closest('[data-combo-input]');
    if (!input) return;
    const container = input.closest('.jcombo');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveCombo(container, event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (event.key === 'Enter') {
      const code = activeComboCode(container);
      if (!code) return;
      event.preventDefault();
      selectCombo(container, code);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      restoreCombo(container);
    }
  });
  els.rolePanel.addEventListener('focusout', event => {
    const input = event.target.closest('[data-combo-input]');
    if (!input) return;
    window.setTimeout(() => {
      if (document.activeElement === input) return;
      if (input.closest('.jcombo')?.contains(document.activeElement)) return;
      restoreCombo(input.closest('.jcombo'));
    }, 120);
  });
  els.rolePanel.addEventListener('mousedown', event => {
    const option = event.target.closest('.jcombo__option');
    if (!option) return;
    event.preventDefault();
    selectCombo(option.closest('.jcombo'), option.dataset.comboCode);
  });
  els.rolePanel.addEventListener('change', event => {
    const hidden = event.target.closest('input[type="hidden"][data-role]');
    if (!hidden) return;
    state.selectedRoles[hidden.dataset.role] = hidden.value;
  });
  els.documentTabs.addEventListener('click', event => {
    const button = event.target.closest('[data-document-index]');
    if (!button) return;
    state.activeDocumentIndex = Number(button.dataset.documentIndex);
    els.showAllTransactions.checked = state.showAllTransactions;
    els.showSavedTransactions.checked = state.showSavedTransactions;
    els.showUnsavedTransactions.checked = state.showUnsavedTransactions;
    closeManualDialog();
    render();
  });
  els.reviewLine.addEventListener('click', event => {
    if (event.target.closest('[data-refresh-accurate]')) {
      loadAccurateBalance();
      return;
    }
    const reset = event.target.closest('[data-unignore-kind]');
    if (reset) {
      unignoreSettlement(reset.dataset.unignoreKind);
      return;
    }
    const button = event.target.closest('[data-kind]');
    if (button) openManualDialog(button.dataset.kind);
  });
  els.transactionList.addEventListener('click', event => {
    const clearInput = event.target.closest('[data-clear-input]');
    if (clearInput) {
      clearTransactionInput(clearInput);
      return;
    }
    const copy = event.target.closest('[data-copy-amount]');
    if (copy) {
      copyTransactionAmount(copy);
      return;
    }
    const manualJournal = event.target.closest('[data-manual-journal-index]');
    if (manualJournal) {
      toggleManualJournal(Number(manualJournal.dataset.manualJournalIndex), manualJournal.dataset.manualJournalRestore === 'true');
      return;
    }
    const unsaved = event.target.closest('[data-unsaved-target]');
    if (unsaved) {
      moveTransactionToUnsaved(unsaved.dataset.unsavedTarget);
      return;
    }
    const split = event.target.closest('[data-split-toggle]');
    if (split) {
      toggleSplitDraft(split.dataset.splitToggle);
      return;
    }
    const addSplit = event.target.closest('[data-add-split-key]');
    if (addSplit) {
      addSplitDraftRow(addSplit.dataset.addSplitKey);
      return;
    }
    const removeSplit = event.target.closest('[data-remove-split-key]');
    if (removeSplit) {
      removeSplitDraftRow(removeSplit.dataset.removeSplitKey, Number(removeSplit.dataset.removeSplitIndex));
      return;
    }
    const save = event.target.closest('[data-save-index]');
    if (save) saveInlineTransaction(Number(save.dataset.saveIndex));
    const saveManual = event.target.closest('[data-save-manual-index]');
    if (saveManual) saveManualEntry(Number(saveManual.dataset.saveManualIndex));
    const saveUnsaved = event.target.closest('[data-save-unsaved-index]');
    if (saveUnsaved) saveUnsavedEntry(Number(saveUnsaved.dataset.saveUnsavedIndex));
    const saveRole = event.target.closest('[data-save-role-kind]');
    if (saveRole) saveRoleEntry(saveRole.dataset.saveRoleKind, Number(saveRole.dataset.saveRoleIndex));
  });
  els.transactionList.addEventListener('input', event => {
    const input = event.target.closest('[data-account-key]');
    const memoInput = event.target.closest('[data-memo-key]');
    const baseAmountInput = event.target.closest('[data-split-base-amount-key]');
    if (baseAmountInput) {
      formatSplitAmountInput(baseAmountInput);
      syncSplitBaseAmount(baseAmountInput);
      refreshSplitSummary(els.transactionList.querySelector(`[data-split-editor="${baseAmountInput.dataset.splitBaseAmountKey}"]`));
    }
    const splitEditor = event.target.closest('[data-split-editor]');
    if (splitEditor) {
      const amountInput = event.target.closest('[data-split-amount-key]');
      if (amountInput) formatSplitAmountInput(amountInput);
      syncSplitDraftFromEditor(splitEditor);
      refreshSplitSummary(splitEditor);
    }
    if (input || memoInput) syncInputDraft(input?.dataset.accountKey || memoInput?.dataset.memoKey);
    if (!input) return;
    state.inlineAccountActive[input.dataset.accountKey] = 0;
    renderInlineAccountDropdown(input.dataset.accountKey);
  });
  els.transactionList.addEventListener('focusout', event => {
    const amountInput = event.target.closest('[data-split-base-amount-key], [data-split-amount-key]');
    if (!amountInput) return;

    const previousValue = amountInput.value;
    formatSplitAmountInput(amountInput, { commit: true });
    if (amountInput.value === previousValue) return;

    if (amountInput.matches('[data-split-base-amount-key]')) {
      syncSplitBaseAmount(amountInput);
      refreshSplitSummary(els.transactionList.querySelector(`[data-split-editor="${amountInput.dataset.splitBaseAmountKey}"]`));
    } else {
      const splitEditor = amountInput.closest('[data-split-editor]');
      if (splitEditor) {
        syncSplitDraftFromEditor(splitEditor);
        refreshSplitSummary(splitEditor);
      }
    }
  });
  els.transactionList.addEventListener('paste', event => {
    const amountInput = event.target.closest('[data-split-base-amount-key], [data-split-amount-key]');
    const coaInput = event.target.closest('.transaction-row--split [data-account-key], .transaction-split-coa [data-account-key]');
    const targetInput = amountInput || coaInput;
    if (!targetInput) return;

    const clipboardText = (event.clipboardData || window.clipboardData)?.getData('text') || '';
    const lines = clipboardText.split(/\r?\n/).map(s => s.trim()).filter(Boolean);

    if (lines.length <= 1 && !lines[0]?.includes('\t')) return;

    event.preventDefault();

    let rowKey = '';
    let startIndex = 0;
    const isAmountTarget = Boolean(amountInput);

    if (targetInput.dataset.splitBaseAmountKey) {
      rowKey = targetInput.dataset.splitBaseAmountKey;
      startIndex = 0;
    } else if (targetInput.dataset.splitAmountKey) {
      const splitEditor = targetInput.closest('[data-split-editor]');
      const splitRow = targetInput.closest('.transaction-split-row');
      if (!splitEditor || !splitRow) return;
      rowKey = splitEditor.dataset.splitEditor;
      const splitRowIndex = Number(splitRow.dataset.splitRowIndex);
      if (!Number.isInteger(splitRowIndex)) return;
      startIndex = splitRowIndex + 1;
    } else if (targetInput.dataset.accountKey) {
      const key = targetInput.dataset.accountKey;
      if (key.includes('-s-')) {
        const parts = key.split('-s-');
        rowKey = parts[0];
        const splitIndex = Number(parts[1]);
        if (!Number.isInteger(splitIndex)) return;
        startIndex = splitIndex;
      } else {
        rowKey = key;
        startIndex = 0;
      }
    }

    if (!rowKey) return;

    state.splitDrafts[rowKey] ||= [{}, {}];

    const requiredLength = startIndex + lines.length;
    while (state.splitDrafts[rowKey].length < requiredLength) {
      state.splitDrafts[rowKey].push({});
    }

    lines.forEach((lineText, i) => {
      const idx = startIndex + i;
      state.splitDrafts[rowKey][idx] ||= {};

      if (lineText.includes('\t')) {
        const parts = lineText.split('\t').map(p => p.trim());
        const part0Num = parseManual(parts[0]);
        const part1Num = parseManual(parts[1]);

        if (part0Num !== undefined && part1Num === undefined) {
          state.splitDrafts[rowKey][idx].amount = formatCopyAmount(part0Num);
          if (parts[1]) state.splitDrafts[rowKey][idx].account = parts[1];
        } else if (part0Num === undefined && part1Num !== undefined) {
          if (parts[0]) state.splitDrafts[rowKey][idx].account = parts[0];
          state.splitDrafts[rowKey][idx].amount = formatCopyAmount(part1Num);
        } else {
          if (parts[0]) state.splitDrafts[rowKey][idx].account = parts[0];
          if (parts[1]) {
            const num = parseManual(parts[1]);
            state.splitDrafts[rowKey][idx].amount = num !== undefined ? formatCopyAmount(num) : parts[1];
          }
        }
      } else {
        if (isAmountTarget) {
          const num = parseManual(lineText);
          state.splitDrafts[rowKey][idx].amount = num !== undefined ? formatCopyAmount(num) : lineText;
        } else {
          state.splitDrafts[rowKey][idx].account = lineText;
        }
      }
    });

    render();

    setTimeout(() => {
      const editor = els.transactionList.querySelector(`[data-split-editor="${rowKey}"]`);
      if (editor) {
        const selector = isAmountTarget ? '[data-split-base-amount-key], [data-split-amount-key]' : '[data-account-key]';
        const allInputs = Array.from(els.transactionList.querySelectorAll(`[data-split-editor="${rowKey}"] ${selector}, [data-account-key="${rowKey}"], [data-split-base-amount-key="${rowKey}"]`));
        const focusTarget = allInputs[Math.min(startIndex + lines.length - 1, allInputs.length - 1)];
        focusTarget?.focus();
      }
    }, 0);
  });
  els.transactionList.addEventListener('keydown', event => {
    const locked = event.target.closest('[data-branch-required]');
    if (locked && isEditingKey(event)) {
      event.preventDefault();
      nudgeBranchSelect();
      return;
    }
    const editable = event.target.closest('[data-account-key], [data-memo-key], [data-split-base-amount-key], [data-split-amount-key]');
    const navigationCell = event.target.closest(navigationCellSelector());
    const input = event.target.closest('[data-account-key]');

    // Tab di split COA → fokus ke memo (bukan amount)
    if (event.key === 'Tab' && !event.shiftKey && input) {
      const key = input.dataset.accountKey;
      const isSplitCoa = /^.+-s-\d+$/.test(key);
      if (isSplitCoa) {
        // Ambil parentKey dari split key (misal m-0 dari m-0-s-1)
        const parentKey = key.replace(/-s-\d+$/, '');
        const memo = els.transactionList.querySelector(`[data-memo-key="${parentKey}"]`);
        if (memo) {
          event.preventDefault();
          memo.focus();
          return;
        }
      }
    }

    if (editable && event.key === 'Enter' && (!input || inlineAccountDropdown.classList.contains('hidden-state'))) {
      event.preventDefault();
      focusNextEditableInput(editable);
      return;
    }

    // Navigasi panah kanan/kiri/atas/bawah di action buttons
    const actionButton = event.target.closest(ACTION_BUTTON_SELECTOR);
    if (actionButton && handleActionButtonNavigation(event, actionButton)) return;

    if (handleCellNavigation(event, navigationCell)) return;
    if (!input) return;
    handleInlineAccountKeydown(event, input);
  });
  els.transactionList.addEventListener('focusin', event => {
    const input = event.target.closest('[data-account-key]');
    if (!input || !input.value.trim()) return;
    state.inlineAccountActive[input.dataset.accountKey] ??= 0;
    renderInlineAccountDropdown(input.dataset.accountKey);
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-account-key]') && !event.target.closest('.inline-account-dropdown')) hideAllInlineAccountDropdowns();
    if (!event.target.closest('.journal-line__account') && !event.target.closest('[data-account-dropdown="journal-global"]')) hideJournalAccountDropdown();
  }, { signal });
  els.showAllTransactions.addEventListener('change', event => {
    handleTransactionViewToggle(event, 'showAllTransactions',
      ['showSavedTransactions', els.showSavedTransactions],
      ['showUnsavedTransactions', els.showUnsavedTransactions]);
  });
  els.showSavedTransactions.addEventListener('change', event => {
    handleTransactionViewToggle(event, 'showSavedTransactions',
      ['showAllTransactions', els.showAllTransactions],
      ['showUnsavedTransactions', els.showUnsavedTransactions]);
  });
  els.showUnsavedTransactions.addEventListener('change', event => {
    handleTransactionViewToggle(event, 'showUnsavedTransactions',
      ['showAllTransactions', els.showAllTransactions],
      ['showSavedTransactions', els.showSavedTransactions]);
  });
  els.manualActual.addEventListener('input', updateManualDialog);
  els.manualSave.addEventListener('click', saveManualGross);
  els.manualIgnore.addEventListener('click', ignoreManualSettlement);
  els.manualCancel.addEventListener('click', closeManualDialog);
  els.manualDialog.addEventListener('click', event => {
    if (event.target === els.manualDialog) closeManualDialog();
  });
  els.manualJournalButton.addEventListener('click', () => openJournalDialog());
  els.journalLines.addEventListener('input', event => {
    updateJournalTotals();
    const input = event.target.closest('.journal-line__account');
    if (!input || input.readOnly) return;
    journalAccountActive = 0;
    renderJournalAccountDropdown(input);
  });
  els.journalLines.addEventListener('change', updateJournalTotals);
  els.journalLines.addEventListener('focusin', event => {
    const input = event.target.closest('.journal-line__account');
    if (!input || input.readOnly || !input.value.trim()) return;
    journalAccountActive = 0;
    renderJournalAccountDropdown(input);
  });
  els.journalLines.addEventListener('keydown', event => {
    const input = event.target.closest('.journal-line__account');
    if (!input || input.readOnly) return;
    const dropdownOpen = !journalAccountDropdown.classList.contains('hidden-state');
    if (!dropdownOpen) {
      // Escape diteruskan ke dialog; Enter tanpa daftar pindah ke kolom tipe,
      // sama seperti tabel mutasi.
      if (event.key === 'Escape') return;
      if (event.key === 'Enter') {
        event.preventDefault();
        input.closest('.journal-line')?.querySelector('.journal-line__side')?.focus();
        return;
      }
    }
    handleJournalAccountKeydown(event, input);
  });
  els.journalLines.addEventListener('click', event => {
    const remove = event.target.closest('[data-remove-journal-line]');
    if (remove) removeJournalLine(Number(remove.dataset.removeJournalLine));
  });
  els.journalAddLine.addEventListener('click', addJournalLine);
  els.journalSave.addEventListener('click', saveJournalEntry);
  els.journalCancel.addEventListener('click', closeJournalDialog);
  els.journalClose.addEventListener('click', closeJournalDialog);
  els.journalDialog.addEventListener('click', event => {
    if (event.target === els.journalDialog) closeJournalDialog();
  });
  els.journalDialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeJournalDialog();
  });
  els.manualJournalPanel.addEventListener('click', event => {
    const edit = event.target.closest('[data-journal-edit]');
    if (edit) {
      const entry = state.manualJournals.find(item => item.id === edit.dataset.journalEdit);
      if (entry) openJournalDialog(entry);
      return;
    }
    const remove = event.target.closest('[data-journal-delete]');
    if (remove) deleteManualJournal(remove.dataset.journalDelete);
  });
  els.exportButton.addEventListener('click', handleExport);
  els.importJournalButton.addEventListener('click', () => { void runImport(); });
  els.importClose.addEventListener('click', closeImportDialog);
  els.importCancel.addEventListener('click', closeImportDialog);
  els.importSuccessClose.addEventListener('click', closeImportDialog);
  els.clearButton.addEventListener('click', clearMutasi);
  els.careQueueButton.addEventListener('click', sendCareQueueToBulk);
  els.careQueueClear.addEventListener('click', () => writeCareQueue([]));
  els.exportButton.addEventListener('pointerenter', prefetchExportLibrary);
  els.exportButton.addEventListener('focus', prefetchExportLibrary);
  document.addEventListener('click', event => {
    if (!event.target.closest('.export-dropdown') && !event.target.closest('#exportButton')) {
      hideExportDropdown();
    }
  }, { signal });

  if (els.journalModeSelect) {
    els.journalModeSelect.value = state.journalMode;
    els.journalModeSelect.addEventListener('change', event => {
      state.journalMode = event.target.value || 'multi';
      try {
        localStorage.setItem(JOURNAL_MODE_KEY, state.journalMode);
      } catch { }
    });
  }
}

// Dua daftar ini hidup di <body> dan dipakai ulang tiap halaman dipasang,
// jadi listener-nya cukup sekali di tingkat modul.
inlineAccountDropdown.addEventListener('mousedown', event => {
  const button = event.target.closest('[data-inline-account-key]');
  if (!button) return;
  event.preventDefault();
  const account = state.accounts?.accounts?.find(item => item.code === button.dataset.accountCode);
  selectInlineAccount(button.dataset.inlineAccountKey, account);
});

journalAccountDropdown.addEventListener('mousedown', event => {
  const button = event.target.closest('[data-journal-account-code]');
  if (!button) return;
  event.preventDefault();
  const account = state.accounts?.accounts?.find(item => item.code === button.dataset.journalAccountCode);
  selectJournalAccount(account);
});

exportDropdown.addEventListener('click', event => {
  const dateBtn = event.target.closest('[data-export-date]');
  const allBtn = event.target.closest('[data-export-all]');
  if (dateBtn) {
    const doc = state.documents.find(d => d.date === dateBtn.dataset.exportDate);
    if (doc) exportDocumentByDate(doc);
  } else if (allBtn) {
    exportAllDocuments();
  }
  hideExportDropdown();
});

// ---------- pintu masuk router ----------

function pageMarkup() {
  return `<div class="journal">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Jurnal BSI</h1>
      </div>
    </div>
    <div class="detail__body">
      <div class="layout">
        <section class="panel start-panel">
          <textarea id="rawInput" class="raw-input" spellcheck="false" placeholder="Tempel data mutasi bank di sini…"></textarea>
          <div class="upload-row">
            <div class="accurate-toolbar icon-toolbar" role="toolbar" aria-label="Aksi jurnal">
              <label class="btn-icon upload-button" title="Unggah mutasi BSI" aria-label="Unggah mutasi BSI">
                <span class="hi hi--upload" style="width:18px;height:18px" aria-hidden="true"></span>
                <span id="fileLabel" class="sr-only">Unggah</span>
                <input id="docxInput" type="file" multiple accept=".docx,.csv,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
              </label>
              <button id="fullscreenEdit" class="btn-icon" type="button" title="Edit layar penuh" aria-label="Edit teks di layar penuh">
                <span class="hi hi--maximize" style="width:18px;height:18px" aria-hidden="true"></span>
              </button>
              <button id="exportButton" class="btn-icon" type="button" title="Unduh template jurnal" aria-label="Unduh template jurnal" disabled>
                <span class="hi hi--download" style="width:18px;height:18px" aria-hidden="true"></span>
              </button>
              <a id="calculatorLink" class="btn-icon" href="calculator.html" target="_blank" rel="noopener" title="Kalkulator" aria-label="Buka kalkulator di halaman baru">
                <span class="hi hi--calculator" style="width:18px;height:18px" aria-hidden="true"></span>
              </a>
              <button id="manualJournalButton" class="btn-icon" type="button" title="Tambah jurnal manual" aria-label="Tambah jurnal manual" disabled>
                <span class="hi hi--file" style="width:18px;height:18px" aria-hidden="true"></span>
              </button>
              <button id="careQueueButton" class="care-queue-button" type="button" title="Kirim daftar cabang yang sudah selesai ke Bulk Transfer Mflash Care" hidden>Ke Bulk Care (0)</button>
              <button id="careQueueClear" class="btn-icon" type="button" title="Kosongkan antrean Bulk Care" aria-label="Kosongkan antrean Bulk Care" hidden>
                <span class="hi hi--x" style="width:14px;height:14px" aria-hidden="true"></span>
              </button>
              <span class="toolbar-separator" aria-hidden="true"></span>
              <button id="clearButton" class="btn-icon btn-delete" type="button" title="Bersihkan mutasi dan jurnal manual" aria-label="Bersihkan mutasi dan jurnal manual" disabled>
                <span class="hi hi--trash" style="width:18px;height:18px" aria-hidden="true"></span>
              </button>
            </div>

            <div class="branch-picker branch-wrapper">
              <input id="branchSelect" class="branch-select" placeholder="Cari cabang" autocomplete="off" aria-autocomplete="list" aria-controls="branchDropdown">
              <button id="branchClear" class="branch-clear" type="button" title="Lepas cabang" aria-label="Lepas cabang" hidden>
                <span class="hi hi--x" style="width:14px;height:14px" aria-hidden="true"></span>
              </button>
              <div id="branchDropdown" class="branch-dropdown hidden-state"></div>
            </div>

            <div class="journal-mode-group">
              <div class="journal-mode-picker" title="Mode header ekspor Accurate">
                <select id="journalModeSelect" class="journal-mode-select" aria-label="Mode header ekspor Accurate">
                  <option value="multi">Pisah header (Mode 2)</option>
                  <option value="single">Gabung 1 tanggal (Mode 1)</option>
                </select>
              </div>
              <button id="importJournalButton" class="btn-icon" type="button" title="Impor jurnal ke Accurate" aria-label="Impor jurnal ke Accurate" disabled>
                <span class="hi hi--database" style="width:18px;height:18px" aria-hidden="true"></span>
              </button>
            </div>
            <span id="branchNotice" class="branch-notice" hidden>Pilih cabang dulu</span>
          </div>
          <div id="errorPanel" class="error-panel" role="alert" hidden></div>
          <details id="rolePanel" class="jroles" hidden></details>
        </section>

        <section class="panel review-panel">
          <div id="documentTabs" class="document-tabs" hidden></div>
          <div id="reviewLine" class="review-line" aria-live="polite">
            <span id="qrReview" class="status-chip status-chip--muted">QRIS -</span>
            <span id="edcReview" class="status-chip status-chip--muted">EDC -</span>
            <span id="belanjaReview" class="status-chip status-chip--muted">BELANJA -</span>
            <span id="setoranTunaiReview" class="status-chip status-chip--muted">SETORAN TUNAI -</span>
            <span id="biayaAdminReview" class="status-chip status-chip--muted">BIAYA ADMIN -</span>
            <span id="saldoAkhirReview" class="status-chip status-chip--muted">SALDO AKHIR -</span>
            <span id="cekAccurateReview" class="status-chip status-chip--cek">Cek Accurate: -</span>
            <span id="selisihReview" class="status-chip status-chip--selisih" hidden></span>
            <button id="refreshCekAccurate" class="status-chip status-chip--cek status-chip--action" type="button" data-refresh-accurate aria-label="Muat ulang saldo Accurate" title="Muat ulang saldo Accurate">${resetIcon()}</button>
          </div>
          <div id="transactionPanel" class="transaction-panel" hidden>
            <div class="transaction-panel-head">
              <label class="transaction-toggle">
                <input id="showAllTransactions" type="checkbox">
                <span>Tampilkan semua</span>
              </label>
              <label class="transaction-toggle">
                <input id="showSavedTransactions" type="checkbox">
                <span>Tersimpan</span>
              </label>
              <label class="transaction-toggle">
                <input id="showUnsavedTransactions" type="checkbox">
                <span>Belum tersimpan</span>
              </label>
            </div>
            <div id="transactionList" class="transaction-list"></div>
          </div>
          <div id="manualJournalPanel" class="jmanual" hidden></div>
        </section>
      </div>
    </div>

    <div id="manualDialog" class="manual-backdrop" hidden>
      <section class="manual-sheet" role="dialog" aria-modal="true" aria-labelledby="manualDialogTitle">
        <button id="manualCancel" class="manual-close" type="button" aria-label="Tutup koreksi">×</button>
        <h2 id="manualDialogTitle">Koreksi nominal aktual</h2>
        <div class="manual-row">
          <span>Masuk</span>
          <strong id="manualRaw">-</strong>
        </div>
        <label class="manual-input-row">
          <span>Aktual</span>
          <input id="manualActual" inputmode="decimal" placeholder="Contoh: 453.864,50">
        </label>
        <div class="manual-row">
          <span>Admin</span>
          <strong id="manualAdmin">-</strong>
        </div>
        <div class="manual-actions">
          <button id="manualIgnore" class="btn-secondary" type="button">Abaikan</button>
          <button id="manualSave" class="btn-primary" type="button">Simpan</button>
        </div>
      </section>
    </div>

    <div id="journalDialog" class="manual-backdrop" hidden>
      <section class="manual-sheet journal-sheet" role="dialog" aria-modal="true" aria-labelledby="journalDialogTitle">
        <button id="journalClose" class="manual-close" type="button" aria-label="Tutup jurnal manual">×</button>
        <h2 id="journalDialogTitle">Jurnal manual</h2>
        <p class="journal-hint">Tidak berasal dari mutasi bank. Debit dan kredit harus seimbang.</p>
        <div class="journal-head">
          ${dateFieldMarkup('journalDate', 'Tanggal', '', { id: 'journalDate' })}
          <label>
            <span>Keterangan</span>
            <input id="journalMemo" type="text" maxlength="120" placeholder="Contoh: Penyesuaian biaya listrik">
          </label>
        </div>
        <div id="journalLines" class="journal-lines"></div>
        <button id="journalAddLine" class="journal-add" type="button">Tambah baris</button>
        <div class="journal-total">
          <span>Debit <strong id="journalDebit">Rp 0</strong></span>
          <span>Kredit <strong id="journalCredit">Rp 0</strong></span>
          <span id="journalBalance" class="journal-balance">Isi nominal</span>
        </div>
        <p id="journalError" class="journal-error" hidden></p>
        <div class="manual-actions">
          <button id="journalCancel" class="btn-secondary" type="button">Batal</button>
          <button id="journalSave" class="btn-primary" type="button">Simpan</button>
        </div>
      </section>
    </div>

    <div id="importDialog" class="manual-backdrop" hidden>
      <section class="manual-sheet import-sheet" role="dialog" aria-modal="true" aria-labelledby="importDialogTitle">
        <button id="importClose" class="manual-close" type="button" aria-label="Tutup impor">×</button>
        <div id="importSuccess" class="import-success" role="status" hidden>
          <svg class="import-success__icon" viewBox="0 0 64 64" aria-hidden="true">
            <path d="M17 33.5 27 43l21-23" />
          </svg>
          <h2 id="importSuccessTitle">Transaksi berhasil</h2>
          <button id="importSuccessClose" class="btn-primary" type="button">Tutup</button>
        </div>
        <h2 id="importDialogTitle">Impor Jurnal Umum ke Accurate</h2>
        <p class="journal-hint">Jurnal dikirim langsung ke Accurate. Jangan tutup halaman sampai selesai.</p>
        <div id="importList" class="import-list" hidden></div>
        <div id="importLoading" class="import-loading" hidden>
          <span class="import-loading__spinner" aria-hidden="true"></span>
          <span id="importLoadingText">Memproses...</span>
          <span id="importLoadingTime" class="import-loading__time">0 detik</span>
        </div>
        <p id="importMessage" class="journal-error" hidden></p>
        <div class="manual-actions">
          <button id="importCancel" class="btn-secondary" type="button">Tutup</button>
        </div>
      </section>
    </div>

    <dialog id="fullscreenDialog" class="fs-edit-dialog" aria-labelledby="fsTitle">
      <div class="fs-edit-panel">
        <div class="fs-edit-head">
          <span id="fsTitle" class="fs-edit-title">Edit teks</span>
          <div class="fs-edit-head-actions">
            <button id="fsToggle" class="fs-edit-toggle" type="button" hidden>Tampilkan semua</button>
            <button id="fsClose" class="fs-edit-close" type="button" aria-label="Tutup editor">
              <span class="hi hi--x" style="width:16px;height:16px" aria-hidden="true"></span>
            </button>
          </div>
        </div>
        <div class="fs-edit-body">
          <div id="fsGutter" class="fs-edit-gutter" aria-hidden="true"><div id="fsGutterInner" class="fs-edit-gutter-inner"></div></div>
          <textarea id="fsArea" class="fs-edit-area" spellcheck="false" wrap="off"></textarea>
        </div>
        <div class="fs-edit-foot">
          <button id="fsSave" class="fs-edit-save" type="button">Simpan</button>
        </div>
      </div>
    </dialog>
  </div>`;
}

// Payload dari tombol "Proses ke jurnal" di Faktur penjualan. Dibaca dari
// hash karena app.js sengaja membuang query saat menentukan rute.
function readJournalPrefill() {
  const query = String(location.hash ?? '').split('?')[1];
  if (!query) return null;
  const encoded = new URLSearchParams(query).get('prefill');
  if (!encoded) return null;
  try {
    const payload = JSON.parse(encoded);
    return payload && payload.v === 1 && Array.isArray(payload.entries) ? payload : null;
  } catch {
    return null;
  }
}

async function applyJournalPrefill() {
  const payload = readJournalPrefill();
  if (!payload) return;

  const branch = state.branches.find((item) => item.id === payload.branch);
  if (!branch) {
    setErrors([`Cabang "${payload.branch ?? '-'}" tidak ditemukan di daftar Jurnal BSI.`]);
    render();
    return;
  }

  await selectBranchChoice(branch);
  if (!state.accounts) return;

  const debit = state.accounts.JASA_QC_DEBIT?.code ?? '';
  const credit = state.accounts.JASA_QC_KREDIT?.code ?? '';
  if (!debit || !credit) {
    setErrors([
      'Akun JASA_QC_DEBIT dan JASA_QC_KREDIT belum diisi di panel COA Pilihan untuk cabang ini.'
    ]);
    render();
    return;
  }

  const memo = String(payload.memo || 'adj jasa qc').slice(0, 120);
  for (const entry of payload.entries) {
    const date = String(entry.date ?? '').trim();
    const amount = Number(entry.amount ?? 0);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(amount > 0)) continue;

    state.manualJournals.push({
      id: `jm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      date,
      memo,
      lockedAccounts: true,
      lines: [
        { accountCode: debit, side: 'DB', amount },
        { accountCode: credit, side: 'CR', amount }
      ]
    });
    ensureDocumentForDate(date);
  }

  if (!state.manualJournals.length) {
    setErrors(['Tidak ada tanggal dan nominal yang bisa dibuatkan jurnal.']);
    render();
    return;
  }

  const last = state.manualJournals.at(-1);
  state.activeDocumentIndex = state.documents.findIndex((doc) => doc.date === last.date);
  recompute();
}

export async function renderJournalPage(container) {
  disposeJournalPage();
  container.innerHTML = pageMarkup();
  mountEls(container);
  initDatePickers(container);
  state.journalMode = (() => {
    try { return localStorage.getItem(JOURNAL_MODE_KEY) || 'multi'; } catch { return 'multi'; }
  })();
  state.branch = '';
  state.accounts = null;
  state.coa = null;
  state.coaStatus = 'idle';
  state.selectedRoles = {};
  resetDocumentState();
  closeManualDialog();
  closeImportDialog();

  uiController = new AbortController();
  bindEvents(uiController.signal);
  render();

  await loadBranches();
  if (!state.branches.length) {
    setErrors(['Daftar cabang tidak tersedia. Isi ACCURATE_BRANCHES di server.']);
    render();
    return;
  }
  await applyJournalPrefill();
  // Segarkan COA semua cabang di latar belakang, selagi user membaca
  // halaman/menempel mutasi.
  warmCoaCache();
}

async function loadBranches() {
  const branches = await fetchBranches({ scope: 'jurnal' });
  state.branches = branches.map((branch) => ({
    ...branch,
    label: branch.name || branch.id
  }));
}

export function disposeJournalPage() {
  uiController?.abort();
  uiController = null;
  window.clearInterval(importLoadingTimer);
  importLoadingTimer = 0;
  coaToken += 1;
  closeManualDialog();
  closeJournalDialog();
  closeImportDialog();
  if (els.fullscreenDialog?.open) els.fullscreenDialog.close();
  document.body.style.overflow = '';
  fsEditor = null;
  unmountEls();
  state.branches = [];
  state.coa = null;
  state.selectedRoles = {};
  state.branch = '';
  state.accounts = null;
  state.documents = [];
  state.activeDocumentIndex = -1;
  state.manualJournals = [];
  state.journalEditId = null;
}

