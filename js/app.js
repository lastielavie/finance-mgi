import { initTheme } from './theme.js';
import { REPORTS, GROUPS } from './data.js';
import {
  fetchBranches,
  fetchReport,
  fetchInvoices,
  fetchInvoice,
  fetchDaily,
  fetchItemRecap,
  syncRecent,
  clearReportMemo,
  fetchStoreLeaderWa,
  saveStoreLeaderWa,
  ApiError
} from './api.js';
import { arDateLabel, buildArWorkbook } from '../lib/ar-export.js';
import { buildZip } from '../lib/xlsx.js';
import { buildArBranchImages } from './ar-image.js';
import { arTextFileName, prepareArBranchPages } from '../lib/ar-image.js';
import {
  formatWaPhone,
  isValidWaPhone,
  matchVcfContacts,
  normalizeWaPhone,
  parseVcf,
  waLink,
  waReminderText
} from '../lib/ar-wa.js';
import { downloadBlob } from './tool-shared.js';
import { dateFieldMarkup, initDatePickers, syncDatePickers } from './date-picker.js';
import { buildDailyWorkbook } from '../lib/daily-export.js';
import { buildInvoiceDetailWorkbook } from '../lib/invoice-export.js';
import { buildBalanceSheetWorkbook } from '../lib/balance-sheet-export.js';
import { disposeAuditPage, renderAuditPage } from './audit.js';
import { disposeRefundPage, renderRefundPage } from './refund.js';
import { disposeBulkTransferPage, renderBulkTransferPage } from './bulk-transfer.js';
import { disposeMflashCarePage, renderMflashCarePage } from './mflash-care.js';
import { disposeTransactionMarkerPage, renderTransactionMarkerPage } from './transaction-marker.js';
import { disposeNetzmePage, renderNetzmePage } from './netzme.js';
import { disposeSlipGajiPage, renderSlipGajiPage } from './slip-gaji.js';
import { disposeSettleInvoicesPage, renderSettleInvoicesPage } from './settle-invoices.js';
import { disposeRecurringJournalPage, renderRecurringJournalPage } from './recurring-journal.js';
import { disposeJournalPage, renderJournalPage } from './journal.js';
import { disposePurchasePage, renderPurchasePage } from './purchase.js';
import { disposeGrossProfitPage, renderGrossProfitPage } from './gross-profit.js';
import { disposeSalesReturnPage, renderSalesReturnPage } from './sales-return.js';
import { disposeVendorsPage, renderVendorsPage } from './vendors.js';
import { disposeBagiHasilPage, renderBagiHasilPage } from './bagi-hasil.js';

const main = document.getElementById('main');
const dialog = document.getElementById('connect-dialog');
const invoiceDialog = document.getElementById('invoice-dialog');
const invoiceBody = document.getElementById('invoice-body');
const waDialog = document.getElementById('wa-dialog');
const waBody = document.getElementById('wa-body');
let invoiceRequestId = 0;

const state = {
  group: 'favorit',
  query: '',
  branches: [],
  branch: '',
  connected: false,
  panel: { status: 'idle' },
  recap: { status: 'idle' },
  sync: { status: 'idle' },
  sessionEnabled: false,
  role: 'admin',
  filters: {}
};

// Keadaan modal "Kirim WA". Nomor disimpan di server, bukan localStorage;
// yang ada di sini hanya salinan sesi dan centang "Terkirim" yang reset saat
// tanggal laporan berubah.
const waState = {
  reportId: '',
  asOf: '',
  groupKey: '',
  groups: [],
  pages: [],
  contacts: new Map(),
  contactStatus: 'idle',
  contactMessage: '',
  sent: new Set(),
  showSent: false,
  view: 'send',
  busy: '',
  draft: null,
  importSummary: '',
  importNotes: [],
  message: ''
};

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const clip = (value, max) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
};

const groupTitle = (id) => GROUPS.find((group) => group.id === id)?.title ?? id;
const reportById = (id) => REPORTS.find((report) => report.id === id);

// Peran user diisi dari /api/session sebelum layar pertama digambar. User kedua
// hanya melihat laporan yang diizinkan; server tetap menolak sisanya.
const LIMITED_REPORT_IDS = [
  'gross-profit',
  'daily-kas-bank',
  'audit-bsi',
  'netzme',
  'faktur-pembelian-belum-lunas'
];
// User ketiga hanya melihat Neraca Kas dan Setara Kas.
const KAS_BANK_REPORT_IDS = ['neraca-kas'];
const LIMITED_ROLES = ['gross-profit', 'kas-bank'];
const isLimitedRole = () => LIMITED_ROLES.includes(state.role);

const visibleReports = () => {
  if (state.role === 'kas-bank') return KAS_BANK_REPORT_IDS.map(reportById).filter(Boolean);
  if (state.role === 'gross-profit') return LIMITED_REPORT_IDS.map((id) => reportById(id)).filter(Boolean);
  return REPORTS;
};
const canOpenReport = (id) => visibleReports().some((report) => report.id === id);
const inGroup = (id) => visibleReports().filter((report) => report.group === id).length;
const pad = (n) => String(n).padStart(2, '0');
const branchName = () => state.branches.find((branch) => branch.id === state.branch)?.name ?? '';
const isAllBranches = () => state.branch === '*';
const branchScope = () => (isAllBranches() ? 'semua cabang' : branchName() || 'cabang ini');
const reportFilters = (id) => state.filters[id] ?? {
  from: '', to: '', branches: [], view: '', q: '', item: ''
};

const BRANCHES_PREF_KEY = 'finance-mgi.branches';

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // localStorage diblokir: abaikan, tetap pakai default.
  }
}

function removeStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // localStorage diblokir: abaikan.
  }
}

function readStoredBranches() {
  const raw = readStorage(BRANCHES_PREF_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

function saveStoredBranches(ids) {
  const unique = [...new Set((ids ?? []).map(String))];
  if (!unique.length) {
    removeStorage(BRANCHES_PREF_KEY);
    return;
  }
  writeStorage(BRANCHES_PREF_KEY, JSON.stringify(unique));
}

/* ---------- katalog: navigasi grup dan favorit ---------- */

const FAVORITES_PREF_KEY = 'finance-mgi.favorites';

function readFavorites() {
  try {
    const parsed = JSON.parse(readStorage(FAVORITES_PREF_KEY) ?? '[]');
    return Array.isArray(parsed) ? [...new Set(parsed.map(String))].filter((id) => reportById(id)) : [];
  } catch {
    return [];
  }
}

function isFavorite(id) {
  return readFavorites().includes(id);
}

function toggleFavorite(id) {
  if (!reportById(id)) return false;
  const favorites = readFavorites();
  const next = favorites.includes(id) ? favorites.filter((item) => item !== id) : [...favorites, id];
  writeStorage(FAVORITES_PREF_KEY, JSON.stringify(next));
  return next.includes(id);
}

function favoriteReports() {
  return readFavorites()
    .map((id) => reportById(id))
    .filter((report) => report && canOpenReport(report.id));
}

function reportBranchSelection(report) {
  const applied = reportFilters(report.id).branches;
  if (Array.isArray(applied) && applied.length) return applied;

  return state.branches.map((branch) => branch.id);
}

const viewBranch = (id) => reportFilters(id).view ?? '';

const MAX_RECAP_KEYWORDS = 5;

// Sama dengan lib/recap.js: kata kunci dipisah titik koma, digabung (union).
function parseItemKeywords(value) {
  const seen = new Set();
  const words = [];

  for (const part of String(value ?? '').split(/[;\n]+/)) {
    const word = part.trim().slice(0, 40);
    if (!word) continue;

    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);

    if (words.length >= MAX_RECAP_KEYWORDS) break;
  }

  return words;
}

const recapKey = (reportId) => {
  const { from = '', to = '', branches = [], item = '' } = reportFilters(reportId);
  return [from, to, [...branches].sort().join(','), parseItemKeywords(item).join(';').toLowerCase()].join('|');
};

// Rekap lama tidak boleh menyaring daftar faktur setelah filter diganti, jadi
// hanya rekap dengan kunci filter yang sama yang dipakai.
function activeRecap(report) {
  if (!report?.itemRecap) return null;
  if (!parseItemKeywords(reportFilters(report.id).item).length) return null;
  if (state.recap.status !== 'ready') return null;
  if (state.recap.key !== recapKey(report.id)) return null;
  return state.recap.data;
}

// Jumlah faktur yang rincian barangnya belum ada di cache. Selama angkanya
// bukan nol, rekap masih sementara dan daftar faktur belum lengkap.
const recapPending = (data) =>
  (data?.branches ?? []).reduce(
    (sum, branch) => sum + (branch.covered ? Number(branch.pendingItems ?? 0) : 0),
    0
  );

// Cabang yang cache-nya belum mencakup periode juga perlu tahap tarik, supaya
// tanggal hari ini tidak tampil kosong hanya karena belum pernah disinkronkan.
const recapNeedsSync = (data) =>
  (data?.branches ?? []).some((branch) => !branch.covered || Number(branch.pendingItems ?? 0) > 0);

const detailVisible = (report) => {
  const route = currentRoute();
  return route.view === 'detail' && route.id === report.id;
};

// Nilai dan qty barang yang cocok per nomor faktur, dipakai kolom Barang, Qty,
// Harga satuan, dan Total harga.
function recapMatches(report, branchId) {
  const bucket = activeRecap(report)?.matches?.[branchId];
  return bucket ? new Map(Object.entries(bucket)) : null;
}

// Baris rekap dengan nama sama bisa dibuka untuk melihat total per hari.
function toggleRecapGroup(row) {
  const key = row.dataset.recapKey;
  const section = row.closest('.recap');
  if (!key || !section) return;

  const open = row.getAttribute('aria-expanded') === 'true';
  row.setAttribute('aria-expanded', String(!open));
  row.classList.toggle('recap__group--open', !open);

  for (const detail of section.querySelectorAll('tr.recap__detail')) {
    if (detail.dataset.recapKey === key) detail.hidden = open;
  }
}

// Rentang beberapa hari: satu baris per hari berisi totalnya saja.
function recapDayDetailMarkup(key, day) {
  return `<tr class="recap__detail recap__day" data-recap-key="${esc(key)}" hidden>
    <td class="recap__indent">${esc(formatShortDate(day.date))}</td>
    <td class="recap__num">${esc(formatQuantity(day.quantity))}</td>
    <td class="recap__num">${esc(formatAmount(day.total))}</td>
  </tr>`;
}

// Pencarian tampilan: beberapa kata kunci boleh dipisah ";" dan baris
// cocok bila salah satu kata muncul di baris itu. Tanpa ";" perilakunya
// sama seperti satu kata biasa.
const rowMatches = (row, needles, columnCount) => {
  if (!needles?.length) return true;
  const text = Array.isArray(row) ? row.slice(0, columnCount).join(' ') : Object.values(row ?? {}).join(' ');
  const haystack = String(text).toLowerCase();
  return needles.some((needle) => haystack.includes(needle));
};

// Filter tampilan (dropdown cabang + pencarian) hanya menyaring data yang sudah
// ditarik; tidak memanggil Accurate lagi. Filter nama barang memakai nomor
// faktur dari rekap, jadi daftar faktur ikut menyempit tanpa tarikan baru.
function applyDisplay(data, report) {
  if (!report?.branchPicker || !data) return data;

  const { q, view } = reportFilters(report.id);
  const needles = String(q ?? '')
    .split(';')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const recap = activeRecap(report);
  const numberIndex = report.columns.findIndex((column) => column.toLowerCase().includes('nomor'));
  const numberSets = recap
    ? new Map(Object.entries(recap.numbers ?? {}).map(([id, list]) => [id, new Set((list ?? []).map(String))]))
    : null;

  const keep = (row, branchId) => {
    if (!rowMatches(row, needles, report.columns.length)) return false;
    if (!numberSets) return true;

    const numbers = numberSets.get(branchId);
    if (!numbers) return false;

    const value = Array.isArray(row) ? row[numberIndex] : row[report.columns[numberIndex]];
    return numbers.has(String(value ?? ''));
  };

  if (data.mode !== 'all') {
    return { ...data, rows: (data.rows ?? []).filter((row) => keep(row, state.branch)) };
  }

  const allGroups = data.groups ?? [];
  // Grup dengan nol baris tetap dipertahankan supaya jelas cabang itu memang
  // ditarik, hanya saja tidak punya data pada periode yang dipilih.
  const groups = allGroups
    .filter((group) => !view || group.id === view)
    .map((group) => (group.error ? group : { ...group, rows: (group.rows ?? []).filter((row) => keep(row, group.id)) }));

  const ok = groups.filter((group) => !group.error).length;
  return {
    ...data,
    groups,
    fetchedGroupCount: allGroups.length,
    summary: { total: groups.length, ok, failed: groups.length - ok }
  };
}

function flashButton(button, text) {
  if (!button) return;
  if (!button.dataset.originalText) button.dataset.originalText = button.textContent;
  button.textContent = text;
  clearTimeout(button._flashTimer);
  button._flashTimer = setTimeout(() => {
    button.textContent = button.dataset.originalText;
  }, 1500);
}

const reportScope = (report) => {
  if (!report.daily && !report.branchPicker) return branchScope();
  return `${reportBranchSelection(report).length} cabang`;
};

const formatAmount = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat('id-ID').format(number) : '';
};

const formatRupiah = (value) => `Rp ${formatAmount(value)}`;

const formatShortDate = (iso) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : String(iso ?? '');
};

const rangeLabel = (filters) => {
  const from = filters.from || 'awal';
  const to = filters.to || 'akhir';
  return from === to ? from : `${from}_${to}`;
};

function downloadXlsxBytes(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function updateStatus() {
  const label = document.getElementById('status-text');
  if (!label) return;

  label.textContent =
    state.sync?.status === 'running'
      ? 'Menyegarkan data terbaru…'
      : state.connected
        ? 'Tersambung ke Accurate.id'
        : 'Belum tersambung ke Accurate.id';
  document.querySelector('.status__dot')?.classList.toggle('status__dot--ok', state.connected);
}

// Sinkron ringan saat web dibuka. Watermark 5 menit disimpan di browser dan di
// server (sync_state job autosync), jadi membuka banyak tab tidak menambah
// tarikan ke Accurate.
const AUTOSYNC_KEY = 'mgi:autosync:last';
const AUTOSYNC_GAP_MS = 5 * 60 * 1000;

function readAutoSyncAt() {
  try {
    return Number(localStorage.getItem(AUTOSYNC_KEY)) || 0;
  } catch {
    return 0;
  }
}

function writeAutoSyncAt(at) {
  try {
    localStorage.setItem(AUTOSYNC_KEY, String(at));
  } catch {
    // localStorage bisa diblokir; kunci di server tetap mencegah tarikan ganda.
  }
}

async function startAutoSync(branches = null, { reloadOnChange = true } = {}) {
  if (Date.now() - readAutoSyncAt() < AUTOSYNC_GAP_MS) return;

  // Ditandai sebelum request supaya tab lain tidak memulai tarikan yang sama.
  writeAutoSyncAt(Date.now());
  state.sync = { status: 'running' };
  updateStatus();

  const result = await syncRecent({ branches });
  const changed = Number(result?.changed ?? result?.ran ?? 0);
  state.sync = { status: 'idle', changed, at: Date.now() };
  updateStatus();

  // Hanya muat ulang laporan yang sedang terbuka dan sudah siap; saat masih
  // memuat, tarikan yang berjalan sendiri akan memakai cache terbaru.
  const route = currentRoute();
  if (!changed || !reloadOnChange || route.view !== 'detail' || state.panel.status !== 'ready') return;

  clearReportMemo();
  const report = reportById(route.id);
  if (report) retryReport(report.id);
}

async function initBranches() {
  const branches = await fetchBranches();
  state.branches = branches;
  state.branch = '*';

  updateStatus();
  if (branches.length && currentRoute().view === 'detail') {
    render();
  }
}

function currentRoute() {
  const raw = (location.hash || '#/').replace(/^#/, '');
  const path = raw.split('?')[0];
  if (path.startsWith('/') && path.length > 1) {
    const id = path.slice(1).replace(/^laporan\//, '');
    return { view: 'detail', id };
  }
  return { view: 'list' };
}

const listHash = () => '#/';

/* ---------- list view ---------- */

function filteredReports() {
  const reports = visibleReports();
  const query = state.query.trim().toLowerCase();
  if (query) {
    return reports.filter((report) => {
      const haystack = `${report.title} ${report.summary} ${report.module} ${groupTitle(report.group)}`.toLowerCase();
      return haystack.includes(query);
    });
  }
  if (isLimitedRole()) return reports;
  if (state.group === 'favorit') return favoriteReports();
  if (state.group === 'semua') return reports;
  return reports.filter((report) => report.group === state.group);
}

function resultsMarkup(reports) {
  if (!reports.length) {
    const isFavoriteTab = !isLimitedRole() && state.group === 'favorit' && !state.query.trim();
    return `<div class="empty-state">
      <p class="empty-state__title">${isFavoriteTab ? 'Belum ada laporan favorit' : 'Tidak ada laporan yang cocok'}</p>
      <p class="empty-state__text">${isFavoriteTab ? 'Klik ☆ pada laporan untuk menyimpan di sini.' : 'Coba kata kunci pencarian lain.'}</p>
      <button type="button" class="btn btn--quiet" data-action="${isFavoriteTab ? 'select-group' : 'reset-search'}"${isFavoriteTab ? ' data-group="semua"' : ''}>${isFavoriteTab ? 'Lihat semua laporan' : 'Bersihkan pencarian'}</button>
    </div>`;
  }

  const row = (report) => `<a class="report-row" href="#/${esc(report.id)}" title="${esc(report.summary)}">
    <span class="report-row__title">${esc(report.title)}</span>
    <span class="report-row__meta">${esc(report.cadence || 'Harian')}</span>
    ${isLimitedRole() ? '' : favoriteStar(report)}
    <span class="report-row__arrow" aria-hidden="true">&rarr;</span>
  </a>`;

  const section = (title, items) => `<section class="catalog-section">
    <div class="section-label"><h2>${esc(title)}</h2><span class="section-label__n">${String(items.length).padStart(2, '0')}</span></div>
    <div class="report-list">${items.map(row).join('')}</div>
  </section>`;

  if (state.query.trim()) return section('Hasil pencarian', reports);
  if (state.group === 'favorit') return section('Favorit', reports);
  if (state.group !== 'semua') {
    const group = GROUPS.find((item) => item.id === state.group);
    return section(group?.title ?? groupTitle(state.group), reports);
  }

  return GROUPS.map((group) => {
    const items = visibleReports().filter((report) => report.group === group.id);
    return items.length ? section(group.title, items) : '';
  }).join('');
}

function updateResults() {
  const reports = filteredReports();
  const results = document.getElementById('results');
  if (results) results.innerHTML = resultsMarkup(reports);

  const status = document.getElementById('results-status');
  if (status) status.textContent = `${reports.length} menu ditampilkan.`;
}

function updateDate() {
  const todayEl = document.getElementById('today');
  if (!todayEl) return;
  todayEl.textContent = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date());
}

function favoriteStar(report) {
  const active = isFavorite(report.id);
  return `<button type="button" class="fav-star${active ? ' on' : ''}" data-action="toggle-favorite"
    data-report="${esc(report.id)}" aria-pressed="${active}"
    aria-label="${active ? 'Hapus dari favorit' : 'Tambah ke favorit'}">${active ? '\u2605' : '\u2606'}</button>`;
}

function filterTabs() {
  const reports = visibleReports();
  if (isLimitedRole()) {
    return `<button type="button" class="filter-tab on" data-action="select-group" data-group="favorit">Favorit <small>${reports.length}</small></button>`;
  }

  const tabs = [
    { id: 'favorit', title: 'Favorit', count: favoriteReports().length },
    { id: 'semua', title: 'Semua', count: reports.length },
    ...GROUPS.filter((group) => reports.some((report) => report.group === group.id)).map((group) => ({
      id: group.id,
      title: group.title,
      count: inGroup(group.id)
    }))
  ];

  return tabs
    .map(
      (tab) => `<button type="button" class="filter-tab${state.group === tab.id ? ' on' : ''}"
        data-action="select-group" data-group="${esc(tab.id)}">${esc(tab.title)} <small>${tab.count}</small></button>`
    )
    .join('');
}

function groupLabel(id) {
  return GROUPS.find((group) => group.id === id)?.title ?? groupTitle(id);
}

function sidebarMarkup() {
  const reports = visibleReports();
  const item = (id, title, count) => `<button type="button" class="side-item${state.group === id ? ' active' : ''}" data-action="select-group" data-group="${esc(id)}"${state.group === id ? ' aria-current="page"' : ''}>
    <span>${esc(title)}</span><small>${count}</small>
  </button>`;

  const section = (groups) => groups
    .map((group) => (inGroup(group.id) ? item(group.id, group.title, inGroup(group.id)) : ''))
    .join('');

  return `<aside class="app-sidebar" id="appSidebar">
    <div class="side-brand">
      <span>Finance MGI</span>
      <button type="button" class="side-close" data-action="toggle-sidebar" aria-label="Tutup menu">&times;</button>
    </div>
    <label class="side-search">
      <span class="visually-hidden">Cari laporan</span>
      <span class="hi hi--search" aria-hidden="true" style="width:16px;height:16px"></span>
      <input id="q" type="search" placeholder="Cari menu…" aria-controls="results" autocomplete="off" spellcheck="false">
      <kbd>/</kbd>
    </label>
    <nav class="side-nav" aria-label="Navigasi menu">
      ${isLimitedRole() ? '' : item('favorit', 'Favorit', favoriteReports().length)}
      ${item('semua', 'Semua menu', reports.length)}
      <div class="side-divider" aria-hidden="true"></div>
      ${section(GROUPS.filter((group) => group.id !== 'tools'))}
      <div class="side-divider" aria-hidden="true"></div>
      ${section(GROUPS.filter((group) => group.id === 'tools'))}
    </nav>
    <div class="side-foot">
      <span class="status"><span class="status__dot" aria-hidden="true"></span><span id="status-text">Belum tersambung ke Accurate.id</span></span>
      <span class="catalog__date" id="today"></span>
      <button type="button" class="side-logout" data-action="logout"${state.sessionEnabled ? '' : ' hidden'} aria-label="Keluar" title="Keluar">
        <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"></path>
          <path d="M10 8l4 4-4 4"></path>
          <path d="M14 12H3"></path>
        </svg>
      </button>
    </div>
  </aside>`;
}

function renderList() {
  const reports = filteredReports();

  main.innerHTML = `<div class="catalog-page catalog-typography">
    ${sidebarMarkup()}
    <div class="app-content">
      <header class="content-head">
        <button type="button" class="side-toggle" data-action="toggle-sidebar" aria-label="Buka menu">
          <span class="hi hi--menu" style="width:18px;height:18px" aria-hidden="true"></span>
        </button>
        <div class="content-head__text">
          <h1 class="view__title" id="view-title" tabindex="-1">Ruang Kerja<span class="type-count">${visibleReports().length}</span></h1>
          <p class="type-lede">Pilih menu di bawah atau cari langsung namanya.</p>
        </div>
      </header>
      <div class="app-content__body">
        <div id="results">${resultsMarkup(reports)}</div>
        <p class="visually-hidden" id="results-status" aria-live="polite">${reports.length} menu ditampilkan.</p>
      </div>
    </div>
    <div class="sidebar-backdrop" data-action="toggle-sidebar" hidden></div>
  </div>`;

  const input = document.getElementById('q');
  input.value = state.query;
  input.addEventListener('input', () => {
    state.query = input.value;
    updateResults();
  });

  updateDate();
  updateStatus();
}

/* ---------- detail view ---------- */

function branchPickerMarkup(report, selected) {
  if (!report.daily && !report.branchPicker) return '';

  const ids = new Set(
    Array.isArray(selected) && selected.length ? selected : state.branches.map((branch) => branch.id)
  );
  const options = state.branches.length
    ? state.branches
      .map(
        (branch) =>
          `<label><input type="checkbox" name="branches" value="${esc(branch.id)}" ${ids.has(branch.id) ? 'checked' : ''
          }> ${esc(branch.name)}</label>`
      )
      .join('')
    : '<span class="field__label">Daftar cabang belum dimuat.</span>';

  return `<div class="field field--wide">
    <span class="field__label">Cabang yang dibuat</span>
    <div class="branch-picker">${options}</div>
    <div class="branch-picker__actions">
      <button type="button" class="btn btn--quiet btn--small" data-action="daily-select-all">Pilih semua</button>
      <button type="button" class="btn btn--quiet btn--small" data-action="daily-clear">Kosongkan</button>
      <button type="button" class="btn btn--quiet btn--small" data-action="save-branches">Simpan</button>
      <button type="button" class="btn btn--quiet btn--small" data-action="load-branches">Muat tersimpan</button>
    </div>
  </div>`;
}

function viewOptionsMarkup(report) {
  const selected = new Set(reportBranchSelection(report));
  const chosen = state.branches.filter((branch) => selected.has(branch.id));
  const { view = '' } = reportFilters(report.id);

  return [
    '<option value="">Semua cabang terpilih</option>',
    ...chosen.map(
      (branch) =>
        `<option value="${esc(branch.id)}" ${branch.id === view ? 'selected' : ''}>${esc(branch.name)}</option>`
    )
  ].join('');
}

function displayControlsMarkup(report) {
  if (!report.branchPicker) return '';

  const { q = '' } = reportFilters(report.id);
  const partyLabel = (report.columns ?? []).some((column) => /pemasok/i.test(String(column)))
    ? 'pemasok'
    : 'pelanggan';
  const search = report.displaySearch === false
    ? ''
    : `<label class="visually-hidden" for="row-search">Cari pada hasil</label>
    <input class="field__input filters__search" id="row-search" name="q" type="search" value="${esc(
      q
    )}" placeholder="Cari nomor, ${partyLabel}, status — banyak kata: pisahkan ;" autocomplete="off" spellcheck="false">`;

  return `<div class="filters__view">
    <label class="visually-hidden" for="view-branch">Cabang yang ditampilkan</label>
    <select class="field__input filters__select" id="view-branch" name="view">${viewOptionsMarkup(report)}</select>
    ${search}
  </div>`;
}

// Pilihan cabang berubah tanpa menggambar ulang form, jadi dropdown disegarkan
// manual supaya hanya memuat cabang yang benar-benar ditarik.
function refreshViewSelect(reportId) {
  const report = reportById(reportId);
  const form = document.querySelector(`form.filters[data-report="${CSS.escape(reportId)}"]`);
  const select = form?.querySelector('select[name="view"]');
  if (!report || !select) return;

  select.innerHTML = viewOptionsMarkup(report);

  if (select.value !== (reportFilters(reportId).view ?? '')) {
    state.filters[reportId] = { ...reportFilters(reportId), view: select.value };
  }
}

// Filter nama barang: satu-satunya filter yang memicu query server (rekap),
// karena rincian barang tidak ada di baris laporan.
function itemFilterMarkup(report) {
  if (!report.itemRecap) return '';

  const { item = '' } = reportFilters(report.id);

  return `<div class="field field--wide">
    <label class="field__label" for="item-keyword">Nama barang (opsional)</label>
    <input class="field__input" id="item-keyword" name="item" type="search" value="${esc(
    item
  )}" placeholder="mis. kopi;teh — pisahkan dengan titik koma" autocomplete="off" spellcheck="false">
    <p class="field__hint">Isi untuk melihat rekap penjualan barang itu. XLSX hanya memuat barang yang cocok.</p>
  </div>`;
}

function filterMarkup(report) {
  if (!report.dateType && !report.dateRange) return '';

  const { from, to } = reportFilters(report.id);
  const branches = reportBranchSelection(report);
  const isSingle = report.dateType === 'single';

  if (isSingle) {
    return `<form class="filters" data-report="${esc(report.id)}" data-type="single">
      ${dateFieldMarkup('to', 'Per tanggal', to)}
      ${branchPickerMarkup(report, branches)}
      ${itemFilterMarkup(report)}
      <div class="filters__actions">
        <button type="submit" class="btn">Terapkan</button>
        <button type="button" class="btn btn--quiet" data-action="reset-range" data-report="${esc(report.id)}">Reset</button>
        ${displayControlsMarkup(report)}
      </div>
    </form>`;
  }

  return `<form class="filters" data-report="${esc(report.id)}" data-type="range">
    ${dateFieldMarkup('from', 'Dari tanggal', from)}
    ${dateFieldMarkup('to', 'Sampai tanggal', to)}
    ${branchPickerMarkup(report, branches)}
    ${itemFilterMarkup(report)}
    <div class="filters__actions">
      <button type="submit" class="btn">Terapkan</button>
      <button type="button" class="btn btn--quiet" data-action="reset-range" data-report="${esc(report.id)}">Reset</button>
      ${displayControlsMarkup(report)}
    </div>
  </form>`;
}

const rowColumnValue = (report, row, index) =>
  (Array.isArray(row) ? row[index] : row[report.columns[index]]) ?? '';

// Kunci urut tanggal: menerima "29 Nov 2026", yyyy-mm-dd, dan dd/mm/yyyy.
const MONTH_KEY = {
  jan: 0, feb: 1, mar: 2, apr: 3,
  mei: 4, may: 4, jun: 5, jul: 6,
  agu: 7, aug: 7, sep: 8, okt: 9, oct: 9,
  nov: 10, des: 11, dec: 11
};

function dateSortKey(value) {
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

// Dipakai dua tempat: baris subtotal di tabel dan rekap ringkas di kepala
// kartu cabang. Satu sumber supaya angkanya tidak bisa berbeda.
function groupRowsByDate(report, rows, matches) {
  const numberIndex = report.invoiceDetail
    ? report.columns.findIndex((column) => column.toLowerCase().includes('nomor faktur'))
    : -1;
  const dateIndex = report.columns.findIndex((column) => column.trim().toLowerCase() === 'tanggal');
  if (!matches || dateIndex < 0) return [];

  const groups = new Map();
  for (const row of rows) {
    const date = String(rowColumnValue(report, row, dateIndex)).trim();
    if (!groups.has(date)) groups.set(date, { date, rows: [], quantity: 0, amount: 0 });
    const group = groups.get(date);
    group.rows.push(row);

    const number = numberIndex >= 0 ? String(rowColumnValue(report, row, numberIndex)) : '';
    const match = matches.get(number);
    if (!match) continue;
    group.quantity += Number(match.quantity) || 0;
    group.amount += Number(match.total) || 0;
  }
  // Urut dari tanggal terlama ke terbaru supaya chip terbaca kiri → kanan.
  return [...groups.values()].sort((left, right) => dateSortKey(left.date) - dateSortKey(right.date));
}

function tableMarkup(report, rows, options = {}) {
  const numberIndex = report.invoiceDetail
    ? report.columns.findIndex((column) => {
        const label = column.toLowerCase();
        return label.includes('nomor faktur') || /no[ ._-]*faktur/.test(label);
      })
    : -1;
  const totalIndex = report.columns.findIndex((column) => column.trim().toLowerCase() === 'total');
  const dateIndex = report.columns.findIndex((column) => column.trim().toLowerCase() === 'tanggal');
  const matches = options.matches ?? null;
  const withItems = Boolean(matches) && totalIndex >= 0;

  // Saat filter barang aktif, kolom setelah Total (sisa tagihan, status) tidak
  // dipakai. Gantinya: barang yang cocok, qty, harga satuan, dan total harga.
  const headers = [];
  for (const [index, column] of report.columns.entries()) {
    if (withItems && index === totalIndex) {
      headers.push('Barang', 'Qty', 'Harga satuan', 'Total harga');
      break;
    }
    headers.push(column);
  }

  const head = headers.map((column) => `<th scope="col">${esc(column)}</th>`).join('');
  const rowValue = (row, index) => rowColumnValue(report, row, index);
  const renderRow = (row) => {
    const number = numberIndex >= 0 ? String(rowValue(row, numberIndex)) : '';
    const isCashTotalRow =
      report.id === 'neraca-kas' &&
      rowValue(row, 0) === 'Total Kas dan Setara Kas' &&
      rowValue(row, 2) === 'Induk';
    const match = withItems ? matches.get(number) : null;
    const cells = [];

    for (const [index] of report.columns.entries()) {
      const value = rowValue(row, index);

      if (withItems && index === totalIndex) {
        const unitPrice = match?.quantity ? match.total / match.quantity : '';
        cells.push(`<td class="recap__items">${esc(match?.names ?? '')}</td>`);
        cells.push(`<td class="recap__num">${match ? esc(formatQuantity(match.quantity)) : ''}</td>`);
        cells.push(`<td class="recap__num">${unitPrice === '' ? '' : esc(formatAmount(unitPrice))}</td>`);
        cells.push(`<td class="recap__num">${match ? esc(formatAmount(match.total)) : ''}</td>`);
        break;
      }

      if (index === numberIndex && options.branchId && value) {
        const purchaseInvoiceId =
          report.purchaseInvoiceDetail && Array.isArray(row) ? row[report.columns.length]?.accurateId ?? '' : '';
        cells.push(
          `<td><button type="button" class="table__link" data-action="open-invoice" data-purchase="${report.purchaseInvoiceDetail ? 'true' : 'false'}" data-purchase-invoice-id="${esc(
            purchaseInvoiceId
          )}" data-branch="${esc(
            options.branchId
          )}" data-branch-name="${esc(options.branchName ?? '')}" data-number="${esc(value)}">${esc(value)}</button></td>`
        );
      } else {
        cells.push(`<td>${esc(value)}</td>`);
      }
    }

    return `<tr${isCashTotalRow ? ' class="balance-sheet__total"' : ''}>${cells.join('')}</tr>`;
  };

  // Detail per cabang: kelompokkan baris per tanggal dan tutup tiap grup
  // dengan satu baris subtotal Qty + Total harga.
  const dailySubtotal = Boolean(options.branchId && withItems && dateIndex >= 0 && rows.length > 1);
  let body;

  if (dailySubtotal) {
    body = groupRowsByDate(report, rows, matches)
      .map((day) => {
        const cells = Array.from({ length: headers.length }, () => '');
        cells[dateIndex] = `<strong>Subtotal ${esc(day.date)}</strong>`;
        cells[totalIndex + 1] = esc(formatQuantity(day.quantity));
        cells[totalIndex + 3] = esc(formatAmount(day.amount));
        return `${day.rows.map(renderRow).join('')}
          <tr class="recap__subtotal">${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`;
      })
      .join('');
  } else {
    body = rows.map(renderRow).join('');
  }

  return `<div class="table-wrap"><table class="data-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function recapMarkup(report) {
  if (!report.itemRecap) return '';

  const keywords = parseItemKeywords(reportFilters(report.id).item);
  if (!keywords.length) return '';

  const chips = keywords.map((word) => `<span class="recap__chip">${esc(word)}</span>`).join('');
  const key = recapKey(report.id);

  if (state.recap.status === 'error' && state.recap.key === key) {
    return `<section class="recap recap--error">
      <div class="recap__head">
        <h2 class="recap__title">Rekap barang gagal dihitung</h2>
        <p class="recap__meta">${chips}</p>
      </div>
      <p class="recap__note">${esc(state.recap.error?.message ?? 'Coba terapkan ulang filter.')}</p>
      <pre class="panel__detail">${esc(
      state.recap.error?.detail ?? state.recap.error?.code ?? 'Tidak ada keterangan tambahan.'
    )}</pre>
    </section>`;
  }

  const data = activeRecap(report);
  if (!data) {
    return `<section class="recap" aria-busy="true">
      <div class="recap__head">
        <h2 class="recap__title">Rekap barang</h2>
        <p class="recap__meta">${chips}</p>
      </div>
      <p class="recap__note">Memuat isi cache…</p>
    </section>`;
  }

  const items = data.items ?? [];
  const warnings = [];
  const requestedFrom = reportFilters(report.id).from ?? '';

  for (const branch of data.branches ?? []) {
    if (branch.covered) continue;

    if (data.cacheSince && requestedFrom && requestedFrom < data.cacheSince) {
      warnings.push(
        `${branch.name} tidak masuk rekap: rentangnya dimulai sebelum cache (sejak ${formatShortDate(data.cacheSince)}).`
      );
    } else if (branch.cacheThrough) {
      warnings.push(
        `${branch.name} tidak masuk rekap: cache cabang ini baru sampai ${formatShortDate(branch.cacheThrough)}.`
      );
    } else {
      warnings.push(`${branch.name} tidak masuk rekap: belum ada cache untuk cabang ini.`);
    }
  }

  let pendingTotal = 0;
  for (const branch of data.branches ?? []) {
    if (branch.covered && branch.pendingItems > 0) pendingTotal += branch.pendingItems;
  }

  // Faktur yang sudah dicoba berkali-kali tapi tetap gagal dikeluarkan dari
  // antrean supaya tanda sementara tidak menyala selamanya; nomor dan pesan
  // dari Accurate tetap disebut karena rekap dihitung tanpa barang faktur itu.
  for (const branch of data.branches ?? []) {
    if (!branch.covered || !branch.failedItems) continue;

    const details = (branch.failedDetails ?? [])
      .map((entry) => (entry.error ? `${entry.number}: ${clip(entry.error, 120)}` : entry.number))
      .join('; ');
    warnings.push(
      `${branch.name}: ${branch.failedItems} faktur gagal ditarik rinciannya${details ? ` (${details})` : ''}. Rekap di bawah belum menghitung barang dari faktur itu; dicoba ulang otomatis nanti.`
    );
  }

  const syncing = state.recap.syncing === true;
  const stalled = state.recap.stalled === true;
  const syncError = state.recap.syncError ?? null;

  // Sisa antrean ditarik sendiri di latar belakang; yang ditampilkan cukup
  // penanda berjalan, tanpa tombol manual.
  const pendingLabel = pendingTotal.toLocaleString('id-ID');
  const progress =
    pendingTotal === 0
      ? ''
      : stalled
        ? `<p class="recap__note">Rincian ${pendingLabel} faktur belum bisa ditarik otomatis. Muat ulang halaman untuk mencoba lagi.</p>`
        : `<p class="recap__progress"><span class="recap__spinner" aria-hidden="true"></span>Menarik rincian ${pendingLabel} faktur… angka di bawah masih sementara.</p>`;

  if (syncError && !stalled) {
    warnings.push(`Penarikan lanjutan gagal: ${syncError.message}`);
  }

  const groups = new Map();
  for (const item of items) {
    const name = String(item.name ?? '');
    const key = name.trim().toLowerCase();
    const entry = groups.get(key) ?? { name, total: 0, quantity: 0 };

    entry.total += Number(item.total ?? 0);
    entry.quantity += Number(item.quantity ?? 0);
    if (name.length > entry.name.length) entry.name = name;
    groups.set(key, entry);
  }

  const grouped = [...groups.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'id'));

  const days = data.days ?? {};
  const multiDay = Object.values(days).some((list) => (list?.length ?? 0) > 1);

  const rows = grouped
    .map((group) => {
      const key = group.name.trim().toLowerCase();
      const dayList = days[key] ?? [];
      const expandable = dayList.length > 1;
      const caret = expandable ? '<span class="recap__caret" aria-hidden="true">&#9656;</span>' : '';
      const attrs = expandable
        ? ` class="recap__group" data-action="toggle-recap" data-recap-key="${esc(key)}" tabindex="0" role="button" aria-expanded="false"`
        : ' class="recap__group"';

      const detail = expandable ? dayList.map((day) => recapDayDetailMarkup(key, day)).join('') : '';

      return `<tr${attrs}>
          <td>${caret}${esc(group.name)}</td>
          <td class="recap__num">${esc(formatQuantity(group.quantity))}</td>
          <td class="recap__num">${esc(formatAmount(group.total))}</td>
        </tr>${detail}`;
    })
    .join('');

  const table = grouped.length
    ? `<div class="table-wrap"><table class="data-table">
        <thead><tr>
          <th scope="col">Nama barang</th>
          <th scope="col" class="recap__num">Qty</th>
          <th scope="col" class="recap__num">Total harga</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
      <p class="recap__note">${multiDay
      ? 'Nama barang yang sama digabung. Klik barisnya untuk melihat total per hari.'
      : 'Nama barang yang sama digabung.'
    }</p>`
    : syncing && pendingTotal > 0
      ? '<p class="recap__note">Belum ada barang yang cocok di cache; rincian faktur lain masih ditarik.</p>'
      : '<p class="recap__note">Tidak ada barang yang cocok pada rentang dan cabang ini.</p>';

  return `<section class="recap"${syncing ? ' aria-busy="true"' : ''}>
    <div class="recap__head">
      <div>
        <h2 class="recap__title">Rekap barang${syncing || pendingTotal > 0 ? ' <span class="recap__tag">sementara</span>' : ''
    }</h2>
        <p class="recap__meta">${chips}<span class="recap__dot">·</span>${grouped.length} barang<span class="recap__dot">·</span>${formatRupiah(
      data.totals?.total ?? 0
    )}</p>
      </div>
    </div>
    ${progress}
    ${table}
    ${warnings.length
      ? `<ul class="recap__warnings">${warnings.map((warning) => `<li>${esc(warning)}</li>`).join('')}</ul>`
      : ''
    }
  </section>`;
}

function branchRowSummary(report, rows, matches) {
  let totalQty = 0;
  let totalPrice = 0;
  let hasQty = false;

  const withMatches = Boolean(matches);
  const numberIndex = report.columns.findIndex((c) => c.toLowerCase().includes('nomor'));
  const totalIndex = report.columns.findIndex((c) => c.trim().toLowerCase() === 'total');
  const balanceIndex = report.id === 'neraca-kas'
    ? report.columns.findIndex((c) => c.trim().toLowerCase() === 'saldo')
    : -1;
  const qtyIndex = report.columns.findIndex((c) => c.toLowerCase().includes('qty') || c.toLowerCase().includes('kuantitas'));

  for (const row of rows) {
    if (balanceIndex >= 0) {
      if (rowColumnValue(report, row, 2) === 'Induk') {
        const val = rowColumnValue(report, row, balanceIndex);
        const n = Number(String(val ?? '').replace(/\./g, '').replace(',', '.'));
        if (Number.isFinite(n)) totalPrice += n;
      }
    } else if (withMatches && numberIndex >= 0) {
      const number = String((Array.isArray(row) ? row[numberIndex] : row[report.columns[numberIndex]]) ?? '');
      const match = matches.get(number);
      if (match) {
        if (match.quantity !== undefined && match.quantity !== null && Number.isFinite(Number(match.quantity))) {
          totalQty += Number(match.quantity);
          hasQty = true;
        }
        if (match.total !== undefined && match.total !== null && Number.isFinite(Number(match.total))) {
          totalPrice += Number(match.total);
        }
      }
    } else {
      if (qtyIndex >= 0) {
        const val = Array.isArray(row) ? row[qtyIndex] : row[report.columns[qtyIndex]];
        const n = Number(String(val ?? '').replace(/\./g, '').replace(',', '.'));
        if (Number.isFinite(n)) {
          totalQty += n;
          hasQty = true;
        }
      }
      if (totalIndex >= 0) {
        const val = Array.isArray(row) ? row[totalIndex] : row[report.columns[totalIndex]];
        const n = Number(String(val ?? '').replace(/\./g, '').replace(',', '.'));
        if (Number.isFinite(n)) {
          totalPrice += n;
        }
      }
    }
  }

  return { totalQty, totalPrice, hasQty, rowCount: rows.length };
}

const hasSummaryTotal = (report, total) => report.id === 'neraca-kas' ? total !== 0 : total > 0;

function allBranchesMarkup(report, data) {
  const groups = data.groups ?? [];
  const ok = data.summary?.ok ?? groups.filter((group) => !group.error).length;
  const total = data.summary?.total ?? groups.length;
  const failed = data.summary?.failed ?? total - ok;
  const rowCount = groups.reduce((sum, group) => sum + (group.rows?.length ?? 0), 0);

  if (!groups.length) {
    const { q, view, item } = reportFilters(report.id);
    if (view || String(q ?? '').trim() || parseItemKeywords(item).length) {
      return `<div class="panel__label">Kosong</div>
        <h2 class="panel__title">Tidak ada baris yang cocok</h2>
        <p class="panel__text">${report.displaySearch === false
          ? 'Pilih cabang lain pada dropdown di atas.'
          : 'Ubah kata kunci pencarian, nama barang, atau pilih cabang lain pada dropdown di atas.'
        }</p>`;
    }

    if (data.fetchedGroupCount > 0) {
      return `<div class="panel__label">Kosong</div>
        <h2 class="panel__title">Tidak ada data pada periode ini</h2>
        <p class="panel__text">Cabang yang dipilih tidak mengembalikan baris. Coba tanggal lain atau pilih cabang lain, lalu klik Terapkan.</p>`;
    }

    return `<div class="panel__label">Kosong</div>
      <h2 class="panel__title">Belum ada cabang yang bisa ditarik</h2>
      <p class="panel__text">Permintaan semua cabang tidak mengembalikan satu cabang pun. Isi ACCURATE_BRANCHES di environment server.</p>`;
  }

  let grandTotalQty = 0;
  let grandTotalPrice = 0;
  let grandHasQty = false;

  const blocks = groups
    .map((group) => {
      if (group.error) {
        return `<div class="branch-group branch-group--error">
          <div class="branch-group__head">
            <h2 class="branch-group__name">${esc(group.name)}</h2>
            <span class="branch-group__meta">Gagal · ${esc(group.error.code ?? 'ACCURATE_UNKNOWN')}</span>
          </div>
          <div class="branch-group__content">
            <p class="branch-group__text">${esc(group.error.message ?? 'Data cabang ini gagal ditarik.')}</p>
            <pre class="panel__detail">${esc(group.error.detail ?? group.error.code ?? 'Tidak ada keterangan tambahan.')}</pre>
          </div>
        </div>`;
      }

      const rows = group.rows ?? [];
      const matches = recapMatches(report, group.id);
      const summary = branchRowSummary(report, rows, matches);

      if (summary.hasQty) {
        grandTotalQty += summary.totalQty;
        grandHasQty = true;
      }
      grandTotalPrice += summary.totalPrice;

      const qtyBadge = summary.hasQty
        ? `<span class="branch-stat branch-stat--qty"><strong>${formatQuantity(summary.totalQty)}</strong> Qty</span>`
        : '';
      const totalBadge = hasSummaryTotal(report, summary.totalPrice)
        ? `<span class="branch-stat branch-stat--total"><strong>${formatRupiah(summary.totalPrice)}</strong></span>`
        : '';
      const rowsBadge = `<span class="branch-stat branch-stat--rows">${rows.length} baris</span>`;

      const stats = (report.id === 'neraca-kas'
        ? [rowsBadge, totalBadge]
        : [qtyBadge, totalBadge, rowsBadge]
      ).filter(Boolean).join('<span class="branch-stat__sep">·</span>');
      const dayGroups = groupRowsByDate(report, rows, matches);
      const dayStrip = dayGroups.length
        ? `<div class="branch-group__days" aria-label="Subtotal per tanggal">
            ${dayGroups
              .map(
                (day) => `<span class="branch-day">
                  <strong>${esc(formatShortDate(day.date))}</strong>
                  <span>${esc(formatQuantity(day.quantity))} Qty</span>
                  <span>${esc(formatRupiah(day.amount))}</span>
                </span>`
              )
              .join('')}
          </div>`
        : '';

      return `<div class="branch-group" data-branch-id="${esc(group.id)}">
        <div class="branch-group__head" data-action="toggle-branch">
          <div class="branch-group__title-area">
            <h2 class="branch-group__name">${esc(group.name)}</h2>
            <div class="branch-group__stats">${stats}</div>
          </div>
          ${rows.length
            ? `<button type="button" class="btn btn--quiet btn--small branch-group__toggle" data-action="toggle-branch" aria-expanded="false">
                <span class="branch-group__toggle-label">Buka detail</span>
                <span class="branch-group__toggle-icon" aria-hidden="true">&darr;</span>
              </button>`
            : '<span class="branch-group__meta">Kosong</span>'
          }
        </div>
        ${dayStrip}
        ${rows.length
          ? `<div class="branch-group__content" hidden>
              ${tableMarkup(report, rows, {
                branchId: group.id,
                branchName: group.name,
                matches
              })}
            </div>`
          : ''
        }
      </div>`;
    })
    .join('');

  const grandQtyText = grandHasQty ? ` · ${formatQuantity(grandTotalQty)} Qty` : '';
  const grandTotalText = hasSummaryTotal(report, grandTotalPrice) ? ` · ${formatRupiah(grandTotalPrice)}` : '';
  const label = failed
    ? `${ok} dari ${total} cabang, ${failed} gagal, ${rowCount} baris${grandQtyText}${grandTotalText}`
    : `${ok} dari ${total} cabang, ${rowCount} baris${grandQtyText}${grandTotalText}`;

  return `<div class="panel__bar">
      <span class="panel__label">${esc(label)}</span>
      <div class="panel__bar-actions">
        <button type="button" class="btn btn--quiet btn--small" data-action="toggle-all-branches" data-state="closed">Buka semua detail</button>
        <button type="button" class="btn btn--quiet btn--small" data-action="retry" data-report="${report.id}">Muat ulang semua cabang</button>
        ${exportButton(report)}
      </div>
    </div>
    ${blocks}`;
}

const exportButton = (report) => {
  const withDetail = report.itemDetail !== false;
  const label = report.daily
    ? 'Unduh Daily XLSX'
    : withDetail
      ? 'Unduh XLSX + Rincian Barang'
      : report.xlsx
        ? 'Unduh XLSX'
        : 'Unduh CSV';
  // Faktur penjualan belum lunas juga bisa diunduh sebagai JPG per cabang
  // dalam satu ZIP, untuk dibagikan lewat chat tanpa membuka Excel. Tombol
  // Kirim WA menyiapkan teks + nomor Store Leader; pengiriman tetap manual.
  const jpgButton = report.id === 'faktur-belum-lunas'
    ? `<button type="button" class="btn btn--quiet btn--small" data-action="export-jpg" data-report="${esc(
      report.id
    )}" id="btn-export-jpg">Unduh JPG per Cabang</button>
      <button type="button" class="btn btn--quiet btn--small" data-action="open-wa" data-report="${esc(
      report.id
    )}" id="btn-wa">Kirim WA</button>`
    : '';
  return `<button type="button" class="btn btn--quiet btn--small" data-action="${withDetail ? 'export-detailed' : 'export-plain'
    }" data-report="${esc(report.id)}" id="btn-export">${label}</button>${jpgButton}`;
};

function panelMarkup(report) {
  const panel = state.panel;

  if (panel.status === 'loading') {
    // Rekap dari cache dimulai bersamaan dengan daftar faktur, jadi isinya
    // bisa tampil lebih dulu tanpa menunggu semua cabang selesai.
    const recap =
      report.itemRecap && parseItemKeywords(reportFilters(report.id).item).length ? recapMarkup(report) : '';

    return `<div class="panel__label">Menarik data</div>
      <div class="loading" role="status">
        <span class="loading__track" aria-hidden="true"><span class="loading__bar"></span></span>
        <span>${panel.progress ? esc(panel.progress) : `Menghubungi Accurate.id untuk ${esc(report.title.toLowerCase())} di ${esc(reportScope(report))}`}</span>
      </div>
      ${recap}`;
  }

  if (panel.status === 'error') {
    const error = panel.error;
    return `<div class="panel__label">Gagal</div>
      <h2 class="panel__title">Data gagal ditarik</h2>
      <p class="panel__text">${esc(error.message)}</p>
      <pre class="panel__detail">${esc(error.detail ?? error.code ?? 'Tidak ada keterangan tambahan.')}</pre>
      <div class="panel__actions">
        ${state.branch ? `<button type="button" class="btn" data-action="retry" data-report="${report.id}">Coba lagi</button>` : ''}
        <button type="button" class="btn btn--quiet" data-action="open-connect">Cara menghubungkan Accurate</button>
      </div>`;
  }

  if (panel.status === 'ready') {
    const data = applyDisplay(panel.data ?? { mode: 'single', rows: [] }, report);
    const recap = recapMarkup(report);
    const waitingRecap =
      report.itemRecap && parseItemKeywords(reportFilters(report.id).item).length > 0 && !activeRecap(report);

    // Daftar faktur belum disaring selama rekap dimuat; menampilkannya dulu
    // akan terbaca seolah semua faktur memuat barang yang dicari.
    if (waitingRecap) {
      const failed = state.recap.status === 'error' && state.recap.key === recapKey(report.id);

      return `${recap}
        <div class="panel__label">${failed ? 'Rekap gagal' : 'Menunggu rekap'}</div>
        <p class="panel__text">${failed
          ? 'Daftar faktur disembunyikan sampai rekap barang berhasil dihitung. Perbaiki kata kunci atau terapkan ulang filter.'
          : 'Daftar faktur akan tampil setelah rekap barang selesai dihitung.'
        }</p>`;
    }

    if (data.mode === 'all') return `${recap}${allBranchesMarkup(report, data)}`;

    const rows = data.rows ?? [];
    if (!rows.length) {
      const { q, view, item } = reportFilters(report.id);
      const filtered = view || String(q ?? '').trim() || parseItemKeywords(item).length;
      const emptyText = report.displaySearch === false
        ? 'Pilih cabang lain pada dropdown di atas.'
        : 'Ubah kata kunci pencarian, nama barang, atau pilih cabang lain pada dropdown di atas.';

      return `${recap}<div class="panel__label">Kosong</div>
        <h2 class="panel__title">${filtered ? 'Tidak ada baris yang cocok' : 'Tidak ada baris pada periode ini'}</h2>
        <p class="panel__text">${filtered
          ? emptyText
          : 'Accurate.id merespons, tetapi laporan ini tidak mengembalikan data untuk periode yang diminta.'
        }</p>
        <div class="panel__actions">
          <button type="button" class="btn btn--quiet" data-action="retry" data-report="${report.id}">Muat ulang</button>
        </div>`;
    }

    const summary = branchRowSummary(report, rows, recapMatches(report, state.branch));
    const qtyText = summary.hasQty ? ` · ${formatQuantity(summary.totalQty)} Qty` : '';
    const totalText = hasSummaryTotal(report, summary.totalPrice) ? ` · ${formatRupiah(summary.totalPrice)}` : '';
    const statsLabel = `${rows.length} baris${qtyText}${totalText}`;

    return `${recap}<div class="panel__bar">
        <span class="panel__label">${esc(statsLabel)}</span>
        ${exportButton(report)}
      </div>
      ${tableMarkup(report, rows, {
      branchId: state.branch,
      branchName: branchName() || state.branch,
      matches: recapMatches(report, state.branch)
    })}`;
  }

  const isSingle = report.dateType === 'single';
  const instruction = isSingle
    ? `Tentukan <strong>Per tanggal</strong> pada form di atas, lalu klik tombol <strong>Terapkan</strong> untuk menarik data ${esc(
      report.title.toLowerCase()
    )} di ${esc(reportScope(report))}.`
    : `Tentukan <strong>Dari tanggal</strong> dan <strong>Sampai tanggal</strong> pada form di atas, lalu klik tombol <strong>Terapkan</strong> untuk menarik data ${esc(
      report.title.toLowerCase()
    )} di ${esc(reportScope(report))}.`;

  return `<div class="panel__label">${isSingle ? 'Menunggu tanggal' : 'Menunggu input tanggal'}</div>
    <h2 class="panel__title">${isSingle ? 'Pilih tanggal posisi laporan' : 'Pilih rentang tanggal untuk menampilkan data'}</h2>
    <p class="panel__text">${state.branch ? instruction : 'Pilih cabang terlebih dahulu.'}</p>`;
}

function paintPanel(report) {
  const panel = document.getElementById('data-panel');
  if (panel) panel.innerHTML = panelMarkup(report);
}

function renderDetail(id) {
  const report = reportById(id);

  // User kedua yang membuka tautan laporan di luar izinnya tidak diberi halaman kosong.
  if (report && !canOpenReport(id)) {
    main.innerHTML = `<div class="layout layout--single">
      <div class="view__head"><h1 class="view__title" tabindex="-1">Tidak punya akses</h1></div>
      <div class="state">
        <p class="state__text">Akun ini tidak memiliki akses ke laporan tersebut.</p>
        <div class="panel__actions"><a class="btn" href="#/gross-profit">Buka Gross Profit</a></div>
      </div>
    </div>`;
    return;
  }

  if (!report) {
    main.innerHTML = `<div class="layout layout--single">
      <div class="view__head"><h1 class="view__title" tabindex="-1">Laporan tidak ditemukan</h1></div>
      <div class="state">
        <p class="state__text">Alamat ini tidak cocok dengan laporan mana pun di daftar.</p>
        <div class="panel__actions"><a class="btn" href="#/">Kembali ke daftar laporan</a></div>
      </div>
    </div>`;
    return;
  }

  // Jurnal punya halaman sendiri: input statement, review, lalu ekspor.
  // Modulnya dipisah supaya app.js tetap urusan katalog dan laporan baca-saja.
  if (report.custom === 'audit') {
    renderAuditPage(main);
    return;
  }

  if (report.custom === 'refund') {
    renderRefundPage(main);
    return;
  }

  if (report.custom === 'bulk-transfer') {
    renderBulkTransferPage(main);
    return;
  }

  if (report.custom === 'transaction-marker') {
    renderTransactionMarkerPage(main);
    return;
  }

  if (report.custom === 'netzme') {
    renderNetzmePage(main);
    return;
  }

  if (report.custom === 'slip-gaji') {
    renderSlipGajiPage(main);
    return;
  }

  if (report.custom === 'settle-invoices') {
    renderSettleInvoicesPage(main);
    return;
  }

  if (report.custom === 'recurring-journal') {
    renderRecurringJournalPage(main);
    return;
  }

  if (report.custom === 'journal') {
    renderJournalPage(main);
    return;
  }

  if (report.custom === 'mflash-care') {
    renderMflashCarePage(main);
    return;
  }

  if (report.custom === 'purchase') {
    renderPurchasePage(main);
    return;
  }

  if (report.custom === 'gross-profit') {
    renderGrossProfitPage(main);
    return;
  }

  if (report.custom === 'sales-return') {
    renderSalesReturnPage(main);
    return;
  }

  if (report.custom === 'vendors') {
    renderVendorsPage(main);
    return;
  }

  if (report.custom === 'bagi-hasil') {
    renderBagiHasilPage(main);
    return;
  }

  main.innerHTML = `<div class="detail">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="${listHash()}" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">${esc(report.title)}</h1>
      </div>
    </div>
    <div class="detail__body">
      ${filterMarkup(report)}
      <div class="panel" id="data-panel" aria-live="polite"></div>
    </div>
  </div>`;

  initDatePickers(main);
  paintPanel(report);
}

/* ---------- routing and events ---------- */

function renderTopbar(route) {
  const topbar = document.getElementById('appTopbar');
  if (!topbar) return;

  if (route.view !== 'detail') {
    topbar.hidden = true;
    topbar.innerHTML = '';
    document.body.classList.remove('has-topbar');
    return;
  }

  const report = reportById(route.id);
  const group = report ? groupLabel(report.group) : 'Laporan';
  topbar.hidden = false;
  topbar.innerHTML = `<nav class="topbar-crumbs" aria-label="Breadcrumb">
      <a href="${listHash()}">Beranda</a>
      <span class="topbar-sep" aria-hidden="true">/</span>
      <span>${esc(group)}</span>
      <span class="topbar-sep" aria-hidden="true">/</span>
      <strong>${esc(report?.title ?? 'Tidak ditemukan')}</strong>
    </nav>
    <div class="topbar-right">
      <span class="status"><span class="status__dot" aria-hidden="true"></span><span id="status-text">Belum tersambung ke Accurate.id</span></span>
      <button type="button" class="type-logout" data-action="logout"${state.sessionEnabled ? '' : ' hidden'}>Keluar</button>
    </div>`;
  document.body.classList.add('has-topbar');
}

function render() {
  state.panel = { status: 'idle' };
  state.recap = { status: 'idle' };
  const route = currentRoute();
  renderTopbar(route);
  state.group =
    route.view === 'list'
      ? route.group ?? 'favorit'
      : state.group;

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'audit')) {
    disposeAuditPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'refund')) {
    disposeRefundPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'bulk-transfer')) {
    disposeBulkTransferPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'mflash-care')) {
    disposeMflashCarePage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'transaction-marker')) {
    disposeTransactionMarkerPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'netzme')) {
    disposeNetzmePage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'slip-gaji')) {
    disposeSlipGajiPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'settle-invoices')) {
    disposeSettleInvoicesPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'recurring-journal')) {
    disposeRecurringJournalPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'journal')) {
    disposeJournalPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'purchase')) {
    disposePurchasePage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'gross-profit')) {
    disposeGrossProfitPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'sales-return')) {
    disposeSalesReturnPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'vendors')) {
    disposeVendorsPage();
  }

  if (!(route.view === 'detail' && reportById(route.id)?.custom === 'bagi-hasil')) {
    disposeBagiHasilPage();
  }

  if (route.view === 'detail') {
    document.body.classList.add('in-detail');
    const report = reportById(route.id);
    document.title = report ? `${report.title} · Finance MGI` : 'Laporan tidak ditemukan · Finance MGI';
    renderDetail(route.id);
  } else {
    document.body.classList.remove('in-detail');
    document.title = 'Finance MGI';
    renderList();
  }

  window.scrollTo(0, 0);

  const heading = main.querySelector('h1');
  if (heading) heading.focus({ preventScroll: true });
}

const formatQuantity = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(number);
};

async function logout() {
  try {
    await fetch('/api/session', { method: 'POST' });
  } finally {
    location.replace('/login.html');
  }
}

async function openInvoiceDetail(branchId, branchNameValue, number, purchase = false, purchaseInvoiceId = '') {
  if (!invoiceDialog || !invoiceBody) return;

  const requestId = ++invoiceRequestId;
  const title = invoiceDialog.querySelector('#invoice-title');
  if (title) title.textContent = `Rincian faktur ${purchase ? 'pembelian' : 'penjualan'} ${number}`;
  invoiceBody.innerHTML = '<p class="panel__text">Menarik rincian faktur...</p>';
  if (!invoiceDialog.open) invoiceDialog.showModal();

  try {
    const detail = await fetchInvoice(branchId, number, { purchase, id: purchaseInvoiceId });
    if (requestId !== invoiceRequestId) return;

    const invoice = detail.invoice ?? {};
    const items = Array.isArray(detail.items) ? detail.items : [];

    const subtotal = Number(invoice.subtotal ?? invoice.total ?? 0);
    const discount = Number(invoice.discount ?? 0);
    const discountPercent = String(invoice.discountPercent ?? '').trim();
    const discountText = discountPercent
      ? `${formatRupiah(discount)} (${discountPercent}%)`
      : formatRupiah(discount);
    const owing = Number(invoice.owing ?? 0);
    const owingText = owing > 0 ? formatRupiah(owing) : 'Lunas';
    const owingClass = owing > 0 ? 'invoice-total--owing' : 'invoice-total--paid';

    const meta = `<dl class="invoice-meta">
      <div><dt>Cabang</dt><dd>${esc(branchNameValue || branchId)}</dd></div>
      <div><dt>Nomor faktur</dt><dd>${esc(invoice.number ?? number)}</dd></div>
      <div><dt>${purchase ? 'Pemasok' : 'Pelanggan'}</dt><dd>${esc(invoice.customer ?? '')}</dd></div>
      <div><dt>Tanggal</dt><dd>${esc(invoice.date ?? '')}</dd></div>
    </dl>`;

    const totals = `<div class="invoice-totals">
      <div class="invoice-total">
        <span class="invoice-total__label">Sub Total</span>
        <span class="invoice-total__value">${esc(formatRupiah(subtotal))}</span>
      </div>
      <div class="invoice-total">
        <span class="invoice-total__label">Diskon</span>
        <span class="invoice-total__value">${esc(discountText)}</span>
      </div>
      <div class="invoice-total">
        <span class="invoice-total__label">Total Faktur</span>
        <span class="invoice-total__value">${esc(formatRupiah(invoice.total ?? 0))}</span>
      </div>
      <div class="invoice-total ${owingClass}">
        <span class="invoice-total__label">${purchase ? 'Utang' : 'Piutang'}</span>
        <span class="invoice-total__value">${esc(owingText)}</span>
      </div>
    </div>`;

    const table = items.length
      ? `<div class="table-wrap"><table class="data-table">
          <thead><tr><th scope="col">Kode</th><th scope="col">Nama barang</th><th scope="col">Qty</th><th scope="col">Satuan</th><th scope="col">Harga</th><th scope="col">Diskon</th><th scope="col">Total</th></tr></thead>
          <tbody>${items
        .map((item) => {
          const itemPercent = String(item.discountPercent ?? '').trim();
          const itemDiscount = itemPercent
            ? `${formatAmount(item.discount ?? 0)} (${itemPercent}%)`
            : formatAmount(item.discount ?? 0);

          return `<tr><td>${esc(item.code)}</td><td>${esc(item.name)}</td><td>${esc(
            formatQuantity(item.quantity)
          )}</td><td>${esc(item.unit)}</td><td>${esc(formatAmount(item.price))}</td><td>${esc(
            itemDiscount
          )}</td><td>${esc(formatAmount(item.total))}</td></tr>`;
        })
        .join('')}</tbody>
        </table></div>`
      : '<p class="panel__text">Tidak ada item pada faktur ini.</p>';

    invoiceBody.innerHTML = `${meta}${totals}${table}`;
  } catch (error) {
    if (requestId !== invoiceRequestId) return;
    invoiceBody.innerHTML = `<p class="panel__text">${esc(error.message)}</p><pre class="panel__detail">${esc(
      error.detail ?? error.code ?? 'Tidak ada keterangan tambahan.'
    )}</pre>`;
  }
}

// Tarikan lanjutan dijalankan di latar belakang setelah cache tampil. Set
// mencegah dua permintaan untuk filter yang sama berjalan bersamaan.
const recapSyncing = new Set();

// Sisa antrean setelah tarikan pertama dilanjutkan sendiri tanpa perlu klik.
// Jumlah putaran tidak dibatasi: rantai berhenti sendiri saat antrean habis.
// Kalau satu putaran tidak menghasilkan apa pun, jedanya diperpanjang dan
// rantai dihentikan setelah beberapa kali supaya tab yang ditinggal tidak
// menembak server terus-menerus.
const recapStalls = new Map();
const RECAP_AUTO_DELAY_MS = 600;
const RECAP_RETRY_DELAY_MS = 4_000;
const RECAP_MAX_STALLS = 3;

// Rekap barang dihitung di server dari cache. Tahap pertama menampilkan isi
// cache apa adanya, lalu tahap kedua menarik rincian yang belum ada dan
// memperbarui panel tanpa perlu klik Terapkan lagi.
async function loadRecap(report, { silent = false } = {}) {
  const filters = reportFilters(report.id);
  const keywords = parseItemKeywords(filters.item);

  if (!report.itemRecap || !keywords.length) {
    state.recap = { status: 'idle' };
    return;
  }

  const key = recapKey(report.id);
  const active = () => recapKey(report.id) === key;
  if (state.recap.key && state.recap.key !== key) recapStalls.delete(state.recap.key);
  if (!silent) {
    state.recap = { status: 'loading', key };
    if (detailVisible(report)) paintPanel(report);
  }

  let data;
  try {
    data = await fetchItemRecap({
      branches: filters.branches,
      from: filters.from,
      to: filters.to,
      q: keywords.join(';'),
      sync: false
    });
  } catch (error) {
    if (!active()) return;
    // Penyegaran diam-diam tidak boleh menghapus rekap yang sudah tampil.
    if (!silent) state.recap = { status: 'error', key, error };
    return;
  }

  if (!active()) return;

  const running = recapSyncing.has(key);
  const needsSync = recapNeedsSync(data);
  state.recap = { status: 'ready', key, data, syncing: running || needsSync };

  if (needsSync && !running) {
    await continueRecapSync(report, key);
  } else if (detailVisible(report)) {
    paintPanel(report);
  }
}

async function continueRecapSync(report, key = recapKey(report.id)) {
  if (recapSyncing.has(key)) return;
  if (state.recap.status !== 'ready' || state.recap.key !== key) return;
  // Filter sudah diganti tapi belum diterapkan: berhenti, jangan tarik data
  // yang tidak lagi cocok dengan kunci rekap.
  if (recapKey(report.id) !== key) return;

  const filters = reportFilters(report.id);
  const keywords = parseItemKeywords(filters.item);
  recapSyncing.add(key);
  state.recap = { ...state.recap, syncing: true, stalled: false, syncError: null };
  if (detailVisible(report)) paintPanel(report);

  try {
    const data = await fetchItemRecap({
      branches: filters.branches,
      from: filters.from,
      to: filters.to,
      q: keywords.join(';'),
      sync: true
    });
    if (recapKey(report.id) !== key) return;
    state.recap = { status: 'ready', key, data, syncing: false };
  } catch (error) {
    if (recapKey(report.id) !== key) return;
    state.recap = { ...state.recap, syncing: false, syncError: error };
  } finally {
    recapSyncing.delete(key);
  }

  if (detailVisible(report)) paintPanel(report);
  scheduleNextRecapRound(report, key);
}

// Satu permintaan server hanya sanggup menarik sebagian antrean (batas durasi
// fungsi), jadi sisa yang masih tertunda langsung dilanjutkan tanpa menunggu
// klik dan tanpa batas putaran. Rantai berhenti saat antrean habis; kalau satu
// putaran tidak menghasilkan apa pun, jedanya diperpanjang lalu dihentikan
// setelah beberapa percobaan (misalnya sesi Accurate sedang ditolak).
function scheduleNextRecapRound(report, key) {
  const data = state.recap.status === 'ready' && state.recap.key === key ? state.recap.data : null;
  if (!data) return;

  const pending = recapPending(data);
  if (pending === 0) {
    recapStalls.delete(key);
    return;
  }

  const processed = Number(data?.sync?.processed ?? 0);
  const failed = Number(data?.sync?.failed ?? 0);
  // Kegagalan tetap dihitung sebagai kemajuan: server mencatat percobaan per
  // faktur dan mengeluarkannya dari antrean setelah beberapa kali gagal.
  const progressed = !state.recap.syncError && (processed > 0 || failed > 0);

  if (progressed) {
    recapStalls.delete(key);
  } else {
    const stalls = (recapStalls.get(key) ?? 0) + 1;
    if (stalls > RECAP_MAX_STALLS) {
      recapStalls.delete(key);
      state.recap = { ...state.recap, syncing: false, stalled: true };
      if (detailVisible(report)) paintPanel(report);
      return;
    }
    recapStalls.set(key, stalls);
  }

  // Tetap tampil "sedang menarik" di antara putaran, supaya panel tidak
  // berkedip menunjukkan sisa antrean.
  state.recap = { ...state.recap, syncing: true };
  if (detailVisible(report)) paintPanel(report);
  setTimeout(
    () => continueRecapSync(report, key),
    progressed ? RECAP_AUTO_DELAY_MS : RECAP_RETRY_DELAY_MS
  );
}

async function retryReport(id) {
  const report = reportById(id);
  if (!report) return;

  if (!state.branch) {
    state.panel = {
      status: 'error',
      error: new ApiError(
        'BRANCH_REQUIRED',
        'Belum ada cabang yang bisa ditarik.',
        'Daftar cabang kosong. Isi ACCURATE_BRANCHES dan kredensial tiap cabang di environment Vercel, lalu muat ulang halaman ini.'
      )
    };
    paintPanel(report);
    return;
  }

  // Autosync hanya diperlukan laporan yang benar-benar membaca cache faktur,
  // dan hanya untuk cabang yang sedang dipakai laporan itu.
  if (id === 'faktur-penjualan') {
    const selected = reportFilters(id).branches;
    startAutoSync(
      selected?.length ? selected : state.branch && state.branch !== '*' ? [state.branch] : null,
      { reloadOnChange: false }
    );
  }

  state.panel = { status: 'loading' };
  state.recap = { status: 'idle' };
  paintPanel(report);

  // Tarik rekap dari cache berjalan paralel dengan daftar faktur supaya isi
  // yang sudah tersimpan tidak menunggu semua cabang selesai.
  if (report.itemRecap && parseItemKeywords(reportFilters(id).item).length) {
    loadRecap(report);
  }

  try {
    const filters = reportFilters(id);
    const data = report.daily
      ? await fetchDaily(filters.branches, filters.from, filters.to)
      : await fetchReport(id, state.branch, filters, report.branchPicker ? filters.branches : null);
    state.panel = { status: 'ready', data };
    state.connected = report.daily
      ? (data.groups ?? []).some((group) => !group.error)
      : data.mode === 'all'
        ? data.groups.some((group) => !group.error)
        : true;
  } catch (error) {
    state.panel = { status: 'error', error };
    state.connected = false;
  }

  updateStatus();
  const route = currentRoute();
  const visible = () => route.view === 'detail' && route.id === id;

  if (visible()) paintPanel(report);

  // Saat laporan dibaca, cache menyegarkan ekor tanggalnya dan bisa menandai
  // rincian barang perlu ditarik ulang. Setelah itu rekap dimuat lagi dari
  // cache supaya faktur yang baru diedit ikut masuk tanpa klik kedua.
  if (
    report.itemRecap &&
    parseItemKeywords(reportFilters(id).item).length &&
    state.recap.status === 'ready' &&
    !state.recap.syncing &&
    state.recap.key === recapKey(id)
  ) {
    loadRecap(report, { silent: true });
  }
}

const DETAIL_CACHE_TTL_MS = 15 * 60 * 1000;
const detailCache = new Map();

function readDetailCache(key) {
  const entry = detailCache.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    detailCache.delete(key);
    return undefined;
  }
  return entry.value;
}

function writeDetailCache(key, value) {
  if (value?.error) return;
  if (detailCache.size > 50_000) detailCache.delete(detailCache.keys().next().value);
  detailCache.set(key, { value, expiresAt: Date.now() + DETAIL_CACHE_TTL_MS });
}

async function pullInvoiceDetails(targetInvoices, onProgress) {
  const BATCH_SIZE = 50;
  // Batas Accurate dihitung per token/cabang, jadi semua cabang boleh bersamaan.
  const BRANCH_CONCURRENCY = 20;
  const MAX_RETRY_PASSES = 1;
  const details = new Map();

  const pending = [];
  for (const item of targetInvoices) {
    const key = `${item.branchId}:${item.number}`;
    const cached = readDetailCache(key);
    if (cached === undefined) pending.push(item);
    else details.set(key, cached);
  }

  let completed = targetInvoices.length - pending.length;
  if (onProgress) onProgress(completed, targetInvoices.length, 'Menarik rincian');

  const chunk = (items, size) => {
    const chunks = [];
    for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
    return chunks;
  };

  const byBranch = new Map();
  const queueBranch = (items) => {
    byBranch.clear();
    for (const item of items) {
      const numbers = byBranch.get(item.branchId) ?? [];
      numbers.push(item.number);
      byBranch.set(item.branchId, numbers);
    }
  };

  const pullBatch = async (branchId, numbers) => {
    let batch;
    try {
      batch = await fetchInvoices(branchId, numbers);
    } catch (error) {
      batch = new Map(numbers.map((number) => [number, { error: { message: error.message } }]));
    }

    for (const [number, value] of batch) {
      const key = `${branchId}:${number}`;
      details.set(key, value);
      writeDetailCache(key, value);
    }

    completed += numbers.length;
    if (onProgress) onProgress(completed, targetInvoices.length, 'Menarik rincian');
  };

  const pullAll = async () => {
    const branchIds = [...byBranch.keys()];
    let cursor = 0;

    const runners = Array.from({ length: Math.min(BRANCH_CONCURRENCY, branchIds.length) }, async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= branchIds.length) return;

        const branchId = branchIds[index];
        // Batch satu cabang dikerjakan berurutan supaya proses paralel per
        // token tetap di bawah batas Accurate (8) walau batch lain berjalan.
        for (const numbers of chunk(byBranch.get(branchId), BATCH_SIZE)) {
          await pullBatch(branchId, numbers);
        }
      }
    });

    await Promise.all(runners);
  };

  queueBranch(pending);
  await pullAll();

  for (let pass = 0; pass < MAX_RETRY_PASSES; pass += 1) {
    const failed = targetInvoices.filter((item) => {
      const value = details.get(`${item.branchId}:${item.number}`);
      return !value || value.error;
    });
    if (!failed.length) break;

    queueBranch(failed);
    completed = targetInvoices.length - failed.length;
    if (onProgress) onProgress(completed, targetInvoices.length, 'Mengulang rincian');
    await pullAll();
  }

  return details;
}

function exportReportXlsx(report, data, buttonEl) {
  const originalText = buttonEl ? buttonEl.textContent : 'Unduh XLSX';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Menyiapkan XLSX...';
  }

  try {
    const groups =
      data.mode === 'all'
        ? (data.groups ?? [])
          .filter((group) => !group.error)
          .map((group) => ({ name: group.name, rows: group.rows ?? [] }))
        : [{ name: branchName() || state.branch || 'Cabang', rows: data.rows ?? [] }];

    const filters = reportFilters(report.id);
    const asOf = filters.to ? arDateLabel(filters.to) : '';
    const isAp = String(report.id).includes('pembelian');
    const bytes = buildArWorkbook(report.columns, groups, {
      asOf,
      kind: isAp ? 'AP' : 'AR',
      owingLabel: isAp ? 'Utang' : 'Piutang',
      // AR penjualan dan AP pembelian memakai rumus Excel untuk operasi hitungnya.
      // All Data hanya untuk AR penjualan: gabungan semua cabang dalam satu tabel.
      formulas: report.id === 'faktur-belum-lunas' || report.id === 'faktur-pembelian-belum-lunas',
      allData: report.id === 'faktur-belum-lunas'
    });
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const selectedCount = Array.isArray(filters.branches) ? filters.branches.length : 0;
    const branchSlug = report.branchPicker
      ? selectedCount === state.branches.length
        ? 'semua-cabang'
        : `${selectedCount || 0}-cabang`
      : isAllBranches()
        ? 'semua-cabang'
        : state.branch || 'cabang';
    const todayIso = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `${report.id}_${branchSlug}_${todayIso}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    alert(`Gagal membuat XLSX: ${error.message}`);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}

// Kelompok cabang untuk ekspor/WA. Satu cabang memakai nama yang sedang
// dibuka; semua cabang memakai urutan group dari server supaya nomor berkas
// tetap mengikuti urutan pilihan cabang.
function reportGroups(report, data) {
  return data.mode === 'all'
    ? (data.groups ?? [])
      .filter((group) => !group.error)
      .map((group) => ({
        id: String(group.id ?? group.name ?? ''),
        name: group.name,
        rows: group.rows ?? []
      }))
    : [{
      id: String(state.branch || 'cabang'),
      name: branchName() || state.branch || 'Cabang',
      rows: data.rows ?? []
    }];
}

// ZIP berisi satu JPG per cabang. Isinya meniru sheet cabang pada XLSX:
// total piutang, piutang > 30 hari, lalu tabel faktur. Cabang tanpa faktur
// dilewati; cabang panjang dipecah per halaman (nama-1.jpg, nama-2.jpg).
// Satu .txt per cabang ikut dimasukkan supaya teks reminder tinggal disalin.
async function exportBranchJpg(reportId, buttonEl) {
  const report = reportById(reportId);
  const data = applyDisplay(state.panel.data, report);
  if (!report || !data) return;

  const originalText = buttonEl ? buttonEl.textContent : 'Unduh JPG per Cabang';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Menyiapkan JPG...';
  }

  try {
    const groups = reportGroups(report, data);

    const filters = reportFilters(report.id);
    const images = await buildArBranchImages(report.columns, groups, {
      asOf: filters.to ? arDateLabel(filters.to) : '',
      onProgress: (done, total) => {
        if (buttonEl) buttonEl.textContent = `Membuat JPG (${done}/${total})...`;
      }
    });

    if (!images.length) {
      alert('Tidak ada faktur untuk dibuatkan JPG.');
      return;
    }

    // Satu teks per cabang, diletakkan tepat setelah halaman JPG cabang itu.
    const encoder = new TextEncoder();
    const files = [];
    const textDone = new Set();
    for (const image of images) {
      files.push({ name: image.name, data: image.data });
      const key = String(image.branchId || image.branch);
      if (textDone.has(key) || !image.summary) continue;
      textDone.add(key);
      files.push({
        name: arTextFileName(image.summary.branch, image.summary.order, image.summary.padWidth),
        data: encoder.encode(waReminderText(image.summary))
      });
    }

    if (buttonEl) buttonEl.textContent = 'Mengemas ZIP...';
    const zip = buildZip(files);
    const selectedCount = Array.isArray(filters.branches) ? filters.branches.length : 0;
    const branchSlug =
      selectedCount === state.branches.length ? 'semua-cabang' : `${selectedCount || 0}-cabang`;
    const todayIso = new Date().toISOString().slice(0, 10);
    downloadBlob(
      new Blob([zip], { type: 'application/zip' }),
      `${report.id}_jpg_${branchSlug}_${todayIso}.zip`
    );
  } catch (error) {
    alert(`Gagal membuat JPG: ${error.message}`);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}

/* ---------- reminder WhatsApp per cabang ---------- */

// Ringkasan unik per cabang dari halaman JPG yang sudah disiapkan. Halaman
// kedua dan seterusnya memakai ringkasan yang sama.
function waSummaries() {
  const map = new Map();
  for (const page of waState.pages) {
    const key = String(page.branchId || page.branch);
    if (!map.has(key)) {
      map.set(key, { ...page.summary, key, pageCount: page.pageCount });
    }
  }
  return [...map.values()].sort((left, right) => left.order - right.order);
}

function waBranchList() {
  const list = [];
  const add = (id, name) => {
    const key = String(id ?? name ?? '').trim();
    if (!key || list.some((item) => item.id === key)) return;
    list.push({ id: key, name: String(name || key) });
  };

  for (const branch of state.branches) add(branch.id, branch.name);
  for (const group of waState.groups) add(group.id, group.name);
  for (const contact of waState.contacts.values()) add(contact.branch, contact.name);

  return list;
}

const waContactOf = (branchId) => waState.contacts.get(String(branchId)) ?? null;
const waIsSent = (branchId) => waState.sent.has(String(branchId));

function waDraftEntry(branch) {
  if (!waState.draft) waState.draft = new Map();
  if (!waState.draft.has(branch.id)) {
    const saved = waContactOf(branch.id);
    waState.draft.set(branch.id, {
      branch: branch.id,
      name: branch.name,
      phone: saved?.phone ?? ''
    });
  }
  return waState.draft.get(branch.id);
}

function waContactStatus(entry) {
  const raw = String(entry?.phone ?? '').trim();
  if (!raw) return { label: 'kosong', className: 'wa-contact-status--empty' };
  if (isValidWaPhone(raw)) return { label: 'siap', className: 'wa-contact-status--ok' };
  return { label: 'periksa', className: 'wa-contact-status--bad' };
}

async function loadWaContacts() {
  waState.contactStatus = 'loading';
  waState.contactMessage = 'Memuat nomor dari server...';
  renderWaBody();

  try {
    const payload = await fetchStoreLeaderWa();
    if (payload?.available === false) {
      waState.contactStatus = 'unavailable';
      waState.contactMessage =
        'Database server belum tersedia. Nomor bisa diisi sekarang, tetapi baru tersimpan setelah DATABASE_URL aktif.';
      waState.contacts = new Map();
    } else {
      const map = new Map();
      for (const row of payload?.rows ?? []) {
        const branch = String(row.branch ?? '').trim();
        if (!branch) continue;
        map.set(branch, {
          branch,
          name: String(row.name ?? branch),
          phone: String(row.phone ?? '')
        });
      }
      waState.contacts = map;
      waState.contactStatus = 'ready';
      waState.contactMessage = `${map.size} nomor tersimpan di server.`;
    }
    // Muat ulang dari server adalah sumber kebenaran; buang ketikan lama.
    waState.draft = null;
  } catch (error) {
    waState.contactStatus = 'error';
    waState.contactMessage = `${error.message}${error.detail ? ` ${error.detail}` : ''}`;
  }

  renderWaBody();
}

async function openWaDialog(reportId) {
  if (!waDialog || !waBody) return;

  const report = reportById(reportId);
  const data = report ? applyDisplay(state.panel.data, report) : null;
  if (!report || !data) {
    alert('Muat laporan Faktur penjualan belum lunas dulu.');
    return;
  }

  const groups = reportGroups(report, data);
  const filters = reportFilters(report.id);
  const asOf = filters.to ? arDateLabel(filters.to) : '';
  const pages = prepareArBranchPages(report.columns, groups, { asOf });

  if (!pages.length) {
    alert('Tidak ada faktur untuk diingatkan.');
    return;
  }

  if (waState.reportId !== report.id || waState.asOf !== asOf) waState.sent.clear();
  const groupKey = groups.map((group) => String(group.id)).join('|');
  if (waState.groupKey !== groupKey) waState.sent.clear();
  waState.reportId = report.id;
  waState.asOf = asOf;
  waState.groupKey = groupKey;
  waState.groups = groups;
  waState.pages = pages;
  waState.view = 'send';
  waState.showSent = false;
  waState.busy = '';
  waState.message = '';
  waState.importSummary = '';
  waState.importNotes = [];
  waState.draft = null;

  renderWaBody();
  if (!waDialog.open) waDialog.showModal();
  // Muat ulang tiap kali dibuka: admin lain bisa mengubah nomor, dan kegagalan
  // sebelumnya (mis. server belum siap) layak dicoba lagi.
  if (waState.contactStatus !== 'loading') await loadWaContacts();
}

function waSendMarkup() {
  const summaries = waSummaries();
  const sentCount = summaries.filter((summary) => waIsSent(summary.key)).length;
  const asOf = waState.asOf || 'tanpa tanggal';
  // Kartu yang sudah dicentang disembunyikan supaya daftar tinggal berisi
  // cabang yang belum dikirim. Tombol "Tampilkan terkirim" membalikkannya.
  const visible = waState.showSent
    ? summaries
    : summaries.filter((summary) => !waIsSent(summary.key));

  const cards = visible.map((summary) => {
    const contact = waContactOf(summary.key);
    const phone = contact?.phone ?? '';
    const text = waReminderText(summary);
    const sent = waIsSent(summary.key);
    const orderLabel = String(summary.order).padStart(summary.padWidth || 2, '0');

    return `<article class="wa-card${sent ? ' wa-card--sent' : ''}" data-branch="${esc(summary.key)}">
      <div class="wa-card__head">
        <div class="wa-card__title">
          <span class="wa-order">${esc(orderLabel)}</span>
          <span class="wa-branch">${esc(summary.branch)}</span>
          <span class="wa-phone${phone ? '' : ' wa-phone--empty'}">${
            phone ? esc(formatWaPhone(phone)) : 'Nomor belum diisi'
          }</span>
        </div>
        <label class="wa-check">
          <input type="checkbox" data-wa-sent data-branch="${esc(summary.key)}"${
            sent ? ' checked' : ''
          }>
          <span>Terkirim</span>
        </label>
      </div>
      <details class="wa-details">
        <summary>Lihat teks reminder</summary>
        <pre class="wa-text">${esc(text)}</pre>
      </details>
      <div class="wa-actions">
        <button type="button" class="btn btn--quiet btn--small" data-action="wa-copy" data-branch="${esc(
          summary.key
        )}">Salin Teks</button>
        <button type="button" class="btn btn--quiet btn--small" data-action="wa-copy-image" data-branch="${esc(
          summary.key
        )}">Salin Gambar</button>
        ${phone
          ? `<a class="btn btn--quiet btn--small" href="${esc(waLink(phone, text))}" target="_blank" rel="noopener">Buka WhatsApp</a>`
          : '<button type="button" class="btn btn--quiet btn--small" disabled title="Isi nomor lewat Atur Nomor">Buka WhatsApp</button>'
        }
        <button type="button" class="btn btn--quiet btn--small" data-action="wa-download" data-branch="${esc(
          summary.key
        )}">Unduh JPG</button>
      </div>
    </article>`;
  }).join('');

  const remaining = summaries.length - sentCount;
  const sentToggle = sentCount
    ? `<button type="button" class="btn btn--quiet btn--small" data-action="wa-toggle-sent">${
      waState.showSent ? 'Sembunyikan yang terkirim' : `Tampilkan terkirim (${sentCount})`
    }</button>`
    : '';

  const list = visible.length
    ? `<div class="wa-list">${cards}</div>`
    : `<p class="wa-empty">${
      remaining
        ? 'Tidak ada cabang yang cocok dengan filter ini.'
        : 'Semua cabang sudah ditandai terkirim.'
    }</p>`;

  return `<div class="wa-summary">
      <p class="wa-kicker">Reminder piutang · ${esc(asOf)}</p>
      <p class="wa-progress"><strong>${sentCount}/${summaries.length}</strong> cabang ditandai terkirim${
        waState.showSent || !sentCount ? '' : ` · ${remaining} tersisa`
      }</p>
      <p class="wa-hint">WhatsApp tidak mengizinkan lampiran terisi otomatis dari tautan. Jadi: klik <strong>Salin Gambar</strong>, buka WhatsApp, lalu tekan <strong>Ctrl+V</strong> di kolom chat — gambar menempel dengan teks sebagai keterangan. Bisa juga <strong>Unduh JPG</strong> lalu lampirkan manual.</p>
      ${sentToggle ? `<div class="wa-actions">${sentToggle}</div>` : ''}
    </div>
    ${list}`;
}

function waContactsMarkup() {
  const branches = waBranchList();
  const rows = branches.map((branch) => {
    const entry = waDraftEntry(branch);
    const status = waContactStatus(entry);
    return `<label class="wa-contact-row">
      <span class="wa-contact-name">${esc(branch.name)}</span>
      <input class="wa-contact-input" type="tel" inputmode="tel" autocomplete="off"
        data-wa-phone data-branch="${esc(branch.id)}" data-name="${esc(branch.name)}"
        value="${esc(entry.phone)}" placeholder="08xx / 628xx">
      <span class="wa-contact-status ${status.className}">${esc(status.label)}</span>
    </label>`;
  }).join('');

  const notes = waState.importNotes.length
    ? `<ul class="wa-notes">${waState.importNotes.map((note) => `<li>${esc(note)}</li>`).join('')}</ul>`
    : '';
  const importSummary = waState.importSummary
    ? `<p class="wa-import-summary">${esc(waState.importSummary)}</p>`
    : '';
  const status = waState.contactMessage
    ? `<p class="wa-server-note">${esc(waState.contactMessage)}</p>`
    : '';

  return `<div class="wa-summary">
      <p class="wa-kicker">Nomor Store Leader</p>
      <p class="wa-hint">Nomor disimpan di server Neon supaya semua perangkat admin memakai daftar yang sama. Kosongkan kolom untuk menghapus nomor cabang itu.</p>
    </div>
    <div class="wa-import">
      <label class="btn btn--quiet btn--small wa-file">Impor dari Kontak (.vcf)
        <input type="file" id="wa-vcf-input" accept=".vcf,text/vcard,text/x-vcard">
      </label>
      <span class="wa-muted">File dibaca di browser. Hanya nama kontak <strong>SL …</strong> yang dicocokkan; isi kontak tidak diunggah.</span>
    </div>
    ${importSummary}${notes}${status}
    <div class="wa-contact-list">${rows}</div>
    <div class="wa-actions">
      <button type="button" class="btn" data-action="wa-save"${waState.busy === 'save' ? ' disabled' : ''}>${
        waState.busy === 'save' ? 'Menyimpan...' : 'Simpan ke Server'
      }</button>
      <span class="wa-muted">${branches.length} cabang</span>
    </div>`;
}

function renderWaBody() {
  if (!waBody) return;
  const summaries = waSummaries();
  const contactsView = waState.view === 'contacts';
  const message = waState.message
    ? `<p class="wa-alert" role="status">${esc(waState.message)}</p>`
    : '';

  waBody.innerHTML = `<div class="wa-toolbar">
      <button type="button" class="btn btn--quiet btn--small" data-action="${
        contactsView ? 'wa-view-send' : 'wa-view-contacts'
      }">${contactsView ? 'Kembali ke daftar kirim' : 'Atur Nomor'}</button>
      <button type="button" class="btn btn--quiet btn--small" data-action="wa-export-all">Unduh semua JPG + TXT</button>
    </div>
    ${message}
    ${contactsView ? waContactsMarkup() : waSendMarkup()}`;

  // Tombol simpan dinonaktifkan saat proses; isi lain tetap bisa dibaca.
  if (!contactsView && !summaries.length) {
    waBody.innerHTML = '<p class="panel__text">Tidak ada faktur untuk diingatkan.</p>';
  }
}

async function copyWaText(branchId, buttonEl) {
  const summary = waSummaries().find((item) => item.key === String(branchId));
  if (!summary) return;
  const text = waReminderText(summary);

  try {
    await navigator.clipboard.writeText(text);
    flashButton(buttonEl, 'Tersalin');
    return;
  } catch {
    // Clipboard API bisa diblokir; jatuh ke textarea sementara.
  }

  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  try {
    area.select();
    document.execCommand('copy');
    flashButton(buttonEl, 'Tersalin');
  } catch {
    alert('Teks tidak bisa disalin otomatis. Buka "Lihat teks reminder" lalu salin manual.');
  } finally {
    document.body.removeChild(area);
  }
}

// WhatsApp tidak bisa menerima lampiran lewat wa.me, tetapi WhatsApp Web
// menerima gambar yang ditempel (Ctrl+V) ke kolom chat. Clipboard hanya
// menerima PNG, jadi JPEG hasil canvas dikonversi dulu. Cabang yang lebih dari
// satu halaman tetap bisa ditempel halaman pertama; sisanya lewat unduh.
async function jpegToPng(bytes) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return await new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Gambar gagal dikonversi.'))),
        'image/png'
      );
    });
  } finally {
    bitmap.close?.();
  }
}

async function copyWaImage(branchId, buttonEl) {
  const report = reportById(waState.reportId);
  const group = waState.groups.find((item) => String(item.id) === String(branchId));
  if (!report || !group) return;

  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    waState.message =
      'Browser ini belum bisa menyalin gambar ke clipboard. Pakai tombol Unduh JPG lalu lampirkan manual.';
    renderWaBody();
    return;
  }

  const originalText = buttonEl ? buttonEl.textContent : 'Salin Gambar';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Menyiapkan...';
  }

  let copied = false;
  try {
    const images = await buildArBranchImages(report.columns, [group], { asOf: waState.asOf });
    if (!images.length) {
      alert('Cabang ini tidak punya faktur.');
      return;
    }

    const png = await jpegToPng(images[0].data);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    copied = true;
    if (buttonEl) buttonEl.textContent = 'Gambar tersalin';
    if (images.length > 1) {
      waState.message = `${group.name}: halaman 1 tersalin (total ${images.length} halaman). Halaman lain lewat tombol Unduh JPG.`;
      renderWaBody();
    }
  } catch (error) {
    waState.message = `Gambar tidak bisa disalin otomatis (${error.message}). Pakai tombol Unduh JPG lalu lampirkan manual.`;
    renderWaBody();
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      if (copied) setTimeout(() => (buttonEl.textContent = originalText), 1500);
      else buttonEl.textContent = originalText;
    }
  }
}

async function downloadWaBranch(branchId, buttonEl) {
  const report = reportById(waState.reportId);
  const group = waState.groups.find((item) => String(item.id) === String(branchId));
  if (!report || !group) return;

  const originalText = buttonEl ? buttonEl.textContent : 'Unduh JPG';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Menyiapkan...';
  }

  try {
    const images = await buildArBranchImages(report.columns, [group], { asOf: waState.asOf });
    if (!images.length) {
      alert('Cabang ini tidak punya faktur.');
      return;
    }

    if (images.length === 1) {
      downloadBlob(new Blob([images[0].data], { type: 'image/jpeg' }), images[0].name);
      return;
    }

    const summary = images[0].summary;
    const textName = arTextFileName(summary.branch, summary.order, summary.padWidth);
    const zip = buildZip([
      ...images.map((image) => ({ name: image.name, data: image.data })),
      { name: textName, data: new TextEncoder().encode(waReminderText(summary)) }
    ]);
    downloadBlob(
      new Blob([zip], { type: 'application/zip' }),
      `${textName.replace(/\.txt$/, '')}.zip`
    );
  } catch (error) {
    alert(`Gagal membuat JPG: ${error.message}`);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}

async function saveWaContacts() {
  const branches = waBranchList();
  const rows = [];
  const invalid = [];

  for (const branch of branches) {
    const entry = waState.draft?.get(branch.id);
    const raw = String(entry?.phone ?? waContactOf(branch.id)?.phone ?? '').trim();
    if (!raw) continue;
    const phone = normalizeWaPhone(raw);
    if (!isValidWaPhone(phone)) {
      invalid.push(`${branch.name} (${raw})`);
      continue;
    }
    rows.push({ branch: branch.id, name: branch.name, phone });
  }

  if (invalid.length) {
    waState.message = `Nomor belum valid: ${invalid.join(', ')}. Perbaiki dulu sebelum disimpan.`;
    renderWaBody();
    return;
  }
  if (!rows.length) {
    waState.message = 'Isi minimal satu nomor sebelum disimpan.';
    renderWaBody();
    return;
  }

  waState.busy = 'save';
  waState.message = '';
  renderWaBody();

  try {
    const payload = await saveStoreLeaderWa(rows);
    const map = new Map();
    for (const row of payload?.rows ?? []) {
      const branch = String(row.branch ?? '').trim();
      if (!branch) continue;
      map.set(branch, { branch, name: String(row.name ?? branch), phone: String(row.phone ?? '') });
    }
    waState.contacts = map;
    waState.contactStatus = 'ready';
    waState.contactMessage = `${map.size} nomor tersimpan di server.`;
    waState.draft = null;
    waState.message = `Tersimpan: ${map.size} nomor Store Leader.`;
  } catch (error) {
    waState.message = `${error.message}${error.detail ? ` ${error.detail}` : ''}`;
  } finally {
    waState.busy = '';
    renderWaBody();
  }
}

async function importWaContactsFile(input) {
  const file = input?.files?.[0];
  if (!file) return;

  try {
    const contacts = parseVcf(await file.text());
    const branches = waBranchList().map((branch) => ({ id: branch.id, name: branch.name }));
    const { rows, notes } = matchVcfContacts(contacts, branches);

    waState.draft = new Map(
      rows.map((row) => [row.branch, { branch: row.branch, name: row.name, phone: row.phone }])
    );
    const filled = rows.filter((row) => row.phone).length;
    const partial = rows.filter((row) => row.status === 'sebagian').length;
    waState.importSummary = `${filled} dari ${branches.length} cabang terisi dari ${contacts.length} kontak${
      partial ? ` · ${partial} cocok sebagian, periksa lagi` : ''
    }.`;
    waState.importNotes = notes;
    waState.message = '';
    renderWaBody();
  } catch (error) {
    waState.message = `Gagal membaca file kontak: ${error.message}`;
    renderWaBody();
  } finally {
    input.value = '';
  }
}

function exportDailyXlsx(report, data, buttonEl) {
  const originalText = buttonEl ? buttonEl.textContent : 'Unduh Daily XLSX';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Menyiapkan XLSX...';
  }

  try {
    const dates =
      Array.isArray(data.dates) && data.dates.length
        ? data.dates
        : [data.date || reportFilters(report.id).to].filter(Boolean);
    const from = data.from ?? dates[0] ?? '';
    const to = data.to ?? dates[dates.length - 1] ?? '';
    const formatFileDate = (value) => {
      const iso = String(value ?? '');
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
      if (match) return `${match[3]}-${match[2]}-${match[1]}`;
      return iso.replace(/[\\/:*?"<>|]/g, '-');
    };
    const fromLabel = formatFileDate(from);
    const toLabel = formatFileDate(to);
    const datePart =
      fromLabel && toLabel && fromLabel !== toLabel ? `${fromLabel} - ${toLabel}` : fromLabel || toLabel;
    const bytes = buildDailyWorkbook({ dates, groups: data.groups ?? [] });
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = datePart ? `Audit Uang Masuk ${datePart}.xlsx` : 'Audit Uang Masuk.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    alert(`Gagal membuat XLSX: ${error.message}`);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}

async function exportReport(reportId, buttonEl) {
  const report = reportById(reportId);
  const data = applyDisplay(state.panel.data, report);
  if (!report || !data) return;

  const keywords = report.itemRecap ? parseItemKeywords(reportFilters(report.id).item) : [];
  if (keywords.length && !activeRecap(report)) {
    alert('Rekap barang belum selesai dihitung. Tunggu sebentar, lalu unduh lagi.');
    return;
  }

  const recapPendingCount = keywords.length ? recapPending(activeRecap(report)) : 0;
  if (
    recapPendingCount > 0 &&
    !confirm(
      `Masih ada ${recapPendingCount} faktur yang rinciannya belum ditarik. XLSX akan berisi angka sementara. Tetap unduh?`
    )
  ) {
    return;
  }

  if (report.daily) {
    exportDailyXlsx(report, data, buttonEl);
    return;
  }

  if (report.id === 'neraca-kas') {
    try {
      const filters = reportFilters(report.id);
      const groups = data.mode === 'all'
        ? (data.groups ?? []).filter((group) => !group.error)
        : [{ name: branchName() || state.branch || 'Cabang', rows: data.rows ?? [] }];
      const bytes = buildBalanceSheetWorkbook(report.columns, groups, {
        asOf: formatShortDate(filters.to),
        includeBranch: data.mode === 'all'
      });
      const branchSlug = data.mode === 'all'
        ? 'semua-cabang'
        : (branchName() || state.branch || 'cabang').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cabang';
      downloadXlsxBytes(bytes, `neraca-kas_${filters.to || 'tanggal'}_${branchSlug}.xlsx`);
    } catch (error) {
      alert(`Gagal membuat XLSX Neraca: ${error.message}`);
    }
    return;
  }

  if (report.xlsx) {
    exportReportXlsx(report, data, buttonEl);
    return;
  }

  const withDetail = report.itemDetail !== false;
  const originalText = buttonEl ? buttonEl.textContent : withDetail ? 'Unduh XLSX + Rincian Barang' : 'Unduh CSV';
  if (buttonEl) {
    buttonEl.disabled = true;
  }

  try {
    const escapeCsv = (val) => {
      const str = String(val ?? '').trim();
      if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const numberIndex = report.columns.findIndex((column) => column.toLowerCase().includes('nomor'));
    const targetInvoices = [];
    if (data.mode === 'all') {
      for (const group of data.groups ?? []) {
        if (group.error || !Array.isArray(group.rows)) continue;
        for (const row of group.rows) {
          const number = numberIndex >= 0 && Array.isArray(row) ? row[numberIndex] : '';
          if (number || !withDetail) {
            targetInvoices.push({
              branchId: group.id,
              branchName: group.name,
              number,
              row
            });
          }
        }
      }
    } else {
      const bName = branchName() || state.branch;
      for (const row of data.rows ?? []) {
        const number = numberIndex >= 0 && Array.isArray(row) ? row[numberIndex] : '';
        if (number || !withDetail) {
          targetInvoices.push({
            branchId: state.branch,
            branchName: bName,
            number,
            row
          });
        }
      }
    }

    if (!targetInvoices.length) {
      alert('Tidak ada data faktur untuk diunduh.');
      return;
    }

    const details = withDetail
      ? await pullInvoiceDetails(targetInvoices, (done, total, label) => {
        if (buttonEl) buttonEl.textContent = `${label} (${done}/${total})...`;
      })
      : new Map();

    if (withDetail) {
      const filters = reportFilters(report.id);
      const bytes = buildInvoiceDetailWorkbook({
        report,
        data,
        targetInvoices,
        details,
        filters,
        recap: activeRecap(report)
      });
      const suffix = keywords.length ? `_${keywords.join('-').replace(/[\\/:*?"<>|\s]+/g, '-')}` : '';
      downloadXlsxBytes(bytes, `${report.id}_${rangeLabel(filters)}${suffix}.xlsx`);
      return;
    }

    const isAll = data.mode === 'all';
    let headers;

    if (withDetail) {
      headers = isAll
        ? [
          'Cabang',
          'Nomor Faktur',
          'Tanggal',
          'Pelanggan',
          'Status / Keterangan',
          'Kode Barang',
          'Nama Barang',
          'Kuantitas',
          'Satuan',
          'Harga Satuan',
          'Total Barang',
          'Total Faktur'
        ]
        : [
          'Nomor Faktur',
          'Tanggal',
          'Pelanggan',
          'Status / Keterangan',
          'Kode Barang',
          'Nama Barang',
          'Kuantitas',
          'Satuan',
          'Harga Satuan',
          'Total Barang',
          'Total Faktur'
        ];
    } else {
      headers = isAll ? ['Cabang', ...report.columns] : [...report.columns];
    }

    const lines = [headers.map(escapeCsv).join(',')];

    if (!withDetail) {
      for (const item of targetInvoices) {
        const row = isAll ? [item.branchName, ...item.row] : item.row;
        lines.push(row.map(escapeCsv).join(','));
      }
    } else {
      for (const item of targetInvoices) {
        const cacheKey = `${item.branchId}:${item.number}`;
        const detail = details.get(cacheKey) || {};
        const invData = detail.invoice || {};
        const items = Array.isArray(detail.items) ? detail.items : [];

        // Ambil kolom berdasarkan posisi di report.columns, jangan hardcode index
        const cols = report.columns;
        const colIdx = (name) => cols.findIndex((c) => c.toLowerCase().includes(name));
        const rowVal = (idx) => (Array.isArray(item.row) && idx >= 0 ? item.row[idx] ?? '' : '');

        const transDate = invData.date || rowVal(colIdx('tanggal'));
        const customerIdx = colIdx('pelanggan');
        const customer = invData.customer || rowVal(customerIdx);
        // Kolom terakhir sebagai "keterangan" (Status untuk faktur-penjualan, Umur tagihan untuk belum-lunas)
        const status = rowVal(cols.length - 1);
        const totalInvoice = Number(invData.total ?? 0);

        const baseCols = isAll
          ? [item.branchName, item.number, transDate, customer, status]
          : [item.number, transDate, customer, status];

        if (!items.length) {
          lines.push([...baseCols, '', '', '0', '', '0', '0', totalInvoice].map(escapeCsv).join(','));
        } else {
          for (const it of items) {
            lines.push(
              [
                ...baseCols,
                it.code || '',
                it.name || '',
                it.quantity || 0,
                it.unit || '',
                it.price || 0,
                it.total || 0,
                totalInvoice
              ]
                .map(escapeCsv)
                .join(',')
            );
          }
        }
      }
    }

    const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(csvBlob);
    const a = document.createElement('a');
    const branchSlug = isAllBranches() ? 'semua-cabang' : state.branch || 'cabang';
    const todayIso = new Date().toISOString().slice(0, 10);
    a.href = url;
    const fileSuffix = withDetail ? 'rincian_barang' : 'faktur';
    a.download = `${report.id}_${fileSuffix}_${branchSlug}_${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // Beri waktu browser memulai unduhan sebelum blob dibuang.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}

let branchPointerStart = null;
document.addEventListener('pointerdown', (event) => {
  const head = event.target.closest('.branch-group__head');
  branchPointerStart = head ? { x: event.clientX, y: event.clientY } : null;
});

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;

  // Menyeret angka di header untuk menyalin bukan klik membuka detail cabang.
  if (action === 'toggle-branch') {
    const start = branchPointerStart;
    branchPointerStart = null;
    if (start && Math.abs(event.clientX - start.x) + Math.abs(event.clientY - start.y) > 4) return;
  }

  if (action === 'select-group') {
    state.group = String(trigger.dataset.group ?? 'favorit');
    state.query = '';
    const input = document.getElementById('q');
    if (input) input.value = '';
    document.querySelectorAll('[data-action="select-group"]').forEach((item) => {
      const active = item.dataset.group === state.group;
      item.classList.toggle('on', active);
      item.classList.toggle('active', active);
      if (active) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
    });
    document.getElementById('appSidebar')?.classList.remove('open');
    const backdrop = document.querySelector('.sidebar-backdrop');
    if (backdrop) backdrop.hidden = true;
    updateResults();
  }
  if (action === 'toggle-sidebar') {
    const sidebar = document.getElementById('appSidebar');
    const backdrop = document.querySelector('.sidebar-backdrop');
    const open = !sidebar?.classList.contains('open');
    sidebar?.classList.toggle('open', open);
    if (backdrop) backdrop.hidden = !open;
  }
  if (action === 'toggle-favorite') {
    event.preventDefault();
    event.stopPropagation();
    const added = toggleFavorite(trigger.dataset.report);
    updateResults();
    document.querySelectorAll(`[data-action="toggle-favorite"][data-report="${trigger.dataset.report}"]`).forEach((button) => {
      button.classList.toggle('on', added);
      button.setAttribute('aria-pressed', String(added));
      button.textContent = added ? '\u2605' : '\u2606';
      button.setAttribute('aria-label', added ? 'Hapus dari favorit' : 'Tambah ke favorit');
    });
    const favCount = document.querySelector('[data-group="favorit"] small');
    if (favCount) favCount.textContent = String(favoriteReports().length);
  }
  if (action === 'open-connect') dialog.showModal();
  if (action === 'close-dialog') dialog.close();
  if (action === 'logout') logout();
  if (action === 'toggle-recap') toggleRecapGroup(trigger);
  if (action === 'toggle-branch') {
    const groupEl = trigger.closest('.branch-group');
    if (!groupEl) return;
    const content = groupEl.querySelector('.branch-group__content');
    const btn = groupEl.querySelector('.branch-group__toggle');
    const label = btn?.querySelector('.branch-group__toggle-label');
    const icon = btn?.querySelector('.branch-group__toggle-icon');
    if (!content) return;

    const isOpen = !content.hidden;
    content.hidden = isOpen;
    if (btn) btn.setAttribute('aria-expanded', String(!isOpen));
    if (label) label.textContent = isOpen ? 'Buka detail' : 'Tutup detail';
    if (icon) icon.innerHTML = isOpen ? '&darr;' : '&uarr;';
    groupEl.classList.toggle('branch-group--open', !isOpen);
  }
  if (action === 'toggle-all-branches') {
    const isClosed = trigger.dataset.state !== 'open';
    const panel = trigger.closest('.panel') || document.getElementById('data-panel');
    if (!panel) return;

    panel.querySelectorAll('.branch-group').forEach((groupEl) => {
      const content = groupEl.querySelector('.branch-group__content');
      const btn = groupEl.querySelector('.branch-group__toggle');
      const label = btn?.querySelector('.branch-group__toggle-label');
      const icon = btn?.querySelector('.branch-group__toggle-icon');
      if (content) content.hidden = !isClosed;
      if (btn) btn.setAttribute('aria-expanded', String(isClosed));
      if (label) label.textContent = isClosed ? 'Tutup detail' : 'Buka detail';
      if (icon) icon.innerHTML = isClosed ? '&uarr;' : '&darr;';
      groupEl.classList.toggle('branch-group--open', isClosed);
    });

    trigger.dataset.state = isClosed ? 'open' : 'closed';
    trigger.textContent = isClosed ? 'Tutup semua detail' : 'Buka semua detail';
  }
  if (action === 'open-invoice') {
    openInvoiceDetail(
      trigger.dataset.branch,
      trigger.dataset.branchName,
      trigger.dataset.number,
      trigger.dataset.purchase === 'true',
      trigger.dataset.purchaseInvoiceId
    );
  }
  if (action === 'close-invoice') invoiceDialog?.close();
  if (action === 'retry') {
    clearReportMemo();
    retryReport(trigger.dataset.report);
  }
  if (action === 'export-detailed' || action === 'export-plain') exportReport(trigger.dataset.report, trigger);
  if (action === 'export-jpg') exportBranchJpg(trigger.dataset.report, trigger);
  if (action === 'open-wa') openWaDialog(trigger.dataset.report);
  if (action === 'close-wa') waDialog?.close();
  if (action === 'wa-view-send' || action === 'wa-view-contacts') {
    waState.view = action === 'wa-view-contacts' ? 'contacts' : 'send';
    waState.message = '';
    renderWaBody();
  }
  if (action === 'wa-copy') copyWaText(trigger.dataset.branch, trigger);
  if (action === 'wa-copy-image') copyWaImage(trigger.dataset.branch, trigger);
  if (action === 'wa-toggle-sent') {
    waState.showSent = !waState.showSent;
    renderWaBody();
  }
  if (action === 'wa-export-all') exportBranchJpg(waState.reportId, trigger);
  if (action === 'wa-download') downloadWaBranch(trigger.dataset.branch, trigger);
  if (action === 'wa-save') saveWaContacts();
  if (action === 'wa-refresh') loadWaContacts();
  if (action === 'daily-select-all' || action === 'daily-clear') {
    const form = trigger.closest('form.filters');
    if (form) {
      form.querySelectorAll('input[name="branches"]').forEach((input) => {
        input.checked = action === 'daily-select-all';
      });
    }
  }
  if (action === 'save-branches') {
    const form = trigger.closest('form.filters');
    if (!form) return;
    const selected = [...form.querySelectorAll('input[name="branches"]:checked')].map((input) => input.value);
    if (!selected.length) {
      alert('Pilih minimal satu cabang sebelum disimpan.');
      return;
    }
    saveStoredBranches(selected);
    flashButton(trigger, 'Tersimpan');
  }
  if (action === 'load-branches') {
    const form = trigger.closest('form.filters');
    if (!form) return;
    const inputs = [...form.querySelectorAll('input[name="branches"]')];
    const saved = readStoredBranches();
    const valid = new Set((saved ?? []).filter((id) => inputs.some((input) => input.value === id)));

    if (!valid.size) {
      alert('Belum ada pilihan cabang tersimpan yang cocok.');
      return;
    }

    inputs.forEach((input) => {
      input.checked = valid.has(input.value);
    });

    const reportId = form.dataset.report;
    const view = valid.has(viewBranch(reportId)) ? viewBranch(reportId) : '';
    state.filters[reportId] = { ...reportFilters(reportId), branches: [...valid], view };
    refreshViewSelect(reportId);
    flashButton(trigger, 'Dimuat');
  }
  if (action === 'reset-range') {
    const reportId = trigger.dataset.report;
    state.filters[reportId] = { from: '', to: '', branches: [], view: '', q: '', item: '' };
    state.recap = { status: 'idle' };
    const form = trigger.closest('form.filters');
    if (form) {
      form.reset();
      syncDatePickers(form);
      form.querySelectorAll('select[name="view"], input[name="q"]').forEach((input) => {
        input.value = '';
      });
      const itemInput = form.querySelector('input[name="item"]');
      if (itemInput) itemInput.value = '';
    }
    state.panel = { status: 'idle' };
    const report = reportById(reportId);
    if (report) {
      refreshViewSelect(reportId);
      paintPanel(report);
    }
  }
  if (action === 'reset-search') {
    state.query = '';
    const input = document.getElementById('q');
    if (input) {
      input.value = '';
      input.focus();
    }
    updateResults();
  }
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest('form.filters');
  if (!form) return;
  event.preventDefault();
  const reportId = form.dataset.report;
  const formData = new FormData(form);
  const from = (formData.get('from') ?? '').trim();
  const to = (formData.get('to') ?? '').trim();
  const branches = formData.getAll('branches').map(String);
  const q = (formData.get('q') ?? '').trim();
  const item = String(formData.get('item') ?? '').trim();
  const picked = String(formData.get('view') ?? '').trim();
  const view = picked && branches.includes(picked) ? picked : '';

  if (from && to && from > to) {
    alert('Tanggal awal tidak boleh melewati tanggal akhir.');
    return;
  }

  const report = reportById(reportId);
  if ((report?.daily || report?.branchPicker) && !branches.length) {
    alert('Pilih minimal satu cabang.');
    return;
  }

  state.filters[reportId] = { from, to, branches, view, q, item };
  refreshViewSelect(reportId);
  retryReport(reportId);
});

// Dropdown cabang dan pencarian hanya menyaring hasil yang sudah ada, jadi
// panel digambar ulang tanpa memanggil Accurate.
document.addEventListener('input', (event) => {
  const inputEl = event.target.closest('input[name="q"]');
  const form = inputEl?.closest('form.filters');
  if (!form) return;

  const reportId = form.dataset.report;
  const report = reportById(reportId);
  if (!report) return;

  state.filters[reportId] = { ...reportFilters(reportId), q: inputEl.value };
  paintPanel(report);
});

document.addEventListener('change', (event) => {
  const selectEl = event.target.closest('select[name="view"]');
  const form = selectEl?.closest('form.filters');
  if (!form) return;

  const reportId = form.dataset.report;
  const report = reportById(reportId);
  if (!report) return;

  state.filters[reportId] = { ...reportFilters(reportId), view: selectEl.value };
  paintPanel(report);
});

document.addEventListener('keydown', (event) => {
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    const target = event.target;
    const isEditing = target.isContentEditable || target.closest?.('input, textarea, select, [contenteditable="true"]');
    if (!isEditing) {
      const search = document.getElementById('q');
      if (search) {
        event.preventDefault();
        search.focus();
        return;
      }
    }
  }

  // Enter di kolom pencarian tidak perlu menarik ulang data.
  if (event.key === 'Enter' && event.target.closest('input[name="q"]')) event.preventDefault();

  if (event.key !== 'Enter' && event.key !== ' ') return;
  const row = event.target.closest?.('.recap__group[data-action="toggle-recap"]');
  if (!row) return;
  event.preventDefault();
  toggleRecapGroup(row);
});

dialog?.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});

invoiceDialog?.addEventListener('click', (event) => {
  if (event.target === invoiceDialog) invoiceDialog.close();
});

invoiceDialog?.addEventListener('close', () => {
  invoiceRequestId += 1;
});

waDialog?.addEventListener('click', (event) => {
  if (event.target === waDialog) waDialog.close();
});

waDialog?.addEventListener('close', () => {
  waState.busy = '';
  waState.message = '';
});

// Ketikan nomor disimpan di draft (belum ke server) supaya status per baris
// langsung berubah tanpa menggambar ulang seluruh daftar.
waBody?.addEventListener('input', (event) => {
  const input = event.target.closest?.('[data-wa-phone]');
  if (!input) return;
  const entry = waDraftEntry({ id: input.dataset.branch, name: input.dataset.name });
  entry.phone = input.value;
  const status = waContactStatus(entry);
  const badge = input.closest('.wa-contact-row')?.querySelector('.wa-contact-status');
  if (badge) {
    badge.textContent = status.label;
    badge.className = `wa-contact-status ${status.className}`;
  }
});

waBody?.addEventListener('change', (event) => {
  const sentInput = event.target.closest?.('input[data-wa-sent]');
  if (sentInput) {
    const branchId = String(sentInput.dataset.branch ?? '');
    if (sentInput.checked) waState.sent.add(branchId);
    else waState.sent.delete(branchId);
    // Gambar ulang: kartu yang dicentang langsung hilang dari daftar (kecuali
    // sedang menampilkan yang terkirim).
    renderWaBody();
    return;
  }

  if (event.target?.id === 'wa-vcf-input') importWaContactsFile(event.target);
});

window.addEventListener('hashchange', render);

// Peran dan status login dibaca sebelum layar pertama digambar supaya user
// Gross Profit tidak sempat melihat daftar laporan lengkap. Tombol Keluar
// dirender dari state.sessionEnabled, jadi tidak perlu dicari ulang di sini.
async function initSessionUi() {
  try {
    const response = await fetch('/api/session', { headers: { Accept: 'application/json' } });
    if (!response.ok) return;
    const payload = await response.json();
    state.sessionEnabled = Boolean(payload.enabled);
    state.role = LIMITED_ROLES.includes(payload.role) ? payload.role : 'admin';
  } catch {
    // biarkan default; server tetap menolak permintaan yang tidak diizinkan
  }
}

async function init() {
  initTheme();
  await initSessionUi();

  updateDate();
  updateStatus();
  render();
  initBranches();
}

init();
