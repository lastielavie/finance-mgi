// Ekspor jurnal ke template impor Accurate.
//
// Bentuknya mengikuti file "Template Jurnal Umum": baris 1 HEADER, baris 2
// ACCOUNT, lalu baris data. Tanggal ditulis sebagai serial Excel dengan format
// dd/mm/yyyy karena itulah yang dibaca importer Accurate.

import { buildXlsx, columnLetter, escapeXml, JOURNAL_STYLES } from './xlsx.js';

export const ACCURATE_SHEET_NAME = 'Template Jurnal Umum';

const HEADER_COLUMNS = [
  'HEADER', 'No Form', 'Tanggal', 'Nama Cabang', 'Keterangan',
  'Kustom Karakter 1', 'Kustom Karakter 2', 'Kustom Karakter 3', 'Kustom Karakter 4',
  'Kustom Karakter 5', 'Kustom Karakter 6', 'Kustom Karakter 7', 'Kustom Karakter 8',
  'Kustom Karakter 9', 'Kustom Karakter 10',
  'Kustom Angka 1', 'Kustom Angka 2', 'Kustom Angka 3', 'Kustom Angka 4', 'Kustom Angka 5',
  'Kustom Angka 6', 'Kustom Angka 7', 'Kustom Angka 8', 'Kustom Angka 9', 'Kustom Angka 10',
  'Kustom Tanggal 1', 'Kustom Tanggal 2'
];

const ACCOUNT_COLUMNS = [
  'ACCOUNT', 'Kode', 'Nama Perkiraan', 'Tipe Nilai', 'Nilai', 'Kurs',
  'Pelanggan/Pemasok', 'Kode Pelanggan/Pemasok', 'Nama Departemen', 'No Proyek', 'Memo',
  'Kategori Keuangan 1', 'Kategori Keuangan 2', 'Kategori Keuangan 3', 'Kategori Keuangan 4',
  'Kategori Keuangan 5', 'Kategori Keuangan 6', 'Kategori Keuangan 7', 'Kategori Keuangan 8',
  'Kategori Keuangan 9', 'Kategori Keuangan 10'
];

const COLUMN_COUNT = HEADER_COLUMNS.length;

const COLUMN_WIDTHS = [
  12, 10, 12, 18, 38,
  14, 14, 14, 14, 14, 14, 14, 14, 14, 14,
  12, 12, 12, 12, 12, 12, 12, 12, 12, 12,
  14, 14
];

// "15/11/2026" -> serial Excel (hari sejak 30/12/1899).
export function excelSerialFromDisplayDate(value) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value || ''));
  if (!match) return null;
  const utc = Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
  return Math.round(utc / 86400000 + 25569);
}

function textCell(reference, value) {
  const text = String(value ?? '');
  if (!text) return '';
  return `<c r="${reference}" s="${JOURNAL_STYLES.text}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function dateCell(reference, serial) {
  return `<c r="${reference}" s="${JOURNAL_STYLES.date}"><v>${serial}</v></c>`;
}

function moneyCell(reference, value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '';
  return `<c r="${reference}" s="${JOURNAL_STYLES.money}"><v>${amount}</v></c>`;
}

function cellFor(columnIndex, rowNumber, value, rowKind) {
  const reference = `${columnLetter(columnIndex)}${rowNumber}`;
  if (rowKind === 'HEADER' && columnIndex === 2) {
    const serial = typeof value === 'number' ? value : excelSerialFromDisplayDate(value);
    return serial === null ? '' : dateCell(reference, serial);
  }
  if (rowKind === 'ACCOUNT' && columnIndex === 4) {
    return moneyCell(reference, value);
  }
  return textCell(reference, value);
}

function rowXml(rowNumber, values, rowKind) {
  const cells = [];
  for (let index = 0; index < COLUMN_COUNT; index += 1) {
    const cell = cellFor(index, rowNumber, values[index], rowKind);
    if (cell) cells.push(cell);
  }
  return `<row r="${rowNumber}">${cells.join('')}</row>`;
}

function journalSheetXml(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Belum ada jurnal untuk diekspor.');

  const body = rows.map((row, index) => {
    const rowNumber = index + 3;
    const padded = [...row];
    while (padded.length < COLUMN_COUNT) padded.push('');
    return rowXml(rowNumber, padded, row[0] === 'ACCOUNT' ? 'ACCOUNT' : 'HEADER');
  });

  const lastRow = rows.length + 2;
  const cols = `<cols>${COLUMN_WIDTHS.map(
    (width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
  ).join('')}</cols>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${columnLetter(COLUMN_COUNT - 1)}${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A3" sqref="A3"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  ${cols}
  <sheetData>
    <row r="1">${HEADER_COLUMNS.map((value, index) => textCell(`${columnLetter(index)}1`, value)).join('')}</row>
    <row r="2">${ACCOUNT_COLUMNS.map((value, index) => textCell(`${columnLetter(index)}2`, value)).join('')}</row>
    ${body.join('')}
  </sheetData>
</worksheet>`;
}

export function buildJournalWorkbook(rows) {
  return buildXlsx([{ name: ACCURATE_SHEET_NAME, rawXml: journalSheetXml(rows) }]);
}

export function journalFileName({ branch, dates, mode }) {
  const sorted = [...new Set(dates)].sort();
  const suffix = mode === 'single' ? '_gabung' : '';
  if (sorted.length === 1) return `journal-accurate-${branch}-${sorted[0]}${suffix}.xlsx`;
  return `journal-accurate-${branch}-${sorted[0]}_${sorted[sorted.length - 1]}${suffix}.xlsx`;
}
