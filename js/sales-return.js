// Halaman Retur Penjualan: pilih cabang, ketik nomor retur atau nomor faktur,
// lalu tampilkan item kategori jasa yang ter-retur beserta teknisi di fakturnya.
//
// Semua pemetaan data ada di server (lib/sales-return.js). Halaman ini hanya
// mengirim input dan merapikan hasilnya untuk dibaca atau disalin.

import { fetchBranches, fetchSalesReturn } from './api.js';
import { escapeHtml, copyToClipboard, flashSuccess } from './tool-shared.js';

const BRANCHES_PREF_KEY = 'finance-mgi.branches';

let els = {};
let controller = null;
let lastResult = null;
let runId = 0;

export function renderSalesReturnPage(container) {
  disposeSalesReturnPage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;

  lastResult = null;
  controller = new AbortController();
  const on = (element, type, handler) =>
    element?.addEventListener(type, handler, { signal: controller.signal });

  on(els.form, 'submit', run);
  on(els.btnCopy, 'click', () => {
    const text = formatClipboard(lastResult);
    if (!text) return;
    copyToClipboard(text);
    flashSuccess(els.btnCopy);
  });

  loadBranches();
  els.number?.focus();
}

export function disposeSalesReturnPage() {
  controller?.abort();
  controller = null;
  runId += 1;
  els = {};
  lastResult = null;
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

  if (saved && available.some((branch) => branch.id === saved)) els.branchSelect.value = saved;
  if (!available.length) {
    els.hint.textContent = 'Belum ada cabang dengan kredensial Accurate. Isi ACCURATE_BRANCHES di server.';
  }
}

async function run(event) {
  event?.preventDefault();

  const branch = String(els.branchSelect?.value ?? '').trim();
  const number = String(els.number?.value ?? '').trim();
  const technicianField = String(els.technicianField?.value ?? '').trim();
  const debug = Boolean(els.debug?.checked);

  if (!branch || !number) {
    showMessage('Pilih cabang dan isi nomor retur / nomor faktur terlebih dahulu.', 'warn');
    return;
  }

  rememberBranch(branch);
  const currentRun = ++runId;
  setBusy(true);
  showMessage('Menarik data retur dari Accurate…', 'loading');
  els.result.hidden = true;
  els.copyBar.hidden = true;
  lastResult = null;

  try {
    const result = await fetchSalesReturn(branch, number, { technicianField, debug });
    if (currentRun !== runId) return;

    lastResult = result;
    paintResult(result);
    els.result.hidden = false;
    els.copyBar.hidden = false;
    setMessage('', '');
  } catch (error) {
    if (currentRun !== runId) return;
    const detail = error.detail ? ` ${error.detail}` : '';
    showMessage(`${error.message ?? 'Gagal menarik data retur.'}${detail}`, 'error');
  } finally {
    if (currentRun === runId) setBusy(false);
  }
}

function setBusy(busy) {
  if (els.btnRun) els.btnRun.disabled = busy;
  if (els.number) els.number.disabled = busy;
}

function setMessage(message, kind) {
  if (!els.message) return;
  els.message.textContent = message;
  els.message.className = `sr-message${kind ? ` sr-message--${kind}` : ''}`;
  els.message.hidden = !message;
}

function showMessage(message, kind) {
  setMessage(message, kind);
  els.result.hidden = true;
  els.copyBar.hidden = true;
}

function money(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0,00';
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  }).format(number);
}

function paintResult(result) {
  const invoice = result.invoice ?? {};
  els.summary.innerHTML = `
    <dl class="sr-summary__grid">
      <div><dt>Teknisi</dt><dd class="sr-summary__technician">${escapeHtml(invoice.technician || '—')}</dd></div>
      <div><dt>No. faktur</dt><dd>${escapeHtml(invoice.number || '—')}</dd></div>
      <div><dt>Pelanggan</dt><dd>${escapeHtml(invoice.customer || '—')}</dd></div>
      <div><dt>Tanggal</dt><dd>${escapeHtml(invoice.date || '—')}</dd></div>
    </dl>
    <p class="sr-summary__meta">
      Pencarian: ${escapeHtml(result.input)} · ${result.matchedBy === 'returnNumber' ? 'nomor retur' : 'nomor faktur'} ·
      ${result.returns?.length ?? 0} retur · ${result.items?.length ?? 0} item jasa
      ${invoice.technicianField ? ` · field teknisi: ${escapeHtml(invoice.technicianField)}` : ''}
    </p>`;

  const items = result.items ?? [];
  if (!items.length) {
    els.tableWrap.innerHTML = '<p class="sr-empty">Tidak ada item kategori jasa yang ter-retur pada nomor ini.</p>';
  } else {
    const rows = items
      .map(
        (item, index) => `<tr>
          <td class="sr-num">${index + 1}</td>
          <td>${escapeHtml(item.name || '—')}</td>
          <td>${escapeHtml(item.category || '—')}</td>
          <td class="sr-num">${escapeHtml(item.quantity ?? '')}</td>
          <td class="sr-money">${money(item.amount)}</td>
        </tr>`
      )
      .join('');

    els.tableWrap.innerHTML = `
      <table class="sr-table">
        <thead><tr>
          <th scope="col">#</th>
          <th scope="col">Nama barang / jasa</th>
          <th scope="col">Kategori</th>
          <th scope="col">Qty</th>
          <th scope="col">Nominal</th>
        </tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr>
          <td colspan="4">Total</td>
          <td class="sr-money">${money(result.total)}</td>
        </tr></tfoot>
      </table>`;
  }

  const notes = (result.notes ?? []).filter(Boolean);
  els.notes.innerHTML = notes.length
    ? `<ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>`
    : '';
  els.notes.hidden = !notes.length;

  if (result.debug) {
    els.debugWrap.hidden = false;
    els.debug.textContent = JSON.stringify(result.debug, null, 2);
  } else {
    els.debugWrap.hidden = true;
    els.debug.textContent = '';
  }
}

function formatClipboard(result) {
  if (!result) return '';
  const invoice = result.invoice ?? {};
  const lines = [
    `No. Faktur: ${invoice.number || '-'}`,
    `Teknisi: ${invoice.technician || '-'}`,
    `Pelanggan: ${invoice.customer || '-'}`,
    '',
    ...(result.returns ?? []).map((entry) => `No. Retur: ${entry.number || '-'}`),
    '',
    ...(result.items ?? []).map(
      (item) => `${item.name || '-'}\t${item.category || '-'}\t${money(item.amount)}`
    ),
    '',
    `Total: ${money(result.total)}`
  ];
  return lines.join('\n');
}

function pageMarkup() {
  return `<div class="sales-return">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Retur Penjualan</h1>
      </div>
    </div>
    <div class="detail__body">
      <section class="panel sr-panel">
        <p class="panel-desc">Tarik item kategori jasa yang ter-retur dari Accurate. Nomor boleh nomor retur atau nomor faktur asli.</p>
        <form id="form" class="sr-form">
          <div class="sr-form__row">
            <label class="sr-field">
              <span>Cabang</span>
              <select id="branchSelect" class="sr-input" required></select>
            </label>
            <label class="sr-field sr-field--grow">
              <span>Nomor retur / faktur</span>
              <input id="number" class="sr-input" type="text" autocomplete="off" spellcheck="false" placeholder="Contoh: RPJ-2601-0042" required>
            </label>
            <button id="btnRun" class="btn btn--primary" type="submit">Tarik data</button>
          </div>
          <div class="sr-form__advanced">
            <label class="sr-field">
              <span>Nama field teknisi <small>(opsional)</small></span>
              <input id="technicianField" class="sr-input" type="text" autocomplete="off" placeholder="Teknisi">
            </label>
            <label class="sr-check">
              <input id="debug" type="checkbox"> Sertakan data mentah
            </label>
          </div>
        </form>
        <p id="hint" class="sr-hint"></p>
        <p id="message" class="sr-message" role="status" aria-live="polite" hidden></p>
      </section>

      <section class="panel sr-result" id="result" hidden>
        <div class="sr-result__head">
          <h2>Hasil penarikan</h2>
          <div id="copyBar" class="sr-result__actions" hidden>
            <button id="btnCopy" class="btn btn--small" type="button">Salin hasil</button>
          </div>
        </div>
        <div id="summary" class="sr-summary" aria-live="polite"></div>
        <div id="tableWrap" class="sr-table-wrap"></div>
        <div id="notes" class="sr-notes" hidden></div>
        <details id="debugWrap" hidden>
          <summary>Data mentah Accurate</summary>
          <pre id="debug"></pre>
        </details>
      </section>
    </div>
  </div>`;
}
