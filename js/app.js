import { REPORTS, GROUPS } from './data.js';
import { fetchBranches, fetchReport, fetchInvoice, ApiError } from './api.js';

const main = document.getElementById('main');
const dialog = document.getElementById('connect-dialog');
const invoiceDialog = document.getElementById('invoice-dialog');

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
const reportFilters = (id) => state.filters[id] ?? { from: '', to: '' };

const formatAmount = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? new Intl.NumberFormat('id-ID').format(number) : '';
};

function updateStatus() {
  const label = document.getElementById('status-text');
  if (!label) return;

  label.textContent = state.connected ? 'Tersambung ke Accurate.id' : 'Belum tersambung ke Accurate.id';
  document.querySelector('.status__dot')?.classList.toggle('status__dot--ok', state.connected);

  const metaStatus = document.getElementById('meta-status');
  if (metaStatus) metaStatus.textContent = state.connected ? 'Tersambung' : 'Menunggu koneksi API';
}

async function initBranches() {
  const select = document.getElementById('branch');
  const note = document.getElementById('branch-note');
  if (!select || !note) return;

  const branches = await fetchBranches();
  state.branches = branches;

  if (!branches.length) {
    select.disabled = true;
    select.innerHTML = '<option>Belum ada cabang</option>';
    note.textContent = 'Belum ada cabang dari server. Isi ACCURATE_BRANCHES setelah API terpasang.';
    updateStatus();
    return;
  }

  select.disabled = false;
  select.innerHTML = [
    '<option value="*">Semua cabang</option>',
    ...branches.map((branch) => `<option value="${esc(branch.id)}">${esc(branch.name)}</option>`)
  ].join('');
  state.branch = branches[0].id;
  select.value = state.branch;

  const incomplete = branches.filter((branch) => !branch.configured).length;
  note.textContent = `${branches.length} cabang terdaftar${
    incomplete ? `, ${incomplete} belum lengkap kredensialnya` : ''
  }.`;

  updateStatus();
  if (currentRoute().view === 'detail') {
    render();
    if (state.branch) retryReport(currentRoute().id);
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
    `<a class="cat" href="#/" aria-current="${state.group === 'semua' ? 'page' : 'false'}">Semua <span class="cat__n">${REPORTS.length}</span></a>`,
    ...GROUPS.map(
      (group) =>
        `<a class="cat" href="#/kelompok/${group.id}" aria-current="${state.group === group.id ? 'page' : 'false'}">${esc(
          group.title
        )} <span class="cat__n">${inGroup(group.id)}</span></a>`
    )
  ];
  return `<nav class="rail" aria-label="Kelompok laporan">
    <h2 class="rail__title">Kelompok</h2>
    <div class="rail__list">${items.join('')}</div>
    <p class="rail__note">Sumber data: Accurate.id. Data ditarik saat laporan dibuka.</p>
  </nav>`;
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

  return GROUPS.map((group) => {
    const rows = reports.filter((report) => report.group === group.id);
    if (!rows.length) return '';
    return `<section class="group" aria-labelledby="group-${group.id}">
      <div class="group__head">
        <h2 class="group__title" id="group-${group.id}">${esc(group.title)}</h2>
        <span class="group__count">${rows.length} laporan</span>
      </div>
      ${rows
        .map(
          (report, index) => `<a class="report" href="#/laporan/${report.id}">
        <span class="report__num" aria-hidden="true">${pad(index + 1)}</span>
        <span>
          <span class="report__title">${esc(report.title)}</span>
          <span class="report__desc">${esc(report.summary)}</span>
          <span class="report__meta">Modul ${esc(report.module)} · ${report.columns.length} kolom · ${esc(
            report.cadence
          )}</span>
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
      ? 'Setiap laporan menyebut sumber modul dan kolom yang akan tampil. Pilih satu untuk melihat datanya.'
      : `Laporan pada kelompok ${groupTitle(state.group).toLowerCase()}, dengan sumber modul dan kolom yang sudah disiapkan.`;

  main.innerHTML = `<div class="layout">
    ${renderRail()}
    <section aria-labelledby="view-title">
      <div class="view__head">
        <h1 class="view__title" id="view-title" tabindex="-1">${esc(title)}</h1>
        <p class="view__count" id="view-count">${reports.length} dari ${REPORTS.length} laporan</p>
      </div>
      <p class="view__lede">${esc(lede)}</p>
      <div class="toolbar">
        <div class="field">
          <label class="field__label" for="q">Cari laporan</label>
          <input class="field__input" id="q" type="search" placeholder="Nama laporan, modul, atau kelompok" autocomplete="off" spellcheck="false">
        </div>
      </div>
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

function filterMarkup(report) {
  if (!report.dateRange) return '';

  const { from, to } = reportFilters(report.id);
  return `<form class="filters" data-report="${esc(report.id)}">
    <div class="field field--date">
      <label class="field__label" for="from-date">Dari tanggal</label>
      <input class="field__input" id="from-date" name="from" type="date" value="${esc(from)}">
    </div>
    <div class="field field--date">
      <label class="field__label" for="to-date">Sampai tanggal</label>
      <input class="field__input" id="to-date" name="to" type="date" value="${esc(to)}">
    </div>
    <div class="filters__actions">
      <button type="submit" class="btn">Terapkan</button>
      <button type="button" class="btn btn--quiet" data-action="reset-range" data-report="${esc(report.id)}">Reset</button>
    </div>
  </form>`;
}

function tableMarkup(report, rows, branchId = state.branch) {
  const head = report.columns.map((column) => `<th scope="col">${esc(column)}</th>`).join('');
  const clickable = Boolean(report.itemDetail);

  const body = rows
    .map((row) => {
      const cells = report.columns
        .map((_, index) => `<td>${esc(Array.isArray(row) ? row[index] ?? '' : row[report.columns[index]] ?? '')}</td>`)
        .join('');

      if (!clickable) return `<tr>${cells}</tr>`;

      const number = Array.isArray(row) ? row[0] ?? '' : '';
      return `<tr class="data-table__row" tabindex="0" data-action="invoice" data-number="${esc(number)}" data-branch="${esc(
        branchId
      )}" aria-label="Buka rincian item faktur ${esc(number)}">${cells}</tr>`;
    })
    .join('');

  const hint = clickable ? '<p class="table-hint">Klik baris untuk melihat rincian item.</p>' : '';
  return `<div class="table-wrap"><table class="data-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${hint}`;
}

function allBranchesMarkup(report, data) {
  const groups = data.groups ?? [];
  const ok = data.summary?.ok ?? groups.filter((group) => !group.error).length;
  const total = data.summary?.total ?? groups.length;
  const failed = data.summary?.failed ?? total - ok;
  const rowCount = groups.reduce((sum, group) => sum + (group.rows?.length ?? 0), 0);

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
      return `<div class="branch-group">
        <div class="branch-group__head">
          <h2 class="branch-group__name">${esc(group.name)}</h2>
          <span class="branch-group__meta">${rows.length} baris</span>
        </div>
        ${
          rows.length
            ? tableMarkup(report, rows, group.id)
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
      ${exportActions(report)}
    </div>
    ${blocks}
    <div class="panel__actions">
      <button type="button" class="btn btn--quiet" data-action="retry" data-report="${report.id}">Muat ulang semua cabang</button>
    </div>`;
}

function exportActions(report) {
  if (report.itemDetail) {
    return `<div class="export-actions">
      <button type="button" class="btn btn--quiet btn--small" data-action="export" data-report="${esc(report.id)}">Unduh CSV Ringkas</button>
      <button type="button" class="btn btn--quiet btn--small" data-action="export-detailed" data-report="${esc(report.id)}">Unduh CSV + Rincian Barang</button>
    </div>`;
  }
  return `<button type="button" class="btn btn--quiet btn--small" data-action="export" data-report="${esc(report.id)}">Unduh CSV</button>`;
}

function panelMarkup(report) {
  const panel = state.panel;

  if (panel.status === 'loading') {
    return `<div class="panel__label">Menarik data</div>
      <div class="loading" role="status">
        <span class="loading__track" aria-hidden="true"><span class="loading__bar"></span></span>
        <span>Menghubungi Accurate.id untuk ${esc(report.title.toLowerCase())} di ${esc(branchScope())}</span>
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

    return `<div class="panel__bar">
        <span class="panel__label">${rows.length} baris</span>
        ${exportActions(report)}
      </div>
      ${tableMarkup(report, rows, state.branch)}`;
  }

  return `<div class="panel__label">Belum ada data</div>
    <h2 class="panel__title">Laporan ini masih kosong</h2>
    <p class="panel__text">${
      state.branch
        ? `Dashboard belum membaca Accurate.id untuk ${esc(branchScope())}, jadi tidak ada angka yang bisa ditampilkan.`
        : 'Belum ada cabang terdaftar di server, jadi belum ada sumber data yang bisa dibaca.'
    } Kolom di atas sudah disiapkan. Tekan Muat ulang untuk menarik data terbaru.</p>
    <div class="panel__actions">
      <button type="button" class="btn" data-action="open-connect">Cara menghubungkan Accurate</button>
      ${
        state.branch
          ? `<button type="button" class="btn btn--quiet" data-action="retry" data-report="${report.id}">Muat ulang</button>`
          : ''
      }
    </div>`;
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
    <aside class="detail__side" aria-labelledby="keterangan-title">
      <h2 class="rail__title" id="keterangan-title">Keterangan</h2>
      <dl class="meta">
        <dt>Sumber data</dt><dd>Accurate.id, modul ${esc(report.module)}</dd>
        <dt>Cabang</dt><dd>${esc(isAllBranches() ? 'Semua cabang' : branchName() || 'Belum ada cabang')}</dd>
        <dt>Frekuensi</dt><dd>${esc(report.cadence)}</dd>
        <dt>Kolom</dt><dd>${report.columns.map(esc).join(', ')}</dd>
        <dt>Status</dt><dd id="meta-status">${state.connected ? 'Tersambung' : 'Menunggu koneksi API'}</dd>
      </dl>
    </aside>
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
    document.title = report ? `${report.title} · ASAPMGI` : 'Laporan tidak ditemukan · ASAPMGI';
    renderDetail(route.id);
    if (report && state.branch) {
      retryReport(route.id);
    }
  } else {
    document.title = 'ASAPMGI · Daftar laporan';
    renderList();
  }

  const heading = main.querySelector('h1');
  if (heading) heading.focus({ preventScroll: true });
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
    const data = await fetchReport(id, state.branch, reportFilters(id));
    state.panel = { status: 'ready', data };
    state.connected = data.mode === 'all' ? data.groups.some((group) => !group.error) : true;
  } catch (error) {
    state.panel = { status: 'error', error };
    state.connected = false;
  }

  updateStatus();
  const route = currentRoute();
  if (route.view === 'detail' && route.id === id) paintPanel(report);
}

async function openInvoice(branchId, number) {
  if (!invoiceDialog) return;
  const body = document.getElementById('invoice-dialog-body');
  if (!body) return;

  body.innerHTML = `<div class="loading" role="status">
    <span class="loading__track" aria-hidden="true"><span class="loading__bar"></span></span>
    <span>Mengambil rincian item faktur ${esc(number)}...</span>
  </div>`;
  invoiceDialog.showModal();

  try {
    const { invoice, items } = await fetchInvoice(branchId, number);
    state.currentInvoice = { branchId, invoice, items };

    body.innerHTML = `
      <div class="invoice-summary">
        <div class="invoice-meta">
          <div><span class="meta-label">Nomor Faktur:</span> <strong>${esc(invoice.number ?? number)}</strong></div>
          <div><span class="meta-label">Pelanggan:</span> <strong>${esc(invoice.customer ?? '-')}</strong></div>
          <div><span class="meta-label">Tanggal:</span> <strong>${esc(invoice.date ?? '-')}</strong></div>
          <div><span class="meta-label">Total Faktur:</span> <strong>Rp ${formatAmount(invoice.total ?? 0)}</strong></div>
        </div>
        <div class="invoice-actions">
          <button type="button" class="btn btn--quiet btn--small" data-action="export-current-invoice">Unduh CSV Faktur Ini</button>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th scope="col">Kode</th>
              <th scope="col">Nama Barang</th>
              <th scope="col" class="num">Kuantitas</th>
              <th scope="col">Satuan</th>
              <th scope="col" class="num">Harga Satuan</th>
              <th scope="col" class="num">Total</th>
            </tr>
          </thead>
          <tbody>
            ${
              items.length
                ? items
                    .map(
                      (item) => `
              <tr>
                <td>${esc(item.code || '-')}</td>
                <td>${esc(item.name || '-')}</td>
                <td class="num">${item.quantity}</td>
                <td>${esc(item.unit || '')}</td>
                <td class="num">${formatAmount(item.price)}</td>
                <td class="num">${formatAmount(item.total)}</td>
              </tr>`
                    )
                    .join('')
                : '<tr><td colspan="6" class="table-empty">Tidak ada item rincian pada faktur ini.</td></tr>'
            }
          </tbody>
        </table>
      </div>`;
  } catch (error) {
    body.innerHTML = `
      <div class="state state--error">
        <h3 class="state__title">Rincian faktur gagal ditarik</h3>
        <p class="state__text">${esc(error.message)}</p>
        <pre class="panel__detail">${esc(error.detail ?? error.code ?? '')}</pre>
      </div>`;
  }
}

function exportCurrentInvoiceCsv() {
  if (!state.currentInvoice) return;
  const { invoice, items } = state.currentInvoice;

  const escapeCsv = (val) => {
    const str = String(val ?? '').trim();
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'Nomor Faktur',
    'Tanggal',
    'Pelanggan',
    'Kode Barang',
    'Nama Barang',
    'Kuantitas',
    'Satuan',
    'Harga Satuan',
    'Total Barang',
    'Total Faktur'
  ];
  const lines = [headers.map(escapeCsv).join(',')];

  if (!items.length) {
    lines.push(
      [
        invoice.number ?? '',
        invoice.date ?? '',
        invoice.customer ?? '',
        '',
        '',
        '0',
        '',
        '0',
        '0',
        invoice.total ?? 0
      ]
        .map(escapeCsv)
        .join(',')
    );
  } else {
    for (const item of items) {
      lines.push(
        [
          invoice.number ?? '',
          invoice.date ?? '',
          invoice.customer ?? '',
          item.code ?? '',
          item.name ?? '',
          item.quantity ?? 0,
          item.unit ?? '',
          item.price ?? 0,
          item.total ?? 0,
          invoice.total ?? 0
        ]
          .map(escapeCsv)
          .join(',')
      );
    }
  }

  const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(csvBlob);
  const a = document.createElement('a');
  const safeNumber = String(invoice.number ?? 'faktur').replace(/[^a-zA-Z0-9_-]/g, '_');
  a.href = url;
  a.download = `rincian_${safeNumber}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function exportDetailedReportCsv(reportId, buttonEl) {
  const report = reportById(reportId);
  const data = state.panel.data;
  if (!report || !data) return;

  const originalText = buttonEl ? buttonEl.textContent : 'Unduh CSV + Rincian Barang';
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

    const targetInvoices = [];
    if (data.mode === 'all') {
      for (const group of data.groups ?? []) {
        if (group.error || !Array.isArray(group.rows)) continue;
        for (const row of group.rows) {
          const number = Array.isArray(row) ? row[0] : '';
          if (number) {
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
        const number = Array.isArray(row) ? row[0] : '';
        if (number) {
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

    const CONCURRENCY = 6;
    let completed = 0;
    const updateProgress = () => {
      if (buttonEl) {
        buttonEl.textContent = `Menarik rincian (${completed}/${targetInvoices.length})...`;
      }
    };
    updateProgress();

    let currentIndex = 0;
    const detailedMap = new Map();

    const workers = Array.from({ length: Math.min(CONCURRENCY, targetInvoices.length) }, async () => {
      while (currentIndex < targetInvoices.length) {
        const idx = currentIndex++;
        const item = targetInvoices[idx];
        const cacheKey = `${item.branchId}:${item.number}`;
        try {
          const res = await fetchInvoice(item.branchId, item.number);
          detailedMap.set(cacheKey, res);
        } catch (err) {
          detailedMap.set(cacheKey, { error: err.message });
        }
        completed++;
        updateProgress();
      }
    });

    await Promise.all(workers);

    const isAll = data.mode === 'all';
    const headers = isAll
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

    const lines = [headers.map(escapeCsv).join(',')];

    for (const item of targetInvoices) {
      const cacheKey = `${item.branchId}:${item.number}`;
      const detail = detailedMap.get(cacheKey) || {};
      const invData = detail.invoice || {};
      const items = Array.isArray(detail.items) ? detail.items : [];

      const transDate = invData.date || (Array.isArray(item.row) ? item.row[1] : '');
      const customer = invData.customer || (Array.isArray(item.row) ? item.row[2] : '');
      const status = Array.isArray(item.row) ? item.row[5] ?? '' : '';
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

    const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(csvBlob);
    const a = document.createElement('a');
    const branchSlug = isAllBranches() ? 'semua-cabang' : state.branch || 'cabang';
    const todayIso = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `${report.id}_rincian_barang_${branchSlug}_${todayIso}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalText;
    }
  }
}

function exportReportCsv(reportId) {
  const report = reportById(reportId);
  const data = state.panel.data;
  if (!report || !data) return;

  const escapeCsv = (val) => {
    const str = String(val ?? '').trim();
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const lines = [];

  if (data.mode === 'all') {
    lines.push(['Cabang', ...report.columns].map(escapeCsv).join(','));
    for (const group of data.groups ?? []) {
      if (group.error || !Array.isArray(group.rows)) continue;
      for (const row of group.rows) {
        const cells = [
          group.name,
          ...report.columns.map((_, i) => (Array.isArray(row) ? row[i] ?? '' : row[report.columns[i]] ?? ''))
        ];
        lines.push(cells.map(escapeCsv).join(','));
      }
    }
  } else {
    lines.push(report.columns.map(escapeCsv).join(','));
    for (const row of data.rows ?? []) {
      const cells = report.columns.map((_, i) => (Array.isArray(row) ? row[i] ?? '' : row[report.columns[i]] ?? ''));
      lines.push(cells.map(escapeCsv).join(','));
    }
  }

  const csvBlob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(csvBlob);
  const a = document.createElement('a');
  const branchSlug = isAllBranches() ? 'semua-cabang' : state.branch || 'cabang';
  const todayIso = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${report.id}_${branchSlug}_${todayIso}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

document.addEventListener('click', (event) => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;

  if (action === 'open-connect') dialog.showModal();
  if (action === 'close-dialog') dialog.close();
  if (action === 'close-invoice') invoiceDialog?.close();
  if (action === 'retry') retryReport(trigger.dataset.report);
  if (action === 'export') exportReportCsv(trigger.dataset.report);
  if (action === 'export-detailed') exportDetailedReportCsv(trigger.dataset.report, trigger);
  if (action === 'export-current-invoice') exportCurrentInvoiceCsv();
  if (action === 'invoice') {
    const number = trigger.dataset.number;
    const branch = trigger.dataset.branch || state.branch;
    if (number && branch) openInvoice(branch, number);
  }
  if (action === 'reset-range') {
    const reportId = trigger.dataset.report;
    state.filters[reportId] = { from: '', to: '' };
    const form = trigger.closest('form.filters');
    if (form) form.reset();
    retryReport(reportId);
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

  state.filters[reportId] = { from, to };
  retryReport(reportId);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' || event.key === ' ') {
    const target = event.target.closest('[data-action="invoice"]');
    if (target && document.activeElement === target) {
      event.preventDefault();
      target.click();
    }
  }
});

dialog?.addEventListener('click', (event) => {
  if (event.target === dialog) dialog.close();
});

invoiceDialog?.addEventListener('click', (event) => {
  if (event.target === invoiceDialog) invoiceDialog.close();
});

window.addEventListener('hashchange', render);

const branchSelect = document.getElementById('branch');
branchSelect?.addEventListener('change', () => {
  if (branchSelect.disabled) return;
  state.branch = branchSelect.value;
  state.connected = false;
  updateStatus();
  render();
});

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
