// Date picker ringan untuk filter laporan: kalender popover + preset.
// Vanilla JS, tanpa library. Dipakai oleh js/app.js pada field [data-date-field].

const PAD = (value) => String(value).padStart(2, '0');
const isoOf = (date) => `${date.getFullYear()}-${PAD(date.getMonth() + 1)}-${PAD(date.getDate())}`;
const parseIso = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
  return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
};
const displayOf = (value) => {
  const date = parseIso(value);
  return date ? `${PAD(date.getDate())}/${PAD(date.getMonth() + 1)}/${date.getFullYear()}` : value || '';
};
const addDays = (date, count) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
const monthKey = (date) => `${date.getFullYear()}-${date.getMonth()}`;

export function dateFieldMarkup(name, label, value, options = {}) {
  const field = `<div class="date-field${options.compact ? ' date-field--inline' : ''}" data-date-field data-name="${name}">
    <button type="button" class="date-trigger ${options.compact ? 'date-trigger--compact' : 'field__input'}" aria-haspopup="dialog" aria-expanded="false">
      <span class="hi hi--calendar" style="width:16px;height:16px" aria-hidden="true"></span>
      <span class="date-value"></span>
    </button>
    <input type="hidden" name="${name}"${options.id ? ` id="${options.id}"` : ''} value="${value ?? ''}">
  </div>`;

  return options.compact
    ? `<label class="filter-label">${label} ${field}</label>`
    : `<div class="field field--date"><label class="field__label">${label}</label>${field}</div>`;
}

function popoverMarkup() {
  return `
    <div class="date-popover" hidden role="dialog" aria-label="Pilih tanggal">
      <div class="date-popover__head">
        <button type="button" class="date-nav" data-nav="-1" aria-label="Bulan sebelumnya">‹</button>
        <strong class="date-month"></strong>
        <button type="button" class="date-nav" data-nav="1" aria-label="Bulan berikutnya">›</button>
      </div>
      <div class="date-weekdays"><span>Sen</span><span>Sel</span><span>Rab</span><span>Kam</span><span>Jum</span><span>Sab</span><span>Min</span></div>
      <div class="date-grid" role="grid"></div>
      <div class="date-presets">
        <button type="button" data-preset="today">Hari ini</button>
        <button type="button" data-preset="yesterday">Kemarin</button>
        <button type="button" data-preset="month-start">Awal bulan</button>
        <button type="button" data-preset="month-end">Akhir bulan</button>
      </div>
    </div>`;
}

function mount(field) {
  if (field.dataset.dateReady === '1') return;
  field.dataset.dateReady = '1';

  const input = field.querySelector('input[type="hidden"]');
  const trigger = field.querySelector('.date-trigger');
  const label = field.querySelector('.date-value');
  if (!input || !trigger || !label) return;

  field.insertAdjacentHTML('beforeend', popoverMarkup());
  const popover = field.querySelector('.date-popover');
  const grid = popover.querySelector('.date-grid');
  const monthLabel = popover.querySelector('.date-month');
  let month = parseIso(input.value) ?? new Date();

  const close = () => {
    popover.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  };

  const choose = (date) => {
    input.value = isoOf(date);
    label.textContent = displayOf(input.value);
    month = new Date(date.getFullYear(), date.getMonth(), 1);
    render();
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  function render() {
    monthLabel.textContent = new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(month);
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const lead = (first.getDay() + 6) % 7;
    const start = addDays(first, -lead);
    const todayIso = isoOf(new Date());
    const chosenIso = input.value;

    const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const weeks = Math.max(5, Math.ceil((lead + daysInMonth) / 7));

    let html = '';
    for (let index = 0; index < weeks * 7; index += 1) {
      const date = addDays(start, index);
      const iso = isoOf(date);
      const classes = ['date-day'];
      if (date.getMonth() !== month.getMonth()) classes.push('is-muted');
      if (iso === todayIso) classes.push('is-today');
      if (iso === chosenIso) classes.push('is-selected');
      html += `<button type="button" role="gridcell" class="${classes.join(' ')}" data-iso="${iso}" aria-label="${new Intl.DateTimeFormat('id-ID', { dateStyle: 'full' }).format(date)}">${date.getDate()}</button>`;
    }
    grid.innerHTML = html;
  }

  trigger.addEventListener('click', () => {
    const open = popover.hidden;
    if (open) {
      month = parseIso(input.value) ?? new Date();
      render();
    }
    popover.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) {
      const rect = trigger.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom - 8;
      const above = rect.top - 8;
      const up = below < 340 && above > below;
      popover.classList.toggle('date-popover--up', up);
      popover.style.maxHeight = `${Math.max(180, up ? above : below)}px`;
      popover.style.overflowY = 'auto';
    }
  });

  popover.addEventListener('click', (event) => {
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      month = new Date(month.getFullYear(), month.getMonth() + Number(nav.dataset.nav), 1);
      render();
      return;
    }
    const preset = event.target.closest('[data-preset]');
    if (preset) {
      const today = new Date();
      const kind = preset.dataset.preset;
      if (kind === 'today') choose(today);
      else if (kind === 'yesterday') choose(addDays(today, -1));
      else if (kind === 'month-start') choose(new Date(today.getFullYear(), today.getMonth(), 1));
      else if (kind === 'month-end') choose(new Date(today.getFullYear(), today.getMonth() + 1, 0));
      return;
    }
    const day = event.target.closest('[data-iso]');
    if (day) choose(parseIso(day.dataset.iso));
  });

  document.addEventListener('pointerdown', (event) => {
    if (!popover.hidden && !field.contains(event.target)) close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !popover.hidden) {
      close();
      trigger.focus();
    }
  });

  label.textContent = displayOf(input.value);
  render();
}

export function initDatePickers(root = document) {
  root.querySelectorAll('[data-date-field]').forEach(mount);
}

export function syncDatePickers(root = document) {
  root.querySelectorAll('[data-date-field][data-date-ready="1"]').forEach((field) => {
    const input = field.querySelector('input[type="hidden"]');
    const label = field.querySelector('.date-value');
    if (input && label) label.textContent = displayOf(input.value);
  });
}
