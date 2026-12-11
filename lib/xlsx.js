// Generator XLSX minimal tanpa dependensi.
// Mendukung beberapa sheet, header berwarna, border, angka, rumus SUM dengan
// nilai cache, dan freeze header.
//
// sheets: [{ name, headers: string[], rows: (string|number|{formula,value})[][], totalRows?: number[] }]
// Mengembalikan Uint8Array berisi file .xlsx (ZIP store-only).

import { THEME_XML } from './xlsx-theme.js';

const encoder = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function columnLetter(index) {
  let value = index + 1;
  let result = '';
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function safeSheetName(name, used) {
  let base = String(name ?? '')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '');

  if (!base) base = 'Sheet';
  base = base.slice(0, 31);

  let candidate = base;
  let counter = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }

  used.add(candidate.toLowerCase());
  return candidate;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="5">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="_(* #,##0_);_(* (#,##0);_(* -??_);_(@_)"/>
    <numFmt numFmtId="166" formatCode="dd/mm/yyyy"/>
    <numFmt numFmtId="167" formatCode="#,##0.00"/>
    <numFmt numFmtId="168" formatCode="#,##0.##"/>
  </numFmts>
  <fonts count="7">
    <font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><sz val="11"/><color rgb="FF9C0006"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="12"/><color rgb="FF1F4E3D"/><name val="Calibri"/><family val="2"/></font>
    <font><sz val="11"/><color rgb="FFFF0000"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="13">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F4E3D"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE8F0EB"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFCE4EC"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFB4C6E7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFE598"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFCDEBD4"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFCFE3F7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFBE6B8"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2D5F2"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFC8E6E2"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="4">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD9D9D9"/></left>
      <right style="thin"><color rgb="FFD9D9D9"/></right>
      <top style="thin"><color rgb="FFD9D9D9"/></top>
      <bottom style="thin"><color rgb="FFD9D9D9"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left/><right/><top/>
      <bottom style="thin"><color rgb="FF000000"/></bottom>
      <diagonal/>
    </border>
    <border>
      <left style="thin"><color rgb="FF000000"/></left>
      <right style="thin"><color rgb="FF000000"/></right>
      <top style="thin"><color rgb="FF000000"/></top>
      <bottom style="thin"><color rgb="FF000000"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="53">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="3" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="2" fillId="6" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="2" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="5" borderId="2" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="166" fontId="2" fillId="6" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="3" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="3" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="5" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="0" fillId="5" borderId="3" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="165" fontId="6" fillId="0" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="general" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="168" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="7" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="8" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="8" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="9" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="9" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="10" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="10" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="11" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="11" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="12" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="12" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="12" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  <dxfs count="1">
    <dxf>
      <font><color rgb="FF9C0006"/></font>
      <fill><patternFill patternType="solid"><fgColor rgb="FFFCE4EC"/><bgColor indexed="64"/></patternFill></fill>
    </dxf>
  </dxfs>
</styleSheet>`;

// Indeks style yang dipakai sheet mentah (rawXml).
export const STYLES = {
  default: 0,
  header: 1,
  text: 2,
  number: 3,
  totalText: 4,
  totalNumber: 5,
  highlightText: 6,
  highlightNumber: 7,
  title: 8,
  subtitle: 9,
  metaLabel: 10,
  metaNumber: 11,
  dailyHeader: 12,
  dailyDate: 13,
  dailyText: 14,
  dailyMoney: 15,
  dailyBranch: 16,
  dailyTotalLabel: 17,
  dailyTotalMoney: 18,
  dailyRedMoney: 19,
  dailyRedText: 20,
  dailyHeaderFull: 21,
  dailyDateFull: 22,
  dailyTextFull: 23,
  dailyMoneyFull: 24,
  dailyBranchFull: 25,
  dailyTotalLabelFull: 26,
  dailyTotalMoneyFull: 27,
  dailyRedMoneyFull: 28,
  dailyRedTextFull: 29,
  money: 32,
  dateBand: 49,
  zebraText: 50,
  zebraMoney: 51,
  zebraNumber: 52
};

// Gaya tambahan untuk template impor jurnal Accurate: teks polos tanpa border,
// tanggal Excel dengan format dd/mm/yyyy, nominal dua desimal.
export const JOURNAL_STYLES = { text: 30, date: 31, money: 32 };

// Pasangan style teks/angka untuk blok tanggal. Dipakai lewat opsi
// rowStyles supaya tiap tanggal bisa punya warna latar kalem yang berbeda.
export const BLOCK_STYLES = [
  { text: 39, number: 40 }, // hijau
  { text: 41, number: 42 }, // biru
  { text: 43, number: 44 }, // kuning pucat
  { text: 45, number: 46 }, // ungu pucat
  { text: 47, number: 48 } // teal pucat
];

function sheetXml(sheet) {
  const headers = sheet.headers ?? [];
  const rows = sheet.rows ?? [];
  const topRows = sheet.topRows ?? [];
  const totalRows = new Set(sheet.totalRows ?? []);
  const highlightRows = new Set(sheet.highlightRows ?? []);
  const rowStyles = sheet.rowStyles instanceof Map ? sheet.rowStyles : null;
  const moneyColumns = new Set(sheet.moneyColumns ?? []);
  const numericColumns = new Set();

  // Sel boleh berupa angka/teks biasa atau { formula, value } untuk rumus
  // Excel dengan nilai cache, supaya tetap terbaca di penampil tanpa hitung ulang.
  const rawValue = (value) => (value && typeof value === 'object' ? value.value : value);
  const isNumber = (value) => {
    const raw = rawValue(value);
    return typeof raw === 'number' && Number.isFinite(raw);
  };

  for (const row of rows) {
    row.forEach((value, index) => {
      if (isNumber(value)) numericColumns.add(index);
    });
  }

  const lastColumn = columnLetter(Math.max(headers.length - 1, 0));
  const headerRow = topRows.length + 1;
  const lastDataRow = headerRow + rows.length;

  const widths = headers.map((header, index) => {
    let max = String(header ?? '').length;
    for (const row of rows) {
      const raw = rawValue(row[index]);
      const text = typeof raw === 'number' ? raw.toLocaleString('id-ID') : String(raw ?? '');
      max = Math.max(max, text.length);
    }
    for (const top of topRows) {
      if (top.style === 'title') continue;
      if (index === 0 && top.text) max = Math.max(max, String(top.text).length);
      if (index === 1 && top.value !== undefined && top.value !== null) {
        const raw = rawValue(top.value);
        const text = typeof raw === 'number' ? raw.toLocaleString('id-ID') : String(raw ?? '');
        max = Math.max(max, text.length);
      }
    }
    // Kolom uang butuh ruang ekstra untuk format #,##0.00 dan panah filter.
    const extra = moneyColumns.has(index) ? 5 : 2;
    return Math.min(Math.max(max + extra, 8), 60);
  });

  const cell = (reference, value, style) => {
    if (value && typeof value === 'object' && typeof value.formula === 'string') {
      const cached = isNumber(value) ? `<v>${rawValue(value)}</v>` : '';
      return `<c r="${reference}" s="${style}"><f>${escapeXml(value.formula)}</f>${cached}</c>`;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return `<c r="${reference}" s="${style}"><v>${value}</v></c>`;
    }
    const text = String(value ?? '');
    if (!text) return `<c r="${reference}" s="${style}"/>`;
    return `<c r="${reference}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
  };

  const topXml = topRows
    .map((top, index) => {
      const rowNumber = index + 1;
      if (
        top.style === 'spacer' ||
        (!Array.isArray(top.cells) && !top.text && (top.value === undefined || top.value === null))
      ) {
        return `<row r="${rowNumber}"/>`;
      }

      const cells = [];
      if (Array.isArray(top.cells)) {
        // Baris meta dengan sel di kolom tertentu, mis. nomor tanggal di atas
        // pasangan kolom gross/profit.
        for (const entry of top.cells) {
          const reference = `${columnLetter(entry.column ?? 0)}${rowNumber}`;
          cells.push(
            `<c r="${reference}" s="${entry.style ?? 10}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
              String(entry.text ?? '')
            )}</t></is></c>`
          );
        }
      } else if (top.text) {
        const style = top.style === 'title' ? 8 : top.style === 'subtitle' ? 9 : 10;
        cells.push(
          `<c r="A${rowNumber}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(
            top.text
          )}</t></is></c>`
        );

        // Isi sel lain di baris judul supaya warna banner menutup seluruh lebar.
        if (top.style === 'title') {
          for (let column = 1; column < headers.length; column += 1) {
            cells.push(`<c r="${columnLetter(column)}${rowNumber}" s="8"/>`);
          }
        }
      }
      if (top.value !== undefined && top.value !== null) {
        const style = isNumber(top.value) ? 11 : 9;
        cells.push(cell(`B${rowNumber}`, top.value, style));
      }

      const attributes = top.style === 'title' ? ' ht="24" customHeight="1"' : '';
      return `<row r="${rowNumber}"${attributes}>${cells.join('')}</row>`;
    })
    .join('');

  const headerXml = `<row r="${headerRow}" ht="20" customHeight="1">${headers
    .map((header, index) => cell(`${columnLetter(index)}${headerRow}`, header, 1))
    .join('')}</row>`;

  const bodyXml = rows
    .map((row, rowIndex) => {
      const rowNumber = headerRow + 1 + rowIndex;
      const isTotal = totalRows.has(rowIndex);
      const isHighlighted = highlightRows.has(rowIndex);
      const cells = headers
        .map((_, index) => {
          const numeric = numericColumns.has(index);
          let style = numeric ? (moneyColumns.has(index) ? STYLES.money : 3) : 2;
          const blockStyle = rowStyles?.get(rowIndex);
          if (blockStyle) {
            style = numeric
              ? moneyColumns.has(index)
                ? blockStyle.money ?? blockStyle.number
                : blockStyle.number
              : blockStyle.text;
          }
          if (isTotal) style = numeric ? 5 : 4;
          else if (isHighlighted) style = numeric ? 7 : 6;
          return cell(`${columnLetter(index)}${rowNumber}`, row[index] ?? '', style);
        })
        .join('');
      return `<row r="${rowNumber}">${cells}</row>`;
    })
    .join('');

  const dimension = `A1:${lastColumn}${Math.max(lastDataRow, 1)}`;
  const cols = `<cols>${widths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join('')}</cols>`;
  const autoFilter = rows.length ? `<autoFilter ref="A${headerRow}:${lastColumn}${lastDataRow}"/>` : '';
  const merges = Array.isArray(sheet.merges) ? sheet.merges.slice() : [];
  if (topRows[0]?.style === 'title') merges.unshift(`A1:${lastColumn}1`);
  const mergeCells = merges.length
    ? `<mergeCells count="${merges.length}">${merges.map((ref) => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="${dimension}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${
    headerRow + 1
  }" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${
    headerRow + 1
  }" sqref="A${headerRow + 1}"/></sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  ${cols}
  <sheetData>${topXml}${headerXml}${bodyXml}</sheetData>
  ${autoFilter}
  ${mergeCells}
</worksheet>`;
}

function writeZip(entries) {
  const localChunks = [];
  const centralEntries = [];
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  let offset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = entry.data;
    const method = entry.compressed ? 8 : 0;
    const payload = entry.compressed ?? data;
    const crc = crc32(data);

    const local = new Uint8Array(30 + name.length + payload.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 0x0800, true);
    view.setUint16(8, method, true);
    view.setUint16(10, dosTime, true);
    view.setUint16(12, dosDate, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, payload.length, true);
    view.setUint32(22, data.length, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(payload, 30 + name.length);

    localChunks.push(local);
    centralEntries.push({
      name,
      crc,
      method,
      compressedSize: payload.length,
      size: data.length,
      offset
    });
    offset += local.length;
  }

  const centralChunks = [];
  let centralSize = 0;

  for (const entry of centralEntries) {
    const header = new Uint8Array(46 + entry.name.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x02014b50, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, 20, true);
    view.setUint16(8, 0x0800, true);
    view.setUint16(10, entry.method, true);
    view.setUint16(12, dosTime, true);
    view.setUint16(14, dosDate, true);
    view.setUint32(16, entry.crc, true);
    view.setUint32(20, entry.compressedSize, true);
    view.setUint32(24, entry.size, true);
    view.setUint16(28, entry.name.length, true);
    view.setUint16(30, 0, true);
    view.setUint16(32, 0, true);
    view.setUint16(34, 0, true);
    view.setUint16(36, 0, true);
    view.setUint32(38, 0, true);
    view.setUint32(42, entry.offset, true);
    header.set(entry.name, 46);

    centralChunks.push(header);
    centralSize += header.length;
  }

  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(4, 0, true);
  endView.setUint16(6, 0, true);
  endView.setUint16(8, centralEntries.length, true);
  endView.setUint16(10, centralEntries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  endView.setUint16(20, 0, true);

  const total = localChunks.reduce((sum, chunk) => sum + chunk.length, 0) + centralSize + end.length;
  const output = new Uint8Array(total);
  let position = 0;
  for (const chunk of localChunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  for (const chunk of centralChunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  output.set(end, position);

  return output;
}

function toBytes(data) {
  return typeof data === 'string' ? encoder.encode(data) : data;
}

function zip(files) {
  return writeZip(files.map((file) => ({ name: file.name, data: toBytes(file.data) })));
}

async function deflateRaw(data) {
  const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function zipCompressed(files) {
  const entries = [];

  for (const file of files) {
    const data = toBytes(file.data);
    let compressed = null;

    if (data.length > 512 && typeof CompressionStream === 'function') {
      try {
        const candidate = await deflateRaw(data);
        if (candidate.length < data.length) compressed = candidate;
      } catch {
        compressed = null;
      }
    }

    entries.push({ name: file.name, data, compressed });
  }

  return writeZip(entries);
}

function packageFiles(sheets, options) {
  if (!Array.isArray(sheets) || !sheets.length) throw new Error('Tidak ada sheet untuk diunduh.');

  const usedNames = new Set();
  const prepared = sheets.map((sheet) => ({
    ...sheet,
    safeName: safeSheetName(sheet.name, usedNames)
  }));

  const stylesXml = options.stylesXml ?? STYLES_XML;
  const sharedStringsXml = options.sharedStringsXml ?? '';
  const hasSharedStrings = Boolean(sharedStringsXml);
  // PivotTable native opsional (mis. disalin dari template): definisi cache
  // dan tabel pivot verbatim + relasi workbook/sheet yang menyertainya.
  // Pemanggil bertanggung jawab atas isi XML-nya (termasuk cacheId yang sama
  // antara pivotCaches dan pivotTableDefinition).
  const pivot = options.pivotCache ?? null;
  if (pivot && !(pivot.sheetIndex >= 0 && pivot.sheetIndex < prepared.length)) {
    throw new Error('Indeks sheet pivot tidak valid.');
  }
  const pivotRelId = pivot ? prepared.length + 2 + (hasSharedStrings ? 2 : 1) : 0;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${
    hasSharedStrings
      ? '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
      : ''
  }
  ${
    pivot
      ? '<Override PartName="/xl/pivotCache/pivotCacheDefinition1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotCacheDefinition+xml"/>\n  <Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.pivotTable+xml"/>'
      : ''
  }
  ${prepared
    .map(
      (_, index) =>
        `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>${prepared
    .map(
      (sheet, index) =>
        `<sheet name="${escapeXml(sheet.safeName)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`
    )
    .join('')}</sheets>
  ${
    Array.isArray(options.definedNames) && options.definedNames.length
      ? `<definedNames>${options.definedNames
          .map(
            (item) =>
              `<definedName${item.hidden ? ' hidden="1"' : ''}${
                item.localSheetId === undefined ? '' : ` localSheetId="${item.localSheetId}"`
              } name="${escapeXml(item.name)}">${escapeXml(item.value)}</definedName>`
          )
          .join('')}</definedNames>`
      : ''
  }
  <calcPr calcId="0" fullCalcOnLoad="1"/>
  ${
    pivot
      ? `<pivotCaches><pivotCache cacheId="${pivot.cacheId ?? 5}" r:id="rId${pivotRelId}"/></pivotCaches>`
      : ''
  }
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${prepared
    .map(
      (_, index) =>
        `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`
    )
    .join('')}
  <Relationship Id="rId${prepared.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId${prepared.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
  ${
    hasSharedStrings
      ? `<Relationship Id="rId${prepared.length + 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>`
      : ''
  }
  ${
    pivot
      ? `<Relationship Id="rId${pivotRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition" Target="pivotCache/pivotCacheDefinition1.xml"/>`
      : ''
  }
</Relationships>`;

  const files = [
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rootRels },
    { name: 'xl/workbook.xml', data: workbook },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
    { name: 'xl/styles.xml', data: stylesXml },
    { name: 'xl/theme/theme1.xml', data: THEME_XML }
  ];

  if (hasSharedStrings) files.push({ name: 'xl/sharedStrings.xml', data: sharedStringsXml });

  prepared.forEach((sheet, index) => {
    files.push({ name: `xl/worksheets/sheet${index + 1}.xml`, data: sheet.rawXml ?? sheetXml(sheet) });
  });

  if (pivot) {
    files.push({ name: 'xl/pivotCache/pivotCacheDefinition1.xml', data: pivot.cacheDefinitionXml });
    files.push({ name: 'xl/pivotTables/pivotTable1.xml', data: pivot.tableXml });
    files.push({
      name: 'xl/pivotTables/_rels/pivotTable1.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotCacheDefinition" Target="../pivotCache/pivotCacheDefinition1.xml"/></Relationships>',
    });
    files.push({
      name: `xl/worksheets/_rels/sheet${pivot.sheetIndex + 1}.xml.rels`,
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/pivotTable" Target="../pivotTables/pivotTable1.xml"/></Relationships>',
    });
  }

  return files;
}

export function buildXlsx(sheets, options = {}) {
  return zip(packageFiles(sheets, options));
}

// ZIP store-only dipakai juga oleh penulis DOCX audit: satu implementasi
// CRC32 + struktur ZIP untuk semua berkas Office yang dihasilkan di browser.
export function buildZip(files) {
  return zip(files);
}

// Sama seperti buildXlsx, tapi isi ZIP dikompresi DEFLATE (method 8) supaya
// ukuran file jauh lebih kecil. Dipakai untuk ekspor besar di browser.
export async function buildXlsxCompressed(sheets, options = {}) {
  return zipCompressed(packageFiles(sheets, options));
}
