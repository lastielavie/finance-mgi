// Halaman Jurnal BSI: statement bank -> review -> template impor Accurate.
//
// Semua pemrosesan statement terjadi di browser ini. Server hanya melayani
// daftar akun (COA) dan pemetaan peran. Tidak ada file mutasi yang diunggah.

import { fetchBranches, fetchCoa, saveCoaRoles, ApiError } from './api.js';
import {
  bankNetMovement,
  buildJournalRows,
  classifyTransactions,
  groupTransactionsByDate,
  journalTotals,
  prepareExportRows,
  resolveAccounts,
  settlementSummary,
  statementNet,
  SETTLEMENT_LABELS,
  SETTLEMENT_ORDER
} from '../lib/journal-core.js';
import { parseCsvStatement, parsePastedStatement } from '../lib/statement.js';
import { parseBsiDocx } from '../lib/docx.js';
import { buildJournalWorkbook, journalFileName } from '../lib/journal-export.js';

const ROLE_HELP = {
  BSI_OPS: 'Akun bank BSI operasional. Wajib: lawan semua baris jurnal.',
  KAS: 'Kas di Kasir. Dipakai untuk setoran tunai dan kolom kas di laporan daily.',
  EDC: 'Akun EDC BSI. Kredit saat ada settlement EDC.',
  QRIS: 'Akun QRIS. Kredit saat ada settlement QRIS.',
  BELANJA: 'Akun BSI Belanja. Debit untuk transfer belanja.',
  ADMIN_BANK: 'Beban admin bank. Debit untuk biaya admin dan MDR EDC/QRIS.',
  OV: 'Kas OV di luar AR. Dipakai laporan daily.',
  AR: 'Kas AR di luar OV. Dipakai laporan daily.'
};

const ROLE_ORDER = ['BSI_OPS', 'KAS', 'EDC', 'QRIS', 'BELANJA', 'ADMIN_BANK', 'OV', 'AR'];

const STATUS_LABEL = {
  ok: 'tersimpan',
  detected: 'tebakan',
  ambiguous: 'perlu dipilih',
  none: 'tidak ada kandidat',
  missing: 'akun hilang',
  renamed: 'nama berubah',
  parent: 'akun induk'
};

const state = {
  branches: [],
  branch: '',
  pasteText: '',
  coa: null,
  coaStatus: 'idle',
  coaError: null,
  roleNotice: null,
  selectedRoles: {},
  rows: [],
  documents: [],
  activeDate: '',
  filter: 'all',
  search: '',
  mode: 'multi',
  busy: '',
  errors: [],
  notices: [],
  exportError: null,
  exportNotice: null,
  dialog: null
};

let root = null;
let coaToken = 0;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

const money = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const formatMoney = (value) => (Number.isFinite(value) ? money.format(value) : '—');
const displayDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '');
const dayLabel = (iso) => {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  return date.toLocaleDateString('id-ID', { weekday: 'short', day: '2-digit', month: 'short' });
};

// Satu transaksi bisa datang dari paste dan dari DOCX dengan keterangan yang
// sedikit berbeda. Nomor FT + nominal + waktu lebih stabil daripada teksnya.
const keyOf = (row) => (row.ftNumber
  ? ['ft', row.ftNumber, row.type, row.amount, row.dateTime].join('|')
  : [row.dateTime, row.type, row.amount, row.description].join('|'));

// ---------- dokumen per tanggal ----------

function applyRows(rows) {
  const seen = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!seen.has(key)) seen.set(key, { ...row, key });
  }
  const previous = new Map(state.documents.map((doc) => [doc.date, doc]));
  state.rows = [...seen.values()];
  state.documents = groupTransactionsByDate(state.rows).map(({ date, rows: dateRows }) => {
    const old = previous.get(date);
    return {
      date,
      rows: dateRows,
      // Baris yang dibuat manual tetap menempel selama transaksinya masih ada.
      manualEntries: (old?.manualEntries ?? []).filter((entry) => dateRows.some((row) => row.key === entry.key)),
      skipped: old?.skipped ?? new Set(),
      manualGross: old?.manualGross ?? {},
      grossInput: old?.grossInput ?? {}
    };
  });
  if (!state.documents.some((doc) => doc.date === state.activeDate)) {
    state.activeDate = state.documents[0]?.date ?? '';
  }
  // Dialog menunjuk objek dokumen lama; dokumennya sudah diganti di atas.
  state.dialog = null;
}

function findDocument(date) {
  return state.documents.find((doc) => doc.date === date) ?? null;
}

function currentDocument() {
  return findDocument(state.activeDate);
}

function computeDocument(doc) {
  const classified = classifyTransactions(doc.rows.filter((row) => !doc.skipped.has(row.key)));
  const result = {
    classified,
    settlements: [],
    rows: [],
    totals: { debit: 0, credit: 0, balanced: true },
    bankNet: 0,
    statusNet: statementNet(doc.rows.filter((row) => !doc.skipped.has(row.key))),
    error: null
  };

  try {
    result.settlements = settlementSummary(classified, doc.manualGross);
    if (!state.coa?.accounts?.length) throw new Error('COA cabang belum termuat.');
    const accounts = resolveAccounts({
      branch: state.branch,
      accounts: state.coa.accounts,
      roles: state.selectedRoles
    });
    result.rows = buildJournalRows({
      date: doc.date,
      accounts,
      settlements: result.settlements,
      manualEntries: doc.manualEntries
    });
    result.totals = journalTotals(result.rows);
    result.bankNet = bankNetMovement(result.rows, accounts.BSI_OPS.code);
  } catch (error) {
    result.error = error.message;
  }

  return result;
}

function docOutstanding(doc) {
  const classified = classifyTransactions(doc.rows.filter((row) => !doc.skipped.has(row.key)));
  const journaled = new Set(doc.manualEntries.map((entry) => entry.key));
  const autoKinds = SETTLEMENT_ORDER.filter((kind) => kind !== 'biayaAdmin');
  const autoKeys = new Set();
  for (const kind of autoKinds) {
    for (const row of classified[kind] ?? []) autoKeys.add(row.key);
  }
  for (const row of classified.biayaAdmin ?? []) autoKeys.add(row.key);

  const pending = doc.rows.filter((row) => !doc.skipped.has(row.key) && !journaled.has(row.key) && !autoKeys.has(row.key));
  const masuk = pending.filter((row) => row.type === 'CR').reduce((sum, row) => sum + row.amount, 0);
  const keluar = pending.filter((row) => row.type === 'DB').reduce((sum, row) => sum + row.amount, 0);
  return { pending, masuk, keluar };
}

// ---------- render ----------

function roleStatusMarkup(role) {
  const meta = state.coa?.roles?.[role];
  if (!meta) return '';
  const label = STATUS_LABEL[meta.status] ?? meta.status;
  if (meta.status === 'ok') return `<span class="jbadge jbadge--ok">${esc(label)}</span>`;
  if (meta.status === 'detected') return `<span class="jbadge jbadge--warn">${esc(label)}</span>`;
  return `<span class="jbadge jbadge--alert">${esc(label)}</span>`;
}

function roleOptions(selected) {
  const accounts = (state.coa?.accounts ?? []).filter((account) => !account.isParent);
  const options = [`<option value="">— pilih akun —</option>`];
  for (const account of accounts) {
    options.push(
      `<option value="${esc(account.code)}"${account.code === selected ? ' selected' : ''}>${esc(account.code)} · ${esc(account.name)}</option>`
    );
  }
  return options.join('');
}

function rolePanelMarkup() {
  if (!state.coa) return '';
  const rows = ROLE_ORDER.map((role) => {
    const meta = state.coa.roles?.[role];
    const selected = state.selectedRoles[role] ?? meta?.code ?? '';
    const hint = meta?.status === 'ambiguous'
      ? `Kandidat: ${meta.candidates.map((candidate) => `${candidate.code} ${candidate.name}`).join(' · ')}`
      : meta?.status === 'renamed'
        ? `Dulu: ${meta.previousName}`
        : '';
    return `<div class="jrole">
      <div class="jrole__head">
        <span class="jrole__name">${esc(role)}</span>
        ${roleStatusMarkup(role)}
      </div>
      <select class="field__input" data-role="${esc(role)}">${roleOptions(selected)}</select>
      <p class="jrole__help">${esc(ROLE_HELP[role] ?? '')}${hint ? ` — ${esc(hint)}` : ''}</p>
    </div>`;
  }).join('');

  const pending = state.coa.needsConfirmation ?? [];
  const guesses = ROLE_ORDER.filter((role) => state.coa.roles?.[role]?.status === 'detected');
  const summaryBadge = pending.length
    ? `<span class="jbadge jbadge--alert">${pending.length} perlu dikonfirmasi</span>`
    : guesses.length
      ? `<span class="jbadge jbadge--warn">${guesses.length} tebakan belum disimpan</span>`
      : '<span class="jbadge jbadge--ok">semua tersimpan</span>';
  const notice = state.roleNotice
    ? `<p class="jnote${state.roleNotice.kind === 'error' ? ' jnote--error' : ''}">${esc(state.roleNotice.text)}</p>`
    : '';
  return `<details class="jroles"${pending.length || guesses.length ? ' open' : ''}>
    <summary>
      <span>Peran akun cabang</span>
      ${summaryBadge}
    </summary>
    <p class="jroles__hint">Dipilih sekali per cabang, lalu dipakai jurnal dan laporan daily. Pilihan tidak bisa salah-diam: akun induk ditolak.</p>
    ${notice}
    <div class="jroles__grid">${rows}</div>
    <div class="jroles__actions">
      <button type="button" class="btn" data-journal-action="save-roles"${state.busy === 'save-roles' ? ' disabled' : ''}>
        ${state.busy === 'save-roles' ? 'Menyimpan…' : 'Simpan peran'}
      </button>
    </div>
  </details>`;
}

function coaStatusMarkup() {
  if (state.coaStatus === 'loading') {
    return '<p class="jnote">Memuat COA dari Accurate…</p>';
  }
  if (state.coaStatus === 'error') {
    return `<div class="jnote jnote--error">
      <strong>COA gagal dimuat.</strong>
      <p>${esc(state.coaError?.detail ?? state.coaError?.message ?? 'Tidak diketahui')}</p>
      <button type="button" class="btn btn--small" data-journal-action="reload-coa">Coba lagi</button>
    </div>`;
  }
  if (!state.coa) return '<p class="jnote">Pilih cabang dulu.</p>';

  const fetched = state.coa.fetchedAt ? new Date(state.coa.fetchedAt) : null;
  const leaves = state.coa.accounts.filter((account) => !account.isParent).length;
  const stamp = fetched
    ? fetched.toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
    : '—';
  return `<div class="jcoa">
    <p><strong>${state.coa.accounts.length}</strong> akun, <strong>${leaves}</strong> akun detail · ${esc(state.coa.source === 'cache' ? 'cache' : state.coa.stale ? 'cache lama' : 'Accurate')} · ${esc(stamp)}</p>
    ${state.coa.stale ? '<p class="jnote jnote--warn">Accurate sedang tidak bisa dihubungi. Memakai COA terakhir yang tersimpan.</p>' : ''}
    <button type="button" class="btn btn--quiet btn--small" data-journal-action="reload-coa"${state.busy === 'coa' ? ' disabled' : ''}>
      ${state.busy === 'coa' ? 'Memuat…' : 'Muat ulang COA'}
    </button>
  </div>`;
}

function chipsMarkup(doc, computed) {
  if (!computed.settlements.length) return '';
  const chips = computed.settlements.map((settlement) => {
    const name = SETTLEMENT_LABELS[settlement.kind];
    if (settlement.needsManualGross) {
      const value = doc.grossInput[settlement.kind] ?? settlement.invalidGross ?? '';
      const problem = settlement.error
        ? `<span class="jchip__line jchip__line--error">${esc(settlement.error)}</span>`
        : '';
      return `<div class="jchip jchip--warn">
        <span class="jchip__name">${esc(name)}</span>
        <span class="jchip__line">Masuk ${formatMoney(settlement.net)} · butuh gross</span>
        <label class="jchip__input">
          <span>Gross</span>
          <input class="field__input" type="number" min="${settlement.net}" step="1"
                 data-gross="${esc(settlement.kind)}" value="${esc(value)}"
                 placeholder="${settlement.expectedGross}">
        </label>
        ${problem}
        <span class="jchip__line jchip__line--hint">Perkiraan ${formatMoney(settlement.expectedGross)}</span>
      </div>`;
    }
    return `<div class="jchip jchip--ok">
      <span class="jchip__name">${esc(name)}</span>
      <span class="jchip__line">Masuk ${formatMoney(settlement.net)} · admin ${formatMoney(settlement.admin)}</span>
      <span class="jchip__line jchip__line--strong">Gross ${formatMoney(settlement.gross)}</span>
    </div>`;
  }).join('');

  return `<div class="jchips">${chips}</div>`;
}

function statusFor(doc, row, computed) {
  if (doc.skipped.has(row.key)) return { label: 'Dilewati', kind: 'muted' };
  if (doc.manualEntries.some((entry) => entry.key === row.key)) return { label: 'Manual', kind: 'manual' };
  for (const kind of SETTLEMENT_ORDER) {
    if ((computed.classified[kind] ?? []).some((item) => item.key === row.key)) {
      return { label: SETTLEMENT_LABELS[kind], kind: 'auto' };
    }
  }
  return { label: 'Belum', kind: 'pending' };
}

function rowActionMarkup(doc, row, status) {
  if (status.kind === 'auto') {
    return `<button type="button" class="btn btn--quiet btn--small" data-journal-action="skip" data-key="${esc(row.key)}">Lewati</button>`;
  }
  if (status.kind === 'muted') {
    return `<button type="button" class="btn btn--quiet btn--small" data-journal-action="unskip" data-key="${esc(row.key)}">Ikutkan</button>`;
  }
  if (status.kind === 'manual') {
    return `<button type="button" class="btn btn--quiet btn--small" data-journal-action="edit-manual" data-key="${esc(row.key)}">Ubah</button>
      <button type="button" class="btn btn--quiet btn--small" data-journal-action="clear-manual" data-key="${esc(row.key)}">Hapus</button>`;
  }
  return `<button type="button" class="btn btn--small" data-journal-action="journal" data-key="${esc(row.key)}">Jurnal…</button>`;
}

function documentTableMarkup(doc) {
  const computed = computeDocument(doc);
  const needle = state.search.trim().toLowerCase();
  const rows = doc.rows.filter((row) => {
    if (needle) {
      const haystack = `${row.description} ${row.ftNumber} ${row.dateTime}`.toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    const status = statusFor(doc, row, computed);
    if (state.filter === 'pending') return status.kind === 'pending';
    if (state.filter === 'auto') return status.kind === 'auto';
    if (state.filter === 'manual') return status.kind === 'manual';
    return true;
  });

  if (!rows.length) {
    return '<p class="jnote">Tidak ada transaksi yang cocok dengan filter ini.</p>';
  }

  const body = rows.map((row) => {
    const status = statusFor(doc, row, computed);
    return `<tr>
      <td class="jcell--time">${esc(row.dateTime.slice(11, 16))}</td>
      <td>${esc(row.description)}</td>
      <td class="jcell--type">${esc(row.type)}</td>
      <td class="jcell--money">${formatMoney(row.amount)}</td>
      <td><span class="jbadge jbadge--${esc(status.kind)}">${esc(status.label)}</span></td>
      <td class="jcell--actions">${rowActionMarkup(doc, row, status)}</td>
    </tr>`;
  }).join('');

  return `<div class="table-wrap"><table class="data-table jtable">
    <thead><tr>
      <th scope="col">Jam</th><th scope="col">Keterangan</th><th scope="col">Tipe</th>
      <th scope="col">Nominal</th><th scope="col">Status</th><th scope="col">Aksi</th>
    </tr></thead>
    <tbody>${body}</tbody>
  </table></div>`;
}

function reviewMarkup() {
  if (!state.documents.length) {
    return `<div class="state">
      <p class="state__text">Belum ada mutasi. Tempel teks, pilih file DOCX/CSV, atau seret file ke kotak di atas.</p>
    </div>`;
  }

  const tabs = state.documents.map((doc) => {
    const active = doc.date === state.activeDate;
    const computed = computeDocument(doc);
    const ready = !computed.error;
    return `<button type="button" class="jtab${active ? ' is-active' : ''}" data-journal-action="tab" data-date="${esc(doc.date)}" aria-pressed="${active}">
      <span class="jtab__date">${esc(dayLabel(doc.date))}</span>
      <span class="jtab__meta">${doc.rows.length} baris${ready ? '' : ' · belum siap'}</span>
    </button>`;
  }).join('');

  const doc = currentDocument();

  return `<div class="jreview">
    <div class="jtabs">${tabs}</div>
    <div class="jreview__toolbar">
      <label class="jfield">
        <span>Cari</span>
        <input class="field__input" type="search" data-journal-input="search" value="${esc(state.search)}" placeholder="keterangan atau FT number">
      </label>
      <label class="jfield">
        <span>Tampilkan</span>
        <select class="field__input" data-journal-input="filter">
          ${[['all', 'Semua'], ['pending', 'Belum dijurnal'], ['auto', 'Otomatis'], ['manual', 'Manual']]
            .map(([value, label]) => `<option value="${value}"${state.filter === value ? ' selected' : ''}>${label}</option>`)
            .join('')}
        </select>
      </label>
    </div>
    <div data-review-body>${reviewBodyMarkup(doc, computeDocument(doc))}</div>
  </div>`;
}

function reviewBodyMarkup(doc, computed) {
  const totals = computed.totals;
  const outstanding = docOutstanding(doc);

  const balance = computed.rows.length
    ? (totals.balanced
      ? `<span class="jbadge jbadge--ok">balance</span>`
      : `<span class="jbadge jbadge--alert">tidak balance ${formatMoney(totals.debit - totals.credit)}</span>`)
    : '';

  // Setelah semua baris masuk jurnal, perubahan bersih akun bank harus sama
  // dengan perubahan bersih mutasi. Kalau tidak, ada baris yang salah akun.
  const difference = computed.bankNet - computed.statusNet;
  const reconcile = computed.rows.length && !computed.error && !outstanding.pending.length
    ? (Math.abs(difference) < 0.005
      ? '<span class="jbadge jbadge--ok">cocok mutasi</span>'
      : `<span class="jbadge jbadge--alert">selisih ${formatMoney(difference)} dari mutasi</span>`)
    : '';

  const error = computed.error
    ? `<div class="jnote jnote--error"><strong>Jurnal belum bisa disusun.</strong><p>${esc(computed.error)}</p></div>`
    : '';

  const outstandingNote = outstanding.pending.length
    ? `<div class="jnote jnote--warn">
        <strong>${outstanding.pending.length} transaksi belum dijurnal</strong>
        <p>Masuk ${formatMoney(outstanding.masuk)} · keluar ${formatMoney(outstanding.keluar)}. Baris ini tidak masuk file sampai dijurnal manual atau dilewati.</p>
      </div>`
    : '';

  return `<div>
    ${exportMessagesMarkup()}
    ${error}
    ${chipsMarkup(doc, computed)}
    ${outstandingNote}
    ${documentTableMarkup(doc)}
    <div class="jsummary">
      <div><span>Total debit</span><strong>${formatMoney(totals.debit)}</strong></div>
      <div><span>Total kredit</span><strong>${formatMoney(totals.credit)}</strong></div>
      <div><span>Baris jurnal</span><strong>${computed.rows.filter((row) => row[0] === 'ACCOUNT').length}</strong></div>
      <div class="jsummary__flags">${balance}${reconcile}</div>
    </div>
    <div class="jexport">
      <label class="jfield">
        <span>Bentuk file</span>
        <select class="field__input" data-journal-input="mode">
          <option value="multi"${state.mode === 'multi' ? ' selected' : ''}>Pisah header per kategori</option>
          <option value="single"${state.mode === 'single' ? ' selected' : ''}>Gabung satu header per tanggal</option>
        </select>
      </label>
      <button type="button" class="btn" data-journal-action="export-date"${computed.error ? ' disabled' : ''}>Unduh tanggal ini</button>
      <button type="button" class="btn btn--quiet" data-journal-action="export-all">Unduh semua tanggal</button>
    </div>
    <p class="jhint">Nama file: <code>${esc(exportPreview())}</code></p>
  </div>`;
}

function exportMessagesMarkup() {
  const parts = [];
  if (state.exportError) parts.push(`<p class="jnote jnote--error">${esc(state.exportError)}</p>`);
  if (state.exportNotice) parts.push(`<p class="jnote jnote--warn">${esc(state.exportNotice)}</p>`);
  return parts.join('');
}

// Ganti hanya isi review, supaya kotak cari dan pilihan filter tidak kehilangan
// fokus setiap kali satu baris dijurnal atau difilter.
function refreshReview(focusSelector = null) {
  if (!root) return;
  const host = root.querySelector('[data-review-body]');
  const doc = currentDocument();
  if (!host || !doc) {
    render();
    return;
  }
  host.innerHTML = reviewBodyMarkup(doc, computeDocument(doc));
  if (focusSelector) {
    const target = host.querySelector(focusSelector);
    if (target) {
      target.focus();
      if (target.type !== 'number' && typeof target.setSelectionRange === 'function') {
        const end = target.value.length;
        target.setSelectionRange(end, end);
      }
    }
  }
}

function exportPreview() {
  const dates = readyDocuments().map((doc) => doc.date);
  if (!dates.length) return 'journal-accurate-<cabang>-<tanggal>.xlsx';
  return journalFileName({ branch: state.branch, dates, mode: state.mode });
}

function readyDocuments() {
  return state.documents.filter((doc) => {
    const computed = computeDocument(doc);
    return !computed.error && computed.rows.length > 0;
  });
}

function inputPanelMarkup() {
  const configured = state.branches.filter((branch) => branch.configured);
  const options = configured.map((branch) => (
    `<option value="${esc(branch.id)}"${branch.id === state.branch ? ' selected' : ''}>${esc(branch.name)}</option>`
  )).join('');

  return `<section class="panel jpanel">
    <p class="panel__label">Langkah 1</p>
    <h2 class="panel__title">Cabang & COA</h2>
    <p class="panel__text">COA ditarik langsung dari Accurate cabang ini. Tidak ada daftar akun yang disimpan di file.</p>
    <div class="jrow">
      <label class="jfield jfield--grow">
        <span>Cabang</span>
        <select class="field__input" data-journal-input="branch">
          <option value="">— pilih cabang —</option>
          ${options}
        </select>
      </label>
    </div>
    ${coaStatusMarkup()}
    ${rolePanelMarkup()}
  </section>

  <section class="panel jpanel">
    <p class="panel__label">Langkah 2</p>
    <h2 class="panel__title">Mutasi bank BSI</h2>
    <p class="panel__text">Tempel dari internet banking, atau pilih file DOCX/CSV. File diproses di browser ini dan tidak diunggah.</p>
    <div class="jdrop" data-drop>
      <p><strong>Seret file ke sini</strong> atau <label class="jlink">pilih file<input type="file" accept=".docx,.csv,text/csv" multiple data-journal-input="files" hidden></label></p>
      <p class="jhint">DOCX mutasi BSI, CSV ekspor, atau keduanya sekaligus.</p>
    </div>
    <label class="jfield">
      <span>Atau tempel teks mutasi</span>
      <textarea class="field__input jtextarea" rows="6" data-journal-input="paste" placeholder="2026-11-15 02:38:00&#9;FT2631910FTB&#9;...&#9;IDR&#9;495,000.00&#9;&#9;CR&#9;71,168,443.71">${esc(state.pasteText)}</textarea>
    </label>
    <div class="jrow">
      <button type="button" class="btn" data-journal-action="parse-paste"${state.busy === 'parse' ? ' disabled' : ''}>
        ${state.busy === 'parse' ? 'Membaca…' : 'Baca mutasi'}
      </button>
      <button type="button" class="btn btn--quiet" data-journal-action="clear-rows"${state.rows.length ? '' : ' disabled'}>Kosongkan</button>
      <span class="jhint">${state.rows.length ? `${state.rows.length} baris · ${state.documents.length} tanggal` : 'belum ada baris'}</span>
    </div>
    ${state.notices.map((notice) => `<p class="jnote">${esc(notice)}</p>`).join('')}
    ${state.errors.map((error) => `<p class="jnote jnote--error">${esc(error)}</p>`).join('')}
  </section>`;
}

function dialogMarkup() {
  if (!state.dialog) return '';
  const { doc, row, entry } = state.dialog;
  const accounts = (state.coa?.accounts ?? []).filter((account) => !account.isParent);
  const options = (selected) => [`<option value="">— pilih akun —</option>`]
    .concat(accounts.map((account) => (
      `<option value="${esc(account.code)}"${account.code === selected ? ' selected' : ''}>${esc(account.code)} · ${esc(account.name)}</option>`
    )))
    .join('');

  const split = entry?.splits?.length ? entry.splits : [];
  const splitRows = split.map((item, index) => `<div class="jsplit" data-split-index="${index}">
    <select class="field__input" data-split-account="${index}">${options(item.accountCode)}</select>
    <input class="field__input" type="number" min="0" step="1" data-split-amount="${index}" value="${esc(item.amount)}">
    <button type="button" class="btn btn--quiet btn--small" data-journal-action="remove-split" data-index="${index}">×</button>
  </div>`).join('');

  return `<dialog class="jdialog" open>
    <form method="dialog" class="jdialog__form" data-dialog-form>
      <h2>Jurnal manual</h2>
      <p class="jhint">${esc(row.dateTime)} · ${esc(row.type)} · ${esc(formatMoney(row.amount))}</p>
      <p class="jdialog__desc">${esc(row.description)}</p>
      ${entry?.splits?.length
        ? `<div class="jsplits">${splitRows}</div>
           <div class="jrow"><button type="button" class="btn btn--quiet btn--small" data-journal-action="add-split">Tambah baris</button>
           <span class="jhint">Total split harus sama dengan ${esc(formatMoney(row.amount))}.</span></div>`
        : `<label class="jfield"><span>Akun lawan</span>
             <select class="field__input" data-dialog-account>${options(entry?.accountCode)}</select>
           </label>`}
      <label class="jfield"><span>Memo</span>
        <input class="field__input" type="text" data-dialog-memo value="${esc(entry?.memo ?? '')}" placeholder="mis. CADANGAN GARANSI">
      </label>
      <label class="jcheck"><input type="checkbox" data-dialog-split${entry?.splits?.length ? ' checked' : ''}> Pecah ke beberapa akun</label>
      ${state.dialog.error ? `<p class="jnote jnote--error">${esc(state.dialog.error)}</p>` : ''}
      <div class="jrow jrow--end">
        <button type="button" class="btn btn--quiet" data-journal-action="close-dialog">Batal</button>
        <button type="button" class="btn" data-journal-action="save-manual">Simpan jurnal</button>
      </div>
    </form>
  </dialog>`;
}

function pageMarkup() {
  return `<div class="detail detail--journal">
    <div class="detail__head">
      <a class="btn btn--quiet detail__back" href="#/"><span aria-hidden="true">&larr;</span> Kembali ke daftar laporan</a>
      <p class="detail__group">Kelompok Jurnal</p>
      <h1 class="detail__title" tabindex="-1">Jurnal BSI</h1>
      <p class="detail__lede">Susun jurnal umum dari mutasi BSI, lalu unduh template impor Accurate. Statement tidak dikirim ke server.</p>
    </div>
    <div class="jgrid">
      ${inputPanelMarkup()}
      <section class="panel jpanel jpanel--wide">
        <p class="panel__label">Langkah 3</p>
        <h2 class="panel__title">Review & ekspor</h2>
        ${reviewMarkup()}
      </section>
    </div>
    ${dialogMarkup()}
  </div>`;
}

function render() {
  if (!root) return;
  root.innerHTML = pageMarkup();
  if (state.dialog) {
    const first = root.querySelector('.jdialog [data-dialog-account], .jdialog .jsplit select');
    if (first) first.focus({ preventScroll: true });
  }
}

// ---------- aksi ----------

async function loadBranches() {
  const branches = await fetchBranches();
  state.branches = branches;
  if (!state.branch) {
    const first = branches.find((branch) => branch.configured);
    if (first) state.branch = first.id;
  }
}

async function loadCoa({ refresh = false } = {}) {
  if (!state.branch) return;
  const token = ++coaToken;
  const branchId = state.branch;
  state.coaStatus = 'loading';
  state.coaError = null;
  state.roleNotice = null;
  state.busy = 'coa';
  render();
  try {
    const data = await fetchCoa(branchId, { refresh });
    // Cabang bisa diganti saat tarikan masih jalan; jawaban lama dibuang.
    if (token !== coaToken || branchId !== state.branch) return;
    state.coa = data;
    state.coaStatus = 'ready';
    const next = {};
    for (const [role, meta] of Object.entries(data.roles ?? {})) {
      if (meta.code) next[role] = meta.code;
    }
    state.selectedRoles = next;
  } catch (error) {
    if (token !== coaToken || branchId !== state.branch) return;
    state.coaStatus = 'error';
    state.coaError = error instanceof ApiError ? error : { message: error.message };
  } finally {
    if (token === coaToken) {
      state.busy = '';
      render();
    }
  }
}

async function saveRoles() {
  if (!state.branch) return;
  state.busy = 'save-roles';
  state.roleNotice = null;
  render();
  try {
    const data = await saveCoaRoles(state.branch, state.selectedRoles);
    state.coa = data;
    state.coaStatus = 'ready';
    const next = {};
    for (const [role, meta] of Object.entries(data.roles ?? {})) {
      if (meta.code) next[role] = meta.code;
    }
    state.selectedRoles = next;
    state.roleNotice = { kind: 'ok', text: 'Peran akun tersimpan dan dipakai jurnal serta laporan daily.' };
  } catch (error) {
    state.roleNotice = { kind: 'error', text: error.detail ?? error.message };
  } finally {
    state.busy = '';
    render();
  }
}

async function handleFiles(files) {
  if (!files?.length) return;
  state.busy = 'parse';
  state.errors = [];
  state.notices = [];
  render();
  const collected = [];
  const problems = [];
  for (const file of files) {
    try {
      if (/\.docx$/i.test(file.name)) {
        const { rows } = await parseBsiDocx(await file.arrayBuffer());
        collected.push(...rows);
        state.notices.push(`${file.name}: ${rows.length} baris.`);
      } else if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
        const { rows } = parseCsvStatement(await file.text());
        collected.push(...rows);
        state.notices.push(`${file.name}: ${rows.length} baris.`);
      } else {
        problems.push(`${file.name}: format tidak dikenal.`);
      }
    } catch (error) {
      problems.push(`${file.name}: ${error.message}`);
    }
  }
  if (collected.length) applyRows([...state.rows, ...collected]);
  state.errors = problems;
  state.busy = '';
  render();
}

function parsePasteInput() {
  state.errors = [];
  state.notices = [];
  const rows = parsePastedStatement(state.pasteText);
  if (!rows.length) {
    state.errors = ['Teks tidak berisi baris mutasi BSI yang bisa dibaca.'];
    render();
    return;
  }
  applyRows([...state.rows, ...rows]);
  state.notices = [`${rows.length} baris terbaca dari teks.`];
  state.pasteText = '';
  render();
}

function openDialog(rowKey) {
  const doc = currentDocument();
  if (!doc) return;
  const row = doc.rows.find((item) => item.key === rowKey);
  if (!row) return;
  const entry = doc.manualEntries.find((item) => item.key === rowKey) ?? null;
  state.dialog = { doc, row, entry, error: null };
  render();
}

function closeDialog() {
  state.dialog = null;
  render();
}

function readDialogForm() {
  const dialog = root.querySelector('.jdialog');
  if (!dialog || !state.dialog) return;
  const account = dialog.querySelector('[data-dialog-account]');
  const memo = dialog.querySelector('[data-dialog-memo]');
  const splitEnabled = dialog.querySelector('[data-dialog-split]');
  const entry = state.dialog.entry ?? {};

  const draft = {
    accountCode: account ? account.value : entry.accountCode ?? '',
    memo: memo ? memo.value : entry.memo ?? '',
    splits: []
  };

  if (splitEnabled?.checked) {
    const rows = [...dialog.querySelectorAll('.jsplit')];
    draft.splits = rows.map((element) => {
      const index = element.dataset.splitIndex;
      return {
        accountCode: element.querySelector(`[data-split-account="${index}"]`)?.value ?? '',
        amount: Number(element.querySelector(`[data-split-amount="${index}"]`)?.value ?? 0)
      };
    });
  }

  state.dialog.entry = { ...state.dialog.entry, ...draft };
}

function saveManualEntry() {
  if (!state.dialog) return;
  readDialogForm();
  const { doc, row } = state.dialog;
  const draft = state.dialog.entry ?? {};
  const entry = {
    key: row.key,
    type: row.type,
    amount: row.amount,
    accountCode: draft.accountCode,
    memo: draft.memo || row.description,
    splits: (draft.splits ?? []).filter((split) => split.accountCode || split.amount)
  };

  if (!entry.splits.length) delete entry.splits;

  const index = doc.manualEntries.findIndex((item) => item.key === row.key);
  const previous = index >= 0 ? doc.manualEntries[index] : null;
  if (index >= 0) doc.manualEntries[index] = entry;
  else doc.manualEntries.push(entry);

  const computed = computeDocument(doc);
  if (computed.error) {
    // Jangan simpan jurnal yang belum sah: kembalikan kondisi sebelumnya,
    // tampilkan pesannya, biarkan dialog terbuka untuk diperbaiki.
    if (previous) doc.manualEntries[index] = previous;
    else doc.manualEntries.pop();
    state.dialog.error = computed.error;
    render();
    return;
  }

  state.dialog = null;
  render();
}

function exportRowsFor(docs) {
  const rows = [];
  for (const doc of docs) {
    const computed = computeDocument(doc);
    if (computed.error) throw new Error(`${displayDate(doc.date)}: ${computed.error}`);
    if (!computed.rows.length) throw new Error(`${displayDate(doc.date)} belum punya baris jurnal.`);
    rows.push(...prepareExportRows(computed.rows, state.mode, doc.date));
  }
  return rows;
}

function runExport(docs, notice = null) {
  state.exportError = null;
  state.exportNotice = notice;
  try {
    const rows = exportRowsFor(docs);
    const bytes = buildJournalWorkbook(rows);
    download(bytes, journalFileName({
      branch: state.branch,
      dates: docs.map((doc) => doc.date),
      mode: state.mode
    }));
    refreshReview();
  } catch (error) {
    state.exportError = error.message;
    render();
  }
}

function exportDocument(date) {
  const doc = findDocument(date);
  if (doc) runExport([doc]);
}

function exportAll() {
  const ready = [];
  const skipped = [];
  for (const doc of state.documents) {
    const computed = computeDocument(doc);
    if (!computed.error && computed.rows.length) ready.push(doc);
    else skipped.push(doc.date);
  }
  const notice = skipped.length
    ? `Tanggal ${skipped.map(displayDate).join(', ')} belum siap dan tidak ikut diekspor.`
    : null;
  runExport(ready, notice);
}

function download(bytes, filename) {
  const blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// ---------- event ----------

function bindEvents() {
  root.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-journal-action]');
    if (!trigger) return;
    const action = trigger.dataset.journalAction;
    const doc = currentDocument();

    if (action === 'reload-coa') loadCoa({ refresh: true });
    if (action === 'save-roles') saveRoles();
    if (action === 'parse-paste') parsePasteInput();
    if (action === 'clear-rows') {
      state.rows = [];
      state.documents = [];
      state.activeDate = '';
      state.notices = [];
      state.errors = [];
      render();
    }
    if (action === 'tab') {
      state.activeDate = trigger.dataset.date;
      render();
    }
    if (action === 'skip' && doc) {
      doc.skipped.add(trigger.dataset.key);
      refreshReview();
    }
    if (action === 'unskip' && doc) {
      doc.skipped.delete(trigger.dataset.key);
      refreshReview();
    }
    if (action === 'journal') openDialog(trigger.dataset.key);
    if (action === 'edit-manual') openDialog(trigger.dataset.key);
    if (action === 'clear-manual' && doc) {
      doc.manualEntries = doc.manualEntries.filter((entry) => entry.key !== trigger.dataset.key);
      refreshReview();
    }
    if (action === 'close-dialog') closeDialog();
    if (action === 'save-manual') saveManualEntry();
    if (action === 'add-split') {
      readDialogForm();
      const draft = state.dialog.entry ?? {};
      draft.splits = [...(draft.splits ?? []), { accountCode: '', amount: 0 }];
      state.dialog.entry = draft;
      render();
    }
    if (action === 'remove-split') {
      readDialogForm();
      const index = Number(trigger.dataset.index);
      state.dialog.entry.splits = state.dialog.entry.splits.filter((_, position) => position !== index);
      render();
    }
    if (action === 'export-date') exportDocument(state.activeDate);
    if (action === 'export-all') exportAll();
  });

  root.addEventListener('input', (event) => {
    const target = event.target;
    if (target.matches('[data-journal-input="paste"]')) state.pasteText = target.value;
    if (target.matches('[data-journal-input="search"]')) {
      state.search = target.value;
      refreshReview();
    }
  });

  root.addEventListener('change', (event) => {
    const target = event.target;

    if (target.matches('[data-journal-input="branch"]')) {
      state.branch = target.value;
      state.coa = null;
      state.coaStatus = 'idle';
      state.coaError = null;
      state.roleNotice = null;
      state.selectedRoles = {};
      render();
      if (state.branch) loadCoa();
      return;
    }

    if (target.matches('[data-role]')) {
      state.selectedRoles[target.dataset.role] = target.value;
      return;
    }

    if (target.matches('[data-journal-input="filter"]')) {
      state.filter = target.value;
      refreshReview();
      return;
    }

    if (target.matches('[data-journal-input="mode"]')) {
      state.mode = target.value;
      refreshReview('[data-journal-input="mode"]');
      return;
    }

    if (target.matches('[data-journal-input="search"]')) {
      refreshReview();
      return;
    }

    if (target.matches('[data-dialog-split]')) {
      readDialogForm();
      if (state.dialog) {
        const splits = target.checked && !(state.dialog.entry?.splits?.length)
          ? [{ accountCode: '', amount: 0 }]
          : target.checked
            ? state.dialog.entry.splits
            : [];
        state.dialog.entry = { ...(state.dialog.entry ?? {}), splits };
        state.dialog.error = null;
      }
      render();
      return;
    }

    if (target.matches('[data-journal-input="files"]')) {
      const files = [...(target.files ?? [])];
      target.value = '';
      handleFiles(files);
      return;
    }

    if (target.matches('[data-gross]')) {
      const doc = currentDocument();
      if (!doc) return;
      const kind = target.dataset.gross;
      doc.grossInput[kind] = target.value;
      const value = Number(target.value);
      if (Number.isFinite(value) && value > 0) doc.manualGross[kind] = value;
      else delete doc.manualGross[kind];
      // Kartu koreksi tetap di tempatnya supaya angka bisa diperbaiki.
      // Kalau gross sudah sah, inputnya memang hilang dan fokus tidak dipaksa.
      refreshReview(`[data-gross="${kind}"]`);
    }
  });

  root.addEventListener('dragover', (event) => {
    if (!event.target.closest('[data-drop]')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });

  root.addEventListener('drop', (event) => {
    if (!event.target.closest('[data-drop]')) return;
    event.preventDefault();
    handleFiles([...event.dataTransfer.files]);
  });

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.dialog) {
      event.preventDefault();
      closeDialog();
    }
  });
}

// ---------- pintu masuk ----------

export async function renderJournalPage(container) {
  root = document.createElement('div');
  root.className = 'journal';
  container.replaceChildren(root);
  root.innerHTML = '<div class="state"><p class="state__text">Menyiapkan halaman jurnal…</p></div>';

  document.title = 'Jurnal BSI · Finance MGI';
  bindEvents();

  try {
    await loadBranches();
  } catch (error) {
    state.errors = [error.message];
  }

  render();
  const heading = root.querySelector('h1');
  if (heading) heading.focus({ preventScroll: true });
  if (state.branch) loadCoa();
}

export function disposeJournalPage() {
  root = null;
  state.dialog = null;
}
