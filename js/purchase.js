// Halaman Faktur Pembelian: tarik rincian item faktur pembelian dari Accurate
// untuk satu atau beberapa cabang, tampilkan di tabel, lalu unduh XLSX dengan
// kolom yang sama seperti laporan Accurate.
//
// Penarikan dilakukan per cabang (satu permintaan /api/purchase per cabang),
// lalu hasilnya digabung di browser. Cabang tanpa kredensial dilewati, bukan
// menggagalkan seluruh tarikan.

import { fetchBranches, fetchPurchase } from './api.js';
import { GROUPS } from './data.js';
import { buildPurchaseWorkbook, purchaseFileName } from '../lib/purchase-export.js';

const BRANCH_CONCURRENCY = 6;
const PREVIEW_ROWS = 1000;

const state = {
  branches: [],
  from: '',
  to: '',
  status: 'idle',
  statusText: '',
  groups: [],
  pulledIds: [],
  runId: 0,
  showAll: false
};

let els = {};
let uiController = null;

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const pad = (value) => String(value).padStart(2, '0');

const isoLocal = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const displayDate = (iso) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
};

const formatNumber = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 3 }).format(number);
};

function defaultRange() {
  const today = new Date();
  const first = new Date(today.getFullYear(), today.getMonth(), 1);
  return { from: isoLocal(first), to: isoLocal(today) };
}

async function runLimited(items, limit, worker) {
  const size = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  await Promise.all(
    Array.from({ length: size }, async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        await worker(items[index], index);
      }
    })
  );
}

function groupTitle() {
  return GROUPS.find((group) => group.id === 'pembelian')?.title ?? 'Pembelian';
}

function branchOptionsMarkup() {
  if (!state.branches.length) {
    return '<span class="field__hint">Daftar cabang belum dimuat.</span>';
  }

  return state.branches
    .map(
      (branch) =>
        `<label><input type="checkbox" name="branches" value="${esc(branch.id)}" checked> ${esc(branch.name)}${
          branch.configured === false ? ' <span class="purchase__branch-note">(belum siap)</span>' : ''
        }</label>`
    )
    .join('');
}

function pageMarkup() {
  const range = defaultRange();
  state.from = range.from;
  state.to = range.to;

  return `<div class="purchase detail">
    <div class="detail__head">
      <a class="btn btn--quiet detail__back" href="#/"><span aria-hidden="true">&larr;</span> Kembali ke daftar laporan</a>
      <p class="detail__group">Kelompok ${esc(groupTitle())}</p>
      <h1 class="detail__title" tabindex="-1">Faktur pembelian</h1>
      <p class="detail__lede">Rincian item faktur pembelian dari Accurate. Pilih satu cabang atau beberapa cabang sekaligus; hasilnya bisa diunduh sebagai XLSX dengan kolom yang sama seperti laporan Accurate.</p>
    </div>
    <div class="detail__body">
      <form class="panel purchase__form" id="purchase-form" novalidate>
        <div class="filters">
          <div class="field field--date">
            <label class="field__label" for="purchase-from">Dari tanggal</label>
            <input class="field__input" type="date" id="purchase-from" name="from" value="${esc(range.from)}">
          </div>
          <div class="field field--date">
            <label class="field__label" for="purchase-to">Sampai tanggal</label>
            <input class="field__input" type="date" id="purchase-to" name="to" value="${esc(range.to)}">
          </div>
          <div class="filters__actions purchase__shortcuts">
            <button type="button" class="btn btn--quiet btn--small" data-action="today">Hari ini</button>
            <button type="button" class="btn btn--quiet btn--small" data-action="month">Bulan ini</button>
          </div>
          <div class="field field--wide">
            <span class="field__label">Cabang</span>
            <div class="branch-picker" id="purchase-branches">${branchOptionsMarkup()}</div>
            <div class="branch-picker__actions">
              <button type="button" class="btn btn--quiet btn--small" data-action="select-all">Pilih semua</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="clear">Kosongkan</button>
            </div>
          </div>
          <div class="filters__actions">
            <button type="submit" class="btn" id="purchase-run">Tarik data</button>
            <button type="button" class="btn btn--quiet" id="purchase-export" disabled>Unduh XLSX</button>
            <span class="purchase__status" id="purchase-status" role="status" aria-live="polite">Pilih cabang dan tanggal, lalu tarik data.</span>
          </div>
        </div>
      </form>
      <div class="purchase__output" id="purchase-output"></div>
    </div>
  </div>`;
}

function allRows() {
  const rows = [];
  for (const group of state.groups) {
    for (const row of group.rows) rows.push({ ...row, branch: group.name });
  }
  return rows;
}

function selectedIds() {
  return [...els.branches.querySelectorAll('input[name="branches"]:checked')].map((input) => input.value);
}

function setStatus(text, tone = '') {
  state.statusText = text;
  if (!els.status) return;
  els.status.textContent = text;
  els.status.dataset.tone = tone;
}

function updateExportButton() {
  const hasRows = state.status === 'done' && allRows().length > 0;
  els.export.disabled = !hasRows;
}

function branchChipMarkup() {
  if (!state.groups.length) return '';

  return `<ul class="purchase__branches">${state.groups
    .map((group) => {
      const label =
        group.status === 'loading'
          ? 'Menarik...'
          : group.status === 'ok'
            ? `${group.rows.length} baris`
            : group.status === 'skipped'
              ? 'Dilewati'
              : group.status === 'error'
                ? 'Gagal'
                : 'Menunggu';
      const tone =
        group.status === 'ok'
          ? 'ok'
          : group.status === 'error'
            ? 'error'
            : group.status === 'skipped'
              ? 'skipped'
              : '';
      return `<li class="purchase__branch purchase__branch--${tone || 'pending'}">
        <span class="purchase__branch-name">${esc(group.name)}</span>
        <span class="purchase__branch-state">${esc(label)}</span>
      </li>`;
    })
    .join('')}</ul>`;
}

function summaryMarkup() {
  const rows = allRows();
  const ok = state.groups.filter((group) => group.status === 'ok');
  const skipped = state.groups.filter((group) => group.status === 'skipped');
  const failed = state.groups.filter((group) => group.status === 'error');
  const invoiceCount = ok.reduce((sum, group) => sum + (group.invoiceCount ?? 0), 0);

  const stats = [
    ['Baris item', formatNumber(rows.length)],
    ['Faktur', formatNumber(invoiceCount)],
    ['Cabang berhasil', `${ok.length} / ${state.groups.length}`]
  ];

  return `<div class="purchase__summary">
    ${stats
      .map(
        ([label, value]) =>
          `<div class="purchase__stat"><span class="purchase__stat-label">${esc(label)}</span><span class="purchase__stat-value">${esc(value)}</span></div>`
      )
      .join('')}
    <button type="button" class="btn btn--quiet btn--small purchase__download" data-action="download" ${
      rows.length ? '' : 'disabled'
    }>Unduh XLSX</button>
  </div>
  ${
    skipped.length
      ? `<p class="purchase__note">Dilewati karena kredensial belum diisi: ${esc(
          skipped.map((group) => group.name).join(', ')
        )}.</p>`
      : ''
  }
  ${
    failed.length
      ? `<div class="purchase__note purchase__note--error"><strong>Gagal ditarik:</strong> ${esc(
          failed.map((group) => `${group.name} (${group.message ?? 'tanpa keterangan'})`).join('; ')
        )}</div>`
      : ''
  }
  ${problemsMarkup()}`;
}

function problemsMarkup() {
  const problems = [];
  for (const group of state.groups) {
    for (const problem of group.problems ?? []) {
      problems.push(`${group.name}: ${problem.number} (${problem.message})`);
    }
  }
  if (!problems.length) return '';
  return `<details class="purchase__problems"><summary>${problems.length} faktur gagal ditarik</summary><ul>${problems
    .map((text) => `<li>${esc(text)}</li>`)
    .join('')}</ul></details>`;
}

function tableMarkup() {
  const rows = allRows();
  if (!rows.length) {
    return `<div class="state"><p class="state__title">Tidak ada faktur</p><p class="state__text">Tidak ada faktur pembelian pada rentang tanggal ini untuk cabang yang dipilih.</p></div>`;
  }

  const multiBranch = state.groups.filter((group) => group.status === 'ok').length > 1;
  const visible = state.showAll ? rows : rows.slice(0, PREVIEW_ROWS);

  const head = [
    ...(multiBranch ? ['Cabang'] : []),
    'Tanggal',
    'Nomor Faktur',
    'Nama Kategori Barang',
    'Kode Barang',
    'Nama Barang',
    'Kuantitas',
    '@Harga',
    'Pemasok',
    'Status Pembayaran'
  ];

  const body = visible
    .map((row) => {
      const cells = [
        ...(multiBranch ? [`<td class="purchase__branch-cell">${esc(row.branch)}</td>`] : []),
        `<td>${esc(displayDate(row.date))}</td>`,
        `<td class="purchase__mono">${esc(row.number)}</td>`,
        `<td>${esc(row.category)}</td>`,
        `<td class="purchase__mono">${esc(row.code)}</td>`,
        `<td class="purchase__name">${esc(row.name)}</td>`,
        `<td class="purchase__num">${esc(formatNumber(row.quantity))}</td>`,
        `<td class="purchase__num">${esc(formatNumber(row.price))}</td>`,
        `<td>${esc(row.vendor)}</td>`,
        `<td><span class="purchase__pill purchase__pill--${
          String(row.status).toLowerCase() === 'lunas' ? 'paid' : 'open'
        }">${esc(row.status)}</span></td>`
      ];
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');

  const more =
    !state.showAll && rows.length > PREVIEW_ROWS
      ? `<div class="purchase__more">
          <p class="field__hint">Menampilkan ${formatNumber(PREVIEW_ROWS)} dari ${formatNumber(rows.length)} baris. File XLSX tetap berisi semua baris.</p>
          <button type="button" class="btn btn--quiet btn--small" data-action="show-all">Tampilkan semua</button>
        </div>`
      : '';

  return `<div class="table-wrap purchase__table-wrap">
      <table class="data-table purchase__table">
        <thead><tr>${head.map((label) => `<th scope="col">${esc(label)}</th>`).join('')}</tr></thead>
        <tbody>${body}</tbody>
      </table>
    </div>
    ${more}`;
}

function outputMarkup() {
  if (state.status === 'idle') {
    return `<div class="state"><p class="state__title">Belum ada data</p><p class="state__text">Pilih rentang tanggal dan cabang, lalu tekan Tarik data. Hasil beberapa cabang akan digabung dalam satu tabel dan satu file XLSX.</p></div>`;
  }

  if (state.status === 'loading') {
    return `<div class="purchase__loading"><div class="loading"><span class="loading__track" aria-hidden="true"></span><span>${esc(
      state.statusText
    )}</span></div>${branchChipMarkup()}</div>`;
  }

  if (state.status === 'error') {
    return `<div class="state"><p class="state__title">Data belum bisa ditarik</p><p class="state__text">${esc(
      state.statusText
    )}</p></div>`;
  }

  return `${summaryMarkup()}${branchChipMarkup()}${tableMarkup()}`;
}

function paintOutput() {
  if (!els.output) return;
  els.output.innerHTML = outputMarkup();
  updateExportButton();
}

function paintProgress() {
  const done = state.groups.filter((group) => ['ok', 'error', 'skipped'].includes(group.status)).length;
  setStatus(`Menarik data ${done}/${state.groups.length} cabang...`);
  const chips = els.output?.querySelector('.purchase__loading');
  if (chips) chips.innerHTML = `<div class="loading"><span class="loading__track" aria-hidden="true"></span><span>${esc(
    state.statusText
  )}</span></div>${branchChipMarkup()}`;
}

function readForm() {
  return {
    from: els.from.value,
    to: els.to.value,
    branches: selectedIds()
  };
}

function setRange(from, to) {
  els.from.value = from;
  els.to.value = to;
}

async function pull() {
  const { from, to, branches } = readForm();

  if (!from || !to) {
    setStatus('Lengkapi tanggal dari dan sampai.', 'error');
    return;
  }
  if (from > to) {
    setStatus('Tanggal awal tidak boleh melewati tanggal akhir.', 'error');
    return;
  }
  if (!branches.length) {
    setStatus('Pilih minimal satu cabang.', 'error');
    return;
  }

  const runId = ++state.runId;
  state.from = from;
  state.to = to;
  state.pulledIds = branches;
  state.showAll = false;
  state.status = 'loading';
  state.groups = state.branches
    .filter((branch) => branches.includes(branch.id))
    .map((branch) => ({
      id: branch.id,
      name: branch.name,
      status: branch.configured === false ? 'skipped' : 'pending',
      message: branch.configured === false ? 'Kredensial cabang ini belum diisi di server.' : '',
      rows: [],
      problems: [],
      invoiceCount: 0
    }));

  const queue = state.groups.filter((group) => group.status === 'pending');
  if (!queue.length) {
    state.status = 'error';
    setStatus('Semua cabang yang dipilih belum punya kredensial di server.', 'error');
    paintOutput();
    return;
  }

  els.run.disabled = true;
  els.export.disabled = true;
  setStatus(`Menarik data 0/${state.groups.length} cabang...`);
  paintOutput();

  try {
    await runLimited(queue, BRANCH_CONCURRENCY, async (group) => {
      if (runId !== state.runId) return;

      group.status = 'loading';
      paintProgress();

      try {
        const data = await fetchPurchase(group.id, from, to);
        if (runId !== state.runId) return;
        group.status = 'ok';
        group.rows = data.rows;
        group.problems = data.problems;
        group.invoiceCount = data.summary?.invoices ?? 0;
      } catch (error) {
        if (runId !== state.runId) return;
        group.status = error?.code === 'BRANCH_NOT_CONFIGURED' ? 'skipped' : 'error';
        group.message = error?.detail || error?.message || 'Gagal menarik data cabang ini.';
      }

      paintProgress();
    });

    if (runId !== state.runId) return;

    state.status = 'done';
    const rows = allRows().length;
    const okCount = state.groups.filter((group) => group.status === 'ok').length;
    const skippedCount = state.groups.filter((group) => group.status === 'skipped').length;

    const parts = [`${formatNumber(rows)} baris dari ${okCount} cabang`];
    if (skippedCount) parts.push(`${skippedCount} cabang dilewati`);
    setStatus(`Selesai: ${parts.join(', ')}.`);
    paintOutput();
  } catch (error) {
    if (runId !== state.runId) return;
    state.status = 'error';
    setStatus(error?.detail || error?.message || 'Gagal menarik faktur pembelian.', 'error');
    paintOutput();
  } finally {
    if (runId === state.runId) els.run.disabled = false;
  }
}

async function download() {
  const rows = allRows();
  if (!rows.length) return;

  const label = els.export.textContent;
  els.export.disabled = true;
  els.export.textContent = 'Menyiapkan...';

  try {
    const bytes = await buildPurchaseWorkbook(rows);
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = purchaseFileName({ branches: state.pulledIds, from: state.from, to: state.to });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    setStatus(error?.message || 'Gagal membuat file XLSX.', 'error');
  } finally {
    els.export.textContent = label;
    updateExportButton();
  }
}

function bindEvents(container, signal) {
  const setAll = (checked) => {
    for (const input of els.branches.querySelectorAll('input[name="branches"]')) input.checked = checked;
  };

  container.addEventListener(
    'click',
    (event) => {
      const trigger = event.target.closest('[data-action]');
      if (!trigger) return;
      const action = trigger.dataset.action;

      if (action === 'today') {
        const today = isoLocal(new Date());
        setRange(today, today);
      }
      if (action === 'month') {
        const range = defaultRange();
        setRange(range.from, range.to);
      }
      if (action === 'select-all') setAll(true);
      if (action === 'clear') setAll(false);
      if (action === 'download') download();
      if (action === 'show-all') {
        state.showAll = true;
        paintOutput();
      }
    },
    { signal }
  );

  els.form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      pull();
    },
    { signal }
  );

  els.export.addEventListener('click', download, { signal });
}

function mountEls(container) {
  els = {
    form: container.querySelector('#purchase-form'),
    from: container.querySelector('#purchase-from'),
    to: container.querySelector('#purchase-to'),
    branches: container.querySelector('#purchase-branches'),
    status: container.querySelector('#purchase-status'),
    run: container.querySelector('#purchase-run'),
    export: container.querySelector('#purchase-export'),
    output: container.querySelector('#purchase-output')
  };
}

export async function renderPurchasePage(container) {
  disposePurchasePage();
  container.innerHTML = pageMarkup();
  mountEls(container);

  state.status = 'idle';
  state.statusText = '';
  state.groups = [];
  state.pulledIds = [];
  state.showAll = false;

  uiController = new AbortController();
  bindEvents(container, uiController.signal);
  paintOutput();

  // Cabang dimuat setelah halaman tampil; tahan tombol tarik sampai daftarnya siap.
  els.run.disabled = true;

  try {
    state.branches = await fetchBranches();
  } catch {
    state.branches = [];
  }

  if (!els.branches) return;

  els.branches.innerHTML = branchOptionsMarkup();
  els.run.disabled = state.branches.length === 0;
  if (!state.branches.length) {
    setStatus('Daftar cabang tidak tersedia. Periksa ACCURATE_BRANCHES di server.', 'error');
  }
}

export function disposePurchasePage() {
  state.runId += 1;
  uiController?.abort();
  uiController = null;
  els = {};
  state.branches = [];
  state.groups = [];
  state.pulledIds = [];
  state.status = 'idle';
  state.statusText = '';
}
