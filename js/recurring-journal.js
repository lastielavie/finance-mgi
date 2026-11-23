// Recurring Journal — port 1:1 logika & alur UI dari Pandora Stack.
// Perbedaan yang disengaja agar mandiri di Finance MGI:
// - daftar cabang & COA diambil dari API Finance MGI (/api/branches scope
//   jurnal dan /api/coa), bukan file JSON ../../Accurate-Journal/data;
// - ekspor memakai lib/journal-export.js lokal, bukan SheetJS dari CDN;
// - dropdown diberi class .rj-dropdown agar tidak bentrok dengan .branch-dropdown
//   milik halaman Jurnal BSI.

import { buildRows, displayDate, monthEndDates, validateTransaction } from '../lib/recurring-core.js';
import { buildJournalWorkbook } from '../lib/journal-export.js';
import { fetchBranches, fetchCoa } from './api.js';
import { escapeHtml, downloadBlob } from './tool-shared.js';

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const MONTH_NAMES = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const X_BUTTON = '<button class="rj-x" type="button" tabindex="-1" title="Hapus" aria-label="Hapus isian"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg></button>';
const CAL_ICON = '<svg class="rj-cal" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"></rect><path d="M16 2v4M8 2v4M3 10h18"></path></svg>';

let root = null;
let els = {};
let controller = null;
let branchChoices = [];
let combos = [];
let mountedMenus = [];
let state = { branch: '', entryBranch: '', accounts: null, entries: [] };

const formatAmount = (value) => new Intl.NumberFormat('id-ID', {
  minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
  maximumFractionDigits: 2
}).format(value);

function parseAmount(value) {
  const text = String(value || '').trim().replace(/\./g, '').replace(',', '.');
  return /^\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
}

function parseCoa(value) {
  const text = String(value || '').trim();
  const index = text.indexOf(' - ');
  return index === -1 ? text : text.slice(0, index).trim();
}

const monthValue = (input) => input.dataset.month || '';

function setMonth(input, value) {
  input.dataset.month = value;
  input.value = value ? `${MONTH_NAMES[Number(value.slice(5)) - 1]} ${value.slice(0, 4)}` : '';
}

function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `rj-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function setError(message) {
  els.errorPanel.hidden = !message;
  els.errorPanel.textContent = message || '';
}

function coaCell(code) {
  const name = state.accounts?.accounts.find((account) => account.code === code)?.name || '';
  return `<span class="rj-coa" title="${escapeHtml(`${code} - ${name}`)}">${escapeHtml(code)} <small>${escapeHtml(name)}</small></span>`;
}

export function renderRecurringJournalPage(container) {
  disposeRecurringJournalPage();
  container.innerHTML = pageMarkup();
  root = container;
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;

  controller = new AbortController();
  const on = (element, type, handler) => element?.addEventListener(type, handler, { signal: controller.signal });
  const onDocument = (type, handler) => document.addEventListener(type, handler, { signal: controller.signal });
  const onWindow = (type, handler) => window.addEventListener(type, handler, { signal: controller.signal });

  on(els.branchClear, 'click', clearBranch);
  on(els.addButton, 'click', addTransaction);
  on(els.exportButton, 'click', exportExcel);
  on(els.clearButton, 'click', () => {
    state.entries = [];
    render();
  });
  on(els.entryRows, 'click', (event) => {
    const id = event.target.closest('[data-remove]')?.dataset.remove;
    if (!id) return;
    state.entries = state.entries.filter((entry) => entry.id !== id);
    render();
  });
  on(root, 'click', (event) => {
    const button = event.target.closest('.rj-x');
    if (!button) return;
    const input = button.parentElement.querySelector('input');
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  });

  for (const wrapper of root.querySelectorAll('.rj-clearable')) wrapper.insertAdjacentHTML('beforeend', X_BUTTON);

  attachCombo(els.branchSelect, {
    getMatches: matchingBranches,
    label: (branch) => branch.label,
    onInput: () => {
      state.branch = '';
      state.accounts = null;
      els.branchInfo.textContent = '';
      els.branchClear.hidden = !els.branchSelect.value.trim();
      render();
    },
    onPick: (branch) => {
      els.branchSelect.value = branch.label;
      loadBranch(branch.id);
    }
  });
  for (const input of [els.fDebit, els.fCredit]) {
    attachCombo(input, {
      getMatches: matchingAccounts,
      label: (account) => `${account.code} - ${account.name}`,
      onPick: (account) => { input.value = `${account.code} - ${account.name}`; },
      minWidth: 260
    });
  }

  attachMonthPicker(els.fStart);
  attachMonthPicker(els.fUntil, { min: () => monthValue(els.fStart) });

  onDocument('click', (event) => {
    for (const combo of combos) if (!combo.owns(event)) combo.hide();
  });
  const repositionOpen = () => combos.forEach((combo) => combo.isOpen() && combo.position());
  onWindow('resize', repositionOpen);
  onWindow('scroll', repositionOpen, true);

  const now = new Date();
  setMonth(els.fStart, `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
  state = { branch: '', entryBranch: '', accounts: null, entries: [] };
  render();
  loadBranches();
}

export function disposeRecurringJournalPage() {
  controller?.abort();
  controller = null;
  for (const menu of mountedMenus) menu.remove();
  mountedMenus = [];
  combos = [];
  root = null;
  els = {};
  branchChoices = [];
  state = { branch: '', entryBranch: '', accounts: null, entries: [] };
}

async function loadBranches() {
  const list = await fetchBranches({ scope: 'jurnal' });
  branchChoices = list.map((branch) => ({ id: branch.id, label: branch.name || branch.id }));
}

async function loadBranch(id) {
  state.branch = id;
  state.accounts = null;
  setError('');
  try {
    const data = await fetchCoa(id);
    if (!Array.isArray(data?.accounts)) throw new Error(`Daftar akun cabang ${id} tidak bisa dimuat.`);
    state.accounts = {
      ...data,
      // Akun 4 digit boleh jadi akun detail (mis. 2110 Hutang Garansi).
      // Penentu akun induk memakai flags isParent dari Accurate, bukan panjang kode.
      accounts: data.accounts.filter((account) => !account.isParent)
    };
    els.branchInfo.textContent = `${state.accounts.accounts.length} akun`;
  } catch (error) {
    state.branch = '';
    els.branchSelect.value = '';
    els.branchInfo.textContent = '';
    setError(error.message);
  }
  if (state.entryBranch !== state.branch) state.entries = [];
  els.branchClear.hidden = !els.branchSelect.value.trim();
  render();
}

function clearBranch() {
  state.branch = '';
  state.accounts = null;
  els.branchSelect.value = '';
  els.branchInfo.textContent = '';
  els.branchClear.hidden = true;
  render();
  els.branchSelect.focus();
}

function addTransaction() {
  try {
    if (!state.accounts) throw new Error('Pilih cabang dulu.');
    const tx = {
      memo: els.fMemo.value.trim(),
      debit: parseCoa(els.fDebit.value),
      credit: parseCoa(els.fCredit.value),
      amount: parseAmount(els.fAmount.value)
    };
    validateTransaction(tx, state.accounts);
    const dates = monthEndDates(monthValue(els.fStart), monthValue(els.fUntil));
    if (state.entryBranch !== state.branch) state.entries = [];
    state.entryBranch = state.branch;
    state.entries.push(...dates.map((date) => ({ id: newId(), date, tx })));
    state.entries.sort((a, b) => a.date.localeCompare(b.date));
    for (const id of ['fMemo', 'fDebit', 'fCredit', 'fAmount']) els[id].value = '';
    setError('');
    render();
    els.fMemo.focus();
  } catch (error) {
    setError(error.message);
  }
}

function render() {
  const { entries } = state;
  els.listTitle.textContent = entries.length ? `Jurnal (${entries.length})` : 'Jurnal';
  els.entryEmpty.hidden = entries.length > 0;
  els.clearButton.disabled = entries.length === 0;
  els.exportButton.disabled = entries.length === 0 || !state.branch;
  els.entryRows.innerHTML = entries.map(({ id, date, tx }) => `
    <tr>
      <td>${displayDate(date)}</td>
      <td>${escapeHtml(tx.memo)}</td>
      <td>${coaCell(tx.debit)}</td>
      <td>${coaCell(tx.credit)}</td>
      <td class="text-right">${formatAmount(tx.amount)}</td>
      <td><button class="rj-btn rj-btn--sm" type="button" data-remove="${id}" aria-label="Hapus baris">Hapus</button></td>
    </tr>`).join('');
}

async function exportExcel() {
  try {
    if (!state.entries.length) throw new Error('Belum ada jurnal.');
    if (!state.branch) throw new Error('Pilih cabang dulu.');
    const first = state.entries[0].date;
    const last = state.entries[state.entries.length - 1].date;
    const bytes = buildJournalWorkbook(buildRows(state.entries));
    downloadBlob(
      new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `recurring-journal-${state.branch}-${first}_${last}.xlsx`
    );
  } catch (error) {
    setError(error.message || 'Export gagal.');
  }
}

function placeUnder(input, menu, minWidth = 0) {
  const rect = input.getBoundingClientRect();
  const width = Math.min(Math.max(rect.width, minWidth), window.innerWidth - 16);
  menu.style.setProperty('--dd-left', `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`);
  menu.style.setProperty('--dd-top', `${rect.bottom + 4}px`);
  menu.style.setProperty('--dd-width', `${width}px`);
}

function attachCombo(input, { getMatches, label, onPick, onInput, minWidth = 0 }) {
  const menu = document.createElement('div');
  menu.className = 'rj-dropdown hidden-state';
  document.body.append(menu);
  mountedMenus.push(menu);
  let matches = [];
  let active = 0;

  const isOpen = () => !menu.classList.contains('hidden-state');
  const hide = () => { menu.classList.add('hidden-state'); active = 0; };
  const position = () => placeUnder(input, menu, minWidth);
  const show = () => {
    matches = getMatches(input.value);
    if (!matches.length) return hide();
    active = Math.max(0, Math.min(active, matches.length - 1));
    menu.innerHTML = matches.map((match, index) => `<button class="rj-item ${index === active ? 'rj-item--active' : ''}" type="button" data-index="${index}">${escapeHtml(label(match))}</button>`).join('');
    position();
    menu.classList.remove('hidden-state');
    menu.querySelector('.rj-item--active')?.scrollIntoView({ block: 'nearest' });
  };
  const pick = (match) => {
    if (!match) return;
    hide();
    onPick(match);
  };

  input.addEventListener('input', () => { active = 0; onInput?.(); show(); }, { signal: controller.signal });
  input.addEventListener('keydown', (event) => {
    if (!isOpen()) return;
    if (event.key === 'ArrowDown' || event.key === 'PageDown') active = Math.min(matches.length - 1, active + 1);
    else if (event.key === 'ArrowUp' || event.key === 'PageUp') active = Math.max(0, active - 1);
    else if (event.key === 'Enter') { event.preventDefault(); pick(matches[active]); return; }
    else if (event.key === 'Escape') { hide(); return; }
    else return;
    event.preventDefault();
    show();
  }, { signal: controller.signal });
  menu.addEventListener('mousedown', (event) => {
    const button = event.target.closest('[data-index]');
    if (!button) return;
    event.preventDefault();
    pick(matches[Number(button.dataset.index)]);
  }, { signal: controller.signal });

  combos.push({ hide, position, isOpen, owns: (event) => event.composedPath().some((node) => node === input.parentElement || node === menu) });
}

function attachMonthPicker(input, { min = () => '' } = {}) {
  const menu = document.createElement('div');
  menu.className = 'rj-month hidden-state';
  document.body.append(menu);
  mountedMenus.push(menu);
  input.after(Object.assign(document.createElement('span'), { innerHTML: CAL_ICON }).firstChild);

  const today = new Date();
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  let viewYear = today.getFullYear();

  const isOpen = () => !menu.classList.contains('hidden-state');
  const hide = () => menu.classList.add('hidden-state');
  const position = () => placeUnder(input, menu, 224);
  const renderMonth = () => {
    const selected = monthValue(input);
    const lowest = min();
    menu.innerHTML = `
      <div class="rj-month-head">
        <button class="rj-month-nav" type="button" data-year="-1" aria-label="Tahun sebelumnya">‹</button>
        <span class="rj-month-year">${viewYear}</span>
        <button class="rj-month-nav" type="button" data-year="1" aria-label="Tahun berikutnya">›</button>
      </div>
      <div class="rj-month-grid">${MONTH_LABELS.map((monthLabel, index) => {
        const value = `${viewYear}-${String(index + 1).padStart(2, '0')}`;
        const className = ['rj-month-cell', value === selected && 'is-selected', value === thisMonth && 'is-today'].filter(Boolean).join(' ');
        return `<button class="${className}" type="button" data-month="${value}" ${lowest && value < lowest ? 'disabled' : ''}>${monthLabel}</button>`;
      }).join('')}</div>
      <div class="rj-month-foot">
        <button type="button" data-action="today" ${min() && thisMonth < min() ? 'disabled' : ''}>Bulan ini</button>
        <button type="button" data-action="clear">Hapus</button>
      </div>`;
  };
  const open = () => {
    combos.forEach((combo) => combo.hide());
    viewYear = Number((monthValue(input) || min() || thisMonth).slice(0, 4));
    renderMonth();
    position();
    menu.classList.remove('hidden-state');
  };

  input.addEventListener('click', () => (isOpen() ? hide() : open()), { signal: controller.signal });
  input.addEventListener('keydown', (event) => {
    if (['Enter', ' ', 'ArrowDown'].includes(event.key)) { event.preventDefault(); open(); }
    else if (event.key === 'Escape') hide();
  }, { signal: controller.signal });
  input.addEventListener('input', () => { if (!input.value) input.dataset.month = ''; }, { signal: controller.signal });
  menu.addEventListener('mousedown', (event) => event.preventDefault(), { signal: controller.signal });
  menu.addEventListener('click', (event) => {
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    if (target.dataset.year) { viewYear += Number(target.dataset.year); renderMonth(); return; }
    if (target.dataset.month) setMonth(input, target.dataset.month);
    else if (target.dataset.action === 'today') setMonth(input, thisMonth);
    else if (target.dataset.action === 'clear') setMonth(input, '');
    hide();
  }, { signal: controller.signal });

  combos.push({ hide, position, isOpen, owns: (event) => event.composedPath().some((node) => node === input.parentElement || node === menu) });
}

function matchingBranches(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return [];
  return branchChoices.filter((branch) => branch.id.toLowerCase().includes(text) || branch.label.toLowerCase().includes(text));
}

function matchingAccounts(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text || !state.accounts) return [];
  return state.accounts.accounts.filter((account) => `${account.code} ${account.name}`.toLowerCase().includes(text)).slice(0, 12);
}

function pageMarkup() {
  return `<div class="recurring-journal">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Recurring Journal</h1>
      </div>
    </div>
    <div class="detail__body">
      <div class="layout">
        <section class="rj-section">
          <div class="rj-row">
            <div class="branch-picker branch-wrapper">
              <input id="branchSelect" class="branch-select" placeholder="Cari cabang" autocomplete="off" aria-autocomplete="list" aria-controls="branchDropdown">
              <button id="branchClear" class="branch-clear" type="button" title="Lepas cabang" aria-label="Lepas cabang" hidden>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>
              </button>
            </div>
            <span id="branchInfo" class="rj-muted"></span>
          </div>
          <div id="errorPanel" class="error-panel" role="alert" hidden></div>
        </section>

        <section class="rj-section">
          <form class="rj-form" id="rjForm" novalidate>
            <label class="rj-label rj-c3 rj-clearable"><span>Keterangan</span><input id="fMemo" class="rj-field" type="text" autocomplete="off"></label>
            <label class="rj-label rj-c3 rj-clearable"><span>Debit</span><input id="fDebit" class="rj-field" type="text" placeholder="Cari kode / nama" autocomplete="off"></label>
            <label class="rj-label rj-c3 rj-clearable"><span>Kredit</span><input id="fCredit" class="rj-field" type="text" placeholder="Cari kode / nama" autocomplete="off"></label>
            <label class="rj-label rj-c3"><span>Nominal</span><input id="fAmount" class="rj-field" type="text" inputmode="decimal" placeholder="1.500.000"></label>
            <label class="rj-label rj-c3 rj-clearable"><span>Bulan mulai</span><input id="fStart" class="rj-field" type="text" readonly placeholder="Pilih bulan"></label>
            <label class="rj-label rj-c3 rj-clearable"><span>Bulan akhir</span><input id="fUntil" class="rj-field" type="text" readonly placeholder="Pilih bulan"></label>
            <div class="rj-c3"><button id="addButton" class="rj-btn rj-btn--primary" type="button">Tambah</button></div>
          </form>
        </section>

        <section class="rj-section">
          <div class="rj-row rj-head">
            <h2 id="listTitle" class="rj-title">Jurnal</h2>
            <div>
              <button id="clearButton" class="rj-btn" type="button" disabled>Kosongkan</button>
              <button id="exportButton" class="rj-btn rj-btn--primary" type="button" disabled>Download Excel</button>
            </div>
          </div>
          <div class="table-container">
            <table>
              <thead><tr><th>Tanggal</th><th>Keterangan</th><th>Debit</th><th>Kredit</th><th class="text-right">Nominal</th><th></th></tr></thead>
              <tbody id="entryRows"></tbody>
            </table>
          </div>
          <p id="entryEmpty" class="rj-muted">Belum ada jurnal.</p>
        </section>
      </div>
    </div>
  </div>`;
}
