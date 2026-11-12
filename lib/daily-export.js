// Workbook Daily Kas & Bank.
//
// Sheet utama mengikuti layout Book1: blok per cabang dengan baris
// Kas Di Kasir, EDC, BSI OPS, QRIS, OV/AR, lalu TOTAL. Data Accurate diisi
// otomatis dari API, Data Actual dikosongkan, Selisih memakai formula dan
// diwarnai pink kalau berbeda.

import { buildXlsx, escapeXml, STYLES } from './xlsx.js';
import { COA_MAP } from './coa-map.js';

const ACCOUNT_ROWS = [
  { key: 'kas', label: 'Kas Di Kasir' },
  { key: 'edc', label: 'EDC' },
  { key: 'bsi', label: 'BSI OPS' },
  { key: 'qris', label: 'QRIS' },
  { key: 'ovAr', label: 'OV/AR' }
];

const note =
  'Data Accurate = SPY; QRIS termasuk PPY (pembelian). Isi Data Actual; Selisih dihitung otomatis.';

const cellText = (ref, value, style) => {
  const text = String(value ?? '');
  if (!text) return `<c r="${ref}" s="${style}"/>`;
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
};

const cellNumber = (ref, value, style) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number === 0) return `<c r="${ref}" s="${style}"/>`;
  return `<c r="${ref}" s="${style}"><v>${number}</v></c>`;
};

const cellFormula = (ref, formula, style) => `<c r="${ref}" s="${style}"><f>${escapeXml(formula)}</f></c>`;

function dailySheetXml(dateLabel, groups) {
  const rows = [];

  rows.push(
    `<row r="1" ht="24" customHeight="1">${['A', 'B', 'C', 'D', 'E', 'F', 'G']
      .map((column, index) =>
        index === 0
          ? cellText(`${column}1`, `Daily Kas & Bank — ${dateLabel}`, STYLES.title)
          : `<c r="${column}1" s="${STYLES.title}"/>`
      )
      .join('')}</row>`
  );
  rows.push(`<row r="2">${cellText('A2', note, STYLES.subtitle)}</row>`);
  rows.push('<row r="3"/>');

  const conditionalFormats = [];
  let row = 4;

  groups.forEach((group, groupIndex) => {
    const values = group.values ?? { kas: 0, edc: 0, bsi: 0, qris: 0, ovAr: 0 };
    const headerRow = row + 1;
    const firstAccountRow = row + 2;
    const totalRow = firstAccountRow + ACCOUNT_ROWS.length;

    rows.push(
      `<row r="${row}">${cellText(`B${row}`, 'Cabang', STYLES.metaLabel)}${cellText(
        `C${row}`,
        dateLabel,
        STYLES.metaLabel
      )}</row>`
    );

    rows.push(
      `<row r="${headerRow}" ht="20" customHeight="1">${cellText(
        `C${headerRow}`,
        'Akun',
        STYLES.header
      )}${cellText(`D${headerRow}`, 'Data Accurate', STYLES.header)}${cellText(
        `E${headerRow}`,
        'Data Actual',
        STYLES.header
      )}${cellText(`F${headerRow}`, 'Selisih', STYLES.header)}${cellText(
        `G${headerRow}`,
        'Keterangan',
        STYLES.header
      )}</row>`
    );

    ACCOUNT_ROWS.forEach((account, accountIndex) => {
      const accountRow = firstAccountRow + accountIndex;
      const isFirst = accountIndex === 0;
      const errorText = isFirst && group.error ? `Gagal: ${group.error.code ?? 'ACCURATE_UNKNOWN'}` : '';

      rows.push(
        `<row r="${accountRow}">${cellText(
          `B${accountRow}`,
          isFirst ? group.name : '',
          STYLES.metaLabel
        )}${cellText(`C${accountRow}`, account.label, STYLES.text)}${cellNumber(
          `D${accountRow}`,
          values[account.key],
          STYLES.number
        )}<c r="E${accountRow}" s="${STYLES.number}"/>${cellFormula(
          `F${accountRow}`,
          `IF(E${accountRow}="","",E${accountRow}-D${accountRow})`,
          STYLES.number
        )}${cellText(`G${accountRow}`, errorText, errorText ? STYLES.highlightText : STYLES.text)}</row>`
      );
    });

    rows.push(
      `<row r="${totalRow}">${cellText(`C${totalRow}`, 'TOTAL', STYLES.totalText)}${cellFormula(
        `D${totalRow}`,
        `IF(COUNT(D${firstAccountRow}:D${totalRow - 1})=0,"",SUM(D${firstAccountRow}:D${totalRow - 1}))`,
        STYLES.totalNumber
      )}${cellFormula(
        `E${totalRow}`,
        `IF(COUNT(E${firstAccountRow}:E${totalRow - 1})=0,"",SUM(E${firstAccountRow}:E${totalRow - 1}))`,
        STYLES.totalNumber
      )}${cellFormula(
        `F${totalRow}`,
        `IF(E${totalRow}="","",E${totalRow}-D${totalRow})`,
        STYLES.totalNumber
      )}<c r="G${totalRow}" s="${STYLES.totalText}"/></row>`
    );

    rows.push(`<row r="${totalRow + 1}"/>`);

    conditionalFormats.push(
      `<conditionalFormatting sqref="F${firstAccountRow}:F${totalRow}"><cfRule type="expression" dxfId="0" priority="${
        groupIndex + 1
      }"><formula>AND($E${firstAccountRow}&lt;&gt;"",$E${firstAccountRow}&lt;&gt;$D${firstAccountRow})</formula></cfRule></conditionalFormatting>`
    );

    row = totalRow + 2;
  });

  const lastRow = Math.max(row - 1, 3);
  const cols = `<cols>
    <col min="1" max="1" width="2"/>
    <col min="2" max="2" width="20"/>
    <col min="3" max="3" width="34"/>
    <col min="4" max="4" width="16"/>
    <col min="5" max="5" width="16"/>
    <col min="6" max="6" width="14"/>
    <col min="7" max="7" width="34"/>
  </cols>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:G${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  ${cols}
  <sheetData>${rows.join('')}</sheetData>
  <mergeCells count="2"><mergeCell ref="A1:G1"/><mergeCell ref="A2:G2"/></mergeCells>
  ${conditionalFormats.join('')}
</worksheet>`;
}

export function buildDailyWorkbook({ dateIso, dateLabel, groups }) {
  const label = dateLabel || dateIso || '';
  const sheetName = `Daily ${label.replace(/\//g, '-') || 'Kas Bank'}`;

  const valuesOf = (group) => group.values ?? { kas: 0, edc: 0, bsi: 0, qris: 0, ovAr: 0 };
  const totalOf = (values) => values.kas + values.edc + values.bsi + values.qris + values.ovAr;

  const summaryRows = groups.map((group) => {
    const values = valuesOf(group);
    return [group.name, values.kas, values.edc, values.bsi, values.qris, values.ovAr, totalOf(values)];
  });

  const totals = summaryRows.reduce(
    (sum, row) => [sum[0], sum[1] + row[1], sum[2] + row[2], sum[3] + row[3], sum[4] + row[4], sum[5] + row[5], sum[6] + row[6]],
    ['TOTAL', 0, 0, 0, 0, 0, 0]
  );
  summaryRows.push(totals);

  const mappingRows = [];
  for (const group of groups) {
    const coa = COA_MAP[group.id];
    if (!coa) continue;
    for (const [key, label] of [
      ['kas', 'Kas Di Kasir'],
      ['qris', 'QRIS'],
      ['edc', 'EDC'],
      ['bsi', 'BSI OPS'],
      ['ov', 'OV'],
      ['ar', 'AR']
    ]) {
      mappingRows.push([group.name, label, coa[key]?.code ?? '', coa[key]?.name ?? '']);
    }
  }

  return buildXlsx([
    {
      name: sheetName,
      rawXml: dailySheetXml(label, groups)
    },
    {
      name: 'Ringkasan',
      headers: ['Cabang', 'Kas Di Kasir', 'EDC', 'BSI OPS', 'QRIS', 'OV/AR', 'Total'],
      rows: summaryRows,
      totalRows: [summaryRows.length - 1]
    },
    {
      name: 'Mapping COA',
      headers: ['Cabang', 'Peran', 'Kode', 'Nama'],
      rows: mappingRows
    }
  ]);
}
