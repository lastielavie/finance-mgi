// Ekspor rincian faktur pembelian ke XLSX dengan kolom yang sama seperti
// laporan Accurate / file "Purchase MFlash":
// Cabang, Tanggal, Nomor Faktur, Nama Kategori Barang, Kode Barang, Nama Barang,
// Kuantitas, @Harga, Pemasok, Status Pembayaran.

import { buildXlsx, columnLetter, escapeXml, PURCHASE_STYLES } from './xlsx.js';

export const PURCHASE_SHEET_NAME = 'Faktur Pembelian';

export const PURCHASE_COLUMNS = [
  'Cabang',
  'Tanggal',
  'Nomor Faktur',
  'Nama Kategori Barang',
  'Kode Barang',
  'Nama Barang',
  'Kuantitas',
  '@Harga',
  'Pemasok',
  'Status Pembayaran'
];

const COLUMN_WIDTHS = [16, 12, 20, 22, 11, 46, 11, 12, 24, 17];

// "2026-10-01" -> serial Excel (hari sejak 30/12/1899).
export function excelSerialFromIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round(utc / 86400000 + 25569);
}

function textCell(reference, value) {
  const text = String(value ?? '');
  if (!text) return `<c r="${reference}" s="${PURCHASE_STYLES.text}"/>`;
  return `<c r="${reference}" s="${PURCHASE_STYLES.text}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function dateCell(reference, iso) {
  const serial = excelSerialFromIsoDate(iso);
  if (serial === null) return textCell(reference, '');
  return `<c r="${reference}" s="${PURCHASE_STYLES.date}"><v>${serial}</v></c>`;
}

function numberCell(reference, value, style = PURCHASE_STYLES.decimal) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return textCell(reference, '');
  return `<c r="${reference}" s="${style}"><v>${amount}</v></c>`;
}

// Kode barang ditulis sebagai angka kalau memang hanya angka, sama seperti file
// Accurate; kode bercampur huruf (mis. "LCD-0062") tetap teks.
function codeCell(reference, value) {
  const text = String(value ?? '');
  if (/^\d{1,15}$/.test(text)) return numberCell(reference, Number(text), PURCHASE_STYLES.number);
  return textCell(reference, text);
}

function rowXml(rowNumber, row) {
  const cells = [
    textCell(`A${rowNumber}`, row.branch),
    dateCell(`B${rowNumber}`, row.date),
    textCell(`C${rowNumber}`, row.number),
    textCell(`D${rowNumber}`, row.category),
    codeCell(`E${rowNumber}`, row.code),
    textCell(`F${rowNumber}`, row.name),
    numberCell(`G${rowNumber}`, row.quantity),
    numberCell(`H${rowNumber}`, row.price),
    textCell(`I${rowNumber}`, row.vendor),
    textCell(`J${rowNumber}`, row.status)
  ];
  return `<row r="${rowNumber}">${cells.join('')}</row>`;
}

function purchaseSheetXml(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Belum ada baris faktur pembelian untuk diekspor.');

  const header = PURCHASE_COLUMNS.map(
    (value, index) =>
      `<c r="${columnLetter(index)}1" s="${PURCHASE_STYLES.header}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
        value
      )}</t></is></c>`
  ).join('');

  const body = rows.map((row, index) => rowXml(index + 2, row)).join('');
  const lastRow = rows.length + 1;

  const cols = `<cols>${COLUMN_WIDTHS.map(
    (width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`
  ).join('')}</cols>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${columnLetter(PURCHASE_COLUMNS.length - 1)}${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  ${cols}
  <sheetData><row r="1">${header}</row>${body}</sheetData>
  <autoFilter ref="A1:${columnLetter(PURCHASE_COLUMNS.length - 1)}${lastRow}"/>
</worksheet>`;
}

export function buildPurchaseWorkbook(rows) {
  return buildXlsx([{ name: PURCHASE_SHEET_NAME, rawXml: purchaseSheetXml(rows) }]);
}

export function purchaseFileName({ branches, from, to }) {
  const slug =
    branches.length === 1
      ? branches[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      : 'semua-cabang';
  const range = from === to ? from : `${from}_${to}`;
  return `purchase-${slug}-${range}.xlsx`;
}
