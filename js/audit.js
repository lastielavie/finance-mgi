// Halaman Audit Mutasi BSI: versi mandiri di Finance MGI.
//
// Di-port dari tool Audit Pandora Stack. Semua yang dulu berasal dari
// global/js dan global/cssmilik Pandora kini ada di sini atau di lib/:
// state halaman di modul ini, logika murni di lib/audit-core.js, parser
// statement di lib/statement.js + lib/docx.js, dan ekspor memakai penulis
// XLSX/DOCX lokal. Tidak ada CDN, tidak ada pustaka yang dimuat saat pakai.

import {
    buildPeriods,
    formatCurrency,
    MONTH_SHORT,
    normalizeClipboardAmount,
    parseAuditText,
    parseManual,
    periodLabel,
    processAuditLogic
} from '../lib/audit-core.js';
import {
    parseCsvStatement,
    parseStatementAmount,
    readStatementRows,
    statementHeaderIndexes
} from '../lib/statement.js';
import { parseBsiDocx, readZipText } from '../lib/docx.js';
import { buildXlsx } from '../lib/xlsx.js';
import { buildAuditDocx } from '../lib/audit-export.js';
import { fetchBranches } from './api.js';

const AuditStore = {
    transactions: [],
    periods: [],
    activeTab: 0,
    activeProcessed: [],
    manual: {},
    excCyan: new Set(),
    excYel: new Set(),
    incPink: new Set(),
    manualQrisNetzme: new Set(),

    toggleYel(id) {
        const key = activeStateKey(id);
        this.excYel.has(key) ? this.excYel.delete(key) : this.excYel.add(key);
    },
    togglePink(id) {
        const key = activeStateKey(id);
        this.incPink.has(key) ? this.incPink.delete(key) : this.incPink.add(key);
    },
    toggleNetzmeQris(id) {
        const key = activeStateKey(id);
        this.manualQrisNetzme.has(key) ? this.manualQrisNetzme.delete(key) : this.manualQrisNetzme.add(key);
    },
    cycleOps(id) {
        const cyan = activeStateKey(id);
        const pink = activeStateKey(id);
        if (!this.excCyan.has(cyan) && !this.incPink.has(pink)) {
            this.excCyan.add(cyan);
        } else if (this.excCyan.has(cyan) && !this.incPink.has(pink)) {
            this.incPink.add(pink);
        } else {
            this.excCyan.delete(cyan);
            this.incPink.delete(pink);
        }
    },
    clear() {
        this.excCyan.clear();
        this.excYel.clear();
        this.incPink.clear();
        this.manualQrisNetzme.clear();
        this.transactions = [];
        this.periods = [];
        this.activeProcessed = [];
        this.activeTab = 0;
        this.manual = {};
    }
};

const stateKey = (index, id) => `${index}:${id}`;
const activeStateKey = (id) => stateKey(AuditStore.activeTab, id);

function stateIds(set, index = AuditStore.activeTab) {
    const prefix = `${index}:`;
    return new Set([...set]
        .filter(key => String(key).startsWith(prefix))
        .map(key => parseInt(String(key).slice(prefix.length), 10))
        .filter(Number.isFinite));
}

function stateHas(set, id, index = AuditStore.activeTab) {
    return set.has(stateKey(index, id));
}

let els = {};
let root = null;
let uiController = null;
let branches = [];
let branchActiveIndex = 0;
let fsEditor = null;

const $ = id => els[id];

// ---------- pintu masuk router ----------

export function renderAuditPage(container) {
    disposeAuditPage();
    container.innerHTML = pageMarkup();
    mountEls(container);
    for (const id of ['qrisActualDisplay', 'edcActualDisplay', 'otherCrDisplay', 'setoranTunaiDisplay']) {
        els[id]?.closest('.summary-box')?.classList.add('eye-catching-card');
    }
    resetAuditState();
    uiController = new AbortController();
    bindEvents(uiController.signal);
    actState('blank');
    loadBranches();
}

export function disposeAuditPage() {
    uiController?.abort();
    uiController = null;
    if (els.fullscreenDialog?.open) els.fullscreenDialog.close();
    document.body.style.overflow = '';
    fsEditor = null;
    unmountEls();
    resetAuditState();
}

function resetAuditState() {
    AuditStore.clear();
    branches = [];
    branchActiveIndex = 0;
}

function mountEls(container) {
    root = container;
    els = {};
    for (const node of container.querySelectorAll('[id]')) els[node.id] = node;
    document.body.append(els.branchDropdown, els.downloadMenu);
}

function unmountEls() {
    els.branchDropdown?.remove();
    els.downloadMenu?.remove();
    els = {};
    root = null;
}

// ---------- markup ----------

const COPY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h8"></path></svg>';

function summaryBox(index, title, displayId, options = {}) {
    const input = options.inputId
        ? `<span class="manual-input-wrap hidden-state" id="${options.wrapId}"><span class="rp-prefix">Rp </span><input type="text" id="${options.inputId}" class="manual-input" placeholder="0" inputmode="decimal"></span>`
        : '';
    return `<div class="summary-box box-${index}">
      <p class="summary-title">${title}</p>
      <div class="summary-amount">
        <span id="${displayId}">Rp 0</span>
        ${input}
        <button class="btn-copy" type="button" data-display="${displayId}" data-input="${options.inputId || ''}" title="Salin nominal" aria-label="Salin ${title}">${COPY_ICON}</button>
      </div>
    </div>`;
}

function pageMarkup() {
    return `<div class="audit">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Audit Mutasi BSI</h1>
      </div>
    </div>
    <div class="detail__body">
      <div class="layout">
        <section class="panel start-panel">
          <textarea id="rawInput" class="raw-input" spellcheck="false" placeholder="Tempel data mutasi bank BSI di sini…"></textarea>
          <div class="controls-group">
            <div class="icon-toolbar" role="toolbar" aria-label="Aksi audit">
              <label class="btn-icon upload-button" title="Unggah mutasi BSI" aria-label="Unggah mutasi BSI">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="17 8 12 3 7 8"></polyline>
                  <line x1="12" y1="3" x2="12" y2="15"></line>
                </svg>
                <input id="statementFile" type="file" multiple accept=".xlsx,.xls,.csv,.txt,.docx,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document">
              </label>
              <button id="fullscreenEdit" class="btn-icon" type="button" title="Edit layar penuh" aria-label="Edit teks di layar penuh">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="15 3 21 3 21 9"></polyline>
                  <polyline points="9 21 3 21 3 15"></polyline>
                  <line x1="21" y1="3" x2="14" y2="10"></line>
                  <line x1="3" y1="21" x2="10" y2="14"></line>
                </svg>
              </button>
              <button id="downloadButton" class="btn-icon" type="button" title="Unduh hasil audit" aria-label="Unduh hasil audit" disabled>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                  <polyline points="7 10 12 15 17 10"></polyline>
                  <line x1="12" y1="15" x2="12" y2="3"></line>
                </svg>
              </button>
              <button id="copyValuesToolbar" class="btn-icon hidden-state" type="button" title="Salin Cash, EDC, BSI, QRIS untuk Excel" aria-label="Salin nilai untuk Excel">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect>
                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>
                </svg>
              </button>
              <span class="toolbar-separator" aria-hidden="true"></span>
              <button id="btnClear" class="btn-icon btn-delete" type="button" title="Bersihkan data" aria-label="Bersihkan data" disabled>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <polyline points="3 6 5 6 21 6"></polyline>
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                </svg>
              </button>
            </div>

            <div id="branchSelectWrapper" class="branch-wrapper hidden-state">
              <input id="branchSelect" class="branch-select" type="text" placeholder="Nama cabang" title="Ketik untuk mencari cabang" autocomplete="off">
              <div id="branchDropdown" class="audit-branch-dropdown hidden-state"></div>
              <div id="branchWarn" class="branch-warn hidden-state">Pilih cabang dulu!</div>
            </div>

            <label id="toggleHiddenLabel" class="audit-toggle hidden-state">
              <input id="hideInvalidCb" type="checkbox" checked> Sembunyikan DB, QR &amp; EDC tidak valid
            </label>
          </div>
        </section>

        <section id="dataState" class="panel data-panel hidden-state">
          <div id="periodTabs" class="period-tabs"></div>
          <div id="qrisErrorBox" class="error-box hidden-state">Fee admin QRIS mungkin bukan 0,7%. <u>Masukkan nominal sebenarnya secara manual!</u></div>
          <div id="edcErrorBox" class="error-box hidden-state">Fee admin EDC bukan 1%. <u>Masukkan nominal sebenarnya secara manual!</u></div>
          <div id="summaryCards" class="summary-section">
            ${summaryBox(1, 'Raw Qris', 'rawQrisDisplay')}
            ${summaryBox(2, 'Admin Qris (0,7%)', 'adminQrisDisplay')}
            ${summaryBox(3, 'QRIS Actual', 'qrisActualDisplay', { inputId: 'qrisActualInput', wrapId: 'qrisActualWrap' })}
            ${summaryBox(4, 'Total BSI OPS', 'otherCrDisplay')}
            ${summaryBox(5, 'Raw EDC', 'rawEdcDisplay')}
            ${summaryBox(6, 'Admin EDC (1%)', 'adminEdcDisplay')}
            ${summaryBox(7, 'EDC Actual', 'edcActualDisplay', { inputId: 'edcActualInput', wrapId: 'edcActualWrap' })}
            ${summaryBox(8, 'Cash', 'setoranTunaiDisplay')}
          </div>
          <div id="tableContainer" class="table-container hide-invalid">
            <table>
              <thead>
                <tr>
                  <th class="col-gear" title="Aksi"></th>
                  <th>Date</th>
                  <th>FT Number</th>
                  <th>Description</th>
                  <th>Currency</th>
                  <th class="col-right">Amount</th>
                  <th class="col-center">DB</th>
                  <th class="col-center">CR</th>
                  <th class="col-right">Balance</th>
                </tr>
              </thead>
              <tbody id="tableBody"></tbody>
            </table>
          </div>
        </section>
      </div>
    </div>

    <div id="downloadMenu" class="audit-download-menu hidden-state">
      <button type="button" data-export="excel">Unduh XLSX</button>
      <button type="button" data-export="word">Unduh DOCX</button>
    </div>

    <dialog id="fullscreenDialog" class="fs-edit-dialog" aria-labelledby="fsTitle">
      <div class="fs-edit-panel">
        <div class="fs-edit-head">
          <span id="fsTitle" class="fs-edit-title">Edit teks</span>
          <div class="fs-edit-head-actions">
            <button id="fsToggle" class="fs-edit-toggle" type="button" hidden>Tampilkan semua</button>
            <button id="fsClose" class="fs-edit-close" type="button" aria-label="Tutup editor">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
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

// ---------- nilai & tampilan ----------

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[char]);
}

function formatManualInput(el) {
    const old = el.value;
    const digitsLeft = old.slice(0, el.selectionStart).replace(/\D/g, '').length;
    let raw = old.replace(/[^\d,]/g, '');
    const firstComma = raw.indexOf(',');
    if (firstComma !== -1) raw = raw.slice(0, firstComma + 1) + raw.slice(firstComma + 1).replace(/,/g, '');

    let [intPart, decPart] = raw.split(',');
    intPart = intPart.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    el.value = raw.includes(',') ? `${intPart},${decPart}` : intPart;

    let position = 0;
    let count = 0;
    while (position < el.value.length && count < digitsLeft) {
        if (/\d/.test(el.value[position])) count += 1;
        position += 1;
    }
    el.setSelectionRange(position, position);
}

function finalizeManualInput(el) {
    const number = parseManual(el.value);
    el.value = Number.isNaN(number) ? '' : formatCurrency(number);
}

function updateTitle(selector, baseText, pctText) {
    const el = root?.querySelector(selector);
    if (!el) return;
    const svg = el.querySelector('svg');
    if (svg) {
        el.innerHTML = '';
        el.append(svg, document.createTextNode(` ${baseText} (${pctText})`));
    } else {
        el.textContent = `${baseText} (${pctText})`;
    }
}

function toggleManualInput(id) {
    const display = $(`${id}Display`);
    if (display) display.style.display = 'none';
    setShown($(`${id}Wrap`), true);
}

function setShown(element, shown) {
    if (!element) return;
    element.classList.toggle('hidden-state', !shown);
}

function actState(mode) {
    const hasData = mode === 'data';
    setShown($('dataState'), hasData);
    $('btnClear').disabled = !$('rawInput').value.trim();
    $('downloadButton').disabled = !hasData;
    setShown($('copyValuesToolbar'), hasData);
    setShown($('toggleHiddenLabel'), hasData);
    setShown($('branchSelectWrapper'), hasData);
}

// ---------- alur audit ----------

function renderTabs() {
    const bar = $('periodTabs');
    if (AuditStore.periods.length <= 1) {
        setShown(bar, false);
        bar.innerHTML = '';
        return;
    }
    setShown(bar, true);
    bar.innerHTML = AuditStore.periods.map((period, index) =>
        `<button class="period-tab${index === AuditStore.activeTab ? ' active' : ''}" data-idx="${index}" type="button">${escapeHtml(periodLabel(period))}</button>`
    ).join('');
}

function switchTab(index) {
    if (index === AuditStore.activeTab) return;
    AuditStore.activeTab = index;
    const manual = AuditStore.manual[index] || { qris: '', edc: '' };
    $('qrisActualInput').value = manual.qris || '';
    $('edcActualInput').value = manual.edc || '';
    renderTabs();
    computeAndRenderPeriod();
}

function proc() {
    const text = $('rawInput').value;
    AuditStore.manual = {};
    $('edcActualInput').value = '';
    $('qrisActualInput').value = '';

    const rawTxs = text.trim() ? parseAuditText(text) : [];
    if (!rawTxs.length) {
        AuditStore.periods = [];
        AuditStore.activeProcessed = [];
        renderTabs();
        actState('blank');
        return;
    }

    const built = buildPeriods(rawTxs);
    AuditStore.transactions = built.transactions;
    AuditStore.periods = built.periods;
    if (AuditStore.activeTab >= AuditStore.periods.length) AuditStore.activeTab = 0;
    actState('data');
    renderTabs();
    computeAndRenderPeriod();
}

function computeAndRenderPeriod() {
    const period = AuditStore.periods[AuditStore.activeTab];
    if (!period) return;

    const states = {
        excYel: stateIds(AuditStore.excYel),
        excCyan: stateIds(AuditStore.excCyan),
        incPink: stateIds(AuditStore.incPink),
        manualQrisNetzme: stateIds(AuditStore.manualQrisNetzme),
        qInp: parseManual($('qrisActualInput').value),
        eInp: parseManual($('edcActualInput').value)
    };
    AuditStore.manual[AuditStore.activeTab] = {
        qris: $('qrisActualInput').value,
        edc: $('edcActualInput').value
    };

    const result = processAuditLogic(period.txs, states);
    AuditStore.activeProcessed = result.processed;
    const sum = result.summary;

    setShown($('qrisErrorBox'), sum.qErr && Number.isNaN(states.qInp));
    setShown($('edcErrorBox'), sum.eErr && Number.isNaN(states.eInp));
    toggleManualInput('qrisActual');
    toggleManualInput('edcActual');

    const qrisFee = (sum.qErr && !Number.isNaN(sum.aQris.t) && sum.aQris.t > 0)
        ? `${parseFloat(((sum.aQris.a / sum.aQris.t) * 100).toFixed(2)).toString().replace('.', ',')}%`
        : '0,7%';
    const edcFee = (sum.eErr && !Number.isNaN(sum.aEdc.t) && sum.aEdc.t > 0)
        ? `${parseFloat(((sum.aEdc.a / sum.aEdc.t) * 100).toFixed(2)).toString().replace('.', ',')}%`
        : '1%';
    updateTitle('.box-2 .summary-title', 'Admin Qris', qrisFee);
    updateTitle('.box-6 .summary-title', 'Admin EDC', edcFee);

    $('rawQrisDisplay').textContent = `Rp ${formatCurrency(sum.rQris)}`;
    $('adminQrisDisplay').textContent = `Rp ${formatCurrency(sum.aQris.a || 0)}`;
    $('qrisActualInput').placeholder = sum.qErr ? '0' : formatCurrency(sum.qAct);

    $('rawEdcDisplay').textContent = `Rp ${formatCurrency(sum.rEdc)}`;
    $('adminEdcDisplay').textContent = `Rp ${formatCurrency(sum.aEdc.a || 0)}`;
    $('edcActualInput').placeholder = sum.eErr ? '0' : formatCurrency(sum.eAct);

    $('otherCrDisplay').textContent = `Rp ${formatCurrency(sum.tOps)}`;
    $('setoranTunaiDisplay').textContent = `Rp ${formatCurrency(sum.tSetoran)}`;

    renderTbl(result.processed, period.dates[0]);
}

const ACTION_ICONS = {
    ops: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--hl-ops-txt)" stroke-width="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    qris: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--hl-qris-txt)" stroke-width="2.5"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    setoran: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--hl-setoran-txt)" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    remove: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--text-danger)" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>'
};

function rowClasses(tx) {
    const classes = [];
    if (stateHas(AuditStore.incPink, tx.id)) classes.push('highlight-setoran');
    else if (tx.qris && !tx.exY) classes.push('highlight-qris');
    else if (tx.edc) classes.push('highlight-edc');
    else if (tx.ops && !tx.exC) classes.push('highlight-ops');
    if (tx.typ === 'DB' || tx.invalidQr || tx.hiddenEdcD1) classes.push('row-hidden');
    return classes.join(' ');
}

function actionButton(tx, d1) {
    const txDate = tx.dt.split(/\s+/)[0];
    const allDigits = /^\d+$/.test(tx.desc.replace(/\s+/g, ''));
    const day1Digits = txDate === d1 && allDigits;
    const upper = tx.desc.toUpperCase();
    const hasAcquirer = upper.includes('NETZME') || /TRF DARI\s*-\s*886\s*-\s*MFLASH/.test(upper);
    const acquirerD1 = hasAcquirer && txDate === d1;

    if (acquirerD1 && tx.typ === 'CR') {
        const icon = stateHas(AuditStore.manualQrisNetzme, tx.id) ? ACTION_ICONS.remove : ACTION_ICONS.qris;
        return `<button class="btn-icon action-x" type="button" title="Tandai sebagai QRIS manual" aria-label="Tandai transfer acquirer D1 sebagai QRIS manual" data-action="toggleNetzmeQris" data-id="${tx.id}">${icon}</button>`;
    }
    if (tx.qris) {
        const icon = tx.exY ? ACTION_ICONS.remove : ACTION_ICONS.qris;
        return `<button class="btn-icon action-x" type="button" title="Hapus/pulihkan tanda kuning" aria-label="Hapus atau pulihkan tanda kuning" data-action="toggleYel" data-id="${tx.id}">${icon}</button>`;
    }
    if (tx.ops) {
        const icon = (!tx.exC && !stateHas(AuditStore.incPink, tx.id))
            ? ACTION_ICONS.ops
            : (tx.exC && !stateHas(AuditStore.incPink, tx.id)) ? ACTION_ICONS.remove : ACTION_ICONS.setoran;
        return `<button class="btn-icon action-x" type="button" title="Ubah: BSI OPS -> coretan -> SETORAN TUNAI" aria-label="Ubah BSI OPS menjadi coretan atau SETORAN TUNAI" data-action="cycleOps" data-id="${tx.id}">${icon}</button>`;
    }
    if (!tx.edc && tx.typ === 'CR' && !hasAcquirer && !day1Digits) {
        const icon = stateHas(AuditStore.incPink, tx.id) ? ACTION_ICONS.remove : ACTION_ICONS.setoran;
        return `<button class="btn-icon action-x" type="button" title="Tambah SETORAN TUNAI" aria-label="Tambah SETORAN TUNAI" data-action="togglePink" data-id="${tx.id}">${icon}</button>`;
    }
    return '';
}

function renderTbl(processed, d1) {
    $('tableBody').innerHTML = processed.map(tx => `
        <tr class="${rowClasses(tx)}">
          <td class="col-center">${actionButton(tx, d1)}</td>
          <td class="date">${escapeHtml(tx.dt)}</td>
          <td><code>${escapeHtml(tx.ft)}</code></td>
          <td>${tx.desc}</td>
          <td>${escapeHtml(tx.cur)}</td>
          <td class="amount">${escapeHtml(tx.iAmt)}</td>
          <td class="col-center text-db">${tx.typ === 'DB' ? 'DB' : ''}</td>
          <td class="col-center text-cr">${tx.typ === 'CR' ? 'CR' : ''}</td>
          <td class="amount">${escapeHtml(tx.balI)}</td>
        </tr>
    `).join('');
}

// ---------- salin nilai ----------

function fallbackCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.top = '-9999px';
    document.body.append(area);
    area.select();
    try { document.execCommand('copy'); } catch { /* abaikan */ }
    area.remove();
}

function copyText(text, button, timeout = 1500) {
    if (!text) return;
    const flash = () => {
        if (!button) return;
        if (!button.dataset.label) button.dataset.label = button.innerHTML;
        button.classList.add('success');
        button.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';
        window.clearTimeout(button._copyTimer);
        button._copyTimer = window.setTimeout(() => {
            button.classList.remove('success');
            button.innerHTML = button.dataset.label;
        }, timeout);
    };
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(flash).catch(() => { fallbackCopy(text); flash(); });
    } else {
        fallbackCopy(text);
        flash();
    }
}

function copyVal(displayId, inputId, button) {
    let value = $(displayId)?.textContent || '';
    if (inputId) {
        const input = $(inputId);
        if (input) {
            if (input.value) value = input.value;
            else if (input.placeholder && input.placeholder !== '0') value = input.placeholder;
        }
    }
    copyText(normalizeClipboardAmount(value), button);
}

function copyAllValues(button) {
    const valueOf = (displayId, inputId) => {
        const input = inputId ? $(inputId) : null;
        let value = '';
        if (input) value = input.value || input.placeholder || '';
        else value = $(displayId)?.textContent || '';
        const cleaned = normalizeClipboardAmount(value);
        return cleaned === '0' || cleaned === '' ? '' : cleaned;
    };
    const text = [
        valueOf('setoranTunaiDisplay'),
        valueOf('edcActualDisplay', 'edcActualInput'),
        valueOf('otherCrDisplay'),
        valueOf('qrisActualDisplay', 'qrisActualInput')
    ].join('\n');
    copyText(text, button);
}

// ---------- pilih cabang ----------

async function loadBranches() {
    try {
        const list = await fetchBranches({ scope: 'jurnal' });
        branches = list.map(branch => ({ id: branch.id, label: branch.name || branch.id }));
    } catch {
        branches = [];
    }
}

function positionBranchDropdown() {
    const rect = $('branchSelect').getBoundingClientRect();
    const dropdown = $('branchDropdown');
    dropdown.style.setProperty('--branch-dropdown-left', `${rect.left}px`);
    dropdown.style.setProperty('--branch-dropdown-top', `${rect.bottom + 5}px`);
    dropdown.style.setProperty('--branch-dropdown-width', `${rect.width}px`);
}

function renderBranchDropdown() {
    const dropdown = $('branchDropdown');
    const query = $('branchSelect').value.trim().toLowerCase();
    const matches = (query ? branches.filter(branch => branch.label.toLowerCase().includes(query)) : branches).slice(0, 40);
    if (!matches.length) {
        dropdown.innerHTML = '';
        setShown(dropdown, false);
        return;
    }
    branchActiveIndex = Math.max(0, Math.min(branchActiveIndex, matches.length - 1));
    dropdown.innerHTML = matches.map((branch, index) =>
        `<button class="branch-item ${index === branchActiveIndex ? 'branch-active' : ''}" type="button" data-branch="${escapeHtml(branch.id)}" aria-selected="${index === branchActiveIndex}">${escapeHtml(branch.label)}</button>`
    ).join('');
    positionBranchDropdown();
    setShown(dropdown, true);
    dropdown.querySelector('.branch-active')?.scrollIntoView({ block: 'nearest' });
}

function hideBranchDropdown() {
    setShown($('branchDropdown'), false);
    branchActiveIndex = 0;
}

function validateBranch() {
    const input = $('branchSelect');
    const warn = $('branchWarn');
    if (!input.value.trim()) {
        input.classList.remove('branch-invalid');
        void input.offsetWidth;
        input.classList.add('branch-invalid');
        input.addEventListener('animationend', () => input.classList.remove('branch-invalid'), { once: true });
        setShown(warn, true);
        window.clearTimeout(validateBranch._timer);
        validateBranch._timer = window.setTimeout(() => setShown(warn, false), 2000);
        input.focus();
        return false;
    }
    setShown(warn, false);
    return true;
}

// ---------- unggah berkas ----------

function decodeXml(value) {
    return String(value)
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
        .replace(/&amp;/g, '&');
}

function columnFromLetters(letters) {
    return [...letters].reduce((sum, char) => sum * 26 + (char.charCodeAt(0) - 64), 0) - 1;
}

async function parseXlsxStatement(buffer) {
    const sharedXml = await readZipText(buffer, 'xl/sharedStrings.xml');
    const shared = [];
    if (sharedXml) {
        for (const item of sharedXml.match(/<si[\s\S]*?<\/si>/g) || []) {
            shared.push([...item.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
                .map(match => decodeXml(match[1])).join(''));
        }
    }

    const sheetXml = await readZipText(buffer, 'xl/worksheets/sheet1.xml');
    if (!sheetXml) throw new Error('XLSX tidak berisi sheet pertama yang bisa dibaca.');

    const matrix = [];
    for (const rowXml of sheetXml.match(/<row[\s\S]*?<\/row>/g) || []) {
        const cells = [];
        for (const cellXml of rowXml.match(/<c\b[^>]*?\/?>(?:[\s\S]*?<\/c>)?/g) || []) {
            const ref = /\br="([A-Z]+)(\d+)"/.exec(cellXml);
            const index = ref ? columnFromLetters(ref[1]) : cells.length;
            const type = /\bt="([^"]+)"/.exec(cellXml)?.[1];
            let value = '';
            if (type === 'inlineStr') {
                value = [...cellXml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
                    .map(match => decodeXml(match[1])).join('');
            } else {
                const raw = /<v>([\s\S]*?)<\/v>/.exec(cellXml);
                if (raw) value = type === 's' ? (shared[Number(raw[1])] ?? '') : decodeXml(raw[1]);
            }
            while (cells.length < index) cells.push('');
            cells[index] = value;
        }
        matrix.push(cells);
    }

    const headerIndex = matrix.findIndex(row => statementHeaderIndexes(row));
    if (headerIndex === -1) throw new Error('Header XLSX tidak dikenali. Butuh kolom date, description, amount, db, cr.');
    return readStatementRows(
        matrix.slice(headerIndex),
        statementHeaderIndexes(matrix[headerIndex]),
        parseStatementAmount,
        'XLSX tidak berisi baris transaksi yang bisa dibaca.'
    ).rows;
}

function statementRowsToText(rows) {
    return rows.map(row => [
        row.dateTime || '',
        String(row.ftNumber || '-').replace(/\s+/g, ''),
        row.description || '-',
        row.currency || 'IDR',
        row.amountText || '',
        row.type || '',
        row.balanceText || ''
    ].join(' ')).join('\n');
}

function firstDateRows(rows) {
    if (!rows.length) return rows;
    const first = rows.reduce((earliest, row) => {
        const date = String(row.dateTime || '').slice(0, 10);
        return !earliest || date < earliest ? date : earliest;
    }, '');
    return rows.filter(row => String(row.dateTime || '').startsWith(first));
}

async function handleStatementFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const docxCount = files.filter(file => file.name.toLowerCase().endsWith('.docx')).length;
    const errors = [];
    const parts = [];
    for (const file of files) {
        try {
            const name = file.name.toLowerCase();
            if (name.endsWith('.csv') || name.endsWith('.txt')) {
                const text = await file.text();
                const rows = name.endsWith('.csv') ? parseCsvStatement(text).rows : null;
                parts.push(name.endsWith('.csv') ? statementRowsToText(rows) : text);
            } else if (name.endsWith('.docx')) {
                const allRows = (await parseBsiDocx(await file.arrayBuffer())).rows;
                // Satu DOCX berisi d1 + d2 (overflow). Baca semua tanggal supaya
                // jendela audit (d1,d2), (d2,d3), ... terbentuk, seperti saat
                // paste. Kalau beberapa DOCX diunggah sekaligus, tiap file
                // diambil tanggal pertamanya seperti tool asli, supaya baris
                // yang tumpang tindih antarfile tidak dihitung dua kali.
                const rows = docxCount > 1 ? firstDateRows(allRows) : allRows;
                parts.push(statementRowsToText(rows));
            } else if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
                parts.push(statementRowsToText(await parseXlsxStatement(await file.arrayBuffer())));
            } else {
                throw new Error(`Format ${file.name} tidak dikenal.`);
            }
        } catch (error) {
            errors.push(`${file.name}: ${error.message || 'Statement tidak bisa dibaca.'}`);
        }
    }

    $('rawInput').value = parts.filter(Boolean).join('\n');
    proc();
    if (errors.length) window.alert(errors.join('\n'));
}

// ---------- editor layar penuh ----------

function rawBlocksByDate(text) {
    const blocks = [];
    const pattern = /(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})/g;
    const matches = [...text.matchAll(pattern)];
    for (let index = 0; index < matches.length; index += 1) {
        const start = matches[index].index;
        const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
        blocks.push({ date: matches[index][1].split(/\s+/)[0], text: text.slice(start, end) });
    }
    return blocks;
}

function scopedBlocks(text, dateSet) {
    return rawBlocksByDate(text).filter(block => dateSet.has(block.date)).map(block => block.text.trim()).join('\n');
}

function updateFullscreenGutter() {
    const area = $('fsArea');
    if (!area) return;
    const computed = getComputedStyle(area);
    let lineHeight = Number.parseFloat(computed.lineHeight);
    if (!Number.isFinite(lineHeight)) lineHeight = Number.parseFloat(computed.fontSize) * 1.6;
    const count = area.value.split('\n').length;
    $('fsGutterInner').innerHTML = Array.from({ length: count }, (_, index) =>
        `<div class="fs-edit-gutter-num" style="height:${lineHeight}px;line-height:${lineHeight}px">${index + 1}</div>`
    ).join('');
    $('fsGutterInner').style.paddingTop = computed.paddingTop;
    $('fsGutterInner').style.paddingBottom = computed.paddingBottom;
    $('fsGutter').style.width = `${String(count).length * 9 + 20}px`;
    syncFullscreenScroll();
}

function syncFullscreenScroll() {
    if (!$('fsArea') || !$('fsGutterInner')) return;
    $('fsGutterInner').style.transform = `translateY(${-$('fsArea').scrollTop}px)`;
}

function openRawFullscreen() {
    const period = AuditStore.periods[AuditStore.activeTab];
    const scoped = Boolean(period && AuditStore.periods.length > 1);
    fsEditor = { scoped, dateSet: new Set(period?.dates || []) };
    $('fsToggle').hidden = !scoped;
    $('fsToggle').textContent = 'Tampilkan semua';
    $('fsTitle').textContent = scoped ? `Edit teks — ${periodLabel(period)}` : 'Edit teks';
    $('fsArea').value = scoped ? scopedBlocks($('rawInput').value, fsEditor.dateSet) : $('rawInput').value;
    $('fsArea').placeholder = $('rawInput').placeholder;
    $('fsSave').classList.remove('saved');
    $('fsSave').textContent = 'Simpan';
    $('fullscreenDialog').showModal();
    document.body.style.overflow = 'hidden';
    updateFullscreenGutter();
    $('fsArea').focus();
}

function toggleFullscreenMode() {
    if (!fsEditor?.scoped) return;
    const showAll = $('fsToggle').textContent === 'Tampilkan semua';
    if (showAll) {
        $('fsArea').value = $('rawInput').value;
        $('fsToggle').textContent = `Tampilkan ${periodLabel(AuditStore.periods[AuditStore.activeTab])}`;
        $('fsTitle').textContent = 'Edit teks — Semua';
    } else {
        $('fsArea').value = scopedBlocks($('rawInput').value, fsEditor.dateSet);
        $('fsToggle').textContent = 'Tampilkan semua';
        $('fsTitle').textContent = `Edit teks — ${periodLabel(AuditStore.periods[AuditStore.activeTab])}`;
    }
    updateFullscreenGutter();
    $('fsArea').focus();
}

function saveRawFullscreen() {
    if (!fsEditor) return;
    if (fsEditor.scoped && $('fsToggle').textContent !== 'Tampilkan semua') {
        const others = rawBlocksByDate($('rawInput').value)
            .filter(block => !fsEditor.dateSet.has(block.date))
            .map(block => block.text.trim());
        const combined = [...others, $('fsArea').value].join('\n');
        const sorted = rawBlocksByDate(combined).sort((a, b) => a.date.localeCompare(b.date));
        $('rawInput').value = sorted.map(block => block.text.trim()).join('\n');
    } else {
        $('rawInput').value = $('fsArea').value;
    }
    proc();
    $('fsSave').classList.add('saved');
    $('fsSave').textContent = 'Tersimpan ✓';
    window.setTimeout(() => {
        if ($('fsSave')) {
            $('fsSave').classList.remove('saved');
            $('fsSave').textContent = 'Simpan';
        }
        if ($('fullscreenDialog')?.open) $('fullscreenDialog').close();
    }, 500);
}

// ---------- ekspor ----------

function downloadBlob(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportFileName(extension) {
    const dates = [...new Set(AuditStore.activeProcessed.map(tx => tx.dt.split(' ')[0]))].sort();
    if (!dates.length) return `MUTASI BSI CABANG.${extension}`;
    const first = dates[0].split('-');
    const last = dates[dates.length - 1].split('-');
    const day = first[2] === last[2] ? first[2] : `${first[2]}-${last[2]}`;
    const month = MONTH_SHORT[parseInt(first[1], 10) - 1] || '';
    const branch = $('branchSelect').value.trim().toUpperCase() || 'CABANG';
    return `MUTASI BSI ${branch} ${day} ${month} ${first[0]}.${extension}`;
}

function exportExcel() {
    if (!validateBranch()) return;
    const headers = ['Date', 'FT Number', 'Description', 'Currency', 'Amount', 'DB', 'CR', 'Balance'];
    const rows = AuditStore.activeProcessed.map(tx => [
        tx.dt,
        tx.ft,
        tx.desc.replace(/<[^>]+>/g, '').replace(/\n/g, ' ').trim(),
        tx.cur,
        tx.iAmt,
        tx.typ === 'DB' ? 'DB' : '',
        tx.typ === 'CR' ? 'CR' : '',
        tx.balI
    ]);
    const bytes = buildXlsx([{ name: 'Mutasi', headers, rows }]);
    downloadBlob(
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        exportFileName('xlsx')
    );
}

function exportWord() {
    if (!validateBranch()) return;
    const rows = [['Date', 'FT Number', 'Description', 'Currency', 'Amount', 'DB', 'CR', 'Balance']];

    AuditStore.activeProcessed.forEach((tx) => {
        let highlight;
        if (stateHas(AuditStore.incPink, tx.id)) highlight = 'magenta';
        else if (tx.qris && !tx.exY) highlight = 'yellow';
        else if (tx.edc) highlight = 'green';
        else if (tx.ops && !tx.exC) highlight = 'cyan';

        const lines = tx.desc.split(/<br\s*\/?>/i).map(part => ({
            text: part.replace(/<[^>]+>/g, '').trim(),
            bold: part.includes('<b>') || part.includes('class="text-error"'),
            color: part.includes('class="text-error"') ? 'B91C1C' : undefined,
            highlight
        })).filter(line => line.text);

        // Di Pandora warna highlighter kena semua sel baris, bukan cuma
        // kolom Description, jadi ikut diteruskan ke tiap sel di sini.
        const cell = (text, align = 'left') => ({ text, align, highlight });
        rows.push([
            cell(tx.dt),
            cell(tx.ft),
            { lines, highlight },
            cell(tx.cur),
            cell(tx.iAmt, 'right'),
            cell(tx.typ === 'DB' ? 'DB' : '', 'center'),
            cell(tx.typ === 'CR' ? 'CR' : '', 'center'),
            cell(tx.balI, 'right')
        ]);
    });

    const bytes = buildAuditDocx(rows);
    downloadBlob(
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
        exportFileName('docx')
    );
}

// ---------- event ----------

function bindEvents(signal) {
    const on = (element, type, handler) => element?.addEventListener(type, handler, { signal });

    on($('rawInput'), 'input', proc);
    on($('statementFile'), 'change', event => {
        handleStatementFiles(event.target.files);
        event.target.value = '';
    });

    for (const id of ['edcActualInput', 'qrisActualInput']) {
        on($(id), 'input', event => { formatManualInput(event.target); computeAndRenderPeriod(); });
        on($(id), 'blur', event => { finalizeManualInput(event.target); computeAndRenderPeriod(); });
    }

    on($('hideInvalidCb'), 'change', event => {
        $('tableContainer').classList.toggle('hide-invalid', event.target.checked);
    });

    on($('periodTabs'), 'click', event => {
        const tab = event.target.closest('.period-tab');
        if (tab) switchTab(parseInt(tab.dataset.idx, 10));
    });

    on($('tableBody'), 'click', event => {
        const button = event.target.closest('.action-x');
        if (!button) return;
        const id = parseInt(button.dataset.id, 10);
        const action = button.dataset.action;
        if (action === 'toggleYel') AuditStore.toggleYel(id);
        if (action === 'togglePink') AuditStore.togglePink(id);
        if (action === 'toggleNetzmeQris') AuditStore.toggleNetzmeQris(id);
        if (action === 'cycleOps') AuditStore.cycleOps(id);
        computeAndRenderPeriod();
    });

    on($('btnClear'), 'click', () => {
        $('rawInput').value = '';
        $('edcActualInput').value = '';
        $('qrisActualInput').value = '';
        $('rawInput').style.height = '';
        $('branchSelect').value = '';
        hideBranchDropdown();
        AuditStore.clear();
        proc();
    });

    on(root, 'click', event => {
        const button = event.target.closest('.btn-copy');
        if (button) copyVal(button.dataset.display, button.dataset.input || null, button);
    });
    on($('copyValuesToolbar'), 'click', event => copyAllValues(event.currentTarget));

    on($('fullscreenEdit'), 'click', openRawFullscreen);
    on($('fsToggle'), 'click', toggleFullscreenMode);
    on($('fsClose'), 'click', () => $('fullscreenDialog').close());
    on($('fsSave'), 'click', saveRawFullscreen);
    on($('fsArea'), 'scroll', syncFullscreenScroll);
    on($('fsArea'), 'input', updateFullscreenGutter);
    on($('fullscreenDialog'), 'close', () => {
        fsEditor = null;
        document.body.style.overflow = '';
    });

    on($('downloadButton'), 'click', event => {
        event.stopPropagation();
        const menu = $('downloadMenu');
        const willShow = menu.classList.contains('hidden-state');
        if (willShow) {
            const rect = $('downloadButton').getBoundingClientRect();
            menu.style.left = `${Math.min(rect.left, window.innerWidth - 210)}px`;
            menu.style.top = `${rect.bottom + 6}px`;
        }
        setShown(menu, willShow);
    });
    on($('downloadMenu'), 'click', event => {
        const item = event.target.closest('[data-export]');
        if (!item) return;
        setShown($('downloadMenu'), false);
        if (item.dataset.export === 'excel') exportExcel();
        else if (item.dataset.export === 'word') exportWord();
    });

    on($('branchSelect'), 'input', () => {
        setShown($('branchWarn'), false);
        $('branchSelect').classList.remove('branch-invalid');
        branchActiveIndex = 0;
        renderBranchDropdown();
    });
    on($('branchSelect'), 'keydown', event => {
        const matches = [...$('branchDropdown').querySelectorAll('.branch-item')];
        if (!matches.length) return;
        if (event.key === 'ArrowDown' || event.key === 'PageDown') {
            event.preventDefault();
            branchActiveIndex = Math.min(matches.length - 1, branchActiveIndex + 1);
            renderBranchDropdown();
        } else if (event.key === 'ArrowUp' || event.key === 'PageUp') {
            event.preventDefault();
            branchActiveIndex = Math.max(0, branchActiveIndex - 1);
            renderBranchDropdown();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            matches[branchActiveIndex]?.click();
        } else if (event.key === 'Escape') {
            hideBranchDropdown();
        }
    });
    on($('branchDropdown'), 'click', event => {
        const item = event.target.closest('.branch-item');
        if (!item) return;
        const branch = branches.find(option => option.id === item.dataset.branch);
        $('branchSelect').value = branch?.label || item.textContent;
        hideBranchDropdown();
    });

    on(document, 'click', event => {
        if (!event.target.closest('#downloadButton') && !event.target.closest('.audit-download-menu')) {
            setShown($('downloadMenu'), false);
        }
        if (!event.target.closest('#branchSelect') && !event.target.closest('.audit-branch-dropdown')) {
            hideBranchDropdown();
        }
    });
}
