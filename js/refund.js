// Refund Formatter — port 1:1 dari Tools/Refund di Pandora Stack.
// Logika konversi, pesan, dan format copied text sengaja tidak diubah.
// Yang diganti hanya: struktur halaman SPA, theme token Finance MGI, dan
// helper clipboard/fullscreen yang kini berasal dari js/tool-shared.js.

import {
  copyToClipboard,
  flashSuccess,
  openFullscreenEdit,
  disposeFullscreenEdit
} from './tool-shared.js';

let els = {};
let controller = null;
let currentConvertedNotes = [];

export function renderRefundPage(container) {
  disposeRefundPage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;
  currentConvertedNotes = [];

  controller = new AbortController();
  const on = (element, type, handler) => element?.addEventListener(type, handler, { signal: controller.signal });

  on(els.inputText, 'input', prosesKonversi);
  on(els.btnClear, 'click', () => {
    els.inputText.value = '';
    prosesKonversi();
    els.inputText.focus();
  });
  on(els.btnCopyAll, 'click', () => {
    if (currentConvertedNotes.length === 0) return;
    copyToClipboard(currentConvertedNotes.join('\n\n'));
    flashSuccess(els.btnCopyAll);
  });
  on(els.btnFullscreen, 'click', () => openFullscreenEdit('inputText'));

  prosesKonversi();
  els.inputText.focus();
}

export function disposeRefundPage() {
  controller?.abort();
  controller = null;
  disposeFullscreenEdit();
  document.body.style.overflow = '';
  els = {};
  currentConvertedNotes = [];
}

function prosesKonversi() {
  const rawText = els.inputText.value;
  els.outputContainer.innerHTML = '';
  currentConvertedNotes = [];

  if (!rawText.trim()) {
    els.resultsSection.hidden = true;
    els.outputContainer.style.display = 'none';
    els.resultsCount.innerText = '0 Receipts';
    return;
  }

  els.resultsSection.hidden = false;
  els.outputContainer.style.display = 'grid';

  const lines = rawText.split(/\r?\n/);
  let validNotaCount = 0;

  lines.forEach((line) => {
    if (!line.trim()) return;
    const items = line.split('\t').map((item) => item.trim());
    if (items.length >= 4) {
      validNotaCount += 1;
      const formatText = `${validNotaCount}.\nNota\t: ${items[4] || '-'}\nJenis\t: ${items[3] || '-'}\nNominal\t: ${items[6] || '-'}\nTujuan\t: ${items[8] || '-'}\nBank\t: ${items[7] || '-'}\nNo. Rek\t: ${items[9] || '-'}\nTeknisi\t: ${items[11] || '-'}\nAlasan \t: ${items[10] || '-'}\nSumber\t: ${items[16] || '-'}`;

      currentConvertedNotes.push(formatText);

      const card = document.createElement('div');
      card.className = 'nota-card';
      const pre = document.createElement('pre');
      pre.innerText = formatText;
      card.appendChild(pre);
      els.outputContainer.appendChild(card);
    }
  });

  if (validNotaCount === 0) {
    els.outputContainer.innerHTML = '<div class="empty-state">The data does not match the expected column format. Make sure it comes from a spreadsheet or tab-separated source.</div>';
  }

  els.resultsCount.innerText = `${validNotaCount} Receipts`;
}

const SVG_TRASH = '<span class="hi hi--trash" style="width:12px;height:12px" aria-hidden="true"></span>';
const SVG_FULLSCREEN = '<span class="hi hi--maximize" style="width:12px;height:12px" aria-hidden="true"></span>';
const SVG_COPY = '<span class="hi hi--copy" style="width:12px;height:12px" aria-hidden="true"></span>';

function pageMarkup() {
  return `<div class="refund">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Refund Formatter</h1>
      </div>
    </div>
    <div class="detail__body">
      <section class="panel refund-panel">
        <div class="input-group">
          <textarea id="inputText" placeholder="Paste data here..." autocomplete="off" spellcheck="false"></textarea>
        </div>
        <div class="action-bar">
          <div class="icon-toolbar" role="toolbar" aria-label="Refund data actions">
            <button class="btn-icon btn-delete" id="btnClear" title="Delete all" aria-label="Delete all" type="button">${SVG_TRASH}</button>
            <button class="btn-icon" id="btnFullscreen" type="button" title="Edit in fullscreen" aria-label="Edit in fullscreen">${SVG_FULLSCREEN}</button>
            <button class="btn-icon" id="btnCopyAll" type="button" title="Copy all" aria-label="Copy all">${SVG_COPY}</button>
          </div>
        </div>
      </section>
      <section class="panel results-panel" id="resultsSection" hidden>
        <div class="results-header">
          <span>Conversion Results</span>
          <span class="results-count" id="resultsCount">0 Receipts</span>
        </div>
        <div id="outputContainer" style="display: none;"></div>
      </section>
    </div>
  </div>`;
}
