// Transaction Marker — port 1:1 dari Tools/Transaction-Marker Pandora Stack.
// Parser, kriteria highlight, ringkasan Admin Fee, dan HTML tabel (termasuk
// inline style untuk Excel/Word) dipertahankan apa adanya.

import { flashSuccess } from './tool-shared.js';

let els = {};
let controller = null;
let highlightColor = 'cyan';

const TD_STYLE = 'border: 1px solid #000000; padding: 1px 2px; vertical-align: top; font-family: Arial; font-size: 7pt; line-height: 1.1; word-wrap: break-word; white-space: normal;';

export function renderTransactionMarkerPage(container) {
  disposeTransactionMarkerPage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;
  highlightColor = 'cyan';

  controller = new AbortController();
  const on = (element, type, handler) => element?.addEventListener(type, handler, { signal: controller.signal });
  const syncSwatches = () => {
    for (const button of container.querySelectorAll('.btn-swatch')) {
      const selected = button.dataset.color === highlightColor;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-checked', selected ? 'true' : 'false');
    }
  };

  on(els.inputText, 'input', () => processInput(els.inputText.value.trim()));
  on(els.btnClear, 'click', clearAll);
  on(els.btnCopy, 'click', (event) => manualCopy(event.currentTarget));
  on(container, 'click', (event) => {
    const swatch = event.target.closest('.btn-swatch');
    if (!swatch) return;
    highlightColor = swatch.dataset.color;
    syncSwatches();
    const text = els.inputText.value.trim();
    if (text) processInput(text);
  });

  processInput(els.inputText.value.trim());
}

export function disposeTransactionMarkerPage() {
  controller?.abort();
  controller = null;
  els = {};
  highlightColor = 'cyan';
}

function processInput(text) {
  if (!text) return resetUI();
  els.outputArea.innerHTML = generateTableHTML(text);
  renderAdminSummary(text);
}

function manualCopy(button) {
  const text = els.inputText.value.trim();
  if (!text) return;
  const html = generateTableHTML(text);
  // Tool asli memasang listener `copy` sementara lalu execCommand, supaya
  // HTML tabel ikut tersalin (text/html) saat ditempel ke Excel/Word.
  const listener = (event) => {
    event.preventDefault();
    event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', 'Table copied');
  };
  document.addEventListener('copy', listener);
  try { document.execCommand('copy'); } catch { /* abaikan */ }
  document.removeEventListener('copy', listener);
  if (button) flashSuccess(button);
}

function parseAmount(value) {
  const cleaned = String(value).replace(/[^\d.,-]/g, '');
  if (!cleaned) return NaN;

  const sign = cleaned.startsWith('-') ? -1 : 1;
  const hasCents = /[.,]\d{2}$/.test(cleaned);
  const digits = cleaned.replace(/\D/g, '');
  return sign * Number(digits) / (hasCents ? 100 : 1);
}

function generateTableHTML(text) {
  const rows = text.split('\n');
  const maxCols = Math.max(...rows.map((r) => r.split(/\t| {2,}/).length));
  let html = '<table id="resultTable" width="100%" style="border-collapse: collapse; width: 100%; margin: 0; padding: 0; border: 1px solid black; font-family: Arial; font-size: 7pt; table-layout: auto;">';

  let prevDate = null;

  rows.forEach((row) => {
    const cols = row.split(/\t| {2,}/);
    const typeIndex = cols.findIndex((col) => /^(DB|CR)$/i.test(col.trim()));
    const transactionType = typeIndex >= 0 ? cols[typeIndex].trim().toUpperCase() : '';
    const amount = typeIndex > 0 ? parseAmount(cols[typeIndex - 1]) : NaN;

    const condBiayaDb = /\bbiaya\b/i.test(row) && /\bdb\b/i.test(row);
    const condMflashCr = /\bmflash\b/i.test(row) && /\bcr\b/i.test(row);
    const condDbNominal = transactionType === 'DB' && (amount === 2500 || amount === 6500);
    const isRowHighlight = condBiayaDb || condMflashCr || condDbNominal;

    const firstCol = cols[0].trim();
    const dateMatch = firstCol.match(/^(\d{4}-\d{2}-\d{2})/);
    const curDate = dateMatch ? dateMatch[1] : null;

    if (curDate && prevDate && curDate !== prevDate) {
      html += `<tr style="height: 30px;"><td colspan="${maxCols}" style="${TD_STYLE} border: none;"></td></tr>`;
    }
    if (curDate) prevDate = curDate;

    html += '<tr>' + cols.map((col) => {
      const colText = col.trim();
      const contentText = isRowHighlight
        ? `<span class="highlight-${highlightColor}" style="background: ${highlightColor}; mso-highlight: ${highlightColor};">${colText}</span>`
        : colText;
      return `<td style="${TD_STYLE}">${contentText}</td>`;
    }).join('') + '</tr>';
  });

  return html + '</table>';
}

function collectAdminTotals(text) {
  const totals = {};
  let activeDate = null;

  text.split('\n').forEach((row) => {
    const cols = row.split(/\t| {2,}/);
    const dateMatch = (cols[0] || '').trim().match(/^(\d{4}-\d{2}-\d{2})/);
    if (dateMatch) activeDate = dateMatch[1];

    const typeIndex = cols.findIndex((col) => /^(DB|CR)$/i.test(col.trim()));
    const transactionType = typeIndex >= 0 ? cols[typeIndex].trim().toUpperCase() : '';
    const amount = typeIndex > 0 ? parseAmount(cols[typeIndex - 1]) : NaN;
    const isAdmin = activeDate && transactionType === 'DB' && (
      /\bbiaya\b/i.test(row) || amount === 2500 || amount === 6500
    );

    if (isAdmin && Number.isFinite(amount)) totals[activeDate] = (totals[activeDate] || 0) + Math.abs(amount);
  });

  return totals;
}

function formatRupiah(value) {
  return 'Rp ' + Math.round(value).toLocaleString('id-ID');
}

function formatShortDate(date) {
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return match ? Number(match[3]) + ' ' + month[Number(match[2]) - 1] : date;
}

function renderAdminSummary(text) {
  const entries = Object.entries(collectAdminTotals(text)).sort(([a], [b]) => a.localeCompare(b));
  if (!els.adminSummary) return;

  els.adminSummary.hidden = entries.length === 0;
  els.adminSummary.innerHTML = entries.length ? '<span class="admin-summary-title">Admin Fee</span>' + entries.map(([date, total]) => `
        <div class="admin-summary-item">
            <span>${formatShortDate(date)}</span>
            <strong>${formatRupiah(total)}</strong>
        </div>
    `).join('') : '';
}

function clearAll() {
  els.inputText.value = '';
  resetUI();
  els.inputText.focus();
}

function resetUI() {
  els.outputArea.innerHTML = '';
  if (els.adminSummary) {
    els.adminSummary.hidden = true;
    els.adminSummary.innerHTML = '';
  }
}

const SVG_TRASH = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';
const SVG_COPY = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path></svg>';

function pageMarkup() {
  return `<div class="transaction-marker">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Transaction Marker</h1>
      </div>
    </div>
    <div class="detail__body">
      <section class="panel transaction-marker-panel">
        <textarea id="inputText" placeholder="Paste bank statement text here..." spellcheck="false"></textarea>
        <div class="actions">
          <div class="button-group">
            <div class="icon-toolbar" role="toolbar" aria-label="Transaction marker actions">
              <button class="btn-icon btn-delete" id="btnClear" type="button" title="Clear data" aria-label="Clear data">${SVG_TRASH}</button>
              <button class="btn-icon" id="btnCopy" type="button" title="Copy table" aria-label="Copy table">${SVG_COPY}</button>
              <span class="toolbar-separator" aria-hidden="true"></span>
              <div class="highlight-picker" role="radiogroup" aria-label="Highlight color">
                <span class="highlight-picker-label">Highlight</span>
                <div class="highlight-options">
                  <button class="btn-swatch active" data-color="cyan" type="button" role="radio" aria-checked="true" title="Use cyan highlight"><span class="swatch-dot" aria-hidden="true"></span><span>Cyan</span></button>
                  <button class="btn-swatch" data-color="yellow" type="button" role="radio" aria-checked="false" title="Use yellow highlight"><span class="swatch-dot" aria-hidden="true"></span><span>Yellow</span></button>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div id="adminSummary" class="admin-summary" hidden></div>
        <div id="outputArea"></div>
      </section>
    </div>
  </div>`;
}
