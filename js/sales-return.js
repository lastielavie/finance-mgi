// Halaman Retur Penjualan: pilih cabang, tempel satu atau banyak nomor retur /
// nomor faktur, lalu tampilkan item kategori jasa yang ter-retur dan teknisi di
// fakturnya. Semua pemetaan data ada di server (lib/sales-return.js).

import { fetchBranches, fetchSalesReturn } from './api.js';
import { escapeHtml, copyToClipboard, flashSuccess } from './tool-shared.js';

const BRANCHES_PREF_KEY = 'finance-mgi.branches';
const MAX_NUMBERS = 50;

let els = {};
let controller = null;
let lastPayload = null;
let runId = 0;
let resetRequested = false;

export function renderSalesReturnPage(container) {
  disposeSalesReturnPage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;

  lastPayload = null;
  controller = new AbortController();
  const on = (element, type, handler) =>
    element?.addEventListener(type, handler, { signal: controller.signal });

  on(els.form, 'submit', run);
  on(els.btnCopy, 'click', () => {
    const text = formatClipboard(lastPayload);
    if (!text) return;
    copyToClipboard(text);
    flashSuccess(els.btnCopy);
  });
  on(els.btnResetField, 'click', () => {
    els.technicianField.value = '';
    resetRequested = true;
    run();
  });

  loadBranches();
  els.numbers?.focus();
}

export function disposeSalesReturnPage() {
  controller?.abort();
  controller = null;
  runId += 1;
  els = {};
  lastPayload = null;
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

function parseNumbers(raw) {
  return [...new Set(String(raw ?? '').split(/[\n\r,;]+/).map((part) => part.trim()).filter(Boolean))];
}

async function run(event) {
  event?.preventDefault();

  const branch = String(els.branchSelect?.value ?? '').trim();
  const numbers = parseNumbers(els.numbers?.value);
  const technicianField = String(els.technicianField?.value ?? '').trim();
  const debug = Boolean(els.debug?.checked);
  const pendingReset = resetRequested;
  resetRequested = false;

  if (!branch || !numbers.length) {
    showMessage('Pilih cabang dan isi minimal satu nomor retur / nomor faktur.', 'warn');
    return;
  }
  if (numbers.length > MAX_NUMBERS) {
    showMessage(`Maksimal ${MAX_NUMBERS} nomor sekali jalan. Saat ini ${numbers.length} nomor.`, 'warn');
    return;
  }

  rememberBranch(branch);
  const currentRun = ++runId;
  setBusy(true);
  showMessage(
    numbers.length === 1
      ? 'Menarik data retur dari Accurate…'
      : `Memproses ${numbers.length} nomor dari Accurate…`,
    'loading'
  );
  els.result.hidden = true;
  els.copyBar.hidden = true;
  lastPayload = null;

  try {
    const payload = await fetchSalesReturn(branch, numbers, {
      technicianField,
      debug,
      resetTechnician: pendingReset
    });
    if (currentRun !== runId) return;

    lastPayload = payload;
    paintResults(payload);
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
  if (els.numbers) els.numbers.disabled = busy;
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

function entriesOf(payload) {
  return Array.isArray(payload?.results) ? payload.results : [payload];
}

function paintResults(payload) {
  const entries = entriesOf(payload);
  const batch = Array.isArray(payload?.results);
  const ok = entries.filter((entry) => !entry.error).length;
  const totalItems = entries.reduce((sum, entry) => sum + (entry.items?.length ?? 0), 0);
  const totalAmount = entries.reduce((sum, entry) => sum + Number(entry.total || 0), 0);

  if (!batch && entries[0] && !entries[0].error) {
    paintSingle(entries[0]);
  } else {
    els.summary.innerHTML = `
      <p class="sr-summary__meta">
        ${entries.length} nomor diproses · ${ok} berhasil · ${entries.length - ok} gagal ·
        ${totalItems} item jasa · total ${money(totalAmount)}
      </p>`;
  }

  if (batch || entries.some((entry) => entry.error)) paintBatchTable(entries);

  const notes = [];
  for (const entry of entries) {
    if (entry.error) {
      notes.push(`${entry.input}: ${entry.error.message ?? entry.error.code}${entry.error.detail ? ` — ${entry.error.detail}` : ''}`);
      continue;
    }
    for (const note of entry.notes ?? []) notes.push(`${entry.input}: ${note}`);
  }
  els.notes.innerHTML = notes.length
    ? `<ul>${notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>`
    : '';
  els.notes.hidden = !notes.length;

  const debugPayloads = entries.filter((entry) => entry.debug).map((entry) => ({ input: entry.input, ...entry.debug }));
  if (debugPayloads.length) {
    els.debugWrap.hidden = false;
    els.debug.textContent = JSON.stringify(debugPayloads, null, 2);
  } else {
    els.debugWrap.hidden = true;
    els.debug.textContent = '';
  }
}

function paintSingle(result) {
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
    return;
  }

  els.tableWrap.innerHTML = `
    <table class="sr-table">
      <thead><tr>
        <th scope="col">#</th>
        <th scope="col">Nama barang / jasa</th>
        <th scope="col">Kategori</th>
        <th scope="col">Qty</th>
        <th scope="col">Nominal</th>
      </tr></thead>
      <tbody>${items.map((item, index) => `
        <tr>
          <td class="sr-num">${index + 1}</td>
          <td>${escapeHtml(item.name || '—')}</td>
          <td>${escapeHtml(item.category || '—')}</td>
          <td class="sr-num">${escapeHtml(item.quantity ?? '')}</td>
          <td class="sr-money">${money(item.amount)}</td>
        </tr>`).join('')}</tbody>
      <tfoot><tr>
        <td colspan="4">Total</td>
        <td class="sr-money">${money(result.total)}</td>
      </tr></tfoot>
    </table>`;
}

function paintBatchTable(entries) {
  const rows = [];

  for (const entry of entries) {
    if (entry.error) {
      rows.push(`
        <tr class="sr-row--error">
          <td>${escapeHtml(entry.input)}</td>
          <td colspan="6">${escapeHtml(entry.error.message ?? entry.error.code)}</td>
        </tr>`);
      continue;
    }

    const technician = escapeHtml(entry.invoice?.technician || '—');
    if (!(entry.items ?? []).length) {
      rows.push(`
        <tr>
          <td>${escapeHtml(entry.input)}</td>
          <td>${technician}</td>
          <td colspan="4">Tidak ada item jasa</td>
        </tr>`);
      continue;
    }

    for (const item of entry.items) {
      rows.push(`
        <tr>
          <td>${escapeHtml(entry.input)}</td>
          <td>${technician}</td>
          <td>${escapeHtml(item.returnNumber || '—')}</td>
          <td>${escapeHtml(item.name || '—')}</td>
          <td>${escapeHtml(item.category || '—')}</td>
          <td class="sr-num">${escapeHtml(item.quantity ?? '')}</td>
          <td class="sr-money">${money(item.amount)}</td>
        </tr>`);
    }
  }

  const total = entries.reduce((sum, entry) => sum + Number(entry.total || 0), 0);
  els.tableWrap.innerHTML = `
    <table class="sr-table sr-table--batch">
      <thead><tr>
        <th scope="col">Input</th>
        <th scope="col">Teknisi</th>
        <th scope="col">No. retur</th>
        <th scope="col">Nama jasa</th>
        <th scope="col">Kategori</th>
        <th scope="col">Qty</th>
        <th scope="col">Nominal</th>
      </tr></thead>
      <tbody>${rows.join('')}</tbody>
      <tfoot><tr>
        <td colspan="6">Total</td>
        <td class="sr-money">${money(total)}</td>
      </tr></tfoot>
    </table>`;
}

function formatClipboard(payload) {
  if (!payload) return '';
  const lines = [];

  for (const entry of entriesOf(payload)) {
    if (entry.error) {
      lines.push(`${entry.input}\tGAGAL: ${entry.error.message ?? entry.error.code}`);
      continue;
    }
    const invoice = entry.invoice ?? {};
    lines.push(`No. Faktur: ${invoice.number || '-'}`);
    lines.push(`Input: ${entry.input} | No. Retur: ${(entry.returns ?? []).map((r) => r.number).join(', ') || '-'}`);
    lines.push(`Teknisi: ${invoice.technician || '-'}`);
    lines.push(`Pelanggan: ${invoice.customer || '-'}`);
    for (const item of entry.items ?? []) {
      lines.push(`${item.name || '-'}\t${item.category || '-'}\t${money(item.amount)}`);
    }
    lines.push(`Total: ${money(entry.total)}`);
    lines.push('');
  }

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
        <p class="panel-desc">Tempel satu atau banyak nomor (satu per baris, boleh dipisah koma). Nomor boleh nomor retur atau nomor faktur asli.</p>
        <form id="form" class="sr-form">
          <div class="sr-form__row">
            <label class="sr-field">
              <span>Cabang</span>
              <select id="branchSelect" class="sr-input" required></select>
            </label>
            <label class="sr-field sr-field--grow">
              <span>Nomor retur / faktur</span>
              <textarea id="numbers" class="sr-input sr-textarea" rows="4" autocomplete="off" spellcheck="false" placeholder="MF-FP.28575&#10;MF-FP.28449&#10;SRT.2026.11.00002" required></textarea>
            </label>
            <button id="btnRun" class="btn btn--primary" type="submit">Tarik data</button>
          </div>
          <div class="sr-form__advanced">
            <label class="sr-field">
              <span>Field teknisi <small>(opsional)</small></span>
              <input id="technicianField" class="sr-input" type="text" autocomplete="off" placeholder="charField3">
            </label>
            <button id="btnResetField" class="btn btn--quiet btn--small" type="button">Reset ke otomatis</button>
            <label class="sr-check">
              <input id="debug" type="checkbox"> Sertakan data mentah
            </label>
            <p class="sr-form__help">
              Kosongkan saja: sistem memakai <code>charField3</code> bila terisi, atau mencari field teknisi
              per transaksi. Hanya pilihan manual yang disimpan untuk cabang ini. Kalau hasilnya salah,
              isi field yang benar lalu klik <strong>Tarik data</strong>, atau klik <strong>Reset ke otomatis</strong>.
            </p>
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
