import { REPORTS, GROUPS } from './data.js';
import { fetchBranches, fetchReport, fetchInvoices, fetchInvoice, fetchDaily, ApiError } from './api.js';
import { arDateLabel, buildArWorkbook } from '../lib/ar-export.js';
import { buildDailyWorkbook } from '../lib/daily-export.js';
import { buildInvoiceDetailWorkbook } from '../lib/invoice-export.js';
import { buildItemSummaryWorkbook } from '../lib/report-export.js';

const main = document.getElementById('main');
const dialog = document.getElementById('connect-dialog');
const invoiceDialog = document.getElementById('invoice-dialog');
const invoiceBody = document.getElementById('invoice-body');
let invoiceRequestId = 0;

const state = {
  group: 'semua',
  query: '',
  branches: [],
  branch: '',
  connected: false,
  panel: { status: 'idle' },
  filters: {}
};

const esc = (value) =>
  String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

const groupTitle = (id) => GROUPS.find((group) => group.id === id)?.title ?? id;
const reportById = (id) => REPORTS.find((report) => report.id === id);
const inGroup = (id) => REPORTS.filter((report) => report.group === id).length;
const pad = (n) => String(n).padStart(2, '0');
const branchName = () => state.branches.find((branch) => branch.id === state.branch)?.name ?? '';
const isAllBranches = () => state.branch === '*';
const branchScope = () => (isAllBranches() ? 'semua cabang' : branchName() || 'cabang ini');
const reportFilters = (id) => state.filters[id] ?? { from: '', to: '', items: '', branches: [] };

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

function reportBranchSelection(report) {
  const applied = reportFilters(report.id).branches;
  if (Array.isArray(applied) && applied.length) return applied;

  return state.branches.map((branch) => branch.id);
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

  label.textContent = state.connected ? 'Tersambung ke Accurate.id' : 'Belum tersambung ke Accurate.id';
  document.querySelector('.status__dot')?.classList.toggle('status__dot--ok', state.connected);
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
  if (path.startsWith('/laporan/')) {
    return { view: 'detail', id: path.slice('/laporan/'.length) };
  }
  if (path.startsWith('/kelompok/')) {
    const id = path.slice('/kelompok/'.length);
    return { view: 'list', group: GROUPS.some((group) => group.id === id) ? id : 'semua' };
  }
  return { view: 'list', group: 'semua' };
}

const listHash = () => (state.group === 'semua' ? '#/' : `#/kelompok/${state.group}`);

/* ---------- list view ---------- */

function filteredReports() {
  const query = state.query.trim().toLowerCase();
  return REPORTS.filter((report) => {
    if (state.group !== 'semua' && report.group !== state.group) return false;
    if (!query) return true;
    const haystack = `${report.title} ${report.summary} ${report.module} ${groupTitle(report.group)}`.toLowerCase();
    return haystack.includes(query);
  });
}

function renderRail() {
  const items = [
    `<a class="cat" href="#/" aria-current="${state.group === 'semua' ? 'page' : 'false'}">
      <span class="cat__name">Semua</span><span class="cat__n">${REPORTS.length}</span>
    </a>`,
    ...GROUPS.map(
      (group) =>
        `<a class="cat" href="#/kelompok/${group.id}" aria-current="${state.group === group.id ? 'page' : 'false'}">
          <span class="cat__name">${esc(group.title)}</span><span class="cat__n">${inGroup(group.id)}</span>
        </a>`
    )
  ];

  return `<aside class="rail" aria-label="Katalog laporan">
    <div class="rail__mast">
      <p class="eyebrow">Katalog</p>
      <p class="rail__total">${REPORTS.length}<span>laporan</span></p>
      <p class="rail__sub">${GROUPS.length} kelompok</p>
    </div>
    <nav class="rail__nav" aria-label="Kelompok laporan">
      <h2 class="rail__title">Kelompok</h2>
      <div class="rail__list">${items.join('')}</div>
    </nav>
    <div class="rail__source">
      <p class="rail__source-label">Sumber data</p>
      <p class="rail__source-value">Accurate.id</p>
      <p class="rail__source-note">Data ditarik saat laporan dibuka.</p>
    </div>
  </aside>`;
}

function resultsMarkup(reports) {
  if (!reports.length) {
    return `<div class="state">
      <h2 class="state__title">Tidak ada laporan yang cocok</h2>
      <p class="state__text">Coba kata kunci lain, atau kembali ke seluruh kelompok laporan.</p>
      <div class="panel__actions">
        <button type="button" class="btn btn--quiet" data-action="reset-search">Bersihkan pencarian</button>
      </div>
    </div>`;
  }

  const showGroupHead = state.group === 'semua';

  return GROUPS.map((group) => {
    const rows = reports.filter((report) => report.group === group.id);
    if (!rows.length) return '';
    return `<section class="group" ${
      showGroupHead ? `aria-labelledby="group-${group.id}"` : `aria-label="${esc(group.title)}"`
    }>
      ${
        showGroupHead
          ? `<div class="group__head">
        <div class="group__title-wrap">
          <span class="group__mark" aria-hidden="true"></span>
          <h2 class="group__title" id="group-${group.id}">${esc(group.title)}</h2>
        </div>
        <span class="count-chip">${rows.length} laporan</span>
      </div>`
          : ''
      }
      ${rows
        .map(
          (report, index) => `<a class="report" href="#/laporan/${report.id}">
        <span class="report__num" aria-hidden="true">${pad(index + 1)}</span>
        <span class="report__body">
          <span class="report__top">
            <span class="report__title">${esc(report.title)}</span>
            <span class="report__go" aria-hidden="true">Buka <span>&rarr;</span></span>
          </span>
          <span class="report__desc">${esc(report.summary)}</span>
          <span class="report__meta">
            <span>Modul ${esc(report.module)}</span>
            <span>${report.columns.length} kolom</span>
            <span>${esc(report.cadence)}</span>
          </span>
        </span>
      </a>`
        )
        .join('')}
    </section>`;
  }).join('');
}

function updateResults() {
  const reports = filteredReports();
  const results = document.getElementById('results');
  const count = document.getElementById('view-count');
  if (results) results.innerHTML = resultsMarkup(reports);
  if (count) count.textContent = `${reports.length} dari ${REPORTS.length} laporan`;
}

function renderList() {
  const reports = filteredReports();
  const title = state.group === 'semua' ? 'Daftar laporan' : groupTitle(state.group);
  const lede =
    state.group === 'semua'
      ? 'Pilih laporan untuk menarik data. Setiap entri mencantumkan modul, kolom, dan frekuensi.'
      : `Laporan pada kelompok ${groupTitle(state.group).toLowerCase()}, dengan modul dan kolom yang sudah disiapkan.`;

  main.innerHTML = `<div class="layout">
    ${renderRail()}
    <section class="catalog" aria-labelledby="view-title">
      <header class="catalog__head">
        <div class="catalog__intro">
          <p class="eyebrow">Indeks laporan</p>
          <div class="catalog__title-row">
            <h1 class="view__title" id="view-title" tabindex="-1">${esc(title)}</h1>
            <span class="count-chip" id="view-count" aria-live="polite" aria-atomic="true">${reports.length} dari ${REPORTS.length} laporan</span>
          </div>
          <p class="view__lede">${esc(lede)}</p>
        </div>
        <div class="catalog__search">
          <label class="search__label" for="q">Cari laporan</label>
          <div class="search">
            <svg class="search__icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
              <circle cx="9" cy="9" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"></circle>
              <path d="M13.2 13.2 17 17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"></path>
            </svg>
            <input id="q" type="search" placeholder="Nama, modul, atau kelompok" aria-controls="results" autocomplete="off" spellcheck="false">
          </div>
        </div>
      </header>
      <div id="results">${resultsMarkup(reports)}</div>
    </section>
  </div>`;

  const input = document.getElementById('q');
  input.value = state.query;
  input.addEventListener('input', () => {
    state.query = input.value;
    updateResults();
  });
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
            `<label><input type="checkbox" name="branches" value="${esc(branch.id)}" ${
              ids.has(branch.id) ? 'checked' : ''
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

function filterMarkup(report) {
  if (!report.dateType && !report.dateRange) return '';

  const { from, to, items } = reportFilters(report.id);
  const branches = reportBranchSelection(report);
  const isSingle = report.dateType === 'single';
  const itemField = report.itemSummary
    ? `<div class="field">
        <label class="field__label" for="item-filter">Nama barang</label>
        <input class="field__input" id="item-filter" name="items" type="text" value="${esc(items ?? '')}" placeholder="Contoh: BATERAI, LCD. Kosongkan untuk semua barang.">
      </div>`
    : '';

  if (isSingle) {
    return `<form class="filters" data-report="${esc(report.id)}" data-type="single">
      <div class="field field--date">
        <label class="field__label" for="as-of-date">Per tanggal</label>
        <input class="field__input" id="as-of-date" name="to" type="date" value="${esc(to)}" required>
      </div>
      ${branchPickerMarkup(report, branches)}
      <div class="filters__actions">
        <button type="submit" class="btn">Terapkan</button>
        <button type="button" class="btn btn--quiet" data-action="reset-range" data-report="${esc(report.id)}">Reset</button>
      </div>
    </form>`;
  }

  return `<form class="filters" data-report="${esc(report.id)}" data-type="range">
    <div class="field field--date">
      <label class="field__label" for="from-date">Dari tanggal</label>
      <input class="field__input" id="from-date" name="from" type="date" value="${esc(from)}" required>
    </div>
    <div class="field field--date">
      <label class="field__label" for="to-date">Sampai tanggal</label>
      <input class="field__input" id="to-date" name="to" type="date" value="${esc(to)}" required>
    </div>
    ${branchPickerMarkup(report, branches)}
    ${itemField}
    <div class="filters__actions">
      <button type="submit" class="btn">Terapkan</button>
      <button type="button" class="btn btn--quiet" data-action="reset-range" data-report="${esc(report.id)}">Reset</button>
    </div>
  </form>`;
}

function tableMarkup(report, rows, options = {}) {
  const numberIndex = report.invoiceDetail
    ? report.columns.findIndex((column) => column.toLowerCase().includes('nomor faktur'))
    : -1;
  const head = report.columns.map((column) => `<th scope="col">${esc(column)}</th>`).join('');
  const body = rows
    .map((row) => {
      const cells = report.columns
        .map((_, index) => {
          const value = Array.isArray(row) ? row[index] ?? '' : row[report.columns[index]] ?? '';
          if (index === numberIndex && options.branchId && value) {
            return `<td><button type="button" class="table__link" data-action="open-invoice" data-branch="${esc(
              options.branchId
            )}" data-branch-name="${esc(options.branchName ?? '')}" data-number="${esc(value)}">${esc(
              value
            )}</button></td>`;
          }
          return `<td>${esc(value)}</td>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');

  return `<div class="table-wrap"><table class="data-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

function totalsMarkup(totals) {
  if (!Array.isArray(totals) || !totals.length) return '';

  return `<p class="panel__label">Total per barang</p>
    <div class="table-wrap"><table class="data-table">
      <thead><tr><th scope="col">Nama Barang</th><th scope="col">Total Qty</th></tr></thead>
      <tbody>${totals
        .map(([name, total]) => `<tr><td>${esc(name)}</td><td>${esc(total)}</td></tr>`)
        .join('')}</tbody>
    </table></div>
    <p class="panel__label">Rincian per tanggal</p>`;
}

function allBranchesMarkup(report, data) {
  const groups = data.groups ?? [];
  const ok = data.summary?.ok ?? groups.filter((group) => !group.error).length;
  const total = data.summary?.total ?? groups.length;
  const failed = data.summary?.failed ?? total - ok;
  // Blok total hanya ringkasan, jangan ikut dihitung sebagai baris cabang.
  const rowCount = groups.reduce(
    (sum, group) => (group.id === '__total' ? sum : sum + (group.rows?.length ?? 0)),
    0
  );

  if (!groups.length) {
    return `<div class="panel__label">Kosong</div>
      <h2 class="panel__title">Belum ada cabang yang bisa ditarik</h2>
      <p class="panel__text">Permintaan semua cabang tidak mengembalikan satu cabang pun. Isi ACCURATE_BRANCHES di environment server.</p>`;
  }

  const blocks = groups
    .map((group) => {
      if (group.error) {
        return `<div class="branch-group branch-group--error">
          <div class="branch-group__head">
            <h2 class="branch-group__name">${esc(group.name)}</h2>
            <span class="branch-group__meta">Gagal · ${esc(group.error.code ?? 'ACCURATE_UNKNOWN')}</span>
          </div>
          <p class="branch-group__text">${esc(group.error.message ?? 'Data cabang ini gagal ditarik.')}</p>
          <pre class="panel__detail">${esc(group.error.detail ?? group.error.code ?? 'Tidak ada keterangan tambahan.')}</pre>
        </div>`;
      }

      const rows = group.rows ?? [];
      const summary = group.id === '__total' ? totalsMarkup(group.totals) : '';
      return `<div class="branch-group">
        <div class="branch-group__head">
          <h2 class="branch-group__name">${esc(group.name)}</h2>
          <span class="branch-group__meta">${rows.length} baris</span>
        </div>
        ${
          rows.length
            ? `${summary}${tableMarkup(report, rows, { branchId: group.id, branchName: group.name })}`
            : '<p class="branch-group__text">Accurate.id merespons, tetapi tidak ada baris pada periode ini.</p>'
        }
      </div>`;
    })
    .join('');

  const label = failed
    ? `${ok} dari ${total} cabang, ${failed} gagal, ${rowCount} baris`
    : `${ok} dari ${total} cabang, ${rowCount} baris`;

  return `<div class="panel__bar">
      <span class="panel__label">${esc(label)}</span>
      ${exportButton(report)}
    </div>
    ${blocks}
    <div class="panel__actions">
      <button type="button" class="btn btn--quiet" data-action="retry" data-report="${report.id}">Muat ulang semua cabang</button>
    </div>`;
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
  return `<button type="button" class="btn btn--quiet btn--small" data-action="${
    withDetail ? 'export-detailed' : 'export-plain'
  }" data-report="${esc(report.id)}" id="btn-export">${label}</button>`;
};

function panelMarkup(report) {
  const panel = state.panel;

  if (panel.status === 'loading') {
    return `<div class="panel__label">Menarik data</div>
      <div class="loading" role="status">
        <span class="loading__track" aria-hidden="true"><span class="loading__bar"></span></span>
        <span>${panel.progress ? esc(panel.progress) : `Menghubungi Accurate.id untuk ${esc(report.title.toLowerCase())} di ${esc(reportScope(report))}`}</span>
      </div>`;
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
    const data = panel.data ?? { mode: 'single', rows: [] };

    if (data.mode === 'all') return allBranchesMarkup(report, data);

    const rows = data.rows ?? [];
    if (!rows.length) {
      return `<div class="panel__label">Kosong</div>
        <h2 class="panel__title">Tidak ada baris pada periode ini</h2>
        <p class="panel__text">Accurate.id merespons, tetapi laporan ini tidak mengembalikan data untuk periode yang diminta.</p>
        <div class="panel__actions">
          <button type="button" class="btn btn--quiet" data-action="retry" data-report="${report.id}">Muat ulang</button>
        </div>`;
    }

    const summary = report.itemSummary ? totalsMarkup(data.totals) : '';

    return `<div class="panel__bar">
        <span class="panel__label">${rows.length} baris</span>
        ${exportButton(report)}
      </div>
      ${summary}${tableMarkup(report, rows, {
        branchId: state.branch,
        branchName: branchName() || state.branch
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

  main.innerHTML = `<div class="detail">
    <div class="detail__head">
      <a class="back" href="${listHash()}">Kembali ke daftar laporan</a>
      <p class="detail__group">Kelompok ${esc(groupTitle(report.group))}</p>
      <h1 class="detail__title" tabindex="-1">${esc(report.title)}</h1>
      <p class="detail__lede">${esc(report.summary)}</p>
    </div>
    <div class="detail__body">
      ${filterMarkup(report)}
      <div class="panel" id="data-panel" aria-live="polite"></div>
    </div>
  </div>`;

  paintPanel(report);
}

/* ---------- routing and events ---------- */

function render() {
  state.panel = { status: 'idle' };
  const route = currentRoute();
  state.group = route.view === 'list' ? route.group : state.group;

  if (route.view === 'detail') {
    const report = reportById(route.id);
    document.title = report ? `${report.title} · Finance MGI` : 'Laporan tidak ditemukan · Finance MGI';
    renderDetail(route.id);
  } else {
    document.title = 'Finance MGI · Daftar laporan';
    renderList();
  }

  const heading = main.querySelector('h1');
  if (heading) heading.focus({ preventScroll: true });
}

const formatQuantity = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(number);
};

async function fetchItemSummary(report) {
  const filters = reportFilters(report.id);
  const branchIds = report.branchPicker ? filters.branches : null;
  const base = await fetchReport(report.id, state.branch, filters, branchIds);

  const keywords = String(filters.items ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);

  const targets = [];
  const pushRows = (branchId, branchName, rows) => {
    for (const row of rows ?? []) {
      const number = Array.isArray(row) ? row[0] : '';
      if (!number) continue;
      targets.push({
        branchId,
        branchName,
        number,
        dateLabel: Array.isArray(row) ? row[1] ?? '' : '',
        dateIso: Array.isArray(row) ? row[2] ?? '' : ''
      });
    }
  };

  if (base.mode === 'all') {
    for (const group of base.groups ?? []) {
      if (!group.error) pushRows(group.id, group.name, group.rows);
    }
  } else {
    pushRows(state.branch, branchName() || state.branch, base.rows);
  }

  const details = await pullInvoiceDetails(targets, (done, total, label) => {
    state.panel = { status: 'loading', progress: `${label} (${done}/${total})...` };
    paintPanel(report);
  });

  const aggregate = (branchTargets) => {
    const perDate = new Map();
    const perItem = new Map();

    for (const target of branchTargets) {
      const detail = details.get(`${target.branchId}:${target.number}`);
      if (!detail || detail.error) continue;

      for (const item of detail.items ?? []) {
        const name = String(item.name ?? '').trim();
        if (!name) continue;
        if (keywords.length && !keywords.some((keyword) => name.toLowerCase().includes(keyword))) continue;

        const qty = Number(item.quantity ?? 0);
        if (!Number.isFinite(qty) || qty === 0) continue;

        const price = Number(item.price ?? 0);
        const nameKey = name.toLowerCase();
        const dateKey = target.dateIso || target.dateLabel;
        const key = `${dateKey}|${nameKey}|${price}`;
        const row = perDate.get(key) ?? {
          dateIso: target.dateIso,
          dateLabel: target.dateLabel,
          name,
          price,
          qty: 0
        };
        row.qty += qty;
        perDate.set(key, row);

        const total = perItem.get(nameKey);
        if (total) total.qty += qty;
        else perItem.set(nameKey, { name, qty });
      }
    }

    const rows = [...perDate.values()]
      .sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          a.name.localeCompare(b.name) ||
          a.price - b.price
      )
      .map((row) => [row.dateLabel, row.name, formatQuantity(row.qty), formatAmount(row.price)]);

    const totals = [...perItem.values()]
      .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name))
      .map((item) => [item.name, formatQuantity(item.qty)]);

    return { rows, totals };
  };

  if (base.mode === 'all') {
    const filtered = keywords.length > 0;
    const groups = (base.groups ?? [])
      .map((group) => {
        if (group.error) return group;
        const result = aggregate(targets.filter((target) => target.branchId === group.id));
        return { id: group.id, name: group.name, rows: result.rows };
      })
      .filter((group) => group.error || !filtered || (group.rows?.length ?? 0) > 0);

    if (!groups.length) {
      return { mode: 'single', rows: [], totals: [] };
    }

    // Satu blok tambahan berisi penjumlahan qty dari semua cabang.
    const okGroups = groups.filter((group) => !group.error);
    const total = okGroups.length > 1 ? aggregate(targets) : null;
    const summary = filtered
      ? {
          total: base.summary?.total ?? groups.length,
          ok: okGroups.length,
          failed: groups.filter((group) => group.error).length
        }
      : base.summary;

    return {
      mode: 'all',
      groups:
        total && total.rows.length
          ? [{ id: '__total', name: 'Total semua cabang', rows: total.rows, totals: total.totals }, ...groups]
          : groups,
      summary
    };
  }

  const result = aggregate(targets);
  return { mode: 'single', rows: result.rows, totals: result.totals };
}

async function openInvoiceDetail(branchId, branchNameValue, number) {
  if (!invoiceDialog || !invoiceBody) return;

  const requestId = ++invoiceRequestId;
  const title = invoiceDialog.querySelector('#invoice-title');
  if (title) title.textContent = `Rincian faktur ${number}`;
  invoiceBody.innerHTML = '<p class="panel__text">Menarik rincian faktur...</p>';
  if (!invoiceDialog.open) invoiceDialog.showModal();

  try {
    const detail = await fetchInvoice(branchId, number);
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
      <div><dt>Pelanggan</dt><dd>${esc(invoice.customer ?? '')}</dd></div>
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
        <span class="invoice-total__label">Piutang (AR)</span>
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

  state.panel = { status: 'loading' };
  paintPanel(report);

  try {
    const filters = reportFilters(id);
    const data = report.daily
      ? await fetchDaily(filters.branches, filters.from, filters.to)
      : report.itemSummary
        ? await fetchItemSummary(report)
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
  if (route.view === 'detail' && route.id === id) paintPanel(report);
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
    const bytes = buildArWorkbook(report.columns, groups, { asOf });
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
    const range = from && to && from !== to ? `${from}_${to}` : from || 'tanpa-tanggal';
    const bytes = buildDailyWorkbook({ dates, groups: data.groups ?? [] });
    const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${report.id}_${range}.xlsx`;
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

function exportSummaryXlsx(report, data, buttonEl) {
  const originalText = buttonEl ? buttonEl.textContent : 'Unduh XLSX';
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = 'Menyiapkan XLSX...';
  }

  try {
    const filters = reportFilters(report.id);
    const groups =
      data.mode === 'all'
        ? (data.groups ?? [])
            .filter((group) => !group.error)
            .map((group) => ({ id: group.id, name: group.name, rows: group.rows ?? [] }))
        : [{ id: state.branch, name: branchName() || state.branch || 'Cabang', rows: data.rows ?? [] }];

    const bytes = buildItemSummaryWorkbook({ report, groups, filters });
    downloadXlsxBytes(bytes, `${report.id}_${rangeLabel(filters)}.xlsx`);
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
  const data = state.panel.data;
  if (!report || !data) return;

  if (report.daily) {
    exportDailyXlsx(report, data, buttonEl);
    return;
  }

  if (report.itemSummary) {
    exportSummaryXlsx(report, data, buttonEl);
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
      const bytes = buildInvoiceDetailWorkbook({ report, data, targetInvoices, details, filters });
      downloadXlsxBytes(bytes, `${report.id}_${rangeLabel(filters)}.xlsx`);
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
    const fileSuffix = withDetail ? 'rincian_barang' : report.itemSummary ? 'rekap_barang' : 'faktur';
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

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;

  if (action === 'open-connect') dialog.showModal();
  if (action === 'close-dialog') dialog.close();
  if (action === 'open-invoice') {
    openInvoiceDetail(trigger.dataset.branch, trigger.dataset.branchName, trigger.dataset.number);
  }
  if (action === 'close-invoice') invoiceDialog?.close();
  if (action === 'retry') retryReport(trigger.dataset.report);
  if (action === 'export-detailed' || action === 'export-plain') exportReport(trigger.dataset.report, trigger);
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
    state.filters[reportId] = { ...reportFilters(reportId), branches: [...valid] };
    flashButton(trigger, 'Dimuat');
  }
  if (action === 'reset-range') {
    const reportId = trigger.dataset.report;
    state.filters[reportId] = { from: '', to: '', items: '', branches: [] };
    const form = trigger.closest('form.filters');
    if (form) form.reset();
    state.panel = { status: 'idle' };
    const report = reportById(reportId);
    if (report) paintPanel(report);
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
  const items = (formData.get('items') ?? '').trim();
  const branches = formData.getAll('branches').map(String);

  if (from && to && from > to) {
    alert('Tanggal awal tidak boleh melewati tanggal akhir.');
    return;
  }

  const report = reportById(reportId);
  if ((report?.daily || report?.branchPicker) && !branches.length) {
    alert('Pilih minimal satu cabang.');
    return;
  }

  state.filters[reportId] = { from, to, items, branches };
  retryReport(reportId);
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

window.addEventListener('hashchange', render);

function init() {
  const formatted = new Intl.DateTimeFormat('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric'
  }).format(new Date());
  document.getElementById('today').textContent = formatted;

  updateStatus();
  render();
  initBranches();
}

init();
