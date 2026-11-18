// Ekspor rincian faktur pembelian ke XLSX dengan format yang sama seperti
// file "Purchase MFlash" dari Accurate:
// sheet "Database", tanpa garis kisi, lebar kolom tetap, shared strings,
// tanggal sebagai serial Excel (dd mmm yyyy / d mmm yyyy), dan autofilter.

import { buildXlsxCompressed, columnLetter, escapeXml } from './xlsx.js';

export const PURCHASE_SHEET_NAME = 'Database';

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

// Lebar kolom persis seperti file contoh (satuan karakter Excel).
const COLUMN_WIDTHS = ['13.88', '11.0', '15.5', '31.5', '11.88', '39.13', '8.63', '9.13', '52.63', '17.13'];

// Indeks style pada PURCHASE_STYLES_XML.
const HEADER_STYLES = [1, 2, 3, 2, 3, 2, 2, 2, 2, 2];
const STYLE_TEXT = 2;
const STYLE_DATE_PADDED = 4;
const STYLE_DATE = 5;

// Style minimal tanpa fill/border, sama seperti file contoh. Hanya ada dua
// format angka: dd mmm yyyy untuk tanggal 1-9 dan d mmm yyyy untuk tanggal 10+.
const PURCHASE_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:x14ac="http://schemas.microsoft.com/office/spreadsheetml/2009/9/ac" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd mmm yyyy"/><numFmt numFmtId="165" formatCode="d mmm yyyy"/></numFmts><fonts count="4"><font><sz val="11.0"/><color theme="1"/><name val="Aptos Narrow"/><scheme val="minor"/></font><font><color rgb="FF1F1F1F"/><name val="Arial"/></font><font><color theme="1"/><name val="Aptos Narrow"/><scheme val="minor"/></font><font><color theme="1"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="lightGray"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf borderId="0" fillId="0" fontId="0" numFmtId="0" applyAlignment="1" applyFont="1"/></cellStyleXfs><cellXfs count="6"><xf borderId="0" fillId="0" fontId="0" numFmtId="0" xfId="0" applyAlignment="1" applyFont="1"><alignment readingOrder="0" shrinkToFit="0" vertical="bottom" wrapText="0"/></xf><xf borderId="0" fillId="0" fontId="1" numFmtId="0" xfId="0" applyAlignment="1" applyFont="1"><alignment readingOrder="0"/></xf><xf borderId="0" fillId="0" fontId="2" numFmtId="0" xfId="0" applyAlignment="1" applyFont="1"><alignment readingOrder="0"/></xf><xf borderId="0" fillId="0" fontId="3" numFmtId="0" xfId="0" applyAlignment="1" applyFont="1"><alignment readingOrder="0"/></xf><xf borderId="0" fillId="0" fontId="2" numFmtId="164" xfId="0" applyAlignment="1" applyFont="1" applyNumberFormat="1"><alignment readingOrder="0"/></xf><xf borderId="0" fillId="0" fontId="2" numFmtId="165" xfId="0" applyAlignment="1" applyFont="1" applyNumberFormat="1"><alignment readingOrder="0"/></xf></cellXfs><cellStyles count="1"><cellStyle xfId="0" name="Normal" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`;

// "2026-10-01" -> serial Excel (hari sejak 30/12/1899).
export function excelSerialFromIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.round(utc / 86400000 + 25569);
}

function needsSpacePreserve(text) {
  return /^\s|\s$|\s{2,}/.test(text);
}

function createSharedStrings() {
  const indexes = new Map();
  const values = [];
  let count = 0;

  const add = (value) => {
    const text = String(value ?? '');
    count += 1;
    const existing = indexes.get(text);
    if (existing !== undefined) return existing;
    const index = values.length;
    indexes.set(text, index);
    values.push(text);
    return index;
  };

  const toXml = () => {
    const items = values
      .map((text) => {
        const space = needsSpacePreserve(text) ? ' xml:space="preserve"' : '';
        return `<si><t${space}>${escapeXml(text)}</t></si>`;
      })
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${count}" uniqueCount="${values.length}">${items}</sst>`;
  };

  return { add, toXml };
}

function textCell(reference, value, sharedStrings, style = STYLE_TEXT) {
  const text = String(value ?? '');
  if (!text) return `<c r="${reference}" s="${style}"/>`;
  return `<c r="${reference}" s="${style}" t="s"><v>${sharedStrings.add(text)}</v></c>`;
}

function dateCell(reference, iso) {
  const serial = excelSerialFromIsoDate(iso);
  if (serial === null) return `<c r="${reference}" s="${STYLE_TEXT}"/>`;
  const day = Number(String(iso).slice(8, 10));
  const style = day < 10 ? STYLE_DATE_PADDED : STYLE_DATE;
  return `<c r="${reference}" s="${style}"><v>${serial}</v></c>`;
}

function numberCell(reference, value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return `<c r="${reference}" s="${STYLE_TEXT}"/>`;
  return `<c r="${reference}" s="${STYLE_TEXT}"><v>${amount}</v></c>`;
}

// Kode barang ditulis sebagai angka kalau memang hanya angka, sama seperti file
// Accurate; kode bercampur huruf (mis. "LCD-0062") tetap teks.
function codeCell(reference, value, sharedStrings) {
  const text = String(value ?? '');
  if (/^\d{1,15}$/.test(text)) return numberCell(reference, Number(text));
  return textCell(reference, text, sharedStrings);
}

function rowXml(rowNumber, row, sharedStrings) {
  const cells = [
    textCell(`A${rowNumber}`, row.branch, sharedStrings),
    dateCell(`B${rowNumber}`, row.date),
    textCell(`C${rowNumber}`, row.number, sharedStrings),
    textCell(`D${rowNumber}`, row.category, sharedStrings),
    codeCell(`E${rowNumber}`, row.code, sharedStrings),
    textCell(`F${rowNumber}`, row.name, sharedStrings),
    numberCell(`G${rowNumber}`, row.quantity),
    numberCell(`H${rowNumber}`, row.price),
    textCell(`I${rowNumber}`, row.vendor, sharedStrings),
    textCell(`J${rowNumber}`, row.status, sharedStrings)
  ];
  return `<row r="${rowNumber}">${cells.join('')}</row>`;
}

function purchaseSheetXml(rows, sharedStrings) {
  const header = PURCHASE_COLUMNS.map(
    (value, index) => textCell(`${columnLetter(index)}1`, value, sharedStrings, HEADER_STYLES[index])
  ).join('');

  const body = rows.map((row, index) => rowXml(index + 2, row, sharedStrings)).join('');
  const lastRow = rows.length + 1;

  const cols = `<cols>${COLUMN_WIDTHS.map(
    (width, index) =>
      `<col customWidth="1" min="${index + 1}" max="${index + 1}" width="${width}"/>`
  ).join('')}</cols>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetPr><outlinePr summaryBelow="0" summaryRight="0"/></sheetPr>
  <sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>
  <sheetFormatPr customHeight="1" defaultColWidth="12.63" defaultRowHeight="15.0"/>
  ${cols}
  <sheetData><row r="1">${header}</row>${body}</sheetData>
  <autoFilter ref="$A$1:$J$${lastRow}"/>
</worksheet>`;
}

export async function buildPurchaseWorkbook(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Belum ada baris faktur pembelian untuk diekspor.');

  const sharedStrings = createSharedStrings();
  const sheetXml = purchaseSheetXml(rows, sharedStrings);

  return buildXlsxCompressed([{ name: PURCHASE_SHEET_NAME, rawXml: sheetXml }], {
    stylesXml: PURCHASE_STYLES_XML,
    sharedStringsXml: sharedStrings.toXml(),
    definedNames: [
      {
        name: '_xlnm._FilterDatabase',
        localSheetId: 0,
        hidden: true,
        value: `${PURCHASE_SHEET_NAME}!$A$1:$J$${rows.length + 1}`
      }
    ]
  });
}

export function purchaseFileName({ branches, from, to }) {
  const slug =
    branches.length === 1
      ? branches[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      : 'semua-cabang';
  const range = from === to ? from : `${from}_${to}`;
  return `purchase-${slug}-${range}.xlsx`;
}
