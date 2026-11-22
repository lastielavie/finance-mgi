// Helper bersama untuk tool-tool yang dipindah dari Pandora Stack.
// Ini milik Finance MGI, bukan global/ Pandora: tidak ada path relatif ke
// project lain, tidak ada CDN, tidak ada analytics.

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const SVG_CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>';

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

export async function copyToClipboard(text) {
  if (!text) return false;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      fallbackCopy(text);
      return false;
    }
  }
  fallbackCopy(text);
  return false;
}

// Sama seperti flashSuccess() di global/js/clipboard.js Pandora.
export function flashSuccess(button, timeout = 1500) {
  if (!button || button._restore != null) return;
  button._restore = button.innerHTML;
  button.classList.add('success');
  button.innerHTML = SVG_CHECK;
  window.setTimeout(() => {
    button.innerHTML = button._restore;
    button._restore = null;
    button.classList.remove('success');
  }, timeout);
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  // Beri waktu cukup untuk berkas besar (PDF/ZIP slip gaji bisa beberapa MB).
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------- editor layar penuh ----------
// Port 1:1 dari global/js/fullscreen-edit.js. Menerima id elemen atau options
// { getValue, setValue, placeholder, title, getValueAll, setValueAll,
//   titleAll, scopeLabel }, persis seperti tool aslinya.

let overlay = null;
let bigArea = null;
let source = null;
let gutter = null;
let gutterInner = null;
let titleEl = null;
let toggleBtn = null;
let saveBtn = null;
let cfg = null;
let showAll = false;
let resizeHandler = null;
let keydownHandler = null;

function buildFullscreen() {
  overlay = document.createElement('div');
  overlay.className = 'fs-edit-overlay';
  overlay.innerHTML = `
    <div class="fs-edit-panel">
      <div class="fs-edit-head">
        <span class="fs-edit-title">Edit text</span>
        <div class="fs-edit-head-actions">
          <button type="button" class="fs-edit-toggle" style="display:none"></button>
          <button type="button" class="fs-edit-close" aria-label="Close editor">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>
      <div class="fs-edit-body">
        <div class="fs-edit-gutter" aria-hidden="true"><div class="fs-edit-gutter-inner"></div></div>
        <textarea class="fs-edit-area" spellcheck="false" wrap="off"></textarea>
      </div>
      <div class="fs-edit-foot"><button type="button" class="fs-edit-save">Save</button></div>
    </div>`;
  document.body.append(overlay);

  bigArea = overlay.querySelector('.fs-edit-area');
  gutter = overlay.querySelector('.fs-edit-gutter');
  gutterInner = overlay.querySelector('.fs-edit-gutter-inner');
  titleEl = overlay.querySelector('.fs-edit-title');
  toggleBtn = overlay.querySelector('.fs-edit-toggle');
  saveBtn = overlay.querySelector('.fs-edit-save');

  overlay.querySelector('.fs-edit-close').addEventListener('click', closeFullscreen);
  saveBtn.addEventListener('click', saveFullscreen);
  toggleBtn.addEventListener('click', toggleFullscreenMode);
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) closeFullscreen();
  });
  keydownHandler = (event) => {
    if (event.key === 'Escape' && overlay?.classList.contains('open')) closeFullscreen();
  };
  document.addEventListener('keydown', keydownHandler);
  bigArea.addEventListener('input', updateFullscreenGutter);
  bigArea.addEventListener('scroll', syncFullscreenScroll);
  resizeHandler = updateFullscreenGutter;
  window.addEventListener('resize', resizeHandler);
}

function syncFullscreenScroll() {
  if (gutterInner && bigArea) {
    gutterInner.style.transform = `translateY(${-bigArea.scrollTop}px)`;
  }
}

function updateFullscreenGutter() {
  if (!gutter || !bigArea) return;
  const computed = getComputedStyle(bigArea);
  let lineHeight = Number.parseFloat(computed.lineHeight);
  if (!Number.isFinite(lineHeight)) lineHeight = Number.parseFloat(computed.fontSize) * 1.6;
  const count = bigArea.value.split('\n').length;
  let html = '';
  for (let index = 1; index <= count; index += 1) {
    html += `<div class="fs-edit-gutter-num" style="height:${lineHeight}px;line-height:${lineHeight}px">${index}</div>`;
  }
  gutterInner.innerHTML = html;
  gutterInner.style.paddingTop = computed.paddingTop;
  gutterInner.style.paddingBottom = computed.paddingBottom;
  gutter.style.width = `${String(count).length * 9 + 20}px`;
  syncFullscreenScroll();
}

function hasToggle() {
  return Boolean(cfg?.getValueAll);
}

function refreshToggleButton() {
  if (!hasToggle()) {
    toggleBtn.style.display = 'none';
    return;
  }
  toggleBtn.style.display = 'inline-flex';
  toggleBtn.textContent = showAll
    ? (cfg.scopeLabel ? `Show ${cfg.scopeLabel}` : 'Show this tab')
    : 'Show all';
}

function refreshTitle() {
  if (!cfg) {
    titleEl.textContent = 'Edit text';
    return;
  }
  titleEl.textContent = hasToggle() && showAll
    ? (cfg.titleAll || 'Edit text — All')
    : (cfg.title || 'Edit text');
}

function loadFullscreenValue() {
  if (hasToggle() && showAll) bigArea.value = cfg.getValueAll();
  else if (cfg?.getValue) bigArea.value = cfg.getValue();
  else bigArea.value = '';
  refreshTitle();
  refreshToggleButton();
  updateFullscreenGutter();
  bigArea.scrollTop = 0;
  syncFullscreenScroll();
}

function toggleFullscreenMode() {
  showAll = !showAll;
  loadFullscreenValue();
  bigArea.focus();
}

export function openFullscreenEdit(arg) {
  if (!overlay) buildFullscreen();

  if (typeof arg === 'object' && arg !== null) {
    source = null;
    cfg = arg;
    showAll = false;
    bigArea.placeholder = arg.placeholder || '';
    loadFullscreenValue();
  } else {
    source = typeof arg === 'string' ? document.getElementById(arg) : arg;
    if (!source) return;
    cfg = null;
    showAll = false;
    bigArea.value = source.value;
    bigArea.placeholder = source.placeholder || '';
    refreshTitle();
    refreshToggleButton();
    updateFullscreenGutter();
  }

  overlay.classList.add('open');
  document.body.style.overflow = 'hidden';
  window.setTimeout(() => {
    bigArea.focus();
    bigArea.setSelectionRange(bigArea.value.length, bigArea.value.length);
    updateFullscreenGutter();
  }, 50);
}

function saveFullscreen() {
  if (cfg) {
    if (hasToggle() && showAll && cfg.setValueAll) cfg.setValueAll(bigArea.value);
    else if (cfg.setValue) cfg.setValue(bigArea.value);
  } else if (source) {
    source.value = bigArea.value;
    source.dispatchEvent(new Event('input', { bubbles: true }));
  }
  saveBtn.classList.add('saved');
  saveBtn.textContent = 'Saved ✓';
  window.setTimeout(() => {
    saveBtn.classList.remove('saved');
    saveBtn.textContent = 'Save';
    closeFullscreen();
  }, 650);
}

function closeFullscreen() {
  if (!overlay) return;
  overlay.classList.remove('open');
  document.body.style.overflow = '';
  if (source) source.focus();
}

export function disposeFullscreenEdit() {
  closeFullscreen();
  if (keydownHandler) document.removeEventListener('keydown', keydownHandler);
  if (resizeHandler) window.removeEventListener('resize', resizeHandler);
  keydownHandler = null;
  resizeHandler = null;
  overlay?.remove();
  overlay = null;
  bigArea = null;
  source = null;
  gutter = null;
  gutterInner = null;
  titleEl = null;
  toggleBtn = null;
  saveBtn = null;
  cfg = null;
  showAll = false;
}
