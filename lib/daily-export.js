// Workbook Daily Kas & Bank, mengikuti layout Book1.
//
// Satu sheet per tanggal. Blok per cabang: Cabang/date, header, 5 akun, TOTAL.
// Data Accurate dari API, Data Actual dikosongkan, Selisih memakai formula
// dengan font merah seperti Book1.

import { buildXlsx, escapeXml, STYLES } from './xlsx.js';

const ACCOUNT_ROWS = [
  { key: 'kas', label: 'Kas Di Kasir' },
  { key: 'edc', label: 'EDC' },
  { key: 'bsi', label: 'BSI OPS' },
  { key: 'qris', label: 'QRIS' },
  { key: 'ovAr', label: 'OV/AR' }
];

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

// Serial tanggal Excel (epoch 1899-12-30), supaya sel tanggal benar-benar date.
const excelDateSerial = (label) => {
  const [day, month, year] = String(label ?? '').split('/').map(Number);
  if (!day || !month || !year) return null;
  const utc = Date.UTC(year, month - 1, day);
  const serial = Math.floor((utc - Date.UTC(1899, 11, 30)) / 86400000);
  return Number.isFinite(serial) ? serial : null;
};

const cellDate = (ref, label, style) => {
  const serial = excelDateSerial(label);
  if (serial === null) return cellText(ref, label, style);
  return `<c r="${ref}" s="${style}"><v>${serial}</v></c>`;
};

function dailySheetXml(dateLabel, groups) {
  const rows = ['<row r="1" ht="14.25" customHeight="1"/>'];
  const merges = [];
  let row = 2;

  for (const group of groups) {
    const values = group.values ?? { kas: 0, edc: 0, bsi: 0, qris: 0, ovAr: 0 };
    const headerRow = row + 1;
    const firstAccountRow = row + 2;
    const totalRow = firstAccountRow + ACCOUNT_ROWS.length;

    merges.push(`B${row}:B${headerRow}`, `C${row}:G${row}`, `B${firstAccountRow}:B${totalRow}`);

    // Baris pembuka: Cabang (B, merge 2 baris) dan tanggal (C:G).
    rows.push(
      `<row r="${row}" ht="14.25" customHeight="1">${cellText(
        `B${row}`,
        'Cabang',
        STYLES.dailyHeaderFull
      )}${cellDate(`C${row}`, dateLabel, STYLES.dailyDateFull)}${['D', 'E', 'F', 'G']
        .map((column) => `<c r="${column}${row}" s="${STYLES.dailyDateFull}"/>`)
        .join('')}</row>`
    );

    // Header tabel.
    rows.push(
      `<row r="${headerRow}" ht="14.25" customHeight="1"><c r="B${headerRow}" s="${
        STYLES.dailyHeaderFull
      }"/>${cellText(`C${headerRow}`, 'Akun', STYLES.dailyHeaderFull)}${cellText(
        `D${headerRow}`,
        'Data Accurate',
        STYLES.dailyHeaderFull
      )}${cellText(`E${headerRow}`, 'Data Actual', STYLES.dailyHeaderFull)}${cellText(
        `F${headerRow}`,
        'Selisih',
        STYLES.dailyHeaderFull
      )}${cellText(`G${headerRow}`, 'Keterangan', STYLES.dailyHeaderFull)}</row>`
    );

    ACCOUNT_ROWS.forEach((account, accountIndex) => {
      const accountRow = firstAccountRow + accountIndex;
      const isFirst = accountIndex === 0;
      const errorText = isFirst && group.error ? `Gagal: ${group.error.code ?? 'ACCURATE_UNKNOWN'}` : '';

      rows.push(
        `<row r="${accountRow}" ht="14.25" customHeight="1">${
          isFirst
            ? cellText(`B${accountRow}`, group.name, STYLES.dailyBranchFull)
            : `<c r="B${accountRow}" s="${STYLES.dailyBranchFull}"/>`
        }${cellText(`C${accountRow}`, account.label, STYLES.dailyTextFull)}${cellNumber(
          `D${accountRow}`,
          values[account.key],
          STYLES.dailyMoneyFull
        )}<c r="E${accountRow}" s="${STYLES.dailyMoneyFull}"/>${cellFormula(
          `F${accountRow}`,
          `IF(E${accountRow}="","",E${accountRow}-D${accountRow})`,
          STYLES.dailyRedMoneyFull
        )}${cellText(`G${accountRow}`, errorText, STYLES.dailyRedTextFull)}</row>`
      );
    });

    rows.push(
      `<row r="${totalRow}" ht="14.25" customHeight="1"><c r="B${totalRow}" s="${
        STYLES.dailyBranchFull
      }"/>${cellText(`C${totalRow}`, 'TOTAL', STYLES.dailyTotalLabelFull)}${cellFormula(
        `D${totalRow}`,
        `IF(COUNT(D${firstAccountRow}:D${totalRow - 1})=0,"",SUM(D${firstAccountRow}:D${totalRow - 1}))`,
        STYLES.dailyTotalMoneyFull
      )}${cellFormula(
        `E${totalRow}`,
        `IF(COUNT(E${firstAccountRow}:E${totalRow - 1})=0,"",SUM(E${firstAccountRow}:E${totalRow - 1}))`,
        STYLES.dailyTotalMoneyFull
      )}${cellFormula(
        `F${totalRow}`,
        `IF(E${totalRow}="","",E${totalRow}-D${totalRow})`,
        STYLES.dailyRedMoneyFull
      )}${cellText(`G${totalRow}`, '', STYLES.dailyRedTextFull)}</row>`
    );

    row = totalRow + 1;
  }

  const lastRow = Math.max(row - 1, 1);
  const cols = `<cols>
    <col min="1" max="1" width="7.7109375" customWidth="1"/>
    <col min="2" max="2" width="16" customWidth="1"/>
    <col min="3" max="3" width="17.7109375" customWidth="1"/>
    <col min="4" max="6" width="16" customWidth="1"/>
    <col min="7" max="7" width="18.5703125" customWidth="1"/>
  </cols>`;
  const mergeXml = merges.length
    ? `<mergeCells count="${merges.length}">${merges
        .map((ref) => `<mergeCell ref="${ref}"/>`)
        .join('')}</mergeCells>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:G${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="15" customHeight="1"/>
  ${cols}
  <sheetData>${rows.join('')}</sheetData>
  ${mergeXml}
</worksheet>`;
}

const zeroValues = () => ({ kas: 0, edc: 0, bsi: 0, qris: 0, ovAr: 0 });

export function buildDailyWorkbook({ dates, groups, dateIso, dateLabel }) {
  const list = Array.isArray(dates) && dates.length ? dates : [];

  // Kompatibilitas pemanggilan lama (satu tanggal).
  if (!list.length) {
    const label = dateLabel || dateIso || '';
    return buildXlsx([{ name: label.slice(0, 2) || 'Daily', rawXml: dailySheetXml(label, groups) }]);
  }

  const dayParts = list.map((iso) => iso.slice(8, 10));
  const duplicateDays = new Set(dayParts).size !== dayParts.length;

  const sheets = list.map((iso) => {
    const label = iso.split('-').reverse().join('/');
    const dayGroups = groups.map((group) => {
      const day = group.days?.find((item) => item.date === iso);
      return {
        id: group.id,
        name: group.name,
        error: group.error,
        values: day?.values ?? zeroValues()
      };
    });
    const sheetName = duplicateDays ? `${iso.slice(8, 10)}-${iso.slice(5, 7)}` : iso.slice(8, 10);
    return { name: sheetName || 'Daily', rawXml: dailySheetXml(label, dayGroups) };
  });

  return buildXlsx(sheets);
}
