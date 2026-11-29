// Slip Gaji Teknisi — port 1:1 dari Tools/slip-gaji di Pandora Stack.
// Berdiri sendiri: XLSX dibaca lib/xlsx-read.js (termasuk rumus sel), ZIP
// dibuat lib/xlsx.js, PDF memakai vendor/jspdf.umd.min.js, logo dari
// js/slip-logos.js. Tidak ada fetch ke folder lain dan tidak ada CDN.
// Dua perbaikan kecil dari source: subtitle modal memakai "•" (source menulis
// entitas &bull; lewat textContent, jadi tampil literal) dan creator PDF
// diganti "Finance MGI". Tombol quick-load hardcoded sengaja tidak di-port.

import { readXlsxSheetList, readXlsxCells } from '../lib/xlsx-read.js';
import { buildZip, columnLetter } from '../lib/xlsx.js';
import { escapeHtml, downloadBlob } from './tool-shared.js';
import { SLIP_LOGOS } from './slip-logos.js';

const ROW_NUMBER = Symbol('excelRowNumber');
const MAX_PDF_FILES = 2000;

// Logo asli berupa PNG besar (1400x990). jsPDF menyimpan PNG sebagai piksel
// mentah, jadi satu PDF bisa ~6 MB. Di-upscale ke JPEG dengan latar putih dan
// ukuran secukupnya untuk cetak 20-34 mm; hasilnya jauh lebih kecil.
const pdfLogoCache = new Map();

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = src;
  });
}

async function compactPdfLogo(src, maxWidth, maxHeight) {
  const key = `${src.length}|${maxWidth}x${maxHeight}`;
  if (pdfLogoCache.has(key)) return pdfLogoCache.get(key);
  try {
    const image = await loadImage(src);
    const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const result = { data: canvas.toDataURL('image/jpeg', 0.82), format: 'JPEG' };
    pdfLogoCache.set(key, result);
    return result;
  } catch {
    return { data: src, format: 'PNG' };
  }
}

let els = {};
let controller = null;
let state = initialState();
let currentPreviewTeknisi = null;
let busy = false;

function initialState() {
  return {
    technicians: [],
    categories: [],
    potonganCols: [],
    periode: '',
    catatan: '',
    fileName: '',
    sheetUsed: '',
    selectedTeknisiIndex: 0,
    zipFormat: 'folder',
    availableSheets: [],
    rawWorkbook: null
  };
}

export function renderSlipGajiPage(container) {
  disposeSlipGajiPage();
  container.innerHTML = pageMarkup();
  els = {};
  for (const node of container.querySelectorAll('[id]')) els[node.id] = node;

  controller = new AbortController();
  const on = (node, type, handler) => node?.addEventListener(type, handler, { signal: controller.signal });

  for (const type of ['dragenter', 'dragover']) {
    on(els.dropzone, type, (event) => {
      event.preventDefault();
      event.stopPropagation();
      els.dropzone.classList.add('dragover');
    });
  }
  for (const type of ['dragleave', 'drop']) {
    on(els.dropzone, type, (event) => {
      event.preventDefault();
      event.stopPropagation();
      els.dropzone.classList.remove('dragover');
    });
  }
  on(els.dropzone, 'drop', (event) => {
    const files = event.dataTransfer?.files;
    if (files?.length) void handleFileInput(files[0]);
  });
  on(els.dropzone, 'click', () => els.excelFileInput.click());
  on(els.excelFileInput, 'change', (event) => {
    if (event.target.files?.length) void handleFileInput(event.target.files[0]);
  });
  on(els.btnResetFile, 'click', resetAllData);

  on(els.periodeInput, 'input', (event) => { state.periode = event.target.value; });
  on(els.catatanInput, 'input', (event) => { state.catatan = event.target.value; });
  on(els.teknisiSelect, 'change', (event) => {
    state.selectedTeknisiIndex = parseInt(event.target.value, 10) || 0;
    updateActiveAdjuster();
  });
  on(els.btnCloseAdjuster, 'click', () => {
    els.adjusterPanel.style.display = 'none';
    els.summaryTable.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  container.querySelectorAll('.adjuster-tabs .tab-btn').forEach((button) => {
    on(button, 'click', (event) => {
      container.querySelectorAll('.adjuster-tabs .tab-btn').forEach((item) => item.classList.remove('active'));
      container.querySelectorAll('.tab-content').forEach((item) => item.classList.remove('active'));
      event.currentTarget.classList.add('active');
      const target = container.querySelectorAll(`[id="${event.currentTarget.dataset.tab}"]`)[0];
      if (target) target.classList.add('active');
    });
  });

  on(els.btnPreviewSelected, 'click', () => {
    if (state.technicians.length) openPreviewModal(state.technicians[state.selectedTeknisiIndex]);
  });
  on(els.btnDownloadSelected, 'click', () => {
    if (state.technicians.length) downloadSinglePdf(state.technicians[state.selectedTeknisiIndex]);
  });
  on(els.tableSearchInput, 'input', renderSummaryTable);
  on(els.btnDownloadZip, 'click', () => { void generateAndDownloadZip(); });
  on(els.sheetSelector, 'change', (event) => { void switchSheet(event.target.value); });

  on(els.btnCloseModal, 'click', closePreviewModal);
  on(els.previewModal, 'click', (event) => {
    if (event.target === els.previewModal) closePreviewModal();
  });
  on(els.btnDownloadFromModal, 'click', () => {
    if (currentPreviewTeknisi) downloadSinglePdf(currentPreviewTeknisi);
  });
  on(document, 'keydown', (event) => {
    if (event.key === 'Escape' && els.previewModal?.style.display === 'flex') closePreviewModal();
  });
}

export function disposeSlipGajiPage() {
  controller?.abort();
  controller = null;
  els = {};
  state = initialState();
  currentPreviewTeknisi = null;
  busy = false;
}

/* ------------------------------ helpers --------------------------------- */

function rupiah(value) {
  let v = value;
  if (v === null || v === undefined || isNaN(v)) v = 0.0;
  v = parseFloat(v);
  const absStr = Math.round(Math.abs(v)).toLocaleString('id-ID');
  return v < 0 ? `Rp (${absStr})` : `Rp ${absStr}`;
}

// Font standar jsPDF (Helvetica) memakai WinAnsi: en/em dash dan tanda kutip
// tipografi akan dicetak sebagai "?". Samakan ke ASCII sebelum ditulis ke PDF.
function pdfSafeText(value) {
  return String(value ?? '')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ');
}

function safeFileName(text, fallback = 'TANPA-NAMA') {
  const aman = String(text || '').replace(/[^A-Za-z0-9 _.-]/g, '-').replace(/^[ .-]|[ .-]$/g, '').trim();
  return aman.substring(0, 80) || fallback;
}

function columnIndex(letters) {
  return [...letters].reduce((sum, char) => sum * 26 + (char.charCodeAt(0) - 64), 0) - 1;
}

// Sheet palsu dengan tiga keperluan parser source: matrix nilai, akses sel
// mentah (untuk .f / rumus), dan baris objek seperti sheet_to_json.
function makeSheet(name, cellMatrix) {
  const cells = cellMatrix || [];
  const values = cells.map((row) => row.map((cell) => (cell && cell.v != null ? cell.v : '')));
  return {
    name,
    cells,
    values,
    cell(ref) {
      const match = /^([A-Z]+)(\d+)$/.exec(ref);
      if (!match) return null;
      return cells[Number(match[2]) - 1]?.[columnIndex(match[1])] || null;
    }
  };
}

function valueMatrix(sheet, defval = '') {
  return sheet.values.map((row) => row.map((value) => (value == null || value === '' ? defval : value)));
}

function sheetToObjects(sheet, headerRowIdx, defval) {
  const headerRow = sheet.values[headerRowIdx] || [];
  let emptyCount = 0;
  const headers = headerRow.map((value) => {
    const name = String(value ?? '').trim();
    if (name) return name;
    const label = emptyCount === 0 ? '__EMPTY' : `__EMPTY_${emptyCount}`;
    emptyCount += 1;
    return label;
  });

  const rows = [];
  for (let index = headerRowIdx + 1; index < sheet.values.length; index += 1) {
    const row = sheet.values[index] || [];
    if (!row.some((value) => value !== '' && value != null)) continue;
    const record = {};
    headers.forEach((header, colIdx) => {
      const value = row[colIdx];
      record[header] = value == null || value === '' ? defval : value;
    });
    Object.defineProperty(record, ROW_NUMBER, { value: index + 1 });
    rows.push(record);
  }
  return rows;
}

async function loadWorkbook(buffer) {
  const sheetList = await readXlsxSheetList(buffer);
  const workbook = { sheetNames: [], sheets: {} };
  for (const sheet of sheetList) {
    const cells = await readXlsxCells(buffer, sheet.path);
    workbook.sheetNames.push(sheet.name);
    workbook.sheets[sheet.name] = makeSheet(sheet.name, cells);
  }
  return workbook;
}

/* --------------------------- dynamic columns ----------------------------- */

function getDynamicCategories(columns) {
  const EXCLUDE_OMZET = new Set(['total', 'jasa (total)', 'jasa', '(total)', 'keseluruhan']);
  const EXCLUDE_BH = new Set(['(aturan)', 'aturan', 'total', 'nett', 'net', '(total)', 'keseluruhan']);

  function getBaseCategoryName(cat) {
    return cat.replace(/\s*\((lama|baru|old|new|proporsional|flat|tarif.*)\)/i, '').trim();
  }

  const omzetCols = [];
  const bhCols = [];

  columns.forEach((col) => {
    const cStrip = String(col).trim();
    const cLow = cStrip.toLowerCase();

    if (cLow.startsWith('omzet ')) {
      const cat = cStrip.substring(6).trim();
      if (!EXCLUDE_OMZET.has(cat.toLowerCase())) omzetCols.push({ original: cStrip, cat });
    } else if (cLow.startsWith('bagi hasil ')) {
      const cat = cStrip.substring(11).trim();
      if (!EXCLUDE_BH.has(cat.toLowerCase())) bhCols.push({ original: cStrip, cat });
    }
  });

  const categoryMap = new Map();
  const splitBases = new Set();
  omzetCols.forEach((o) => {
    if (/\((lama|baru|old|new)\)/i.test(o.cat)) splitBases.add(getBaseCategoryName(o.cat).toLowerCase());
  });

  omzetCols.forEach((o) => {
    const base = getBaseCategoryName(o.cat);
    const isSplit = splitBases.has(base.toLowerCase()) && /\((lama|baru|old|new)\)/i.test(o.cat);

    if (isSplit) {
      const isLama = /\((lama|old)\)/i.test(o.cat);
      const matchingBhCol = bhCols.find((b) => b.cat.toLowerCase() === o.cat.toLowerCase())?.original
        || bhCols.find((b) => getBaseCategoryName(b.cat).toLowerCase() === base.toLowerCase())?.original
        || null;
      categoryMap.set(o.cat, {
        name: o.cat,
        omzetCols: [o.original],
        bhCols: matchingBhCol ? [matchingBhCol] : [],
        isSplit: true,
        variant: isLama ? 'lama' : 'baru',
        baseCategory: base,
        defaultRate: isLama ? 0.32 : 0.35
      });
    } else {
      const matchingBhCol = bhCols.find((b) => b.cat.toLowerCase() === o.cat.toLowerCase())?.original;
      categoryMap.set(o.cat, {
        name: o.cat,
        omzetCols: [o.original],
        bhCols: matchingBhCol ? [matchingBhCol] : []
      });
    }
  });

  bhCols.forEach((b) => {
    const base = getBaseCategoryName(b.cat);
    if (splitBases.has(base.toLowerCase())) return;
    const matchingCategory = Array.from(categoryMap.values())
      .find((category) => category.name.toLowerCase() === b.cat.toLowerCase());
    if (matchingCategory) {
      if (!matchingCategory.bhCols.some((col) => col.toLowerCase() === b.original.toLowerCase())) {
        matchingCategory.bhCols.push(b.original);
      }
    } else {
      categoryMap.set(b.cat, { name: b.cat, omzetCols: [], bhCols: [b.original] });
    }
  });

  return Array.from(categoryMap.values());
}

function getDynamicPotonganCols(columns, categories) {
  const knownSummary = new Set([
    'nama teknisi', 'teknisi', 'nama', 'cabang', 'lokasi kerja', 'baris', 'no', 'nik', 'jabatan',
    'bank', 'rekening', 'atas nama', 'data rekening', 'status karyawan', 'informasi',
    'total laba kotor jasa service hp', 'penerimaan bagi hasil', 'pendapatan lain-lain',
    'total pendapatan', 'bagi hasil nett',
    'omzet jasa (total)', 'omzet total', 'omzet jasa',
    'bagi hasil (aturan)', 'bagi hasil total', 'bagi_hasil',
    'total bagi hasil (aturan)', 'total bagi hasil',
    'pembanding 30%', 'selisih', 'efektif %',
    'total potongan', 'total_potongan',
    'gaji teknisi', 'gaji_teknisi',
    'nett bagi hasil', 'nett_bagi_hasil', 'nett',
    'cadangan 7 tahun / bulan', 'cadangan 7 tahun', 'total cadangan 7 tahun'
  ]);

  const catColsLower = new Set();
  categories.forEach((cat) => {
    catColsLower.add(`omzet ${cat.name}`.toLowerCase());
    catColsLower.add(`bagi hasil ${cat.name}`.toLowerCase());
    (cat.omzetCols || []).forEach((col) => catColsLower.add(String(col).toLowerCase()));
    (cat.bhCols || []).forEach((col) => catColsLower.add(String(col).toLowerCase()));
  });

  const potCols = [];
  columns.forEach((col) => {
    const cStr = String(col).trim();
    const cLow = cStr.toLowerCase();
    if (!cStr || knownSummary.has(cLow) || catColsLower.has(cLow)) return;
    if (cLow.startsWith('unnamed:') || cLow.startsWith('pembanding ')) return;
    if (cLow.includes('tabungan')) return;
    potCols.push(cStr);
  });

  return potCols;
}

/* ----------------------------- parser ------------------------------------ */

function extractBankInfoFromFinalSheet(workbook) {
  const bankInfoMap = {};
  const finalSheetName = workbook.sheetNames.find((name) => name.toUpperCase().includes('FINAL'));
  if (!finalSheetName) return bankInfoMap;

  const sheet = workbook.sheets[finalSheetName];
  if (!sheet) return bankInfoMap;

  const rawJson = valueMatrix(sheet, '');
  let headerRowIdx = -1;

  for (let index = 0; index < Math.min(15, rawJson.length); index += 1) {
    const row = rawJson[index];
    const hasNama = row.some((v) => String(v).toUpperCase() === 'NAMA' || String(v).toUpperCase() === 'NAMA TEKNISI');
    const hasBank = row.some((v) => String(v).toUpperCase().includes('BANK') || String(v).toUpperCase().includes('REKENING'));
    if (hasNama && hasBank) {
      headerRowIdx = index;
      break;
    }
  }
  if (headerRowIdx === -1) return bankInfoMap;

  sheetToObjects(sheet, headerRowIdx, '').forEach((record) => {
    const rawName = String(record['NAMA'] || record['NAMA TEKNISI'] || record['TEKNISI'] || '').trim();
    if (!rawName) return;
    bankInfoMap[rawName.toUpperCase()] = {
      bank: String(record['BANK'] || '').trim(),
      rekening: String(record['DATA REKENING'] || record['REKENING'] || '').trim(),
      status: String(record['STATUS KARYAWAN'] || '').trim(),
      nik: String(record['NIK'] || '').trim()
    };
  });

  return bankInfoMap;
}

function parseRawSheet(sheet, sheetName, bankInfoMap = {}) {
  const rawJson = valueMatrix(sheet, '');
  if (!rawJson.length) throw new Error(`Sheet '${sheetName}' tidak memiliki data.`);

  let autoPeriode = '';
  let headerRowIdx = 0;

  for (let index = 0; index < Math.min(10, rawJson.length); index += 1) {
    const row = rawJson[index];
    const rowText = row.map((v) => String(v).trim()).join(' ');

    if (rowText.includes('Periode:') && !autoPeriode) {
      const parts = rowText.split('Periode:');
      if (parts.length > 1) autoPeriode = parts[1].split(/[\u00B7\u2022|•\t\n]|Tarif:/i)[0].trim();
    }
    if (row.some((v) => String(v).toUpperCase().includes('NAMA TEKNISI') || String(v).toUpperCase() === 'TEKNISI')) {
      headerRowIdx = index;
      break;
    }
  }

  const rows = sheetToObjects(sheet, headerRowIdx, 0);
  if (!rows.length) throw new Error('Tidak ditemukan data teknisi setelah baris header.');

  const columns = Object.keys(rows[0] || {}).map((col) => String(col).trim());
  const categories = getDynamicCategories(columns);
  const potCols = getDynamicPotonganCols(columns, categories);

  const colLetterMap = new Map();
  (rawJson[headerRowIdx] || []).forEach((cellValue, colIdx) => {
    const name = String(cellValue || '').trim();
    if (name) colLetterMap.set(name, columnLetter(colIdx));
  });

  // Rumus asli sel (cell.f) dipakai supaya akad Lama/Baru persis sesuai Excel.
  function parseSplitRates(bhColName, sheetRowNum) {
    const bhColLetter = colLetterMap.get(bhColName);
    if (!bhColLetter) return null;
    const cell = sheet.cell(bhColLetter + sheetRowNum);
    if (!cell?.f) return null;
    const formula = cell.f.replace(/(\d),(\d)/g, '$1.$2');
    const matches = [...formula.matchAll(/\(([A-Z]+)\d+\s*\*\s*([0-9.]+)\)/gi)];
    if (!matches.length) return null;
    const rates = {};
    matches.forEach((match) => { rates[match[1].toUpperCase()] = parseFloat(match[2]); });
    return rates;
  }

  let colTeknisi = 'TEKNISI';
  let colCabang = 'CABANG';
  let colBruto = null;
  let colTotalPot = null;
  let colOmzetTotal = null;
  let colPendapatanLain = null;
  let colCadanganBulan = null;
  let colCadanganTotal = null;

  columns.forEach((col) => {
    const cu = col.toUpperCase();
    if (cu === 'NAMA TEKNISI' || cu === 'TEKNISI') colTeknisi = col;
    else if (cu === 'CABANG') colCabang = col;
    else if (cu === 'BAGI HASIL (ATURAN)' || cu === 'BAGI HASIL' || cu === 'BAGI_HASIL' || cu === 'BRUTO') colBruto = col;
    else if (cu === 'TOTAL POTONGAN' || cu === 'TOTAL_POTONGAN') colTotalPot = col;
    else if (cLow(col) === 'pendapatan lain-lain') colPendapatanLain = col;
    else if (cLow(col) === 'cadangan 7 tahun / bulan') colCadanganBulan = col;
    else if (cLow(col) === 'total cadangan 7 tahun') colCadanganTotal = col;
    else if (cLow(col) === 'omzet jasa (total)' || cLow(col) === 'omzet total') colOmzetTotal = col;
  });

  const technicians = [];
  const invalidTeknisiNames = new Set(['TOTAL', 'NAN', 'NONE', '', 'UNNAMED: 0', 'TIDAK ADA TEKNISI']);

  rows.forEach((row, rowIndex) => {
    const sheetRowNum = row[ROW_NUMBER] || (headerRowIdx + 2 + rowIndex);
    const rawName = String(row[colTeknisi] || '').trim();
    if (!rawName || invalidTeknisiNames.has(rawName.toUpperCase())) return;

    const cabang = String(row[colCabang] || '-').trim();
    const totalOmzetJasa = colOmzetTotal ? (parseFloat(row[colOmzetTotal]) || 0.0) : 0.0;

    const kualifikasi = [];
    const processedBases = new Set();

    categories.forEach((catDef) => {
      if (catDef.isSplit) {
        const baseKey = catDef.baseCategory.toLowerCase();
        if (processedBases.has(baseKey)) return;
        processedBases.add(baseKey);

        const variants = categories.filter((item) => item.isSplit && item.baseCategory.toLowerCase() === baseKey);
        const lamaDef = variants.find((item) => item.variant === 'lama');
        const baruDef = variants.find((item) => item.variant === 'baru');

        const omzetLama = lamaDef ? (parseFloat(row[lamaDef.omzetCols[0]]) || 0.0) : 0.0;
        const omzetBaru = baruDef ? (parseFloat(row[baruDef.omzetCols[0]]) || 0.0) : 0.0;

        let bhLama = 0.0;
        let bhBaru = 0.0;
        let akadLama = 0.0;
        let akadBaru = 0.0;

        const sharedBhCol = lamaDef?.bhCols[0] || baruDef?.bhCols[0];
        const totalBh = sharedBhCol ? (parseFloat(row[sharedBhCol]) || 0.0) : 0.0;

        const formulaRates = sharedBhCol ? parseSplitRates(sharedBhCol, sheetRowNum) : null;
        const lamaColLetter = lamaDef ? colLetterMap.get(lamaDef.omzetCols[0]) : null;
        const baruColLetter = baruDef ? colLetterMap.get(baruDef.omzetCols[0]) : null;

        if (formulaRates && (lamaColLetter || baruColLetter)) {
          akadLama = lamaColLetter && formulaRates[lamaColLetter] !== undefined ? formulaRates[lamaColLetter] : 0.0;
          akadBaru = baruColLetter && formulaRates[baruColLetter] !== undefined ? formulaRates[baruColLetter] : 0.0;
          bhLama = omzetLama * akadLama;
          bhBaru = omzetBaru * akadBaru;
        } else {
          const totalOmzetSplit = omzetLama + omzetBaru;
          if (totalOmzetSplit > 0) {
            bhLama = omzetLama > 0 ? totalBh * (omzetLama / totalOmzetSplit) : 0.0;
            bhBaru = totalBh - bhLama;
            akadLama = omzetLama > 0 ? (bhLama / omzetLama) : 0.0;
            akadBaru = omzetBaru > 0 ? (bhBaru / omzetBaru) : 0.0;
          } else {
            bhLama = 0.0;
            bhBaru = totalBh;
            akadLama = 0.0;
            akadBaru = 0.0;
          }
        }

        if (lamaDef && (omzetLama > 0 || bhLama !== 0)) {
          kualifikasi.push({ cat: lamaDef.name, omzet: omzetLama, akadPct: akadLama, bh: bhLama });
        }
        if (baruDef && (omzetBaru > 0 || bhBaru !== 0)) {
          kualifikasi.push({ cat: baruDef.name, omzet: omzetBaru, akadPct: akadBaru, bh: bhBaru });
        }
      } else {
        let omzet = 0.0;
        catDef.omzetCols.forEach((col) => { omzet += (parseFloat(row[col]) || 0.0); });

        let bh = 0.0;
        catDef.bhCols.forEach((col) => { bh += (parseFloat(row[col]) || 0.0); });

        if (omzet > 0 || bh !== 0) {
          let akadPct = 0.0;
          if (omzet > 0) akadPct = bh / omzet;
          else if (catDef.name.toLowerCase().includes('persaudaraan') && totalOmzetJasa > 0) akadPct = bh / totalOmzetJasa;
          kualifikasi.push({ cat: catDef.name, omzet, akadPct, bh });
        }
      }
    });

    if (colPendapatanLain && row[colPendapatanLain]) {
      const pendapatanLain = parseFloat(row[colPendapatanLain]) || 0.0;
      if (pendapatanLain !== 0) {
        kualifikasi.push({ cat: 'Pendapatan Lain-lain', omzet: 0.0, akadPct: 0.0, bh: pendapatanLain });
      }
    }

    let bruto = kualifikasi.reduce((sum, item) => sum + item.bh, 0);
    if (!bruto && colBruto && row[colBruto] !== undefined && row[colBruto] !== '') {
      bruto = parseFloat(row[colBruto]) || 0.0;
    }

    const potongan = [];
    potCols.forEach((pCol) => {
      potongan.push({ label: pCol, val: parseFloat(row[pCol]) || 0.0 });
    });

    let totalPot = 0.0;
    if (colTotalPot && row[colTotalPot] !== undefined && row[colTotalPot] !== '') {
      totalPot = parseFloat(row[colTotalPot]) || 0.0;
    }
    if (!totalPot && potongan.length) totalPot = potongan.reduce((sum, item) => sum + item.val, 0);

    const bankInfo = bankInfoMap[rawName.toUpperCase()]
      || Object.entries(bankInfoMap).find(([key]) => rawName.toUpperCase().includes(key) || key.includes(rawName.toUpperCase()))?.[1]
      || {};

    technicians.push({
      nama: rawName,
      cabang,
      bank: bankInfo.bank || '',
      rekening: bankInfo.rekening || '',
      status: bankInfo.status || 'MITRA',
      nik: bankInfo.nik || '',
      categories: kualifikasi,
      bruto,
      potongan,
      totalPotongan: totalPot,
      nett: bruto - totalPot,
      cadanganBulan: colCadanganBulan ? (parseFloat(row[colCadanganBulan]) || 0.0) : 0.0,
      cadanganTotal: colCadanganTotal ? (parseFloat(row[colCadanganTotal]) || 0.0) : 0.0,
      rawRow: row
    });
  });

  return { technicians, categories: categories.map((item) => item.name), potCols, autoPeriode, sheetUsed: sheetName };
}

const cLow = (value) => String(value).toLowerCase();

function parseFinalSheet(sheet, sheetName) {
  const rawJson = valueMatrix(sheet, '');
  if (!rawJson.length) throw new Error(`Sheet '${sheetName}' tidak memiliki data.`);

  let autoPeriode = '';
  let headerRowIdx = -1;

  for (let index = 0; index < Math.min(15, rawJson.length); index += 1) {
    const row = rawJson[index];
    const rowText = row.map((v) => String(v).trim()).join(' ');

    if (!autoPeriode) {
      const monthMatch = rowText.match(/(januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember)\s+\d{4}/i);
      if (monthMatch) autoPeriode = monthMatch[0];
      else if (rowText.includes('Periode:')) {
        autoPeriode = rowText.split('Periode:')[1].split(/[\u00B7\u2022|•\t\n]|Tarif:/i)[0].trim();
      }
    }

    if (row.some((v) => String(v).toUpperCase() === 'NAMA')
      && row.some((v) => String(v).toUpperCase().includes('TOTAL') || String(v).toUpperCase().includes('BAGI HASIL') || String(v).toUpperCase().includes('POTONGAN'))) {
      headerRowIdx = index;
      break;
    }
  }

  if (headerRowIdx === -1) throw new Error(`Header tidak dapat dideteksi pada sheet '${sheetName}'.`);

  const rows = sheetToObjects(sheet, headerRowIdx, 0);
  const columns = Object.keys(rows[0] || {}).map((col) => String(col).trim());

  let colNama = 'NAMA';
  let colCabang = 'LOKASI KERJA';
  let colStatus = 'STATUS KARYAWAN';
  let colBank = 'BANK';
  let colRekening = 'DATA REKENING';
  let colOmzetService = null;
  let colBhService = null;
  let colLainLain = null;
  let colBruto = null;
  let colTotalPot = null;

  columns.forEach((col) => {
    const cu = col.toUpperCase();
    if (cu === 'NAMA' || cu === 'NAMA TEKNISI' || cu === 'TEKNISI') colNama = col;
    else if (cu === 'LOKASI KERJA' || cu === 'CABANG') colCabang = col;
    else if (cu === 'STATUS KARYAWAN' || cu === 'STATUS') colStatus = col;
    else if (cu === 'BANK') colBank = col;
    else if (cu === 'DATA REKENING' || cu === 'REKENING') colRekening = col;
    else if (cu.includes('TOTAL LABA KOTOR') || cu.includes('OMZET')) colOmzetService = col;
    else if (cu.includes('PENERIMAAN BAGI HASIL') || cu === 'BAGI HASIL') colBhService = col;
    else if (cu.includes('PENDAPATAN LAIN')) colLainLain = col;
    else if (cu === 'TOTAL PENDAPATAN' || cu === 'TOTAL BAGI HASIL' || cu === 'BRUTO') colBruto = col;
    else if (cu === 'TOTAL POTONGAN') colTotalPot = col;
  });

  const knownNonPot = new Set([
    'no', 'nik', 'nama', 'jabatan', 'lokasi kerja', 'bank', 'rekening', 'atas nama',
    'data rekening', 'status karyawan', 'informasi', 'gaji teknisi', 'gaji_teknisi',
    'total laba kotor jasa service hp', 'penerimaan bagi hasil', 'pendapatan lain-lain',
    'total pendapatan', 'total potongan', 'bagi hasil nett'
  ]);

  const potCols = [];
  columns.forEach((col) => {
    const cStr = String(col).trim();
    const cLowStr = cLow(col);
    if (!cStr || knownNonPot.has(cLowStr) || cLowStr.startsWith('unnamed:')) return;
    potCols.push(cStr);
  });

  const technicians = [];
  const invalidNames = new Set([
    'TOTAL', 'NAN', 'NONE', '', 'UNNAMED: 0', 'TIDAK ADA TEKNISI',
    'PREPARED BY', 'APPROVED BY', 'DENI DARMAWAN', 'OWNER MADINAH GROUP',
    'CORCOMM', 'FINANCE & ACC MANAGER', 'HR MANAGER'
  ]);

  rows.forEach((row) => {
    const rawName = String(row[colNama] || '').trim();
    if (!rawName || invalidNames.has(rawName.toUpperCase())) return;

    const cabang = String(row[colCabang] || '-').trim();
    const status = String(row[colStatus] || 'MITRA').trim();
    const bank = String(row[colBank] || '').trim();
    const rekening = String(row[colRekening] || '').trim();

    const omzet = colOmzetService ? (parseFloat(row[colOmzetService]) || 0.0) : 0.0;
    const bh = colBhService ? (parseFloat(row[colBhService]) || 0.0) : 0.0;
    const akadPct = omzet > 0 ? (bh / omzet) : 0.0;

    const kualifikasi = [{ cat: 'Jasa Service HP', omzet, akadPct, bh }];
    const lainVal = colLainLain ? (parseFloat(row[colLainLain]) || 0.0) : 0.0;
    if (lainVal !== 0) kualifikasi.push({ cat: 'Pendapatan Lain-lain', omzet: 0.0, akadPct: 0.0, bh: lainVal });

    let bruto = kualifikasi.reduce((sum, item) => sum + item.bh, 0);
    if (!bruto && colBruto && row[colBruto] !== undefined) bruto = parseFloat(row[colBruto]) || 0.0;

    const potongan = [];
    potCols.forEach((pCol) => {
      potongan.push({ label: pCol, val: parseFloat(row[pCol]) || 0.0 });
    });

    let totalPot = 0.0;
    if (colTotalPot && row[colTotalPot] !== undefined) totalPot = parseFloat(row[colTotalPot]) || 0.0;
    if (!totalPot && potongan.length) totalPot = potongan.reduce((sum, item) => sum + item.val, 0);

    technicians.push({
      nama: rawName,
      cabang,
      bank,
      rekening,
      status,
      nik: String(row['NIK'] || '').trim(),
      categories: kualifikasi,
      topupGaji: lainVal,
      bruto,
      potongan,
      totalPotongan: totalPot,
      nett: bruto - totalPot,
      cadanganBulan: 0.0,
      cadanganTotal: 0.0,
      rawRow: row
    });
  });

  return { technicians, categories: ['Jasa Service HP'], potCols, autoPeriode, sheetUsed: sheetName };
}

async function parseExcelData(dataBuffer, preferredSheetName = null) {
  let workbook = state.rawWorkbook;
  if (dataBuffer) {
    workbook = await loadWorkbook(dataBuffer);
    state.rawWorkbook = workbook;
  }
  if (!workbook) throw new Error('Berkas Excel tidak valid.');

  const candidateSheets = [];
  workbook.sheetNames.forEach((name) => {
    const nu = name.toUpperCase();
    if (nu.includes('RAW') || nu.includes('FINAL') || nu.includes('BAGI HASIL') || nu.includes('SLIP')) candidateSheets.push(name);
  });
  if (!candidateSheets.length) candidateSheets.push(workbook.sheetNames[0]);
  state.availableSheets = candidateSheets;

  let sheetName = preferredSheetName;
  if (!sheetName || !workbook.sheetNames.includes(sheetName)) {
    sheetName = candidateSheets.find((name) => name.toUpperCase().includes('RAW'))
      || candidateSheets.find((name) => name.toUpperCase().includes('FINAL'))
      || candidateSheets[0];
  }

  const sheet = workbook.sheets[sheetName];
  if (!sheet) throw new Error(`Sheet '${sheetName}' tidak ditemukan dalam workbook.`);

  if (sheetName.toUpperCase().includes('FINAL')) return parseFinalSheet(sheet, sheetName);
  return parseRawSheet(sheet, sheetName, extractBankInfoFromFinalSheet(workbook));
}

/* ------------------------------ views ------------------------------------ */

function updateAllViews() {
  updateStatsRibbon();
  populateTeknisiDropdown();
  updateActiveAdjuster();
  renderSummaryTable();
  els.batchCountLabel.textContent = `${state.technicians.length} slip PDF siap di-generate`;
}

function updateStatsRibbon() {
  const count = state.technicians.length;
  const cabangSet = new Set(state.technicians.map((t) => t.cabang));
  const totalBruto = state.technicians.reduce((sum, t) => sum + t.bruto, 0);
  const totalPotongan = state.technicians.reduce((sum, t) => sum + t.totalPotongan, 0);
  const totalNett = state.technicians.reduce((sum, t) => sum + t.nett, 0);

  els.statTeknisiCount.textContent = count;
  els.statCabangCount.textContent = cabangSet.size;
  els.statBrutoTotal.textContent = rupiah(totalBruto);
  els.statPotonganTotal.textContent = rupiah(totalPotongan);
  els.statNettTotal.textContent = rupiah(totalNett);
}

function populateTeknisiDropdown() {
  els.teknisiSelect.innerHTML = '';
  state.technicians.forEach((t, idx) => {
    const opt = document.createElement('option');
    opt.value = idx;
    opt.textContent = `${t.nama} (${t.cabang})`;
    if (idx === state.selectedTeknisiIndex) opt.selected = true;
    els.teknisiSelect.appendChild(opt);
  });
}

const akadText = (value) => (value > 0 ? `${(value * 100).toFixed(1).replace('.', ',')}%` : '-');

function updateActiveAdjuster() {
  if (!state.technicians.length) return;
  const tek = state.technicians[state.selectedTeknisiIndex];
  if (!tek) return;

  els.activeTeknisiName.textContent = tek.nama;
  els.activeTeknisiCabang.textContent = tek.cabang;
  els.activeBrutoVal.textContent = rupiah(tek.bruto);
  els.activePotVal.textContent = rupiah(tek.totalPotongan);
  els.activeNettVal.textContent = rupiah(tek.nett);

  els.kualifikasiTableBody.innerHTML = '';
  if (!tek.categories.length) {
    els.kualifikasiTableBody.innerHTML = '<tr><td colspan="4" class="text-muted" style="text-align:center; padding:18px;">Tidak ada rincian kualifikasi.</td></tr>';
  } else {
    tek.categories.forEach((k, catIdx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(k.cat)}</strong></td>
        <td class="col-num">
          <input type="number" step="1000" class="edit-input-num input-omzet" data-cat-idx="${catIdx}" value="${k.omzet}">
        </td>
        <td class="col-num">
          <span class="acad-badge" id="akadLabel_${catIdx}">${akadText(k.akadPct)}</span>
        </td>
        <td class="col-num">
          <input type="number" step="1000" class="edit-input-num input-bh" data-cat-idx="${catIdx}" value="${k.bh}">
        </td>`;
      els.kualifikasiTableBody.appendChild(tr);
    });
  }

  els.potonganTableBody.innerHTML = '';
  if (!tek.potongan.length) {
    els.potonganTableBody.innerHTML = '<tr><td colspan="2" class="text-muted" style="text-align:center; padding:18px;">Tidak ada jenis potongan.</td></tr>';
  } else {
    tek.potongan.forEach((p, potIdx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${escapeHtml(p.label)}</td>
        <td class="col-num">
          <input type="number" step="1000" class="edit-input-num input-pot" data-pot-idx="${potIdx}" value="${p.val}">
        </td>`;
      els.potonganTableBody.appendChild(tr);
    });
  }

  attachAdjusterInputEvents(tek);
}

function attachAdjusterInputEvents(tek) {
  els.kualifikasiTableBody.querySelectorAll('.input-omzet').forEach((input) => {
    input.addEventListener('input', (event) => {
      const catIdx = parseInt(event.target.dataset.catIdx, 10);
      const newOmzet = parseFloat(event.target.value) || 0.0;
      tek.categories[catIdx].omzet = newOmzet;
      const bh = tek.categories[catIdx].bh;
      tek.categories[catIdx].akadPct = newOmzet > 0 ? (bh / newOmzet) : 0.0;
      const label = els.kualifikasiTableBody.querySelector(`#akadLabel_${catIdx}`);
      if (label) label.textContent = akadText(tek.categories[catIdx].akadPct);
      recalculateTeknisi(tek);
    });
  });

  els.kualifikasiTableBody.querySelectorAll('.input-bh').forEach((input) => {
    input.addEventListener('input', (event) => {
      const catIdx = parseInt(event.target.dataset.catIdx, 10);
      const newBh = parseFloat(event.target.value) || 0.0;
      tek.categories[catIdx].bh = newBh;
      const omzet = tek.categories[catIdx].omzet;
      tek.categories[catIdx].akadPct = omzet > 0 ? (newBh / omzet) : 0.0;
      const label = els.kualifikasiTableBody.querySelector(`#akadLabel_${catIdx}`);
      if (label) label.textContent = akadText(tek.categories[catIdx].akadPct);
      recalculateTeknisi(tek);
    });
  });

  els.potonganTableBody.querySelectorAll('.input-pot').forEach((input) => {
    input.addEventListener('input', (event) => {
      const potIdx = parseInt(event.target.dataset.potIdx, 10);
      tek.potongan[potIdx].val = parseFloat(event.target.value) || 0.0;
      recalculateTeknisi(tek);
    });
  });
}

function recalculateTeknisi(tek) {
  tek.bruto = tek.categories.reduce((sum, item) => sum + item.bh, 0);
  tek.totalPotongan = tek.potongan.reduce((sum, item) => sum + item.val, 0);
  tek.nett = tek.bruto - tek.totalPotongan;

  els.activeBrutoVal.textContent = rupiah(tek.bruto);
  els.activePotVal.textContent = rupiah(tek.totalPotongan);
  els.activeNettVal.textContent = rupiah(tek.nett);

  updateStatsRibbon();
  updateSummaryTableRow(tek);
}

function renderSummaryTable() {
  els.summaryTableBody.innerHTML = '';
  const query = (els.tableSearchInput.value || '').toLowerCase().trim();

  state.technicians.forEach((t, idx) => {
    if (query && !t.nama.toLowerCase().includes(query) && !t.cabang.toLowerCase().includes(query)) return;

    const tr = document.createElement('tr');
    tr.id = `summaryRow_${idx}`;
    tr.innerHTML = `
      <td>${idx + 1}</td>
      <td><button type="button" class="summary-name-button btn-row-name" data-idx="${idx}">${escapeHtml(t.nama)}</button></td>
      <td><span class="active-cabang">${escapeHtml(t.cabang)}</span></td>
      <td class="col-num">${rupiah(t.bruto)}</td>
      <td class="col-num text-danger">${rupiah(t.totalPotongan)}</td>
      <td class="col-num text-success"><strong>${rupiah(t.nett)}</strong></td>
      <td>
        <div class="row-actions">
          <button type="button" class="btn-icon btn-row-edit" data-idx="${idx}" title="Sesuaikan Data" aria-label="Edit">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
          </button>
          <button type="button" class="btn-icon btn-row-preview" data-idx="${idx}" title="Preview Slip" aria-label="Preview">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
          </button>
          <button type="button" class="btn-icon btn-row-download" data-idx="${idx}" title="Unduh PDF" aria-label="Download">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
          </button>
        </div>
      </td>`;
    els.summaryTableBody.appendChild(tr);
  });

  els.summaryTableBody.querySelectorAll('.btn-row-edit, .btn-row-name').forEach((button) => {
    button.addEventListener('click', (event) => {
      const idx = parseInt(event.currentTarget.dataset.idx, 10);
      openAdjuster(idx);
    });
  });
  els.summaryTableBody.querySelectorAll('.btn-row-preview').forEach((button) => {
    button.addEventListener('click', (event) => {
      openPreviewModal(state.technicians[parseInt(event.currentTarget.dataset.idx, 10)]);
    });
  });
  els.summaryTableBody.querySelectorAll('.btn-row-download').forEach((button) => {
    button.addEventListener('click', (event) => {
      downloadSinglePdf(state.technicians[parseInt(event.currentTarget.dataset.idx, 10)]);
    });
  });
}

function openAdjuster(index) {
  state.selectedTeknisiIndex = index;
  els.teknisiSelect.value = String(index);
  updateActiveAdjuster();
  els.adjusterPanel.style.display = 'block';
  els.adjusterPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function updateSummaryTableRow(tek) {
  const idx = state.technicians.indexOf(tek);
  if (idx === -1) return;
  const tr = els[`summaryRow_${idx}`];
  if (!tr) return;
  tr.children[3].textContent = rupiah(tek.bruto);
  tr.children[4].textContent = rupiah(tek.totalPotongan);
  tr.children[5].innerHTML = `<strong>${rupiah(tek.nett)}</strong>`;
}

/* ------------------------- visual slip preview ---------------------------- */

function openPreviewModal(tek) {
  if (!tek) return;
  currentPreviewTeknisi = tek;
  els.previewModalTitle.textContent = `Preview Slip Bagi Hasil — ${tek.nama}`;
  // Perbaikan: source memakai "&bull;" lewat textContent, yang tampil literal.
  els.previewModalSubtitle.textContent = `Cabang ${tek.cabang} • Periode: ${state.periode}`;

  const catatanTxt = els.catatanInput.value || '';

  let kualHtml = '';
  if (!tek.categories.length) {
    kualHtml = '<tr><td colspan="4" style="color: #6b7280; font-style: italic;">(rincian kualifikasi tidak ditemukan)</td></tr>';
  } else {
    tek.categories.forEach((k) => {
      const omzetStr = k.omzet > 0 ? rupiah(k.omzet) : '-';
      kualHtml += `
        <tr>
          <td>${escapeHtml(k.cat)}</td>
          <td style="text-align: right;">${omzetStr}</td>
          <td style="text-align: right;">${akadText(k.akadPct)}</td>
          <td style="text-align: right;">${rupiah(k.bh)}</td>
        </tr>`;
    });
  }

  let potHtml = '';
  let hasPot = false;
  tek.potongan.forEach((p) => {
    if (p.val !== 0) {
      hasPot = true;
      potHtml += `<tr><td>${escapeHtml(p.label)}</td><td style="text-align: right;">${rupiah(p.val)}</td></tr>`;
    }
  });
  if (!hasPot) potHtml = '<tr><td colspan="2" style="color: #6b7280; font-style: italic;">(tidak ada potongan)</td></tr>';

  let cadanganHtml = '';
  if (tek.cadanganBulan !== 0 || tek.cadanganTotal !== 0) {
    cadanganHtml = '<div class="paper-cadangan-box">';
    if (tek.cadanganBulan !== 0) {
      cadanganHtml += `<div class="paper-cadangan-row"><span>Cadangan 7 Tahun / bulan</span><span>${rupiah(tek.cadanganBulan)}</span></div>`;
    }
    if (tek.cadanganTotal !== 0) {
      cadanganHtml += `<div class="paper-cadangan-row"><span>Total Cadangan 7 Tahun</span><span>${rupiah(tek.cadanganTotal)}</span></div>`;
    }
    cadanganHtml += '</div>';
  }

  els.slipPaper.innerHTML = `
    <div class="paper-header">
      <img src="${SLIP_LOGOS.madinah}" alt="Logo Madinah" class="paper-logo-madinah">
      <img src="${SLIP_LOGOS.mflash}" alt="Logo MFlash" class="paper-logo-mflash">
    </div>

    <div class="paper-title">SLIP BAGI HASIL TEKNISI MADINAH FLASH</div>
    <hr class="paper-divider">

    <div class="paper-info-grid">
      <span class="paper-info-label">Nama</span><span>: ${escapeHtml(tek.nama)}</span>
      <span class="paper-info-label">Jabatan</span><span>: ${tek.status ? `Teknisi (${escapeHtml(tek.status)})` : 'Teknisi'}</span>
      <span class="paper-info-label">Divisi</span><span>: MFlash — ${escapeHtml(tek.cabang)}</span>
      <span class="paper-info-label">Periode</span><span>: ${escapeHtml(state.periode)}</span>
      ${tek.rekening ? `<span class="paper-info-label">Rekening</span><span>: ${escapeHtml(tek.rekening)}</span>` : ''}
    </div>

    <table class="paper-table">
      <thead class="paper-table-header">
        <tr>
          <th>PENDAPATAN PER KUALIFIKASI</th>
          <th class="align-right">OMZET</th>
          <th class="align-right">AKAD</th>
          <th class="align-right">BAGI HASIL</th>
        </tr>
      </thead>
      <tbody>
        ${kualHtml}
        <tr class="total-row">
          <td colspan="3">Total Bruto Bagi Hasil</td>
          <td style="text-align: right;">${rupiah(tek.bruto)}</td>
        </tr>
      </tbody>
    </table>

    <table class="paper-table">
      <thead class="paper-table-header">
        <tr>
          <th>POTONGAN</th>
          <th class="align-right" style="width: 140px;">JUMLAH</th>
        </tr>
      </thead>
      <tbody>
        ${potHtml}
        <tr class="total-row">
          <td>Total Potongan</td>
          <td style="text-align: right;">${rupiah(tek.totalPotongan)}</td>
        </tr>
      </tbody>
    </table>

    <div class="paper-nett-banner">
      <span>NETT BAGI HASIL</span>
      <span>${rupiah(tek.nett)}</span>
    </div>

    ${cadanganHtml}

    <div class="paper-notes-box">
      <div class="paper-notes-title">Catatan</div>
      <div class="paper-notes-content">${escapeHtml(catatanTxt) || '-'}</div>
    </div>

    <div class="paper-signatures">
      <div class="signature-col"><div class="signature-line"></div><span>Teknisi</span></div>
      <div class="signature-col"><div class="signature-line"></div><span>Kepala Cabang</span></div>
      <div class="signature-col"><div class="signature-line"></div><span>Finance</span></div>
    </div>`;

  els.previewModal.style.display = 'flex';
}

function closePreviewModal() {
  els.previewModal.style.display = 'none';
  currentPreviewTeknisi = null;
}

/* ---------------------------- PDF / ZIP ----------------------------------- */

async function buildPdfDoc(tek, periodeTxt, catatanTxt) {
  const jsPDF = window.jspdf?.jsPDF;
  if (!jsPDF) throw new Error('Pustaka PDF tidak tersedia. Pastikan vendor/jspdf.umd.min.js dimuat.');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  const lebar = 210;
  const m = 18;

  doc.setProperties({
    title: pdfSafeText(`Slip Bagi Hasil — ${tek.nama} (${tek.cabang})`),
    author: 'Madinah Flash',
    subject: 'Slip Bagi Hasil Teknisi',
    creator: 'Finance MGI'
  });

  const [logoMadinah, logoMflash] = await Promise.all([
    SLIP_LOGOS.madinah ? compactPdfLogo(SLIP_LOGOS.madinah, 160, 160) : null,
    SLIP_LOGOS.mflash ? compactPdfLogo(SLIP_LOGOS.mflash, 260, 184) : null
  ]);
  if (logoMadinah) {
    try { doc.addImage(logoMadinah.data, logoMadinah.format, m, 14, 20, 20); }
    catch (err) { console.warn('Gagal memuat logo madinah ke PDF:', err); }
  }
  if (logoMflash) {
    try { doc.addImage(logoMflash.data, logoMflash.format, lebar - m - 34, 14, 34, 24); }
    catch (err) { console.warn('Gagal memuat logo mflash ke PDF:', err); }
  }

  let y = 42;
  doc.setTextColor(31, 56, 100);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('SLIP BAGI HASIL TEKNISI MADINAH FLASH', lebar / 2, y, { align: 'center' });
  y += 4;

  doc.setDrawColor(31, 56, 100);
  doc.setLineWidth(0.42);
  doc.line(m, y, lebar - m, y);
  y += 8;

  doc.setTextColor(0, 0, 0);
  doc.setFontSize(9.5);
  const idRows = [
    ['Nama', tek.nama],
    ['Jabatan', tek.status ? `Teknisi (${tek.status})` : 'Teknisi'],
    ['Divisi', `MFlash — ${tek.cabang}`],
    ['Periode', periodeTxt]
  ];
  if (tek.rekening) idRows.push(['Rekening', tek.rekening]);

  idRows.forEach(([label, val]) => {
    doc.setFont('helvetica', 'bold');
    doc.text(pdfSafeText(label), m, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`: ${pdfSafeText(val)}`, m + 24, y);
    y += 5.4;
  });
  y += 2.6;

  function drawTableHeader(title, hasCols = true) {
    doc.setFillColor(31, 56, 100);
    doc.rect(m, y, lebar - 2 * m, 5.6, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(title, m + 2, y + 3.8);
    if (hasCols) {
      doc.text('OMZET', lebar - m - 46, y + 3.8, { align: 'right' });
      doc.text('AKAD', lebar - m - 30, y + 3.8, { align: 'right' });
      doc.text('BAGI HASIL', lebar - m - 2, y + 3.8, { align: 'right' });
    } else {
      doc.text('JUMLAH', lebar - m - 2, y + 3.8, { align: 'right' });
    }
    doc.setTextColor(0, 0, 0);
    y += 5.6 + 4.2;
  }

  drawTableHeader('PENDAPATAN PER KUALIFIKASI', true);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  if (!tek.categories.length) {
    doc.text('(rincian kualifikasi tidak ditemukan)', m + 2, y);
    y += 5;
  } else {
    tek.categories.forEach((k) => {
      doc.text(pdfSafeText(String(k.cat)), m + 2, y);
      doc.text(k.omzet > 0 ? rupiah(k.omzet) : '-', lebar - m - 46, y, { align: 'right' });
      doc.text(akadText(k.akadPct), lebar - m - 30, y, { align: 'right' });
      doc.text(rupiah(k.bh), lebar - m - 2, y, { align: 'right' });
      y += 4.8;
    });
  }

  y -= 1;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.2);
  doc.line(lebar - m - 52, y, lebar - m, y);
  y += 3.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Total Bruto Bagi Hasil', m + 2, y);
  doc.text(rupiah(tek.bruto), lebar - m - 2, y, { align: 'right' });
  y += 7.0;

  drawTableHeader('POTONGAN', false);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);

  let hasPot = false;
  tek.potongan.forEach((p) => {
    if (p.val !== 0) {
      hasPot = true;
      doc.text(pdfSafeText(String(p.label)), m + 2, y);
      doc.text(rupiah(p.val), lebar - m - 2, y, { align: 'right' });
      y += 4.8;
    }
  });
  if (!hasPot) {
    doc.text('(tidak ada potongan)', m + 2, y);
    y += 4.8;
  }

  y -= 1;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.2);
  doc.line(lebar - m - 52, y, lebar - m, y);
  y += 3.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text('Total Potongan', m + 2, y);
  doc.text(rupiah(tek.totalPotongan), lebar - m - 2, y, { align: 'right' });
  y += 7.0;

  doc.setFillColor(219, 234, 205);
  doc.rect(m, y, lebar - 2 * m, 7.5, 'F');
  doc.setTextColor(13, 89, 38);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('NETT BAGI HASIL', m + 2, y + 5.0);
  doc.text(rupiah(tek.nett), lebar - m - 2, y + 5.0, { align: 'right' });
  doc.setTextColor(0, 0, 0);
  y += 7.5 + 5.0;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (tek.cadanganBulan !== 0 || tek.cadanganTotal !== 0) {
    if (tek.cadanganBulan !== 0) {
      doc.text('Cadangan 7 Tahun / bulan', m + 2, y);
      doc.text(rupiah(tek.cadanganBulan), lebar - m - 2, y, { align: 'right' });
      y += 4.5;
    }
    if (tek.cadanganTotal !== 0) {
      doc.text('Total Cadangan 7 Tahun', m + 2, y);
      doc.text(rupiah(tek.cadanganTotal), lebar - m - 2, y, { align: 'right' });
      y += 4.5;
    }
    y += 2;
  } else {
    y += 2;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.text('Catatan', m, y);
  y += 2.5;

  const tinggiKotak = 16;
  doc.setLineWidth(0.2);
  doc.setDrawColor(179, 179, 179);
  doc.rect(m, y, lebar - 2 * m, tinggiKotak, 'S');

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const barisCatatan = String(catatanTxt || '').split('\n');
  let yy = y + 4.0;
  barisCatatan.slice(0, 4).forEach((baris) => {
    doc.text(pdfSafeText(baris.substring(0, 110)), m + 2, yy);
    yy += 3.8;
  });
  y += tinggiKotak + 20;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  const sigCols = [
    { x: m + 8, label: 'Teknisi' },
    { x: lebar / 2 - 16, label: 'Kepala Cabang' },
    { x: lebar - m - 40, label: 'Finance' }
  ];
  sigCols.forEach(({ x, label }) => {
    doc.line(x, y, x + 32, y);
    doc.text(label, x + 16, y + 4.5, { align: 'center' });
  });

  return doc;
}

async function downloadSinglePdf(tek) {
  try {
    const periodeTxt = els.periodeInput.value || state.periode || 'Periode';
    const doc = await buildPdfDoc(tek, periodeTxt, els.catatanInput.value || '');
    const cabSafe = safeFileName(tek.cabang, 'CABANG');
    const namaSafe = safeFileName(tek.nama, 'TEKNISI');
    downloadBlob(doc.output('blob'), `Slip Bagi Hasil — ${cabSafe} - ${namaSafe}.pdf`);
  } catch (err) {
    console.error('Gagal membuat PDF:', err);
    window.alert('Gagal membuat PDF: ' + err.message);
  }
}

const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));

async function generateAndDownloadZip() {
  if (!state.technicians.length) {
    window.alert('Tidak ada data teknisi untuk diunduh.');
    return;
  }
  if (busy) return;
  busy = true;

  els.progressOverlay.style.display = 'flex';
  els.progressTitle.textContent = 'Menyusun Berkas Slip Gaji PDF...';
  els.progressDesc.textContent = `Memproses 0 dari ${state.technicians.length} slip`;
  els.progressBar.style.width = '0%';

  const periodeTxt = els.periodeInput.value || state.periode || 'Periode';
  const catatanTxt = els.catatanInput.value || '';
  const isZipPerCabang = els.zipFormatZip?.checked === true;
  const total = state.technicians.length;
  let completed = 0;

  const cabangMap = new Map();
  state.technicians.forEach((tek) => {
    const cab = tek.cabang || 'UMUM';
    if (!cabangMap.has(cab)) cabangMap.set(cab, []);
    cabangMap.get(cab).push(tek);
  });

  try {
    const files = [];
    for (const [cab, list] of cabangMap.entries()) {
      const cabFolder = safeFileName(cab, 'CABANG');
      const subFiles = [];

      for (const tek of list) {
        const doc = await buildPdfDoc(tek, periodeTxt, catatanTxt);
        const pdfBytes = new Uint8Array(doc.output('arraybuffer'));
        const pdfName = `${cabFolder} - ${safeFileName(tek.nama)}.pdf`;
        const entry = { name: isZipPerCabang ? pdfName : `${cabFolder}/${pdfName}`, data: pdfBytes };
        if (isZipPerCabang) subFiles.push(entry);
        else files.push(entry);

        completed += 1;
        const pct = Math.round((completed / total) * 70);
        els.progressBar.style.width = `${pct}%`;
        els.progressDesc.textContent = `Membuat PDF ${completed} dari ${total} (${tek.nama})`;
        await sleep(5);
      }

      if (isZipPerCabang) files.push({ name: `${cabFolder}.zip`, data: buildZip(subFiles) });
    }

    if (files.length > MAX_PDF_FILES) throw new Error('Terlalu banyak berkas untuk satu arsip ZIP.');

    els.progressTitle.textContent = 'Mengompresi Arsip ZIP...';
    els.progressDesc.textContent = 'Membungkus seluruh berkas PDF ke dalam file .zip...';
    els.progressBar.style.width = '85%';

    const zipBlob = new Blob([buildZip(files)], { type: 'application/zip' });
    const zipFileName = `slip_gaji_teknisi_${safeFileName(periodeTxt)}.zip`;
    downloadBlob(zipBlob, zipFileName);

    els.progressBar.style.width = '100%';
    els.progressDesc.textContent = `Selesai! Berkas ${zipFileName} berhasil diunduh.`;
    await sleep(600);
  } catch (err) {
    console.error('Error batch generating ZIP:', err);
    window.alert('Terjadi kesalahan saat membuat file ZIP: ' + err.message);
  } finally {
    els.progressOverlay.style.display = 'none';
    busy = false;
  }
}

/* -------------------------- file / sheet flow ----------------------------- */

async function switchSheet(newSheetName) {
  if (!state.rawWorkbook) return;
  try {
    const parsed = await parseExcelData(null, newSheetName);
    state.technicians = parsed.technicians;
    state.categories = parsed.categories;
    state.potonganCols = parsed.potCols;
    if (parsed.autoPeriode) {
      state.periode = parsed.autoPeriode;
      els.periodeInput.value = state.periode;
    }
    state.sheetUsed = parsed.sheetUsed;
    state.selectedTeknisiIndex = 0;

    els.displaySheetName.textContent = parsed.sheetUsed;
    els.displayTotalTeknisi.textContent = parsed.technicians.length;
    els.dataStatusBadge.textContent = `${parsed.technicians.length} Teknisi Terbaca`;

    updateAllViews();
  } catch (err) {
    console.error('Gagal beralih sheet:', err);
    window.alert('Gagal beralih sheet:\n' + err.message);
  }
}

function setupSheetSelector() {
  if (state.availableSheets.length > 1) {
    els.sheetSelector.innerHTML = '';
    state.availableSheets.forEach((name) => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      if (name === state.sheetUsed) opt.selected = true;
      els.sheetSelector.appendChild(opt);
    });
    els.sheetSelector.style.display = 'inline-block';
    els.displaySheetName.style.display = 'none';
  } else {
    els.sheetSelector.style.display = 'none';
    els.displaySheetName.style.display = 'inline';
    els.displaySheetName.textContent = state.sheetUsed;
  }
}

async function handleArrayBuffer(buffer, fileName) {
  try {
    const parsed = await parseExcelData(buffer);

    state.technicians = parsed.technicians;
    state.categories = parsed.categories;
    state.potonganCols = parsed.potCols;
    state.periode = parsed.autoPeriode || '24 Juli 2026 – 23 Agustus 2026';
    state.fileName = fileName;
    state.sheetUsed = parsed.sheetUsed;
    state.selectedTeknisiIndex = 0;

    els.periodeInput.value = state.periode;
    els.displayFileName.textContent = fileName;
    els.displaySheetName.textContent = parsed.sheetUsed;
    els.displayTotalTeknisi.textContent = parsed.technicians.length;

    setupSheetSelector();

    els.fileInfoBox.style.display = 'block';
    els.dropzone.style.display = 'none';
    els.btnResetFile.style.display = 'inline-flex';
    els.mainContentArea.style.display = 'block';

    els.dataStatusBadge.textContent = `${parsed.technicians.length} Teknisi Terbaca`;
    els.dataStatusBadge.classList.add('success');

    updateAllViews();
  } catch (err) {
    console.error('Gagal memproses file Excel:', err);
    window.alert('Gagal memproses file Excel:\n' + err.message);
  }
}

async function handleFileInput(file) {
  if (!file) return;
  try {
    const buffer = await file.arrayBuffer();
    await handleArrayBuffer(buffer, file.name);
  } catch (err) {
    console.error('Gagal membaca file:', err);
    window.alert('Gagal membaca file:\n' + err.message);
  }
}

function resetAllData() {
  state = initialState();
  currentPreviewTeknisi = null;
  els.excelFileInput.value = '';
  els.sheetSelector.style.display = 'none';
  els.sheetSelector.innerHTML = '';
  els.displaySheetName.style.display = 'inline';
  els.displaySheetName.textContent = '-';

  els.fileInfoBox.style.display = 'none';
  els.dropzone.style.display = 'block';
  els.btnResetFile.style.display = 'none';
  els.mainContentArea.style.display = 'none';
  els.previewModal.style.display = 'none';
  els.progressOverlay.style.display = 'none';

  els.dataStatusBadge.textContent = 'Belum Ada File';
  els.dataStatusBadge.classList.remove('success');
}

/* ---------------------------- markup -------------------------------------- */

const SVG_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>';
const SVG_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>';
const SVG_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';
const SVG_GEAR = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>';
const SVG_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>';
const SVG_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
const SVG_FILE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>';
const SVG_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>';

function pageMarkup() {
  return `<div class="slipgaji">
    <div class="detail__head">
      <div class="detail__topline">
        <a class="detail__arrow" href="#/" aria-label="Kembali ke daftar laporan">&larr;</a>
        <h1 class="detail__title" tabindex="-1">Slip Gaji Teknisi</h1>
        <span id="dataStatusBadge" class="badge">Belum Ada File</span>
      </div>
    </div>
    <div class="detail__body">
      <div class="slip-shell">
        <p class="slip-desc">
          Unggah file Excel (sheet <strong>RAW</strong>) untuk menghasilkan slip bagi hasil teknisi Madinah Flash dalam format PDF A4 berpresisi tinggi. Anda dapat menyesuaikan omzet, akad, dan potongan tiap teknisi sebelum mengunduh.
        </p>

        <section class="slip-panel">
          <div class="panel-header">
            <h2>Unggah File Excel</h2>
            <button type="button" id="btnResetFile" class="btn-secondary btn-sm" style="display: none;">${SVG_TRASH} Ganti File</button>
          </div>

          <div id="dropzone" class="dropzone">
            <input type="file" id="excelFileInput" accept=".xlsx,.xls,.csv" hidden>
            <div class="dropzone-icon">${SVG_UP}</div>
            <p class="dropzone-title">Klik untuk pilih file, atau seret &amp; lepas di sini</p>
            <p class="dropzone-subtitle">Mendukung format .xlsx, .xls, .csv (Sheet RAW &amp; FINAL didukung otomatis)</p>
          </div>

          <div id="fileInfoBox" class="file-info-box" style="display: none;">
            <div class="file-info-content">
              <div class="file-icon-wrap">${SVG_FILE}</div>
              <div class="file-meta">
                <div class="file-name" id="displayFileName">-</div>
                <div class="file-details">
                  Sheet:
                  <select id="sheetSelector" class="sheet-select-inline" style="display: none;"></select>
                  <span id="displaySheetName" class="highlight-text">-</span> &bull;
                  Teknisi: <span id="displayTotalTeknisi" class="highlight-text">0</span> orang
                </div>
              </div>
            </div>
          </div>
        </section>

        <div id="mainContentArea" style="display: none;">
          <section class="slip-panel compact-panel">
            <div class="settings-grid">
              <div class="form-group">
                <label for="periodeInput">Label Periode Gaji</label>
                <input type="text" id="periodeInput" class="form-control form-control-sm" placeholder="Contoh: 24 Juli 2026 – 23 Agustus 2026">
              </div>
              <div class="form-group">
                <label>Format File ZIP</label>
                <div class="radio-group compact-radio">
                  <label class="radio-label">
                    <input type="radio" name="zipFormat" id="zipFormatFolder" value="folder" checked>
                    <span>Folder per cabang</span>
                  </label>
                  <label class="radio-label">
                    <input type="radio" name="zipFormat" id="zipFormatZip" value="zip">
                    <span>ZIP per cabang</span>
                  </label>
                </div>
              </div>
              <div class="form-group">
                <label for="catatanInput">Catatan pada Slip (Opsional)</label>
                <input type="text" id="catatanInput" class="form-control form-control-sm" placeholder="Catatan tambahan pada slip...">
              </div>
            </div>
          </section>

          <section class="stats-row">
            <div class="stat-card"><span class="stat-label">Total Teknisi</span><span class="stat-value" id="statTeknisiCount">0</span></div>
            <div class="stat-card"><span class="stat-label">Total Cabang</span><span class="stat-value" id="statCabangCount">0</span></div>
            <div class="stat-card"><span class="stat-label">Total Bruto</span><span class="stat-value text-accent" id="statBrutoTotal">Rp 0</span></div>
            <div class="stat-card"><span class="stat-label">Total Potongan</span><span class="stat-value text-danger" id="statPotonganTotal">Rp 0</span></div>
            <div class="stat-card highlight"><span class="stat-label">Total Nett</span><span class="stat-value text-success" id="statNettTotal">Rp 0</span></div>
          </section>

          <section class="slip-panel">
            <div class="panel-header">
              <div>
                <h2>Daftar Ringkasan Slip Gaji</h2>
                <p class="panel-desc">Seluruh data teknisi siap dicetak. Gunakan pencarian untuk memfilter data.</p>
              </div>
              <div class="table-search-wrap">${SVG_SEARCH}<input type="search" id="tableSearchInput" placeholder="Cari nama atau cabang..." class="form-control-sm"></div>
            </div>
            <div class="table-responsive summary-table-wrap">
              <table class="data-table" id="summaryTable">
                <thead><tr>
                  <th style="width: 45px;">No</th>
                  <th>Nama Teknisi</th>
                  <th>Cabang</th>
                  <th class="col-num">Bruto Bagi Hasil</th>
                  <th class="col-num">Total Potongan</th>
                  <th class="col-num">Nett Bagi Hasil</th>
                  <th style="width: 140px; text-align: center;">Aksi</th>
                </tr></thead>
                <tbody id="summaryTableBody"></tbody>
              </table>
            </div>
          </section>

          <section class="slip-panel" id="adjusterPanel" style="display: none;">
            <div class="panel-header compact-header">
              <div class="panel-title-with-icon">${SVG_GEAR}<h2>Penyesuaian Data Omzet &amp; Potongan</h2></div>
              <button type="button" id="btnCloseAdjuster" class="btn-secondary btn-sm">${SVG_CLOSE} Tutup</button>
            </div>

            <div class="adjuster-selector-row">
              <div class="form-group flex-1">
                <label for="teknisiSelect">Pilih Teknisi:</label>
                <select id="teknisiSelect" class="form-control form-control-sm"></select>
              </div>
              <div class="adjuster-actions">
                <button type="button" id="btnPreviewSelected" class="btn-secondary btn-sm">${SVG_EYE} Preview Slip</button>
                <button type="button" id="btnDownloadSelected" class="btn-secondary btn-sm">${SVG_DOWN} Unduh PDF</button>
              </div>
            </div>

            <div class="adjuster-active-bar" id="activeTeknisiBar">
              <div class="active-profile">
                <span class="active-name" id="activeTeknisiName">-</span>
                <span class="active-cabang" id="activeTeknisiCabang">-</span>
              </div>
              <div class="active-totals">
                <span class="tot-item">Bruto: <strong id="activeBrutoVal">Rp 0</strong></span>
                <span class="tot-divider">&bull;</span>
                <span class="tot-item">Potongan: <strong id="activePotVal" class="text-danger">Rp 0</strong></span>
                <span class="tot-divider">&bull;</span>
                <span class="tot-item highlight-pill">Nett: <strong id="activeNettVal" class="text-success">Rp 0</strong></span>
              </div>
            </div>

            <div class="adjuster-tabs">
              <button type="button" class="tab-btn active" data-tab="tabKualifikasi">Pendapatan / Kualifikasi</button>
              <button type="button" class="tab-btn" data-tab="tabPotongan">Potongan</button>
            </div>

            <div class="tab-content active" id="tabKualifikasi">
              <div class="table-responsive">
                <table class="edit-table">
                  <thead><tr><th>Kategori</th><th class="col-num">Omzet (Rp)</th><th class="col-num">Akad (%)</th><th class="col-num">Bagi Hasil (Rp)</th></tr></thead>
                  <tbody id="kualifikasiTableBody"></tbody>
                </table>
              </div>
            </div>

            <div class="tab-content" id="tabPotongan">
              <div class="table-responsive">
                <table class="edit-table">
                  <thead><tr><th>Jenis Potongan</th><th class="col-num">Jumlah Potongan (Rp)</th></tr></thead>
                  <tbody id="potonganTableBody"></tbody>
                </table>
              </div>
            </div>
          </section>

          <section class="batch-action-bar">
            <div class="batch-info"><span id="batchCountLabel">0 slip PDF siap di-generate</span></div>
            <div class="batch-buttons">
              <button type="button" id="btnDownloadZip" class="btn-primary">${SVG_DOWN} Unduh Semua Slip Gaji (.ZIP)</button>
            </div>
          </section>
        </div>
      </div>
    </div>

    <div id="previewModal" class="modal-backdrop" style="display: none;">
      <div class="modal-dialog">
        <div class="modal-header">
          <div class="modal-title-wrap">
            <h3 id="previewModalTitle">Preview Slip Gaji</h3>
            <span class="modal-subtitle" id="previewModalSubtitle">-</span>
          </div>
          <div class="modal-actions">
            <button type="button" id="btnDownloadFromModal" class="btn-primary btn-sm">${SVG_DOWN} Unduh PDF</button>
            <button type="button" id="btnCloseModal" class="btn-icon" aria-label="Tutup">${SVG_CLOSE}</button>
          </div>
        </div>
        <div class="modal-body">
          <div class="slip-paper-wrapper"><div id="slipPaper" class="slip-paper"></div></div>
        </div>
      </div>
    </div>

    <div id="progressOverlay" class="progress-overlay" style="display: none;">
      <div class="progress-card">
        <div class="spinner"></div>
        <h3 id="progressTitle">Menyusun Berkas PDF...</h3>
        <p id="progressDesc" class="progress-desc">Memproses 0 dari 0 slip</p>
        <div class="progress-bar-wrap"><div id="progressBar" class="progress-bar" style="width: 0%;"></div></div>
      </div>
    </div>
  </div>`;
}
