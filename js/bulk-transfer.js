// Bulk Transfer (BSI) — port 1:1 dari Tools/Bulk-Transfer di Pandora Stack.
// Format angka, tanggal Jakarta, 28 kolom output, template, dropdown, paste TSV,
// fill handle dan navigasi keyboard sengaja tidak diubah.
// Yang diganti supaya mandiri di Finance MGI:
// - semua data bank/akun diimpor dari ./bulk-data.js (bukan window.*);
// - inline onclick/oninput menjadi event delegation dengan data-action/data-id;
// - ekspor TXT memakai downloadBlob() dari ./tool-shared.js;
// - dropdown global dan fill handle dibuat sendiri dengan class unik (.bulk-dd,
//   .bulk-fill-handle) di luar container agar tidak bentrok dengan tool lain;
// - setiap addEventListener memakai satu AbortController, dilepas saat dispose.

import { downloadBlob } from './tool-shared.js';
import { dateFieldMarkup, initDatePickers, syncDatePickers } from './date-picker.js';
import {
  OPS_ACCOUNTS,
  BELANJA_ACCOUNTS,
  SUPPLIER_ACCOUNTS,
  CARE_ACCOUNTS,
  ONL_BANKS,
  SWIFT_BANKS
} from './bulk-data.js';

let root = null;
let els = {};
let controller = null;
let dropdownEl = null;
let fillHandleEl = null;
const timers = new Set();

let rows = [];
let rowCounter = 0;
let branchTabs = [];
let activeBranch = '';
let openDropdownOnFocus = false;

let fillActive = false;
let fillField = null;
let fillColIdx = -1;
let fillSrcTr = null;
let fillSrcInput = null;

const HEADER_COLS = [
  'PAYMENT SUBJECT (50)', 'TRANSFER TYPE', 'SOURCE ACCT (16)', 'SOURCE ACCT (CCY) ',
  'BENEFICIARY COUNTRY ', 'BENEFICIARY TYPE ', 'DESTINATION', 'BENEFICIARY ACCT NAME ',
  'BENEFICIARY NOTIF EMAIL(100)', 'CREDIT AMOUNT CCY', 'AMOUNT', 'USING SPECIAL RATE',
  'TREASURY NUMBER', 'TRANSACTION TYPE', 'TRANSACTION PURPOSE CODE',
  'UNDERLTYING DOC. TYPE CODE', 'DOC. UNDERLYING CODE', 'BANK NAME', 'BANK CODE',
  'BENEFICIARY CITIZENSHIP', 'BENEFICIARY NATIONALITY', 'BENEFICIARY CATEGORY',
  'BENEFICIARY IDENTIFICATION TYPE', 'BENEFICIARY IDENTIFICATION NUMBER',
  'CITY', 'CHARGE TYPE', 'MESSAGE (65)', 'ADDITIONAL MESSAGE (16)'
];

const NAV_COLS = [1, 2, 3, 4, 5, 6, 7];

const SVG_CHECK = '<span class="hi hi--check" style="width:18px;height:18px" aria-hidden="true"></span>';
const SVG_TRASH = '<span class="hi hi--trash" style="width:18px;height:18px" aria-hidden="true"></span>';
const SVG_ADD = '<span class="hi hi--plus" style="width:18px;height:18px" aria-hidden="true"></span>';
const SVG_MENU = '<span class="hi hi--menu" style="width:18px;height:18px" aria-hidden="true"></span>';
const SVG_RESULT = '<span class="hi hi--file" style="width:18px;height:18px" aria-hidden="true"></span>';
const SVG_DOWNLOAD = '<span class="hi hi--download" style="width:18px;height:18px" aria-hidden="true"></span>';

function later(fn, ms) {
  const id = window.setTimeout(() => {
    timers.delete(id);
    fn();
  }, ms);
  timers.add(id);
  return id;
}

function esc(str) {
  return String(str).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function rowEl(id) {
  return root?.querySelector(`tr[data-id="${id}"]`) || null;
}

function showActionSuccess(button) {
  const icon = button?.querySelector('svg');
  if (!icon) return;

  if (!button._defaultIcon) button._defaultIcon = icon.outerHTML;
  if (button._successTimer) {
    window.clearTimeout(button._successTimer);
    timers.delete(button._successTimer);
  }
  icon.outerHTML = SVG_CHECK;
  button.classList.add('success');
  button._successTimer = later(() => {
    const currentIcon = button.querySelector('svg');
    if (currentIcon) currentIcon.outerHTML = button._defaultIcon;
    button.classList.remove('success');
    button._defaultIcon = null;
  }, 1200);
}

function showFieldSuccess(inputs) {
  inputs.forEach((input) => input.classList.add('success-flash'));
  later(() => inputs.forEach((input) => input.classList.remove('success-flash')), 1200);
}

function getSafeBankData(type) {
  if (type === 'ONL') return ONL_BANKS;
  if (type === 'SWIFT') return SWIFT_BANKS;

  console.warn(`Bank data for ${type} is empty. Make sure the bank JavaScript file is loaded.`);
  return [];
}

function getJakartaDateValue(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function renderBulkTransferPage(container) {
  disposeBulkTransferPage();
  root = container;
  root.innerHTML = pageMarkup();
  els = {};
  for (const node of root.querySelectorAll('[id]')) els[node.id] = node;
  initDatePickers(root);

  dropdownEl = document.createElement('div');
  dropdownEl.id = 'bulkGlobalDropdown';
  dropdownEl.className = 'bulk-dd';
  document.body.appendChild(dropdownEl);

  fillHandleEl = document.createElement('div');
  fillHandleEl.id = 'bulkFillHandle';
  fillHandleEl.className = 'bulk-fill-handle';
  document.body.appendChild(fillHandleEl);

  controller = new AbortController();
  const on = (element, type, handler, options) =>
    element?.addEventListener(type, handler, { signal: controller.signal, ...options });
  const onDocument = (type, handler, options) => on(document, type, handler, options);
  const onWindow = (type, handler, options) => on(window, type, handler, options);

  els.uploadDate.value = getJakartaDateValue();
  syncDatePickers(root);

  on(els.fileId, 'input', onParamChange);
  on(els.uploadDate, 'input', onParamChange);

  on(root, 'click', handleActionClick);
  on(els.resultModal, 'click', (event) => {
    if (event.target === els.resultModal) toggleResultModal();
  });
  on(els.careModal, 'click', (event) => {
    if (event.target === els.careModal) closeCareModal();
  });

  onDocument('mousedown', handleDocumentMousedown);
  on(els.dataTableWrap, 'scroll', closeAllDropdowns);
  onWindow('scroll', (event) => {
    if (event.target !== dropdownEl) closeAllDropdowns();
  }, { capture: true });
  onDocument('click', handleDocumentClick);

  on(els.tableBody, 'input', handleCellInput);
  on(els.tableBody, 'change', handleCellChange);
  on(root, 'focus', handleCellFocus, { capture: true });

  onDocument('focusin', (event) => {
    const input = event.target.closest?.('.td-input:not([readonly])');
    if (!input) {
      if (!fillActive) fillHandleEl.style.display = 'none';
      return;
    }
    attachHandle(input);
  });
  onDocument('focusout', () => {
    later(() => {
      if (!fillActive && (!document.activeElement || !document.activeElement.classList.contains('td-input'))) {
        fillHandleEl.style.display = 'none';
      }
    }, 50);
  });

  on(els.tableBody, 'paste', handlePaste);

  on(els.dataTableWrap, 'scroll', repositionHandle, { passive: true });
  onWindow('scroll', repositionHandle, { passive: true });
  onWindow('resize', repositionHandle);
  on(fillHandleEl, 'mousedown', onFillMouseDown);
  on(fillHandleEl, 'dblclick', onFillDblClick);
  onDocument('mousemove', onFillMove);
  onDocument('mouseup', onFillDrop);

  onDocument('keydown', handleKeydown, { capture: true });
  onDocument('focusin', (event) => {
    const input = event.target.closest?.('#tableBody .td-input');
    if (input) input.classList.add('cell-active');
  }, { capture: true });
  onDocument('focusout', (event) => {
    const input = event.target.closest?.('#tableBody .td-input');
    if (input) input.classList.remove('cell-active');
  }, { capture: true });

  applyCarePrefill();
}

export function disposeBulkTransferPage() {
  controller?.abort();
  controller = null;
  for (const id of timers) window.clearTimeout(id);
  timers.clear();

  dropdownEl?.remove();
  fillHandleEl?.remove();
  dropdownEl = null;
  fillHandleEl = null;
  document.body.style.userSelect = '';
  document.body.style.cursor = '';

  root = null;
  els = {};
  rows = [];
  rowCounter = 0;
  branchTabs = [];
  activeBranch = '';
  openDropdownOnFocus = false;
  fillActive = false;
  fillField = null;
  fillColIdx = -1;
  fillSrcTr = null;
  fillSrcInput = null;
}

function pageMarkup() {
  const templateItem = (template, label, idx) =>
    `<div class="bulk-bank-item" data-action="template" data-template="${template}"${idx === undefined ? '' : ` data-idx="${idx}"`}><span class="bulk-bname" style="font-size: 12px;">${label}</span></div>`;

  return `<div class="bulk-transfer">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Bulk Transfer</h1>
      </div>
    </div>
    <div class="detail__body">
      <section class="card">
        <div class="card-head">
          <span class="card-title">Parameter</span>
        </div>
        <div class="card-body">
          <div class="param-grid">
            <div class="field">
              <label>Upload File ID <span class="req">*</span></label>
              <input type="text" id="fileId" maxlength="10" placeholder="10 characters">
            </div>
            ${dateFieldMarkup('uploadDate', 'Upload Date <span class="req">*</span>', '', { id: 'uploadDate' })}
            <div class="field">
              <label>Num of Record</label>
              <input type="text" id="numRecord" readonly>
            </div>
            <div class="field">
              <label>Total Amount (IDR)</label>
              <input type="text" id="totalAmt" readonly>
            </div>
          </div>
        </div>
        <div class="card-head card-head-divider is-empty" id="transactionHeader">
          <span class="card-title">Transaction Data</span>
          <div class="toolbar">
            <div class="template-wrap">
              <button class="btn btn-ghost" id="templateBtn" type="button" data-action="toggle-template">${SVG_MENU} Template</button>
              <button class="btn btn-ghost" type="button" data-action="toggle-result">${SVG_RESULT} Result</button>
              <div class="bulk-dd-menu" id="templateMenu">
                ${templateItem('topup', 'Top-up Sparepart')}
                ${templateItem('pb-mmt', 'PB &gt; MMT')}
                ${templateItem('mflash-care', 'Mflash Care')}
                ${templateItem('solution', 'Solution')}
                ${templateItem('payroll', 'Payroll')}
                ${SUPPLIER_ACCOUNTS.map((sup, idx) => templateItem('supplier', esc(sup.alias), idx)).join('')}
              </div>
            </div>
            <div class="icon-toolbar" role="toolbar" aria-label="Transaction data actions">
              <button class="btn-icon btn-danger btn-delete" type="button" data-action="reset-table" title="Reset table" aria-label="Reset table">${SVG_TRASH}</button>
            </div>
            <button class="btn btn-primary" type="button" data-action="add-row">${SVG_ADD} Add Row</button>
          </div>
        </div>
        <div id="branchTabs" class="branch-tabs" role="tablist" aria-label="Cabang" hidden></div>
        <div class="table-wrap" id="dataTableWrap" hidden>
          <table id="dataTable">
            <thead>
              <tr>
                <th style="min-width:40px" class="center">No</th>
                <th style="min-width:160px" class="col-req">Payment Subject</th>
                <th style="min-width:110px" class="col-req">Transfer Type</th>
                <th style="min-width:150px" class="col-req">Source Acct</th>
                <th style="min-width:140px" class="col-req">Destination</th>
                <th style="min-width:160px" class="col-req">Benef Acct Name</th>
                <th style="min-width:120px" class="col-req">Amount</th>
                <th style="min-width:180px">Destination Bank</th>
                <th style="min-width:34px" class="center"></th>
              </tr>
            </thead>
            <tbody id="tableBody"></tbody>
          </table>
        </div>
      </section>
      <div id="careModal" class="modal-overlay care-modal">
        <div class="card care-modal-content">
          <div class="card-head">
            <span class="card-title">Mflash Care — pilih cabang</span>
            <div class="toolbar">
              <button class="btn btn-ghost" type="button" data-action="close-care">Close</button>
            </div>
          </div>
          <div class="card-body">
            <p class="care-note">Tiap cabang yang dipilih menghasilkan 3 transaksi: cabang &gt; Cadangan Garansi, cabang &gt; MMT, dan MMT &gt; cabang.</p>
            <div class="care-toolbar" role="toolbar" aria-label="Pilihan cabang Mflash Care">
              <button class="btn btn-ghost" type="button" data-action="care-select-all">Pilih semua</button>
              <button class="btn btn-ghost" type="button" data-action="care-clear">Kosongkan</button>
              <button class="btn btn-ghost" type="button" data-action="care-save">Simpan</button>
              <button class="btn btn-ghost" type="button" data-action="care-load">Muat simpan</button>
            </div>
            <div id="careBranches" class="care-branches"></div>
            <div class="care-footer">
              <button class="btn btn-primary" type="button" data-action="care-apply">Jalankan</button>
            </div>
          </div>
        </div>
      </div>
      <div id="resultModal" class="modal-overlay">
        <div class="card result-modal-content">
          <div class="card-head">
            <span class="card-title">Results — Output File</span>
            <div class="toolbar">
              <div class="icon-toolbar" role="toolbar" aria-label="Output result actions">
                <button class="btn-icon" type="button" data-action="download-result" title="Download file TXT" aria-label="Download file TXT">${SVG_DOWNLOAD}</button>
              </div>
              <button class="btn btn-ghost" type="button" data-action="toggle-result">Close</button>
            </div>
          </div>
          <div class="results-area">
            <div class="results-pre" id="resultsPre"><span class="line-empty">— enter parameters and add rows to generate output —</span></div>
          </div>
        </div>
      </div>
    </div>
  </div>`;
}

/* ---------- event delegation ---------- */

const TEMPLATES = {
  topup: () => applyTemplateTopup(),
  'pb-mmt': () => applyTemplatePBMmt(),
  'mflash-care': () => openCareModal(),
  solution: () => applyTemplateSolution(),
  payroll: () => applyTemplatePayroll(),
  supplier: (idx) => applyTemplateSupplier(idx)
};

function handleActionClick(event) {
  const trigger = event.target.closest('[data-action]');
  if (!trigger || !root.contains(trigger)) return;
  const action = trigger.dataset.action;

  if (action === 'toggle-template') {
    els.templateMenu.classList.toggle('open');
  } else if (action === 'toggle-result') {
    toggleResultModal();
  } else if (action === 'close-care') {
    closeCareModal();
  } else if (action === 'care-select-all') {
    setCareSelection(OPS_ACCOUNTS.map((ops) => ops.code));
  } else if (action === 'care-clear') {
    setCareSelection([]);
  } else if (action === 'care-save') {
    saveCareSelection(trigger);
  } else if (action === 'care-load') {
    loadCareSelection(trigger);
  } else if (action === 'care-apply') {
    applyCareSelection(trigger);
  } else if (action === 'branch-tab') {
    activeBranch = String(trigger.dataset.code ?? '');
    renderBranchTabs();
    renderTable();
  } else if (action === 'template') {
    TEMPLATES[trigger.dataset.template]?.(Number(trigger.dataset.idx || 0));
    els.templateMenu.classList.remove('open');
  } else if (action === 'reset-table') {
    resetTable(trigger);
  } else if (action === 'add-row') {
    addRow();
  } else if (action === 'delete-row') {
    deleteRow(Number(trigger.dataset.id));
  } else if (action === 'download-result') {
    downloadResult(trigger);
  }
}

function handleDocumentMousedown(event) {
  if (dropdownEl && dropdownEl.contains(event.target)) return;
  if (event.target.closest('.bulk-transfer .template-wrap')) return;

  const bankInput = event.target.closest('.bulk-transfer .bank-search-wrap .td-input');
  if (bankInput) {
    const tr = bankInput.closest('tr[data-id]');
    if (tr) {
      const id = Number(tr.dataset.id);
      later(() => {
        openDropdownOnFocus = true;
        onBankFocus(id, bankInput);
      }, 0);
    }
    return;
  }

  const opsInput = event.target.closest('.bulk-transfer .ops-search-wrap .td-input');
  if (opsInput) {
    const tr = opsInput.closest('tr[data-id]');
    if (tr) {
      const id = Number(tr.dataset.id);
      later(() => {
        openDropdownOnFocus = true;
        onOpsFocus(id, opsInput);
      }, 0);
    }
    return;
  }

  closeAllDropdowns();
}

function handleDocumentClick(event) {
  if (!event.target.closest('.bulk-transfer .bank-search-wrap') &&
      !event.target.closest('.bulk-transfer .ops-search-wrap') &&
      !event.target.closest('.bulk-dd')) {
    dropdownEl.classList.remove('open');
    dropdownEl._sourceInput = null;
  }
  if (!event.target.closest('.bulk-transfer .template-wrap')) {
    els.templateMenu?.classList.remove('open');
  }
}

function handleCellInput(event) {
  const input = event.target.closest('.td-input');
  if (!input || !els.tableBody.contains(input)) return;
  const tr = input.closest('tr[data-id]');
  if (!tr) return;
  const id = Number(tr.dataset.id);
  const field = input.dataset.f;

  if (field === 'srcAcct') onOpsSearch(id, input);
  else if (field === 'bankName') onBankSearch(id, input);
  else onCellChange(id, input);
}

function handleCellChange(event) {
  const input = event.target.closest('[data-f="type"]');
  if (!input || !els.tableBody.contains(input)) return;
  const tr = input.closest('tr[data-id]');
  if (tr) onTypeChange(Number(tr.dataset.id));
}

function handleCellFocus(event) {
  const input = event.target;
  const field = input?.dataset?.f;
  if (field !== 'srcAcct' && field !== 'bankName') return;
  const tr = input.closest('tr[data-id]');
  if (!tr) return;
  const id = Number(tr.dataset.id);
  if (field === 'srcAcct') onOpsFocus(id, input);
  else onBankFocus(id, input);
}

function handlePaste(event) {
  const input = event.target.closest('.td-input');
  if (!input) return;

  const clipboardData = event.clipboardData || window.clipboardData;
  const pastedText = clipboardData.getData('text');

  if (pastedText.includes('\n') || pastedText.includes('\r')) {
    event.preventDefault();
    const lines = pastedText.split(/\r?\n/).filter((line) => line.trim() !== '');
    const field = input.dataset.f;

    let allTrs = [...els.tableBody.querySelectorAll('tr[data-id]')];
    const startTr = input.closest('tr');
    const startIdx = allTrs.indexOf(startTr);

    if (startIdx + lines.length > allTrs.length) {
      const needed = startIdx + lines.length - allTrs.length;
      batchAddRows(needed);
      allTrs = [...els.tableBody.querySelectorAll('tr[data-id]')];
    }

    const changedInputs = [];
    lines.forEach((text, i) => {
      const targetTr = allTrs[startIdx + i];
      if (!targetTr) return;

      const targetInput = targetTr.querySelector(`[data-f="${field}"]`);
      if (targetInput && !targetInput.readOnly) {
        targetInput.value = text.split('\t')[0].trim();
        changedInputs.push(targetInput);

        const id = Number(targetTr.dataset.id);
        if (field === 'type') onTypeChange(id);
        else syncRowData(id);
      }
    });

    refreshResults();
    showFieldSuccess(changedInputs);
  }
}

/* ---------- tabel & baris ---------- */

function clearBranchTabs() {
  branchTabs = [];
  activeBranch = '';
  if (els.branchTabs) {
    els.branchTabs.hidden = true;
    els.branchTabs.innerHTML = '';
  }
}

function renderBranchTabs() {
  const wrap = els.branchTabs;
  if (!wrap) return;
  wrap.hidden = branchTabs.length === 0;
  wrap.innerHTML = branchTabs
    .map(
      (tab) => `<button type="button" class="branch-tab${tab.code === activeBranch ? ' active' : ''}"
        data-action="branch-tab" data-code="${esc(tab.code)}" role="tab"
        aria-selected="${tab.code === activeBranch}">
        ${esc(tab.name)} <small>${esc(tab.code)}</small>
      </button>`
    )
    .join('');
}

function resetTable(button) {
  if (rows.length === 0) return;
  rows = [];
  rowCounter = 0;
  clearBranchTabs();
  renderTable();
  refreshResults();
  showActionSuccess(button);
}

function batchAddRows(n) {
  for (let i = 0; i < n; i++) {
    rowCounter++;
    rows.push({ id: rowCounter });
  }
  renderTable();
  refreshResults();
}

function addRow(data = {}) {
  rowCounter++;
  const id = rowCounter;
  rows.push({ id, ...(activeBranch ? { group: activeBranch } : {}), ...data });
  renderTable();
  refreshResults();
}

function deleteRow(id) {
  rows = rows.filter((row) => row.id !== id);
  renderTable();
  refreshResults();
}

function getRowData(id) {
  const row = rowEl(id);
  if (!row) return {};
  return {
    subject: row.querySelector('[data-f="subject"]')?.value || '',
    type: row.querySelector('[data-f="type"]')?.value || '',
    srcAcct: row.querySelector('[data-f="srcAcct"]')?.value || '',
    srcCcy: 'IDR',
    benefType: 'BENEFICIARY ACCOUNT',
    dest: row.querySelector('[data-f="dest"]')?.value || '',
    benefName: row.querySelector('[data-f="benefName"]')?.value || '',
    creditCcy: 'IDR',
    amount: (row.querySelector('[data-f="amount"]')?.value || '').replace(/\./g, ''),
    bankName: row.querySelector('[data-f="bankName"]')?.value || '',
    bankCode: row.querySelector('[data-f="bankCode"]')?.value || '',
    city: 'JAKARTA',
    citizenship: 'R',
    nationality: 'W',
    charge: 'OUR',
    message: '',
  };
}

function renderTable() {
  const tbody = els.tableBody;
  if (!tbody) return;

  tbody.innerHTML = '';
  if (els.dataTableWrap) els.dataTableWrap.hidden = rows.length === 0;
  if (els.transactionHeader) els.transactionHeader.classList.toggle('is-empty', rows.length === 0);

  if (rows.length === 0) return;

  rows.forEach((row, idx) => {
    if (activeBranch && row.group !== activeBranch) return;

    const tr = document.createElement('tr');
    tr.setAttribute('data-id', row.id);

    const type = row.type || '';
    const needBank = type !== 'PB' && type !== '';
    const formattedAmount = row.amount ? Number(row.amount).toLocaleString('id-ID') : '';

    let bankPlaceholder = 'Search bank name / code...';
    if (type === 'BI FAST') bankPlaceholder = 'Search bank / SWIFT (example: CENAIDJA)...';

    tr.innerHTML = `
      <td class="no-cell">${idx + 1}</td>
      <td><input class="td-input" data-f="subject" maxlength="50" placeholder="Transaction name" value="${esc(row.subject || '')}"></td>
      <td>
        <select class="td-input" data-f="type">
          <option value="">— Select —</option>
          <option value="PB" ${row.type === 'PB' ? 'selected' : ''}>PB</option>
          <option value="BI FAST" ${row.type === 'BI FAST' ? 'selected' : ''}>BI FAST</option>
          <option value="ONLINE" ${row.type === 'ONLINE' ? 'selected' : ''}>ONLINE</option>
        </select>
      </td>
      <td>
        <div class="ops-search-wrap">
          <input class="td-input" data-f="srcAcct" maxlength="50" placeholder="Search operations account..."
                 value="${esc(row.srcAcct || '')}">
        </div>
      </td>
      <td><input class="td-input" data-f="dest" maxlength="20" placeholder="Account no. / proxy" value="${esc(row.dest || '')}"></td>
      <td><input class="td-input" data-f="benefName" maxlength="70" placeholder="Beneficiary name" value="${esc(row.benefName || '')}"></td>
      <td><input class="td-input td-num" data-f="amount" placeholder="0" value="${esc(formattedAmount)}"></td>
      <td>
        <div class="bank-search-wrap">
          <input class="td-input" data-f="bankName"
                 placeholder="${needBank ? bankPlaceholder : 'BSI (automatic)'}"
                 value="${esc(row.bankName || '')}"
                 ${!needBank ? 'readonly' : ''}>
        </div>
        <input type="hidden" data-f="bankCode" value="${esc(row.bankCode || '')}">
      </td>
      <td class="action-cell">
        <button class="btn-icon btn-danger" type="button" data-action="delete-row" data-id="${row.id}" title="Delete row" aria-label="Delete row">${SVG_TRASH}</button>
      </td>
      <input type="hidden" data-f="srcCcy" value="IDR">
      <input type="hidden" data-f="benefType" value="BENEFICIARY ACCOUNT">
      <input type="hidden" data-f="creditCcy" value="IDR">
      <input type="hidden" data-f="citizenship" value="R">
      <input type="hidden" data-f="nationality" value="W">
      <input type="hidden" data-f="city" value="JAKARTA">
      <input type="hidden" data-f="charge" value="OUR">
      <input type="hidden" data-f="message" value="">
    `;

    tbody.appendChild(tr);
  });
}

function onCellChange(id, input) {
  if (input && input.dataset.f === 'amount') {
    let cursor = input.selectionStart;
    const oldLen = input.value.length;
    const raw = input.value.replace(/\./g, '').replace(/[^0-9]/g, '');
    if (raw === '') {
      input.value = '';
    } else {
      input.value = Number(raw).toLocaleString('id-ID');
    }
    const newLen = input.value.length;
    input.setSelectionRange(cursor + newLen - oldLen, cursor + newLen - oldLen);
  }

  syncRowData(id);
  refreshResults();
}

function onTypeChange(id) {
  const row = rowEl(id);
  if (!row) return;

  const type = row.querySelector('[data-f="type"]').value;
  const bankInput = row.querySelector('[data-f="bankName"]');
  const bankCodeInput = row.querySelector('[data-f="bankCode"]');

  if (type === 'PB') {
    bankInput.value = 'BANK BSI';
    bankCodeInput.value = '451';
    bankInput.setAttribute('readonly', true);
    bankInput.setAttribute('placeholder', 'BSI (automatic)');
  } else {
    bankInput.value = '';
    bankCodeInput.value = '';
    bankInput.removeAttribute('readonly');

    let bankPlaceholder = 'Search bank name / code...';
    if (type === 'BI FAST') bankPlaceholder = 'Search bank / SWIFT (example: CENAIDJA)...';
    bankInput.setAttribute('placeholder', bankPlaceholder);
  }

  syncRowData(id);
  refreshResults();
}

function syncRowData(id) {
  const data = getRowData(id);
  const idx = rows.findIndex((row) => row.id === id);
  if (idx > -1) rows[idx] = { ...rows[idx], ...data };
}

/* ---------- dropdown bank / akun operasional ---------- */

function getBankList(id) {
  const row = rowEl(id);
  if (!row) return getSafeBankData('ONL');
  const type = row.querySelector('[data-f="type"]')?.value || '';

  if (type === 'BI FAST') return getSafeBankData('SWIFT');
  return getSafeBankData('ONL');
}

function openGlobalDropdown(sourceInput, items) {
  const gd = dropdownEl;
  if (!gd) return;

  const isOpsDropdown = !!sourceInput.closest('.ops-search-wrap');
  gd.classList.toggle('ops-dropdown', isOpsDropdown);

  gd.innerHTML = items.map((item, i) => {
    if (item.isMessage) return `<div class="bulk-dd-message">${item.text}</div>`;
    const label = esc(item.label || '');
    const code = esc(item.code ? item.code.trim() : '');
    return `<div class="bulk-bank-item" data-idx="${i}"><span class="bulk-bname">${label}</span><span class="bulk-bcode">${code}</span></div>`;
  }).join('');

  gd.querySelectorAll('.bulk-bank-item').forEach((el) => {
    const idx = Number(el.dataset.idx);
    el.addEventListener('mousedown', (e) => e.preventDefault(), { signal: controller.signal });
    el.addEventListener('click', () => items[idx].onSelect(), { signal: controller.signal });
    el.addEventListener('mouseenter', () => {
      gd.querySelectorAll('.bulk-bank-item').forEach((i) => i.classList.remove('dd-focus'));
      el.classList.add('dd-focus');
    }, { signal: controller.signal });
  });

  const rect = sourceInput.getBoundingClientRect();
  const dropdownWidth = Math.min(
    Math.max(rect.width, isOpsDropdown ? 280 : rect.width),
    window.innerWidth - 30
  );

  gd.style.width = dropdownWidth + 'px';
  gd.classList.add('open');

  const firstItem = gd.querySelector('.bulk-bank-item');
  if (firstItem) firstItem.classList.add('dd-focus');

  const ddWidth = gd.offsetWidth;
  const spaceBelow = window.innerHeight - rect.bottom - 10;
  const spaceAbove = rect.top - 10;

  let left = rect.left;
  if (left + ddWidth > window.innerWidth - 15) {
    left = window.innerWidth - ddWidth - 15;
  }
  gd.style.left = Math.max(15, left) + 'px';

  const enoughSpaceBelow = spaceBelow > 160;
  if (enoughSpaceBelow || spaceBelow >= spaceAbove) {
    gd.style.top = rect.bottom + 5 + 'px';
    gd.style.bottom = 'auto';
    gd.style.maxHeight = Math.min(spaceBelow, 250) + 'px';
  } else {
    gd.style.top = 'auto';
    gd.style.bottom = window.innerHeight - rect.top + 5 + 'px';
    gd.style.maxHeight = Math.min(spaceAbove, 250) + 'px';
  }

  gd._sourceInput = sourceInput;
}

function onBankSearch(id, input) {
  const row = rowEl(id);
  if (row) row.querySelector('[data-f="bankCode"]').value = '';

  const q = input.value.toUpperCase().trim();
  const bankList = getBankList(id);

  if (q.length < 1) {
    openGlobalDropdown(input, [{ isMessage: true, text: 'Enter a bank name...' }]);
  } else {
    const filtered = bankList.filter((b) => b.name.toUpperCase().includes(q) || b.code.includes(q)).slice(0, 20);
    if (filtered.length === 0) {
      openGlobalDropdown(input, [{ isMessage: true, text: 'Bank not found' }]);
      syncRowData(id);
      refreshResults();
      return;
    }
    openGlobalDropdown(input, filtered.map((b) => ({
      label: b.name, code: b.code,
      onSelect: () => selectBank(id, b.name, b.code.trim())
    })));
  }
  syncRowData(id);
  refreshResults();
}

function onBankFocus(id, input) {
  if (!openDropdownOnFocus) return;
  openDropdownOnFocus = false;
  const bankList = getBankList(id);
  const type = rowEl(id)?.querySelector('[data-f="type"]')?.value || '';
  if (type === 'PB') return;

  const q = input.value.toUpperCase().trim();
  if (q.length < 1) {
    openGlobalDropdown(input, [{ isMessage: true, text: 'Enter a bank name...' }]);
  } else {
    const filtered = bankList.filter((b) => b.name.toUpperCase().includes(q) || b.code.includes(q)).slice(0, 20);
    if (filtered.length > 0) {
      openGlobalDropdown(input, filtered.map((b) => ({
        label: b.name, code: b.code,
        onSelect: () => selectBank(id, b.name, b.code.trim())
      })));
    }
  }
}

function selectBank(rowId, name, code) {
  const row = rowEl(rowId);
  if (!row) return;
  row.querySelector('[data-f="bankName"]').value = name;
  row.querySelector('[data-f="bankCode"]').value = code;
  closeAllDropdowns();
  syncRowData(rowId);
  refreshResults();
  const input = row.querySelector('[data-f="bankName"]');
  if (input) input.focus();
}

function closeAllDropdowns() {
  dropdownEl?.classList.remove('open');
  if (dropdownEl) dropdownEl._sourceInput = null;
  els.templateMenu?.classList.remove('open');
}

function getOpsAccounts() {
  return OPS_ACCOUNTS || [];
}

function onOpsSearch(id, input) {
  let q = input.value.toUpperCase().trim();

  if (q.includes(' - ')) {
    q = q.split(' - ')[1]?.trim() || q.split(' - ')[0].trim();
  }

  const opsList = getOpsAccounts();

  if (q.length < 1) {
    openGlobalDropdown(input, [{ isMessage: true, text: 'Enter an operations name / account...' }]);
  } else {
    const filtered = opsList.filter((o) => o.name.toUpperCase().includes(q) || o.code.includes(q)).slice(0, 20);
    if (filtered.length === 0) {
      openGlobalDropdown(input, [{ isMessage: true, text: 'Account not found' }]);
      syncRowData(id);
      refreshResults();
      return;
    }
    openGlobalDropdown(input, filtered.map((o) => ({
      label: o.name, code: o.code,
      onSelect: () => selectOps(id, o.code.trim(), o.name)
    })));
  }
  syncRowData(id);
  refreshResults();
}

function onOpsFocus(id, input) {
  if (!openDropdownOnFocus) return;
  openDropdownOnFocus = false;
  const opsList = getOpsAccounts();

  let q = input.value.toUpperCase().trim();
  if (q.includes(' - ')) {
    q = q.split(' - ')[1]?.trim() || q.split(' - ')[0].trim();
  }

  if (q.length < 1) {
    openGlobalDropdown(input, [{ isMessage: true, text: 'Enter an operations name / account...' }]);
  } else {
    const filtered = opsList.filter((o) => o.name.toUpperCase().includes(q) || o.code.includes(q)).slice(0, 20);
    if (filtered.length > 0) {
      openGlobalDropdown(input, filtered.map((o) => ({
        label: o.name, code: o.code,
        onSelect: () => selectOps(id, o.code.trim(), o.name)
      })));
    }
  }
}

function selectOps(rowId, code, name) {
  const row = rowEl(rowId);
  if (!row) return;
  row.querySelector('[data-f="srcAcct"]').value = name ? `${code} - ${name}` : code;
  closeAllDropdowns();
  syncRowData(rowId);
  refreshResults();
  const input = row.querySelector('[data-f="srcAcct"]');
  if (input) input.focus();
}

function onParamChange() {
  refreshResults();
}

/* ---------- hasil & unduhan ---------- */

function buildResultLines() {
  if (!els.fileId || !els.uploadDate) return null;

  const fileId = els.fileId.value.trim();
  const dateVal = els.uploadDate.value;
  const date = dateVal || '';

  const allRows = rows.map((r, idx) => {
    // Baris di tab lain tidak punya DOM, jadi nilainya diambil dari state rows.
    const dom = rowEl(r.id);
    // Baris di tab lain tidak punya DOM, jadi nilainya diambil dari state.
    // Semua dikonversi ke string karena state bisa berisi angka dari prefill.
    const value = (field) => String(dom?.querySelector(`[data-f="${field}"]`)?.value ?? r[field] ?? '');
    const srcAcct = value('srcAcct').split(' - ')[0].trim();
    const rawAmount = value('amount').replace(/\./g, '');
    if (!srcAcct && !rawAmount) return null;
    return {
      no: idx + 1,
      subject: value('subject').substring(0, 50),
      type: value('type'),
      srcAcct,
      srcCcy: 'IDR',
      dest: value('dest'),
      benefType: 'BENEFICIARY ACCOUNT',
      benefName: value('benefName'),
      creditCcy: 'IDR',
      amount: rawAmount,
      bankName: value('bankName'),
      bankCode: value('bankCode'),
      city: 'JAKARTA',
      citizenship: 'R',
      nationality: 'W',
      charge: 'OUR',
      message: '',
    };
  }).filter(Boolean);

  const numRecord = allRows.length;
  const totalAmt = allRows.reduce((sum, r) => sum + (parseFloat(r.amount) || 0), 0);

  els.numRecord.value = numRecord;
  els.totalAmt.value = totalAmt.toLocaleString('id-ID');

  if (!fileId || !dateVal) return null;

  const lines = [];
  lines.push(`0|${fileId}|${date}|${numRecord}|${totalAmt}|`);
  lines.push(`0|${HEADER_COLS.join('|')}|`);
  allRows.forEach((r) => {
    const cols = [
      r.subject, r.type, r.srcAcct, r.srcCcy, 'ID',
      r.benefType, r.dest, r.benefName, '',
      r.creditCcy, r.amount, '', '', '', '', '', '',
      r.bankName, r.bankCode, r.citizenship, r.nationality,
      '', '', '', r.city, r.charge, r.message, ''
    ];
    lines.push(`${r.no}|${cols.join('|')}|`);
  });

  return { lines, numRecord, totalAmt };
}

function toggleResultModal() {
  const modal = els.resultModal;
  if (!modal) return;
  modal.classList.toggle('open');
  if (modal.classList.contains('open')) refreshResults();
}

function refreshResults() {
  const pre = els.resultsPre;
  if (!pre) return;
  const result = buildResultLines();

  if (!result) {
    pre.innerHTML = '<span class="line-empty">— enter the Upload File ID and date to generate output —</span>';
    return;
  }

  const html = result.lines.map((line, i) => {
    if (i === 0) return `<span class="line-param">${escHtml(line)}</span>`;
    if (i === 1) return `<span class="line-header">${escHtml(line)}</span>`;
    return `<span class="line-data">${escHtml(line)}</span>`;
  }).join('\n');

  pre.innerHTML = html || '<span class="line-empty">— add rows to view the output —</span>';
}

function getPlainResult() {
  const result = buildResultLines();
  if (!result) return '';
  return result.lines.join('\n');
}

function downloadResult(button) {
  const text = getPlainResult();
  if (!text) {
    alert('There is no output to download');
    return;
  }
  const fileId = els.fileId.value.trim() || 'bulk';
  const date = els.uploadDate.value.replace(/-/g, '') || 'nodate';
  const fname = `bulk_${fileId}_${date}.txt`;
  downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), fname);
  showActionSuccess(button);
}

/* ---------- template ---------- */

function applyTemplateTopup() {
  if (!OPS_ACCOUNTS || !BELANJA_ACCOUNTS) {
    alert('Operations or shopping data not found');
    return;
  }

  rows = [];
  rowCounter = 0;
  clearBranchTabs();

  const count = Math.min(OPS_ACCOUNTS.length, BELANJA_ACCOUNTS.length);
  for (let i = 0; i < count; i++) {
    rowCounter++;
    const ops = OPS_ACCOUNTS[i];
    const bel = BELANJA_ACCOUNTS[i];

    rows.push({
      id: rowCounter,
      subject: 'TOPUP',
      type: 'PB',
      srcAcct: `${ops.code} - ${ops.name}`,
      dest: bel.code,
      benefName: bel.name,
      bankName: 'BANK BSI',
      bankCode: '451',
    });
  }

  renderTable();
  refreshResults();
  showActionSuccess(els.templateBtn);
}

function simpleTemplate(destAccount, destName) {
  if (!OPS_ACCOUNTS) {
    alert('Operations data not found');
    return;
  }

  rows = [];
  rowCounter = 0;
  clearBranchTabs();

  OPS_ACCOUNTS.forEach((ops) => {
    rowCounter++;
    rows.push({
      id: rowCounter,
      subject: '',
      type: 'PB',
      srcAcct: `${ops.code} - ${ops.name}`,
      dest: destAccount,
      benefName: destName,
      bankName: 'BANK BSI',
      bankCode: '451',
    });
  });

  renderTable();
  refreshResults();
  showActionSuccess(els.templateBtn);
}

function applyTemplatePBMmt() {
  simpleTemplate('1210002223', 'Madinah Multimedia Telekomunikasi');
}

/* ---------- template Mflash Care ---------- */

const CARE_PREF_KEY = 'finance-mgi.bulk-care-branches';
// Nominal default per cabang, dikirim dari Jurnal BSI saat antrean dibuka.
const carePrefillAmounts = new Map();

function readCarePref() {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(CARE_PREF_KEY) ?? 'null');
    return Array.isArray(parsed) ? parsed.map(String) : null;
  } catch {
    return null;
  }
}

// Daftar cabang dikirim dari Jurnal BSI lewat hash. Nama cabang di sana bisa
// "MFlash Jatimulya", sedangkan OPS_ACCOUNTS memakai "Jatimulya".
function careTokens(value) {
  return new Set(
    String(value ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token && !['mflash', 'flash', 'pt', 'mgi', 'cabang'].includes(token))
  );
}

function readCarePrefill() {
  const query = String(location.hash ?? '').split('?')[1];
  if (!query) return null;
  const encoded = new URLSearchParams(query).get('care');
  if (!encoded) return null;
  try {
    const payload = JSON.parse(encoded);
    return payload && payload.v === 1 && Array.isArray(payload.branches) ? payload : null;
  } catch {
    return null;
  }
}

function applyCarePrefill() {
  const payload = readCarePrefill();
  if (!payload) return;

  const codes = [];
  for (const branch of payload.branches) {
    const tokens = careTokens(branch?.name ?? branch?.id ?? branch);
    const ops = OPS_ACCOUNTS.find((item) => {
      const accountTokens = careTokens(item.name);
      return [...accountTokens].every((token) => tokens.has(token))
        || [...tokens].every((token) => accountTokens.has(token));
    });
    if (!ops) continue;
    if (!codes.includes(ops.code)) codes.push(ops.code);
    const amount = Number(branch?.amount ?? 0);
    if (Number.isFinite(amount) && amount > 0) carePrefillAmounts.set(ops.code, amount);
  }
  if (!codes.length) return;

  try {
    window.localStorage.setItem(CARE_PREF_KEY, JSON.stringify(codes));
  } catch { /* biarkan pilihan default kalau localStorage diblokir */ }
  openCareModal();
}

function setCareSelection(codes) {
  const wanted = new Set(codes);
  for (const input of els.careBranches?.querySelectorAll('input[type="checkbox"]') ?? []) {
    input.checked = wanted.has(input.value);
  }
}

function checkedCareCodes() {
  return Array.from(els.careBranches?.querySelectorAll('input[type="checkbox"]:checked') ?? []).map(
    (input) => input.value
  );
}

function openCareModal() {
  if (!OPS_ACCOUNTS?.length || !CARE_ACCOUNTS) {
    alert('Data akun cabang atau rekening Mflash Care tidak ditemukan');
    return;
  }

  const initial = readCarePref() ?? OPS_ACCOUNTS.map((ops) => ops.code);
  els.careBranches.innerHTML = OPS_ACCOUNTS.map(
    (ops) => `<label class="care-branch">
      <input type="checkbox" value="${esc(ops.code)}"${initial.includes(ops.code) ? ' checked' : ''}>
      <span class="care-branch__name">${esc(ops.name)}</span>
      <span class="care-branch__code">${esc(ops.code)}</span>
    </label>`
  ).join('');

  els.careModal.classList.add('open');
}

function closeCareModal() {
  els.careModal?.classList.remove('open');
}

function saveCareSelection(button) {
  try {
    window.localStorage.setItem(CARE_PREF_KEY, JSON.stringify(checkedCareCodes()));
    showActionSuccess(button);
  } catch {
    alert('Pilihan cabang tidak bisa disimpan di browser ini.');
  }
}

function loadCareSelection(button) {
  const saved = readCarePref();
  if (!saved) {
    alert('Belum ada pilihan cabang yang disimpan.');
    return;
  }
  setCareSelection(saved);
  showActionSuccess(button);
}

function applyCareSelection(button) {
  const codes = checkedCareCodes();
  if (!codes.length) {
    alert('Pilih minimal satu cabang.');
    return;
  }

  const selected = OPS_ACCOUNTS.filter((ops) => codes.includes(ops.code));
  const cadangan = CARE_ACCOUNTS.cadangan;
  const mmt = CARE_ACCOUNTS.mmt;
  const mmtSource = `${mmt.code} - ${mmt.name}`;

  rows = [];
  rowCounter = 0;

  branchTabs = selected.map((ops) => ({ code: ops.code, name: ops.name }));
  activeBranch = branchTabs[0]?.code ?? '';

  for (const ops of selected) {
    const cabangSource = `${ops.code} - ${ops.name}`;

    const add = (destination, beneficiary) => {
      rowCounter += 1;
      rows.push({
        id: rowCounter,
        group: ops.code,
        subject: 'MFLASH CARE',
        type: 'PB',
        srcAcct: cabangSource,
        dest: destination,
        benefName: beneficiary,
        bankName: 'BANK BSI',
        bankCode: '451'
      });
    };

    add(cadangan.code, cadangan.name);
    const defaultAmount = carePrefillAmounts.get(ops.code);
    if (Number(defaultAmount) > 0) rows[rows.length - 1].amount = Number(defaultAmount);
    add(mmt.code, mmt.name);

    rowCounter += 1;
    rows.push({
      id: rowCounter,
      group: ops.code,
      subject: 'MFLASH CARE',
      type: 'PB',
      srcAcct: mmtSource,
      dest: ops.code,
      benefName: ops.name,
      bankName: 'BANK BSI',
      bankCode: '451'
    });
  }

  closeCareModal();
  renderBranchTabs();
  renderTable();
  refreshResults();
  showActionSuccess(button);
}

function applyTemplateSolution() {
  simpleTemplate('8000008077', 'PT Madinah Solusi Teknologi');
}

function applyTemplatePayroll() {
  simpleTemplate('8211133320', 'PT Madinah System Manajemen Bisnis');
}

function applyTemplateSupplier(idx) {
  if (!SUPPLIER_ACCOUNTS || !OPS_ACCOUNTS) {
    alert('Supplier or operations data not found');
    return;
  }

  rows = [];
  rowCounter = 0;
  clearBranchTabs();

  const supplier = SUPPLIER_ACCOUNTS[idx];

  OPS_ACCOUNTS.forEach((ops) => {
    rowCounter++;
    rows.push({
      id: rowCounter,
      subject: `TRF ${supplier.alias}`,
      type: 'BI FAST',
      srcAcct: `${ops.code} - ${ops.name}`,
      dest: supplier.code,
      benefName: supplier.name,
      bankName: 'PT. BANK CENTRAL ASIA Tbk.',
      bankCode: 'CENAIDJA'
    });
  });

  renderTable();
  refreshResults();
  showActionSuccess(els.templateBtn);
}

/* ---------- fill handle ---------- */

function attachHandle(input) {
  fillSrcInput = input;
  fillField = input.dataset.f;
  fillSrcTr = input.closest('tr');
  fillColIdx = Array.from(input.closest('tr').cells).indexOf(input.closest('td'));

  positionHandle(input);
  fillHandleEl.style.display = 'block';
}

function positionHandle(input) {
  const rect = input.getBoundingClientRect();
  fillHandleEl.style.position = 'fixed';
  fillHandleEl.style.left = rect.right - 5 + 'px';
  fillHandleEl.style.top = rect.bottom - 5 + 'px';
}

function repositionHandle() {
  if (!fillSrcInput) return;
  if (!fillActive && document.activeElement !== fillSrcInput) return;

  const r = fillSrcInput.getBoundingClientRect();
  const w = els.dataTableWrap.getBoundingClientRect();
  const visible = r.right > w.left + 2 && r.left < w.right &&
    r.bottom > 0 && r.top < window.innerHeight;

  if (!visible) {
    fillHandleEl.style.display = 'none';
    return;
  }
  positionHandle(fillSrcInput);
  fillHandleEl.style.display = 'block';
}

function onFillMouseDown(event) {
  event.preventDefault();
  if (!fillSrcInput || !fillSrcTr) return;
  fillActive = true;
  document.body.style.userSelect = 'none';
  document.body.style.cursor = 'crosshair';
  markSourceRow();
}

function onFillMove(event) {
  if (!fillActive) return;
  const el = document.elementFromPoint(event.clientX, event.clientY);
  if (!el) return;
  const tr = el.closest('#tableBody tr[data-id]');
  if (!tr || !fillSrcTr) return;

  clearFillHighlight();
  fillSrcTr.classList.add('fill-source');
  fillSrcTr.cells[fillColIdx]?.classList.add('focused-col');

  if (tr === fillSrcTr) return;

  const allTrs = [...els.tableBody.querySelectorAll('tr[data-id]')];
  const srcIdx = allTrs.indexOf(fillSrcTr);
  const targetIdx = allTrs.indexOf(tr);
  const lo = Math.min(srcIdx, targetIdx);
  const hi = Math.max(srcIdx, targetIdx);

  for (let i = lo; i <= hi; i++) {
    if (i === srcIdx) continue;
    allTrs[i].classList.add('fill-highlight');
    allTrs[i].cells[fillColIdx]?.classList.add('focused-col');
  }
}

function fillDown(targets) {
  const val = fillSrcInput.value;
  let bankCodeVal = null;
  if (fillField === 'bankName') {
    bankCodeVal = fillSrcTr.querySelector('[data-f="bankCode"]')?.value || '';
  }

  let changed = false;
  const changedInputs = [];
  targets.forEach((tr) => {
    const input = tr.querySelector(`[data-f="${fillField}"]`);
    if (input && !input.readOnly) {
      input.value = val;
      changedInputs.push(input);
      if (bankCodeVal !== null) {
        const codeInput = tr.querySelector('[data-f="bankCode"]');
        if (codeInput) codeInput.value = bankCodeVal;
      }

      const id = Number(tr.dataset.id);
      if (fillField === 'type') onTypeChange(id);
      else syncRowData(id);
      changed = true;
    }
  });

  if (changed) {
    refreshResults();
    showFieldSuccess(changedInputs);
  }
}

function onFillDblClick(event) {
  event.preventDefault();
  if (!fillSrcInput || !fillSrcTr) return;

  const allTrs = [...els.tableBody.querySelectorAll('tr[data-id]')];
  const srcIdx = allTrs.indexOf(fillSrcTr);
  const targetIdx = allTrs.length - 1;

  if (srcIdx < 0 || srcIdx >= targetIdx) return;

  fillDown(allTrs.slice(srcIdx + 1, targetIdx + 1));
}

function onFillDrop() {
  if (!fillActive) return;
  document.body.style.userSelect = '';
  document.body.style.cursor = '';

  const targets = [...els.tableBody.querySelectorAll('tr.fill-highlight')];
  fillDown(targets);

  clearFillHighlight();
  fillActive = false;
}

function markSourceRow() {
  clearFillHighlight();
  fillSrcTr.classList.add('fill-source');
  fillSrcTr.cells[fillColIdx]?.classList.add('focused-col');
}

function clearFillHighlight() {
  els.tableBody.querySelectorAll('.fill-highlight').forEach((tr) => tr.classList.remove('fill-highlight'));
  els.tableBody.querySelectorAll('.fill-source').forEach((tr) => tr.classList.remove('fill-source'));
  els.tableBody.querySelectorAll('.focused-col').forEach((td) => td.classList.remove('focused-col'));
}

/* ---------- navigasi keyboard ---------- */

function getCellCoord(input) {
  const td = input.closest('td');
  const tr = td.closest('tr');
  return {
    row: Array.from(tr.parentNode.children).indexOf(tr),
    col: Array.from(tr.children).indexOf(td)
  };
}

function focusCell(rowIdx, colIdx) {
  const trs = els.tableBody.querySelectorAll('tr');
  if (rowIdx < 0 || rowIdx >= trs.length) return;
  const td = trs[rowIdx].children[colIdx];
  if (!td) return;
  const input = td.querySelector('.td-input');
  if (input) {
    input.focus();
    if (input.tagName === 'INPUT') input.select();
  }
}

function getOpenDropdown(input) {
  const gd = dropdownEl;
  if (gd && gd.classList.contains('open') && gd._sourceInput === input) return gd;
  return null;
}

function moveDropdownHighlight(dd, dir) {
  const items = Array.from(dd.querySelectorAll('.bulk-bank-item'));
  if (!items.length) return;
  const cur = dd.querySelector('.bulk-bank-item.dd-focus');
  let idx = items.indexOf(cur) + dir;
  if (idx < 0) idx = items.length - 1;
  if (idx >= items.length) idx = 0;
  items.forEach((i) => i.classList.remove('dd-focus'));
  items[idx].classList.add('dd-focus');
  items[idx].scrollIntoView({ block: 'nearest' });
}

function handleKeydown(event) {
  const input = event.target.closest?.('#tableBody .td-input');
  if (!input || !els.tableBody.contains(input)) return;
  const tr = input.closest('tr');
  if (!tr) return;

  const dd = getOpenDropdown(input);
  if (dd) {
    if (event.key === 'ArrowDown') {
      moveDropdownHighlight(dd, 1);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'ArrowUp') {
      moveDropdownHighlight(dd, -1);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Enter') {
      const focused = dd.querySelector('.bulk-bank-item.dd-focus') || dd.querySelector('.bulk-bank-item');
      if (focused) focused.click();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === 'Escape') {
      closeAllDropdowns();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    dd.querySelectorAll('.bulk-bank-item.dd-focus').forEach((i) => i.classList.remove('dd-focus'));
    return;
  }

  const { row, col } = getCellCoord(input);
  const colPos = NAV_COLS.indexOf(col);
  if (colPos === -1) return;

  const totalRows = els.tableBody.querySelectorAll('tr').length;
  let handled = false;

  if (event.key === 'ArrowUp') {
    if (input.tagName === 'SELECT') return;
    if (row > 0) focusCell(row - 1, col);
    handled = true;
  } else if (event.key === 'ArrowDown') {
    if (input.tagName === 'SELECT') return;
    if (row < totalRows - 1) focusCell(row + 1, col);
    handled = true;
  } else if (event.key === 'Enter') {
    const wrap = input.closest('.bank-search-wrap, .ops-search-wrap');
    if (wrap) {
      openDropdownOnFocus = true;
      input.dispatchEvent(new Event('focus', { bubbles: true }));
    } else {
      if (input.tagName === 'SELECT') return;
      if (row < totalRows - 1) focusCell(row + 1, col);
    }
    handled = true;
  } else if (event.key === 'Escape') {
    input.blur();
    handled = true;
  } else if (event.key === 'ArrowLeft') {
    const isInput = input.tagName === 'INPUT';
    const atStart = !isInput || input.selectionStart === 0;
    if (atStart) {
      if (colPos > 0) focusCell(row, NAV_COLS[colPos - 1]);
      else if (row > 0) focusCell(row - 1, NAV_COLS[NAV_COLS.length - 1]);
      handled = true;
    }
  } else if (event.key === 'ArrowRight') {
    const isInput = input.tagName === 'INPUT';
    const atEnd = !isInput || input.selectionStart === input.value.length;
    if (atEnd) {
      if (colPos < NAV_COLS.length - 1) focusCell(row, NAV_COLS[colPos + 1]);
      else if (row < totalRows - 1) focusCell(row + 1, NAV_COLS[0]);
      handled = true;
    }
  } else if (event.key === 'Tab') {
    if (event.shiftKey) {
      if (colPos > 0) focusCell(row, NAV_COLS[colPos - 1]);
      else if (row > 0) focusCell(row - 1, NAV_COLS[NAV_COLS.length - 1]);
      else return;
    } else {
      if (colPos < NAV_COLS.length - 1) focusCell(row, NAV_COLS[colPos + 1]);
      else if (row < totalRows - 1) focusCell(row + 1, NAV_COLS[0]);
      else return;
    }
    handled = true;
  }

  if (handled) event.preventDefault();
}
