// Pelunasan faktur: ambil dari laporan "Faktur penjualan belum lunas" -> pilih
// -> preview -> konfirmasi -> lunas. Satu nomor faktur menjadi satu Penerimaan
// Penjualan di Accurate, dengan akun kas/bank yang sama.

import { fetchBranches, fetchCoa, fetchReport, settleInvoices, ApiError } from './api.js';
import { escapeHtml } from './tool-shared.js';

let root = null;
let els = {};
let controller = null;
let sourceRows = [];
let previewRows = [];
let busy = false;
let loadingTimer = 0;

const rupiah = (value) => {
  const n = Number(value) || 0;
  return `Rp ${Math.round(n).toLocaleString('id-ID')}`;
};

// Laporan Accurate mengirim uang sebagai string terformat id-ID ("450.000").
// Number("450.000") akan jadi 450, jadi bersihkan pemisah ribuannya dulu.
const parseIdNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const cleaned = String(value ?? '').replace(/\./g, '').replace(',', '.').trim();
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
};

function todayJakartaISO() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', year: 'numeric'
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

// input[type=date] mengirim yyyy-mm-dd; Accurate meminta dd/MM/yyyy.
const toAccurateDate = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  return match ? `${match[3]}/${match[2]}/${match[1]}` : '';
};

function pageMarkup() {
  return `
    <div class="settle-page detail">
      <div class="detail__head">
        <div class="detail__topline">
          <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
          <h1 class="detail__title" tabindex="-1">Pelunasan Faktur</h1>
        </div>
      </div>
      <div class="detail__body settle-body">
      <section class="settle-panel">
        <div class="settle-head">
          <div>
            <h2>Daftar Faktur Belum Lunas</h2>
            <p class="settle-desc">Daftar faktur belum lunas diambil langsung dari Accurate. Tiap faktur yang dipilih akan menjadi satu Penerimaan Penjualan dengan akun kas yang sama.</p>
          </div>
        </div>

        <div class="settle-grid">
          <label class="settle-field">
            <span>Cabang</span>
            <select id="settleBranch" class="settle-input"></select>
          </label>
          <label class="settle-field">
            <span>Akun Kas / Bank (dari COA Jurnal BSI)</span>
            <select id="settleBank" class="settle-input"><option value="">Memuat akun...</option></select>
          </label>
          <label class="settle-field">
            <span>Tanggal Pelunasan</span>
            <input id="settleDate" type="date" class="settle-input">
          </label>
        </div>

        <div class="settle-actions">
          <button type="button" id="settleLoadBtn" class="settle-btn settle-btn--primary">Muat Faktur Belum Lunas</button>
          <span id="settleCount" class="settle-hint">Belum ada faktur</span>
        </div>

        <div id="settleSourcePanel" class="settle-source" hidden>
          <div class="settle-table-wrap">
            <table class="settle-table">
              <thead><tr>
                <th style="width:38px;"><input type="checkbox" id="settleSelectAll" checked aria-label="Pilih atau kosongkan semua faktur"></th>
                <th>No Faktur</th>
                <th>Pelanggan</th>
                <th>Tanggal</th>
                <th class="settle-num">Total</th>
                <th class="settle-num">Piutang</th>
                <th class="settle-num">Umur</th>
              </tr></thead>
              <tbody id="settleSourceRows"></tbody>
            </table>
          </div>
          <div class="settle-actions">
            <button type="button" id="settlePreviewBtn" class="settle-btn settle-btn--primary" disabled>Periksa Faktur Terpilih</button>
          </div>
        </div>

        <div id="settleMessage" class="settle-message" hidden></div>
      </section>

      <section class="settle-panel" id="settleResultPanel" hidden>
        <h2>Hasil Pemeriksaan</h2>
        <p class="settle-desc">Periksa nomor pelanggan dan sisa piutang sebelum mengeksekusi.</p>
        <div class="settle-table-wrap">
          <table class="settle-table">
            <thead><tr>
              <th>No Faktur</th>
              <th>Pelanggan</th>
              <th>No Pelanggan</th>
              <th class="settle-num">Sisa Piutang</th>
            </tr></thead>
            <tbody id="settleRows"></tbody>
          </table>
        </div>
        <div class="settle-summary" id="settleSummary"></div>
        <div id="settleErrors" class="settle-errors" hidden></div>
        <label class="settle-confirm">
          <input type="checkbox" id="settleConfirmCheck">
          <span>Saya sudah memeriksa daftar di atas dan ingin menulis Penerimaan Penjualan ke Accurate.</span>
        </label>
        <div class="settle-actions">
          <button type="button" id="settleExecuteBtn" class="settle-btn settle-btn--danger" disabled>Lunasi Faktur Terpilih</button>
        </div>
        <div id="settleResult" class="settle-message" hidden></div>
      </section>
      </div>

      <div id="settleLoading" class="settle-loading" hidden>
        <div class="settle-loading__card" role="status" aria-live="polite">
          <span class="settle-loading__spinner" aria-hidden="true"></span>
          <strong id="settleLoadingTitle" class="settle-loading__title">Memproses...</strong>
          <span id="settleLoadingDetail" class="settle-loading__detail"></span>
          <span id="settleLoadingTime" class="settle-loading__time">0 detik</span>
        </div>
      </div>
    </div>`;
}

function setMessage(node, text, kind = '') {
  if (!node) return;
  node.textContent = text;
  node.className = `settle-message${kind ? ` settle-message--${kind}` : ''}`;
  node.hidden = !text;
}

function showError(text) {
  setMessage(els.message, text, 'error');
}

function showLoading(title, detail) {
  if (!els.loading) return;
  els.loadingTitle.textContent = title;
  els.loadingDetail.textContent = detail || '';
  els.loadingTime.textContent = '0 detik';
  els.loading.hidden = false;

  const startedAt = Date.now();
  window.clearInterval(loadingTimer);
  loadingTimer = window.setInterval(() => {
    const seconds = Math.floor((Date.now() - startedAt) / 1000);
    els.loadingTime.textContent = `${seconds} detik${seconds >= 20 ? ' — proses lama, jangan tutup halaman' : ''}`;
  }, 1000);
}

function hideLoading() {
  window.clearInterval(loadingTimer);
  loadingTimer = 0;
  if (els.loading) els.loading.hidden = true;
}

function branchValue() {
  return els.branch.value;
}

// Akun kas/bank diambil dari COA yang dipakai Jurnal BSI, bukan input bebas.
// Urutan peran mengikuti ROLE_ORDER di js/journal.js.
const COA_ROLE_ORDER = ['BSI_OPS', 'KAS', 'EDC', 'QRIS', 'OV', 'AR', 'BELANJA'];

async function loadCoa(branch) {
  els.bank.innerHTML = '<option value="">Memuat akun...</option>';
  if (!branch) return;

  try {
    const data = await fetchCoa(branch);
    const roleByCode = new Map();
    for (const [role, info] of Object.entries(data.roles ?? {})) {
      if (info?.code) roleByCode.set(String(info.code), role);
    }

    const accounts = (data.accounts ?? [])
      .filter((account) => !account.isParent && account.code && account.name)
      .map((account) => ({ ...account, role: roleByCode.get(String(account.code)) ?? '' }))
      .sort((a, b) => {
        const ai = a.role ? COA_ROLE_ORDER.indexOf(a.role) : COA_ROLE_ORDER.length;
        const bi = b.role ? COA_ROLE_ORDER.indexOf(b.role) : COA_ROLE_ORDER.length;
        if (ai !== bi) return ai - bi;
        return String(a.name).localeCompare(String(b.name), 'id');
      });

    const options = accounts.map((account) => {
      const label = account.role ? `[${account.role}] ${account.code} — ${account.name}` : `${account.code} — ${account.name}`;
      return `<option value="${escapeHtml(account.code)}">${escapeHtml(label)}</option>`;
    });

    els.bank.innerHTML = `<option value="">Pilih akun kas/bank</option>${options.join('')}`;
    const preferred = accounts.find((account) => ['BSI_OPS', 'KAS'].includes(account.role)) ?? accounts[0];
    if (preferred) els.bank.value = preferred.code;
  } catch (error) {
    els.bank.innerHTML = '<option value="">Gagal memuat COA</option>';
    showError(error instanceof ApiError ? `${error.message} — ${error.detail ?? ''}` : 'Gagal memuat COA cabang ini.');
  }
}

function commonPayload() {
  return {
    branch: branchValue(),
    bankNo: String(els.bank.value || '').trim(),
    transDate: toAccurateDate(els.date.value)
  };
}

function validate(payload, numbers) {
  if (!payload.branch) return 'Pilih cabang terlebih dahulu.';
  if (!payload.bankNo) return 'Nomor akun kas/bank wajib diisi.';
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(payload.transDate)) return 'Tanggal bayar harus berformat dd/MM/yyyy.';
  if (!numbers.length) return 'Pilih minimal satu faktur.';
  return '';
}

function renderSource(rows) {
  sourceRows = rows;
  els.sourceTbody.innerHTML = '';

  if (!rows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 7;
    td.className = 'settle-empty';
    td.textContent = 'Tidak ada faktur belum lunas di cabang ini.';
    tr.appendChild(td);
    els.sourceTbody.appendChild(tr);
  }

  rows.forEach((row, index) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="checkbox" class="settle-source-check" data-index="${index}" checked></td>
      <td>${escapeHtml(row.number)}</td>
      <td>${escapeHtml(row.customer)}</td>
      <td>${escapeHtml(row.date)}</td>
      <td class="settle-num">${rupiah(row.total)}</td>
      <td class="settle-num">${rupiah(row.owing)}</td>
      <td class="settle-num">${escapeHtml(row.age)}</td>`;
    els.sourceTbody.appendChild(tr);
  });

  els.sourcePanel.hidden = false;
  updateSelectionCount();
}

function selectedSourceRows() {
  return [...els.sourceTbody.querySelectorAll('.settle-source-check:checked')]
    .map((input) => sourceRows[Number(input.dataset.index)])
    .filter(Boolean);
}

function selectedSourceNumbers() {
  return selectedSourceRows().map((row) => row.number);
}

// Ringkasan selalu dihitung dari data yang sedang dipilih dan input teratas,
// jadi tidak perlu menunggu tombol Periksa untuk melihat nominal.
function renderSummaryLine() {
  if (!els.summary) return;
  const rows = previewRows.length ? previewRows : selectedSourceRows();
  const total = rows.reduce((sum, row) => sum + Number(row.total || 0), 0);
  const owing = rows.reduce((sum, row) => sum + Number(row.owing || 0), 0);
  const date = toAccurateDate(els.date.value) || '-';
  const bank = String(els.bank.value || '').trim() || '-';
  els.summary.innerHTML = `
    <strong>${rows.length}</strong> faktur &nbsp;·&nbsp;
    Total <strong>${rupiah(total)}</strong> &nbsp;·&nbsp;
    Piutang <strong>${rupiah(owing)}</strong> &nbsp;·&nbsp;
    Akun kas <strong>${escapeHtml(bank)}</strong> &nbsp;·&nbsp;
    Tanggal <strong>${escapeHtml(date)}</strong>`;
}

function syncSelectAll() {
  if (!els.selectAll) return;
  const checks = [...els.sourceTbody.querySelectorAll('.settle-source-check')];
  const checked = checks.filter((input) => input.checked).length;
  els.selectAll.checked = checks.length > 0 && checked === checks.length;
  els.selectAll.indeterminate = checked > 0 && checked < checks.length;
}

function updateSelectionCount() {
  const checks = [...els.sourceTbody.querySelectorAll('.settle-source-check')];
  const selectedRows = checks.filter((input) => input.checked).map((input) => sourceRows[Number(input.dataset.index)]).filter(Boolean);
  const owing = selectedRows.reduce((sum, row) => sum + Number(row.owing || 0), 0);
  els.count.textContent = `${selectedRows.length} dari ${sourceRows.length} faktur dipilih · Piutang ${rupiah(owing)}`;
  els.previewBtn.disabled = !selectedRows.length || busy;
  syncSelectAll();
  renderSummaryLine();
}

function renderPreview(data) {
  previewRows = Array.isArray(data.rows) ? data.rows : [];
  els.tbody.innerHTML = '';

  if (!previewRows.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 4;
    td.className = 'settle-empty';
    td.textContent = 'Tidak ada faktur yang bisa dilunasi.';
    tr.appendChild(td);
    els.tbody.appendChild(tr);
  }

  previewRows.forEach((row) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${escapeHtml(row.number)}</td>
      <td>${escapeHtml(row.customer)}</td>
      <td>${escapeHtml(row.customerNo)}</td>
      <td class="settle-num">${rupiah(row.owing)}</td>`;
    els.tbody.appendChild(tr);
  });

  renderSummaryLine();

  const errors = Array.isArray(data.errors) ? data.errors : [];
  if (errors.length) {
    els.errors.innerHTML = errors.map((item) => `
      <div><strong>${escapeHtml(item.number)}</strong> — ${escapeHtml(item.reason)}</div>`).join('');
    els.errors.hidden = false;
  } else {
    els.errors.innerHTML = '';
    els.errors.hidden = true;
  }

  els.resultPanel.hidden = false;
  els.confirmCheck.checked = false;
  els.executeBtn.disabled = true;
  els.result.hidden = true;
  els.resultPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderResult(data) {
  const summary = data.summary ?? {};
  const lines = [
    `Diminta: ${summary.requested ?? 0}`,
    `Berhasil dibuat: ${summary.created ?? 0}`,
    `Dilewati: ${summary.skipped ?? 0}`,
    `Batch gagal: ${summary.failedBatches ?? 0}`
  ];
  if (summary.failedBatches) {
    lines.push('PERINGATAN: cek dulu di Accurate sebelum mengulang — sebagian faktur mungkin sudah lunas.');
  }
  const failures = [...(data.postErrors ?? []), ...(data.skipped ?? [])]
    .map((item) => {
      const numbers = Array.isArray(item.numbers) ? item.numbers.join(', ') : item.number;
      return `${numbers} — ${item.reason}`;
    });
  setMessage(els.result, `${lines.join(' · ')}${failures.length ? `\n${failures.join('\n')}` : ''}`,
    summary.failedBatches ? 'error' : 'success');
  els.result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

export function renderSettleInvoicesPage(container) {
  disposeSettleInvoicesPage();
  root = container;
  root.innerHTML = pageMarkup();

  els = {};
  for (const node of root.querySelectorAll('[id]')) els[`settle_${node.id.replace(/^settle/, '')}`] = node;
  els.branch = els['settle_Branch'];
  els.bank = els['settle_Bank'];
  els.date = els['settle_Date'];
  els.loadBtn = els['settle_LoadBtn'];
  els.count = els['settle_Count'];
  els.sourcePanel = els['settle_SourcePanel'];
  els.sourceTbody = els['settle_SourceRows'];
  els.selectAll = els['settle_SelectAll'];
  els.previewBtn = els['settle_PreviewBtn'];
  els.message = els['settle_Message'];
  els.resultPanel = els['settle_ResultPanel'];
  els.tbody = els['settle_Rows'];
  els.summary = els['settle_Summary'];
  els.errors = els['settle_Errors'];
  els.confirmCheck = els['settle_ConfirmCheck'];
  els.executeBtn = els['settle_ExecuteBtn'];
  els.result = els['settle_Result'];
  els.loading = els['settle_Loading'];
  els.loadingTitle = els['settle_LoadingTitle'];
  els.loadingDetail = els['settle_LoadingDetail'];
  els.loadingTime = els['settle_LoadingTime'];

  controller = new AbortController();
  const on = (node, type, handler) => node?.addEventListener(type, handler, { signal: controller.signal });

  els.date.value = todayJakartaISO();

  const resetResult = () => {
    previewRows = [];
    els.resultPanel.hidden = true;
    els.result.hidden = true;
    els.confirmCheck.checked = false;
    els.executeBtn.disabled = true;
  };

  on(els.branch, 'change', () => {
    sourceRows = [];
    els.sourceTbody.innerHTML = '';
    els.sourcePanel.hidden = true;
    updateSelectionCount();
    resetResult();
    setMessage(els.message, '');
    void loadCoa(branchValue());
  });
  on(els.date, 'input', renderSummaryLine);
  on(els.date, 'change', renderSummaryLine);
  on(els.bank, 'change', renderSummaryLine);
  on(els.sourceTbody, 'change', () => { resetResult(); updateSelectionCount(); });
  on(els.selectAll, 'change', () => {
    els.sourceTbody.querySelectorAll('.settle-source-check').forEach((input) => {
      input.checked = els.selectAll.checked;
    });
    resetResult();
    updateSelectionCount();
  });

  on(els.loadBtn, 'click', async () => {
    const branch = branchValue();
    if (!branch) { showError('Pilih cabang terlebih dahulu.'); return; }
    if (busy) return;

    busy = true;
    els.loadBtn.disabled = true;
    showLoading('Menarik faktur belum lunas...', 'Menghubungi Accurate.id');
    try {
      const data = await fetchReport('faktur-belum-lunas', branch, {}, null, { fresh: true });
      const rows = (data.rows ?? []).map((row) => ({
        customer: String(row[0] ?? ''),
        number: String(row[1] ?? ''),
        date: String(row[2] ?? ''),
        total: parseIdNumber(row[3]),
        owing: parseIdNumber(row[4]),
        payment: parseIdNumber(row[5]),
        age: String(row[6] ?? '')
      })).filter((row) => row.number && row.owing > 0);
      setMessage(els.message, '');
      renderSource(rows);
      resetResult();
    } catch (error) {
      showError(error instanceof ApiError ? `${error.message} — ${error.detail ?? ''}` : String(error?.message ?? error));
    } finally {
      hideLoading();
      busy = false;
      els.loadBtn.disabled = false;
      updateSelectionCount();
    }
  });

  on(els.previewBtn, 'click', async () => {
    if (busy) return;
    const numbers = selectedSourceNumbers();
    const problem = validate(commonPayload(), numbers);
    if (problem) { showError(problem); return; }

    busy = true;
    els.previewBtn.disabled = true;
    showLoading('Memeriksa faktur...', `${numbers.length} faktur sedang diverifikasi ke Accurate.id`);
    try {
      const data = await settleInvoices({ ...commonPayload(), numbers }, 'preview');
      setMessage(els.message, '');
      renderPreview(data);
    } catch (error) {
      showError(error instanceof ApiError ? `${error.message} — ${error.detail ?? ''}` : String(error?.message ?? error));
    } finally {
      hideLoading();
      busy = false;
      updateSelectionCount();
    }
  });

  on(els.confirmCheck, 'change', () => {
    els.executeBtn.disabled = !els.confirmCheck.checked;
  });

  on(els.executeBtn, 'click', async () => {
    if (busy || !els.confirmCheck.checked) return;
    const numbers = previewRows.map((row) => row.number);
    const problem = validate(commonPayload(), numbers);
    if (problem) { showError(problem); return; }

    const ok = window.confirm(`Lunasi ${numbers.length} faktur di Accurate? Tindakan ini menulis Penerimaan Penjualan dan tidak bisa dibatalkan dari sini.`);
    if (!ok) return;

    busy = true;
    els.executeBtn.disabled = true;
    showLoading('Menulis Penerimaan Penjualan...', `${numbers.length} faktur — jangan tutup halaman sampai selesai`);
    try {
      const data = await settleInvoices({ ...commonPayload(), numbers, confirm: true }, 'confirm');
      renderResult(data);
      if (!(data.postErrors ?? []).length) {
        els.confirmCheck.checked = false;
        els.executeBtn.disabled = true;
      }
    } catch (error) {
      setMessage(els.result, error instanceof ApiError ? `${error.message} — ${error.detail ?? ''}` : String(error?.message ?? error), 'error');
    } finally {
      hideLoading();
      busy = false;
      els.executeBtn.disabled = !els.confirmCheck.checked;
    }
  });

  void (async () => {
    try {
      const branches = await fetchBranches();
      const available = branches.filter((branch) => branch.configured !== false);
      els.branch.innerHTML = available.map((branch) =>
        `<option value="${escapeHtml(branch.id)}">${escapeHtml(branch.name)}</option>`).join('');
      if (!available.length) showError('Tidak ada cabang yang sudah dikonfigurasi.');
      else await loadCoa(els.branch.value);
    } catch (error) {
      showError(error instanceof ApiError ? error.message : 'Gagal memuat daftar cabang.');
    }
  })();
}

export function disposeSettleInvoicesPage() {
  controller?.abort();
  controller = null;
  root = null;
  els = {};
  sourceRows = [];
  previewRows = [];
  busy = false;
  window.clearInterval(loadingTimer);
  loadingTimer = 0;
}
