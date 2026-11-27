// Halaman Gross Profit: tarik Jumlah Pendapatan dan Laba Kotor per cabang dari
// laporan Laba Rugi Accurate, tampilkan rekap terpisah per tanggal sebagai
// Cabang | Gross | Profit, lalu unduh XLSX satu sheet untuk semua tanggal
// (kolom Tanggal ditambahkan supaya baris tetap bisa dibedakan).
//
// Penarikan dilakukan per cabang, lalu hasilnya digabung di browser. Cabang
// tanpa kredensial dilewati, bukan menggagalkan seluruh tarikan.

import { fetchBranches, fetchGrossProfit } from './api.js';
import { GROUPS } from './data.js';
import { buildGrossProfitWorkbook, grossProfitFileName } from '../lib/gross-profit-export.js';

const BRANCH_CONCURRENCY = 6;
// Sama dengan lib/gross-profit.js: satu tanggal = satu panggilan Accurate.
const MAX_RANGE_DAYS = 31;
// Kunci yang sama dengan halaman laporan lain, supaya pilihan cabang yang
// disimpan di Gross Profit bisa dimuat di halaman mana pun.
const BRANCHES_PREF_KEY = 'finance-mgi.branches';

const MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember'
];

// Cabang khusus jurnal (MGI Lima, Mflash Care, Mflash Scrap) tidak ditampilkan
// di Gross Profit untuk semua user.
const EXCLUDED_BRANCH_PATTERNS = [
  /mgi[-_\s]*lima/i,
  /mflash[-_\s]*care/i,
  /mflash[-_\s]*scrap/i
];

function isExcludedGrossProfitBranch(branch) {
  const id = String(branch?.id ?? '').toLowerCase();
  const name = String(branch?.name ?? '').toLowerCase();
  return EXCLUDED_BRANCH_PATTERNS.some((pattern) => pattern.test(id) || pattern.test(name));
}

const state = {
  branches: [],
  from: '',
  to: '',
  status: 'idle',
  statusText: '',
  groups: [],
  runId: 0
};

let els = {};
let uiController = null;

function readStoredBranches() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(BRANCHES_PREF_KEY) ?? 'null');
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

function saveStoredBranches(ids) {
  const unique = [...new Set((ids ?? []).map(String))];
  try {
    if (unique.length) window.localStorage.setItem(BRANCHES_PREF_KEY, JSON.stringify(unique));
    else window.localStorage.removeItem(BRANCHES_PREF_KEY);
  } catch {
    // localStorage diblokir: pilihan tetap jalan untuk sesi ini.
  }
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

const esc = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const pad = (value) => String(value).padStart(2, '0');

const isoLocal = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

const round2 = (value) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

const formatMoney = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(number);
};

function formatDate(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return String(iso ?? '');
  return `${Number(match[3])} ${MONTHS[Number(match[2]) - 1] ?? ''} ${match[1]}`;
}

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
  return GROUPS.find((group) => group.id === 'laba-rugi')?.title ?? 'Laba Rugi';
}

function branchOptionsMarkup() {
  if (!state.branches.length) {
    return '<span class="field__hint">Daftar cabang belum dimuat.</span>';
  }

  return state.branches
    .map(
      (branch) =>
        `<label><input type="checkbox" name="branches" value="${esc(branch.id)}" checked> ${esc(branch.name)}${branch.configured === false ? ' <span class="gross-profit__branch-note">(belum siap)</span>' : ''
        }</label>`
    )
    .join('');
}

function pageMarkup() {
  const range = defaultRange();
  state.from = range.from;
  state.to = range.to;

  return `<div class="gross-profit detail">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Gross Profit</h1>
      </div>
    </div>
    <div class="detail__body">
      <form class="panel gross-profit__form" id="gross-profit-form" novalidate>
        <div class="filters">
          <div class="field field--date">
            <label class="field__label" for="gross-profit-from">Dari tanggal</label>
            <input class="field__input" type="date" id="gross-profit-from" name="from" value="${esc(range.from)}">
          </div>
          <div class="field field--date">
            <label class="field__label" for="gross-profit-to">Sampai tanggal</label>
            <input class="field__input" type="date" id="gross-profit-to" name="to" value="${esc(range.to)}">
          </div>
          <div class="filters__actions gross-profit__shortcuts">
            <button type="button" class="btn btn--quiet btn--small" data-action="today">Hari ini</button>
            <button type="button" class="btn btn--quiet btn--small" data-action="month">Bulan ini</button>
          </div>
          <div class="field field--wide">
            <span class="field__label">Cabang</span>
            <div class="branch-picker" id="gross-profit-branches">${branchOptionsMarkup()}</div>
            <div class="branch-picker__actions">
              <button type="button" class="btn btn--quiet btn--small" data-action="select-all">Pilih semua</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="clear">Kosongkan</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="save-branches">Simpan</button>
              <button type="button" class="btn btn--quiet btn--small" data-action="load-branches">Muat tersimpan</button>
            </div>
          </div>
          <div class="filters__actions">
            <button type="submit" class="btn" id="gross-profit-run">Tarik data</button>
            <button type="button" class="btn btn--quiet" id="gross-profit-export" disabled>Unduh XLSX</button>
            <button type="button" class="btn btn--quiet" id="gross-profit-reset" data-action="reset">Reset</button>
            <span class="gross-profit__status" id="gross-profit-status" role="status" aria-live="polite">Pilih rentang tanggal dan cabang, lalu tarik data.</span>
          </div>
        </div>
      </form>
      <div class="gross-profit__output" id="gross-profit-output"></div>
    </div>
  </div>`;
}

function selectedIds() {
  return [...els.branches.querySelectorAll('input[name="branches"]:checked')].map((input) => input.value);
}

// Rekap terpisah per tanggal: satu bagian untuk tiap tanggal yang punya angka,
// berisi baris semua cabang yang berhasil ditarik.
function daySections() {
  const dates = enumerateDates(state.from, state.to);
  const ok = state.groups.filter((group) => group.status === 'ok');

  return dates
    .map((date) => {
      const rows = ok
        .map((group) => {
          const day = (group.days ?? []).find((item) => item.date === date);
          return {
            branch: group.name,
            gross: Number(day?.gross ?? 0),
            cogs: Number(day?.cogs ?? 0),
            profit: Number(day?.profit ?? 0)
          };
        })
        .filter((row) => row.gross !== 0 || row.cogs !== 0 || row.profit !== 0);

      return { date, rows };
    })
    .filter((section) => section.rows.length);
}

function enumerateDates(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return [];

  const dates = [];
  for (let time = start; time <= end; time += 86_400_000) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }
  return dates;
}

function rangeDays(from, to) {
  return enumerateDates(from, to).length;
}

function setStatus(text, tone = '') {
  state.statusText = text;
  if (!els.status) return;
  els.status.textContent = text;
  els.status.dataset.tone = tone;
}

function updateExportButton() {
  const hasRows = state.status === 'done' && daySections().length > 0;
  els.export.disabled = !hasRows;
}

function branchChipMarkup() {
  if (!state.groups.length) return '';

  return `<ul class="gross-profit__branches">${state.groups
    .map((group) => {
      const label =
        group.status === 'loading'
          ? 'Menarik...'
          : group.status === 'ok'
            ? formatMoney(group.profit)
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
      return `<li class="gross-profit__branch gross-profit__branch--${tone || 'pending'}">
        <span class="gross-profit__branch-name">${esc(group.name)}</span>
        <span class="gross-profit__branch-state">${esc(label)}</span>
      </li>`;
    })
    .join('')}</ul>`;
}

function summaryMarkup() {
  const ok = state.groups.filter((group) => group.status === 'ok');
  const skipped = state.groups.filter((group) => group.status === 'skipped');
  const failed = state.groups.filter((group) => group.status === 'error');
  const sections = daySections();
  const totalGross = round2(ok.reduce((sum, group) => sum + Number(group.gross ?? 0), 0));
  const totalProfit = round2(ok.reduce((sum, group) => sum + Number(group.profit ?? 0), 0));

  const stats = [
    ['Cabang berhasil', `${ok.length} / ${state.groups.length}`],
    ['Tanggal berisi data', `${sections.length} / ${rangeDays(state.from, state.to)}`],
    ['Total Gross', formatMoney(totalGross)],
    ['Total Profit', formatMoney(totalProfit)]
  ];

  return `<div class="gross-profit__summary">
    ${stats
      .map(
        ([label, value]) =>
          `<div class="gross-profit__stat"><span class="gross-profit__stat-label">${esc(label)}</span><span class="gross-profit__stat-value">${esc(value)}</span></div>`
      )
      .join('')}
    <button type="button" class="btn btn--quiet btn--small gross-profit__download" data-action="download" ${sections.length ? '' : 'disabled'
    }>Unduh XLSX</button>
  </div>
  ${skipped.length
      ? `<p class="gross-profit__note">Dilewati karena kredensial belum diisi: ${esc(
        skipped.map((group) => group.name).join(', ')
      )}.</p>`
      : ''
    }
  ${failed.length
      ? `<div class="gross-profit__note gross-profit__note--error"><strong>Gagal ditarik:</strong> ${esc(
        failed.map((group) => `${group.name} (${group.message ?? 'tanpa keterangan'})`).join('; ')
      )}</div>`
      : ''
    }`;
}

function dayTableMarkup(section) {
  const body = section.rows
    .map(
      (row) => `<tr>
        <td class="gross-profit__branch-cell">${esc(row.branch)}</td>
        <td class="gross-profit__num">${esc(formatMoney(row.gross))}</td>
        <td class="gross-profit__num${row.profit < 0 ? ' gross-profit__num--negative' : ''}">${esc(
        formatMoney(row.profit)
      )}</td>
      </tr>`
    )
    .join('');

  return `<section class="gross-profit__day" aria-label="Rekap ${esc(section.date)}">
      <h3 class="gross-profit__day-title">${esc(formatDate(section.date))}</h3>
      <div class="table-wrap gross-profit__table-wrap">
        <table class="data-table gross-profit__table">
          <thead><tr><th scope="col">Cabang</th><th scope="col">Gross</th><th scope="col">Profit</th></tr></thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </section>`;
}

function tableMarkup() {
  const sections = daySections();
  if (!sections.length) {
    return `<div class="state"><p class="state__title">Tidak ada data</p><p class="state__text">Tidak ada cabang yang berhasil ditarik pada rentang tanggal ini.</p></div>`;
  }

  return `<div class="gross-profit__days">${sections.map(dayTableMarkup).join('')}</div>`;
}

function outputMarkup() {
  if (state.status === 'idle') {
    return `<div class="state"><p class="state__title">Belum ada data</p><p class="state__text">Pilih rentang tanggal dan cabang, lalu tekan Tarik data. Gross adalah Jumlah Pendapatan, Profit adalah Laba Kotor.</p></div>`;
  }

  if (state.status === 'loading') {
    return `<div class="gross-profit__loading"><div class="loading"><span class="loading__track" aria-hidden="true"></span><span>${esc(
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
  const loading = els.output?.querySelector('.gross-profit__loading');
  if (loading) {
    loading.innerHTML = `<div class="loading"><span class="loading__track" aria-hidden="true"></span><span>${esc(
      state.statusText
    )}</span></div>${branchChipMarkup()}`;
  }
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
  if (rangeDays(from, to) > MAX_RANGE_DAYS) {
    setStatus(`Maksimal ${MAX_RANGE_DAYS} tanggal per tarikan. Persempit rentangnya.`, 'error');
    return;
  }
  if (!branches.length) {
    setStatus('Pilih minimal satu cabang.', 'error');
    return;
  }

  const runId = ++state.runId;
  state.from = from;
  state.to = to;
  state.status = 'loading';
  state.groups = state.branches
    .filter((branch) => branches.includes(branch.id))
    .map((branch) => ({
      id: branch.id,
      name: branch.name,
      status: branch.configured === false ? 'skipped' : 'pending',
      message: branch.configured === false ? 'Kredensial cabang ini belum diisi di server.' : '',
      days: [],
      gross: 0,
      cogs: 0,
      profit: 0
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
        const data = await fetchGrossProfit(group.id, from, to);
        if (runId !== state.runId) return;
        group.status = 'ok';
        group.days = data.days ?? [];
        group.gross = data.gross;
        group.cogs = data.cogs;
        group.profit = data.profit;
        group.message = '';
      } catch (error) {
        if (runId !== state.runId) return;
        group.status = error?.code === 'BRANCH_NOT_CONFIGURED' ? 'skipped' : 'error';
        group.message = error?.detail || error?.message || 'Gagal menarik data cabang ini.';
      }

      paintProgress();
    });

    if (runId !== state.runId) return;

    state.status = 'done';
    const ok = state.groups.filter((group) => group.status === 'ok');
    const skippedCount = state.groups.filter((group) => group.status === 'skipped').length;
    const totalProfit = round2(ok.reduce((sum, group) => sum + Number(group.profit ?? 0), 0));
    const filledDays = daySections().length;

    const parts = [
      `${ok.length} cabang`,
      `${filledDays} tanggal berisi data`,
      `total profit ${formatMoney(totalProfit)}`
    ];
    if (skippedCount) parts.push(`${skippedCount} cabang dilewati`);
    setStatus(`Selesai: ${parts.join(', ')}.`);
    paintOutput();
  } catch (error) {
    if (runId !== state.runId) return;
    state.status = 'error';
    setStatus(error?.detail || error?.message || 'Gagal menarik Gross Profit.', 'error');
    paintOutput();
  } finally {
    if (runId === state.runId) els.run.disabled = false;
  }
}

async function download() {
  const sections = daySections();
  if (!sections.length) return;

  const label = els.export.textContent;
  els.export.disabled = true;
  els.export.textContent = 'Menyiapkan...';

  try {
    const bytes = await buildGrossProfitWorkbook(
      sections.map((section) => ({ date: section.date, rows: section.rows })),
      { from: state.from, to: state.to }
    );
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    // Nama file mengikuti cabang yang benar-benar masuk ke XLSX, bukan semua
    // cabang yang dicentang (cabang tanpa kredensial dilewati).
    link.download = grossProfitFileName({
      branches: state.groups.filter((group) => group.status === 'ok').map((group) => group.id),
      from: state.from,
      to: state.to
    });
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

function setAll(checked) {
  if (!els.branches) return;
  for (const input of els.branches.querySelectorAll('input[name="branches"]')) input.checked = checked;
}

function resetPage() {
  state.runId += 1;
  const range = defaultRange();
  setRange(range.from, range.to);
  state.from = range.from;
  state.to = range.to;

  setAll(true);

  state.status = 'idle';
  state.groups = [];
  setStatus('Pilih rentang tanggal dan cabang, lalu tarik data.');
  if (els.run) els.run.disabled = state.branches.length === 0;
  paintOutput();
}

function bindEvents(container, signal) {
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
      if (action === 'reset') resetPage();
      if (action === 'save-branches') {
        const selected = selectedIds();
        if (!selected.length) {
          alert('Pilih minimal satu cabang sebelum disimpan.');
          return;
        }
        saveStoredBranches(selected);
        flashButton(trigger, 'Tersimpan');
      }
      if (action === 'load-branches') {
        const saved = readStoredBranches();
        const inputs = [...els.branches.querySelectorAll('input[name="branches"]')];
        const valid = new Set((saved ?? []).filter((id) => inputs.some((input) => input.value === id)));

        if (!valid.size) {
          alert('Belum ada pilihan cabang tersimpan yang cocok.');
          return;
        }

        inputs.forEach((input) => {
          input.checked = valid.has(input.value);
        });
        flashButton(trigger, 'Dimuat');
      }
      if (action === 'download') download();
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
    form: container.querySelector('#gross-profit-form'),
    from: container.querySelector('#gross-profit-from'),
    to: container.querySelector('#gross-profit-to'),
    branches: container.querySelector('#gross-profit-branches'),
    status: container.querySelector('#gross-profit-status'),
    run: container.querySelector('#gross-profit-run'),
    export: container.querySelector('#gross-profit-export'),
    reset: container.querySelector('#gross-profit-reset'),
    output: container.querySelector('#gross-profit-output')
  };
}

export async function renderGrossProfitPage(container) {
  disposeGrossProfitPage();
  container.innerHTML = pageMarkup();
  mountEls(container);

  state.status = 'idle';
  state.statusText = '';
  state.groups = [];

  uiController = new AbortController();
  bindEvents(container, uiController.signal);
  paintOutput();

  // Cabang khusus Jurnal BSI (MGI Lima, Mflash Care, Mflash Scrap) tidak
  // ditampilkan di daftar Gross Profit.
  els.run.disabled = true;

  try {
    const branches = await fetchBranches();
    state.branches = (Array.isArray(branches) ? branches : []).filter(
      (branch) => !isExcludedGrossProfitBranch(branch)
    );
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

export function disposeGrossProfitPage() {
  state.runId += 1;
  uiController?.abort();
  uiController = null;
  els = {};
  state.branches = [];
  state.groups = [];
  state.from = '';
  state.to = '';
  state.status = 'idle';
  state.statusText = '';
}
