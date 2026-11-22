// Netzme — port 1:1 dari Tools/Netzme Pandora Stack.
// Parser XLSX kini memakai lib/xlsx-read.js lokal (tanpa SheetJS/CDN).
// Satu perbaikan sengaja dilakukan: baris Total memakai T.mdr, bukan variabel
// `t` global (di aslinya menghasilkan "Rp NaN").

import { readXlsxRows } from '../lib/xlsx-read.js';
import { escapeHtml } from './tool-shared.js';

const fmt = (n) => 'Rp ' + Math.round(n).toLocaleString('id-ID');
const num = (v) => {
  if (typeof v === 'number') return v;
  if (v == null) return 0;
  const s = String(v).replace(/[^0-9\-]/g, '');
  return s && s !== '-' ? parseInt(s, 10) : 0;
};
const HARI = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const BLN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const SV = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const CP_SVG = SV('<rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>');
const OK_SVG = SV('<polyline points="20 6 9 17 4 12"></polyline>');
const cp = (n) => `<button type="button" class="cp-btn" data-v="${n}" title="Salin nominal" aria-label="Salin nominal ${n}">${CP_SVG}</button>`;

let els = {};
let controller = null;
let D = null;
let open = new Set();
let st = { from: '', to: '', status: '', q: '', hide: false };
let rowsForCopy = [];

export function renderNetzmePage(container) {
  disposeNetzmePage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;

  controller = new AbortController();
  const on = (element, type, handler) => element?.addEventListener(type, handler, { signal: controller.signal });

  on(els.resetBtn, 'click', resetAll);
  on(els.body, 'click', toggle);
  on(els.body, 'keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggle(event);
    }
  });
  on(els.copyExcelBtn, 'click', () => copyExcel());
  on(els.fileInput, 'change', (event) => {
    if (event.target.files?.length) load(event.target.files[0]);
  });

  for (const [id, key] of [['from', 'from'], ['to', 'to'], ['status', 'status']]) {
    on(els[id], 'change', (event) => {
      st[key] = event.target.value;
      render();
    });
  }
  on(els.q, 'input', (event) => {
    st.q = event.target.value.trim().toLowerCase();
    render();
  });
  on(els.hide, 'change', (event) => {
    st.hide = event.target.checked;
    render();
  });

  on(document, 'dragover', (event) => event.preventDefault());
  on(document, 'drop', (event) => {
    event.preventDefault();
    if (event.dataTransfer?.files.length) load(event.dataTransfer.files[0]);
  });
}

export function disposeNetzmePage() {
  controller?.abort();
  controller = null;
  els = {};
  D = null;
  open = new Set();
  st = { from: '', to: '', status: '', q: '', hide: false };
  rowsForCopy = [];
}

async function parse(buffer) {
  const rows = await readXlsxRows(buffer);
  const hi = rows.findIndex((r) => String(r[0] || '').trim().startsWith('Tanggal'));
  if (hi < 0) throw new Error('Baris judul kolom “Tanggal & Waktu” tidak ditemukan. Pastikan file ini Laporan Transaksi Outlet Agen.');

  const meta = { sum: {} };
  rows.slice(0, hi).forEach((r, i) => {
    const k = String(r[0] || '').trim();
    const v = r.slice(1).find((x) => x != null && x !== ':');
    if (i === 1 && k) meta.period = k;
    if (k === 'Nama Outlet/Agent') meta.outlet = v;
    if (k === 'Total Transaksi') meta.sum.n = num(v);
    if (k === 'Total Nominal Transaksi') meta.sum.nom = num(v);
    if (k === 'Total MDR Fee Acquirer') meta.sum.mdr = num(v);
  });

  const header = rows[hi].map((h) => String(h || '').trim());
  const ix = (name) => header.indexOf(name);
  const c = {
    id: ix('ID Transaksi'),
    nm: ix('Nama Pembeli'),
    mdr: ix('MDR Fee Acquirer'),
    nom: ix('Nominal Transaksi'),
    stt: ix('Status')
  };
  if (c.nom < 0 || c.mdr < 0) throw new Error('Kolom “Nominal Transaksi” atau “MDR Fee Acquirer” tidak ada di file ini.');

  const tx = [];
  rows.slice(hi + 1).forEach((r) => {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})\s*-\s*(\d{2}:\d{2}:\d{2})/.exec(String(r[0] || ''));
    if (!m) return;
    tx.push({
      k: `${m[3]}-${m[2]}-${m[1]}`,
      time: m[4],
      id: String(r[c.id] ?? ''),
      name: String(r[c.nm] ?? '').trim(),
      mdr: num(r[c.mdr]),
      nom: num(r[c.nom]),
      status: String(r[c.stt] ?? '-')
    });
  });

  if (!tx.length) throw new Error('Tidak ada baris transaksi yang terbaca di file ini.');
  tx.sort((a, b) => a.k < b.k ? -1 : a.k > b.k ? 1 : a.time < b.time ? -1 : 1);
  meta.tx = tx;
  return meta;
}

function* span(a, b) {
  const d = new Date(`${a}T00:00:00Z`);
  const e = new Date(`${b}T00:00:00Z`);
  for (; d <= e; d.setUTCDate(d.getUTCDate() + 1)) yield d.toISOString().slice(0, 10);
}

const label = (k) => {
  const d = new Date(`${k}T00:00:00Z`);
  return `${HARI[d.getUTCDay()]}, ${d.getUTCDate()} ${BLN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

function init(fileName) {
  const ks = D.tx.map((t) => t.k);
  const statuses = [...new Set(D.tx.map((t) => t.status))];
  st = { from: ks[0], to: ks[ks.length - 1], status: '', q: '', hide: false };
  open.clear();

  els.from.value = st.from;
  els.to.value = st.to;
  els.q.value = '';
  els.hide.checked = false;
  els.status.innerHTML = '<option value="">Semua</option>' + statuses.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

  const metaDetail = [D.outlet, D.period].filter(Boolean).join(' · ');
  els.fileStatus.innerHTML = `<strong>${escapeHtml(fileName)}</strong> (${metaDetail ? metaDetail + ' · ' : ''}${D.tx.length} trx)`;

  els.reviewPanel.hidden = false;
  els.errorPanel.hidden = true;
  els.resetBtn.disabled = false;
  els.copyExcelBtn.disabled = false;
  render();
}

function resetAll() {
  D = null;
  open.clear();
  st = { from: '', to: '', status: '', q: '', hide: false };
  els.fileInput.value = '';
  els.resetBtn.disabled = true;
  els.copyExcelBtn.disabled = true;
  els.fileStatus.textContent = 'Belum ada file';
  els.reviewPanel.hidden = true;
  els.errorPanel.hidden = true;
  els.errorPanel.textContent = '';
  els.body.innerHTML = '';
  els.foot.innerHTML = '';
  els.chipCount.textContent = '0 Trx';
  els.chipNom.textContent = 'Nominal: Rp 0';
  els.chipMdr.textContent = 'MDR: Rp 0';
  els.chipNet.textContent = 'Bersih: Rp 0';
  els.reconBadge.className = 'recon-badge';
  els.reconBadge.textContent = '';
  rowsForCopy = [];
}

function days() {
  const ks = D.tx.map((t) => t.k);
  const a = st.from || ks[0];
  const b = st.to || ks[ks.length - 1];
  const f = D.tx.filter((t) => t.k >= a && t.k <= b && (!st.status || t.status === st.status) && (!st.q || (t.name + ' ' + t.id).toLowerCase().includes(st.q)));

  const m = {};
  for (const k of span(a, b)) m[k] = { k, n: 0, nom: 0, mdr: 0, l: [] };
  f.forEach((t) => {
    const d = m[t.k];
    if (d) {
      d.n += 1;
      d.nom += t.nom;
      d.mdr += t.mdr;
      d.l.push(t);
    }
  });

  let r = Object.values(m);
  if (st.hide) r = r.filter((d) => d.n);
  return { f, r, filtered: !(a === ks[0] && b === ks[ks.length - 1] && !st.status && !st.q) };
}

function render() {
  if (!D) return;
  const { r, filtered } = days();
  const T = r.reduce((s, d) => ({ n: s.n + d.n, nom: s.nom + d.nom, mdr: s.mdr + d.mdr }), { n: 0, nom: 0, mdr: 0 });

  els.chipCount.textContent = `${T.n.toLocaleString('id-ID')} Trx`;
  els.chipNom.textContent = `Nominal: ${fmt(T.nom)}`;
  els.chipMdr.textContent = `MDR: ${fmt(T.mdr)}`;
  els.chipNet.textContent = `Bersih: ${fmt(T.nom - T.mdr)}`;

  const rc = els.reconBadge;
  const S = D.sum;
  rc.className = 'recon-badge show';
  if (filtered) {
    rc.classList.add('info');
    rc.textContent = 'Filter aktif';
  } else if (S.n == null) {
    rc.classList.remove('show');
    rc.textContent = '';
  } else if (S.n === T.n && S.nom === T.nom && S.mdr === T.mdr) {
    rc.classList.add('ok');
    rc.textContent = '✓ Cocok dengan ringkasan laporan';
  } else {
    rc.classList.add('bad');
    rc.textContent = `⚠ Selisih laporan: ${S.n} trx (${fmt(S.nom)}) vs hitung ${T.n} trx (${fmt(T.nom)})`;
  }

  if (!r.length) {
    els.body.innerHTML = '<tr><td colspan="5" class="table-empty">Tidak ada data untuk filter ini.</td></tr>';
    els.foot.innerHTML = '';
    return;
  }

  els.body.innerHTML = r.map((d) => {
    const o = open.has(d.k) && d.n;
    let html = `<tr class="day${d.n ? '' : ' zero'}${o ? ' open' : ''}" data-k="${d.k}" tabindex="0">
      <td>${label(d.k)}</td>
      <td class="r">${d.n}</td>
      <td class="r">${fmt(d.nom)}${d.n ? cp(d.nom) : ''}</td>
      <td class="r">${fmt(d.mdr)}${d.n ? cp(d.mdr) : ''}</td>
      <td class="r">${fmt(d.nom - d.mdr)}${d.n ? cp(d.nom - d.mdr) : ''}</td>
    </tr>`;
    if (o) {
      html += `<tr class="detail-row"><td colspan="5">
        <table class="in-table">
          <thead><tr><th>Jam</th><th>ID Transaksi</th><th>Nama Pembeli</th><th class="r">Nominal</th><th class="r">MDR</th><th class="r">Bersih</th></tr></thead>
          <tbody>${d.l.map((t) => `<tr>
            <td>${t.time}</td>
            <td>${escapeHtml(t.id)}</td>
            <td>${escapeHtml(t.name)}</td>
            <td class="r">${fmt(t.nom)}${cp(t.nom)}</td>
            <td class="r">${fmt(t.mdr)}${cp(t.mdr)}</td>
            <td class="r">${fmt(t.nom - t.mdr)}${cp(t.nom - t.mdr)}</td>
          </tr>`).join('')}</tbody>
        </table>
      </td></tr>`;
    }
    return html;
  }).join('');

  els.foot.innerHTML = `<tr>
    <td>Total</td>
    <td class="r">${T.n}</td>
    <td class="r">${fmt(T.nom)}${T.n ? cp(T.nom) : ''}</td>
    <td class="r">${fmt(T.mdr)}${T.n ? cp(T.mdr) : ''}</td>
    <td class="r">${fmt(T.nom - T.mdr)}${T.n ? cp(T.nom - T.mdr) : ''}</td>
  </tr>`;
  rowsForCopy = r;
}

function toggle(event) {
  const button = event.target.closest('.cp-btn');
  if (button) {
    clip(button.dataset.v).then((ok) => {
      if (!ok) return;
      button.classList.add('done');
      button.innerHTML = OK_SVG;
      window.setTimeout(() => {
        button.classList.remove('done');
        button.innerHTML = CP_SVG;
      }, 1200);
    });
    return;
  }
  const row = event.target.closest('tr.day');
  if (!row || row.classList.contains('zero')) return;
  const k = row.dataset.k;
  open.has(k) ? open.delete(k) : open.add(k);
  render();
}

async function clip(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* abaikan */ }
    area.remove();
    return ok;
  }
}

async function copyExcel() {
  const text = ['Tanggal\tTransaksi\tNominal\tMDR\tBersih']
    .concat(rowsForCopy.map((d) => [d.k, d.n, d.nom, d.mdr, d.nom - d.mdr].join('\t')))
    .join('\n');
  await clip(text);
  els.copyExcelBtn.classList.add('success');
  window.setTimeout(() => els.copyExcelBtn?.classList.remove('success'), 1500);
}

function err(message) {
  els.errorPanel.textContent = message;
  els.errorPanel.hidden = false;
}

async function load(file) {
  if (!file) return;
  try {
    D = await parse(await file.arrayBuffer());
    init(file.name);
  } catch (error) {
    err(error.message || 'Gagal membaca file.');
  }
}

const SVG_UPLOAD = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>';
const SVG_COPY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
const SVG_TRASH = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';

function pageMarkup() {
  return `<div class="netzme">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Netzme</h1>
      </div>
    </div>
    <div class="detail__body">
      <div class="layout">
        <section class="panel start-panel">
          <div class="toolbar-row">
            <div class="netzme-toolbar icon-toolbar" role="toolbar" aria-label="Aksi Netzme">
              <label class="btn-icon upload-button" title="Unggah laporan transaksi" aria-label="Unggah laporan transaksi">
                ${SVG_UPLOAD}
                <input id="fileInput" type="file" accept=".xlsx,.xls" hidden>
              </label>
              <button id="copyExcelBtn" class="btn-icon" type="button" title="Salin ringkasan untuk Excel" aria-label="Salin ringkasan untuk Excel" disabled>${SVG_COPY}</button>
              <span class="toolbar-separator" aria-hidden="true"></span>
              <button id="resetBtn" class="btn-icon btn-delete" type="button" title="Kosongkan" aria-label="Kosongkan" disabled>${SVG_TRASH}</button>
            </div>
            <div id="filterControls" class="filter-picker">
              <label class="filter-label">Dari <input id="from" type="date"></label>
              <label class="filter-label">Sampai <input id="to" type="date"></label>
              <label class="filter-label">Status <select id="status"><option value="">Semua</option></select></label>
              <input id="q" class="compact-search" type="search" placeholder="Cari nama/ID" aria-label="Cari nama atau ID">
              <label class="filter-toggle"><input id="hide" type="checkbox"> Hide 0</label>
            </div>
            <span id="fileStatus" class="file-status-tag">Belum ada file</span>
          </div>
          <div id="errorPanel" class="error-panel" role="alert" hidden></div>
        </section>

        <section id="reviewPanel" class="panel review-panel" hidden>
          <div id="reviewLine" class="review-line">
            <span id="chipCount" class="status-chip status-chip--ready">0 Trx</span>
            <span id="chipNom" class="status-chip status-chip--muted">Nominal: Rp 0</span>
            <span id="chipMdr" class="status-chip status-chip--muted">MDR: Rp 0</span>
            <span id="chipNet" class="status-chip status-chip--balance">Bersih: Rp 0</span>
            <span id="reconBadge" class="recon-badge"></span>
          </div>
          <div class="table-panel">
            <table class="compact-table">
              <thead><tr><th>Tanggal</th><th class="r">Transaksi</th><th class="r">Nominal</th><th class="r">MDR</th><th class="r">Bersih</th></tr></thead>
              <tbody id="body"></tbody>
              <tfoot id="foot"></tfoot>
            </table>
          </div>
        </section>
      </div>
    </div>
  </div>`;
}
