// Halaman kalkulator proporsi.
//
// Alat terpisah, diadaptasi dari Calculator di Pandora Stack: biaya bersama
// dibagi ke beberapa cabang. Halaman ini tidak memanggil API mana pun; semua
// hitungan terjadi di browser dan tempelan tidak dikirim ke server.

import { parseProportionInput, proportionShares } from '../lib/journal-core.js';
import { formatStatementAmount } from '../lib/statement.js';

const icons = {
  copy: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h8"></path></svg>',
  copyDone: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 12.5 4.5 4.5L20 5.5"></path></svg>'
};

const els = {
  input: document.getElementById('calcInput'),
  body: document.getElementById('calcBody'),
  resultPanel: document.getElementById('calcResultPanel'),
  rows: document.getElementById('calcRows'),
  foot: document.getElementById('calcFoot'),
  total: document.getElementById('calcTotal'),
  perBranch: document.getElementById('calcPerBranch'),
  perBranchLabel: document.getElementById('calcPerBranchLabel'),
  copyTotal: document.getElementById('calcCopyTotal'),
  copyPerBranch: document.getElementById('calcCopyPerBranch'),
  copyAll: document.getElementById('calcCopyAll'),
  clear: document.getElementById('calcClear'),
  closePage: document.getElementById('closePage'),
  today: document.getElementById('today')
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function formatRupiah(value) {
  return `Rp ${formatStatementAmount(Math.round(Number(value) || 0))}`;
}

async function writeClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Izin clipboard bisa ditolak; coba cara lama di bawah.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('Clipboard tidak tersedia');
}

// Umpan balik salin sama dengan tombol salin di halaman Jurnal: ikon jadi
// centang dan tombol terisi hijau sejenak.
function copyWithFeedback(button, text, defaultTitle = 'Salin') {
  if (!button || !text) return;
  const title = button.dataset.copyTitle || defaultTitle;
  const reset = () => {
    window.clearTimeout(button.copyResetTimer);
    button.copyResetTimer = window.setTimeout(() => {
      button.classList.remove('is-copied', 'is-copy-failed');
      button.innerHTML = icons.copy;
      button.title = title;
      button.setAttribute('aria-label', title);
    }, 1100);
  };
  writeClipboard(text).then(
    () => {
      button.classList.remove('is-copy-failed');
      button.classList.add('is-copied');
      button.innerHTML = icons.copyDone;
      button.title = 'Tersalin';
      button.setAttribute('aria-label', 'Tersalin');
      reset();
    },
    () => {
      button.classList.add('is-copy-failed');
      button.title = 'Gagal menyalin';
      button.setAttribute('aria-label', 'Gagal menyalin');
      reset();
    }
  );
}

function setAmount(valueEl, copyEl, text) {
  if (valueEl) valueEl.textContent = text;
  if (copyEl) copyEl.dataset.calcCopy = text;
}

function render() {
  const parsed = parseProportionInput(els.input.value);
  const hasItems = parsed.items.length > 0;
  els.body.classList.toggle('has-result', hasItems);

  if (!hasItems) {
    els.resultPanel.hidden = true;
    els.rows.innerHTML = '';
    els.foot.innerHTML = '';
    return;
  }

  const { perBranch, shares } = proportionShares(parsed.items, parsed.total, parsed.branches);
  els.perBranchLabel.textContent = `Biaya per cabang (${parsed.branches})`;
  setAmount(els.total, els.copyTotal, formatRupiah(parsed.total));
  setAmount(els.perBranch, els.copyPerBranch, formatRupiah(perBranch));

  els.rows.innerHTML = shares.map((share) => `
    <tr>
      <td>
        <div class="calc-name">
          <span>${escapeHtml(share.name)}</span>
          <button class="calc-copy" type="button" data-calc-copy="${escapeHtml(share.name)}" data-copy-title="Salin nama" title="Salin nama" aria-label="Salin nama transaksi">${icons.copy}</button>
        </div>
        <span class="calc-original">Asli: ${formatRupiah(share.amount)}</span>
      </td>
      <td class="is-right calc-prop">${share.proportion.toFixed(2)}%</td>
      <td class="is-right">
        <div class="calc-share">
          <strong>${formatRupiah(share.share)}</strong>
          <button class="calc-copy" type="button" data-calc-copy="${escapeHtml(formatRupiah(share.share))}" data-copy-title="Salin biaya" title="Salin biaya" aria-label="Salin biaya per cabang">${icons.copy}</button>
        </div>
      </td>
    </tr>
  `).join('');

  els.foot.innerHTML = `
    <tr>
      <td class="calc-foot-label">TOTAL</td>
      <td class="is-right calc-prop">100%</td>
      <td class="is-right"><strong>${formatRupiah(perBranch)}</strong></td>
    </tr>
  `;
  els.resultPanel.hidden = false;
}

function copyAllShares() {
  const parsed = parseProportionInput(els.input.value);
  if (!parsed.items.length) return;
  const { shares } = proportionShares(parsed.items, parsed.total, parsed.branches);
  copyWithFeedback(
    els.copyAll,
    shares.map((share) => formatRupiah(share.share)).join('\n'),
    'Salin semua biaya'
  );
}

function clearInput() {
  els.input.value = '';
  render();
  els.input.focus();
}

function closePage() {
  window.close();
  // Kalau tab dibuka manual (bukan lewat tombol jurnal), window.close() diam
  // saja; setelah itu kembali ke halaman jurnal.
  window.setTimeout(() => {
    window.location.href = 'index.html#/laporan/jurnal-bsi';
  }, 150);
}

els.copyAll.innerHTML = icons.copy;
els.copyTotal.innerHTML = icons.copy;
els.copyPerBranch.innerHTML = icons.copy;
els.today.textContent = new Intl.DateTimeFormat('id-ID', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric'
}).format(new Date());

els.input.addEventListener('input', render);
els.clear.addEventListener('click', clearInput);
els.copyAll.addEventListener('click', copyAllShares);
els.closePage.addEventListener('click', closePage);
document.addEventListener('click', (event) => {
  const copy = event.target.closest('[data-calc-copy]');
  if (copy) copyWithFeedback(copy, copy.dataset.calcCopy, copy.dataset.copyTitle || 'Salin');
});

render();
