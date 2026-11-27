// Ekspor Gross Profit ke XLSX:
// 1. Detail per tanggal — cabang di baris, tiap tanggal punya pasangan
//    kolom gross/profit, dengan nomor tanggal di baris atas.
// 2. Total selama rentang tanggal terpilih — No | cabang | gross | profit.
//    (Jika hanya satu tanggal / rentang tanggal sama, cukup sheet Detail per Tanggal).

import { buildXlsxCompressed, STYLES } from './xlsx.js';

export const GROSS_PROFIT_DETAIL_SHEET_NAME = 'Detail per Tanggal';
export const GROSS_PROFIT_TOTAL_SHEET_NAME = 'Total';

const round2 = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.round((number + Number.EPSILON) * 100) / 100 : 0;
};

const dayNumber = (date) => Number(String(date).slice(8, 10)) || String(date);

// Cabang tampil mengikuti urutan daftar cabang, tetapi Klender selalu di baris
// pertama sesuai permintaan tim finance.
const KLENDER = /klender/i;

function orderBranches(branches) {
  const first = [];
  const rest = [];
  for (const branch of branches) {
    (KLENDER.test(branch) ? first : rest).push(branch);
  }
  return [...first, ...rest];
}

// Baris zebra: baris data ganjil (indeks 1, 3, ...) diberi latar abu muda.
function zebraRows(count) {
  const map = new Map();
  for (let index = 1; index < count; index += 2) {
    map.set(index, {
      text: STYLES.zebraText,
      number: STYLES.zebraNumber,
      money: STYLES.zebraMoney
    });
  }
  return map;
}

const columnLetter = (index) => {
  let n = index + 1;
  let text = '';
  while (n > 0) {
    text = String.fromCharCode(65 + ((n - 1) % 26)) + text;
    n = Math.floor((n - 1) / 26);
  }
  return text;
};

// sections: [{ date: '2026-11-18', rows: [{ branch, gross, profit }] }]
export async function buildGrossProfitWorkbook(sections, { from, to, singleSheet } = {}) {
  const usable = (Array.isArray(sections) ? sections : []).filter(
    (section) => Array.isArray(section?.rows) && section.rows.length
  );

  if (!usable.length) {
    throw new Error('Belum ada baris Gross Profit untuk diekspor.');
  }

  const dates = [];
  const seenBranches = [];
  const values = new Map();

  for (const section of usable) {
    if (!dates.includes(section.date)) dates.push(section.date);
    for (const row of section.rows) {
      const branch = String(row.branch ?? '').trim();
      if (!seenBranches.includes(branch)) seenBranches.push(branch);

      const key = `${section.date}\u0000${branch}`;
      const entry = values.get(key) ?? { gross: 0, profit: 0 };
      entry.gross += Number(row.gross || 0);
      entry.profit += Number(row.profit || 0);
      values.set(key, entry);
    }
  }

  dates.sort();
  const branches = orderBranches(seenBranches);

  const detailHeaders = ['No', 'cabang', ...dates.flatMap(() => ['gross', 'profit'])];
  const detailRows = branches.map((branch, index) => [
    index + 1,
    branch,
    ...dates.flatMap((date) => {
      const entry = values.get(`${date}\u0000${branch}`);
      return entry ? [round2(entry.gross), round2(entry.profit)] : ['', ''];
    })
  ]);

  const totalRows = branches.map((branch, index) => {
    let gross = 0;
    let profit = 0;
    for (const date of dates) {
      const entry = values.get(`${date}\u0000${branch}`);
      if (entry) {
        gross += entry.gross;
        profit += entry.profit;
      }
    }
    return [index + 1, branch, round2(gross), round2(profit)];
  });

  const range =
    dates.length === 1
      ? `range date (${dayNumber(dates[0])})`
      : `range date (${dayNumber(dates[0])}-${dayNumber(dates[dates.length - 1])})`;

  const inputDates = new Set((Array.isArray(sections) ? sections : []).map((s) => s?.date).filter(Boolean));
  const isSingleDate =
    singleSheet !== undefined
      ? Boolean(singleSheet)
      : from && to
        ? from === to
        : inputDates.size <= 1;

  const sheets = [
    {
      name: GROSS_PROFIT_DETAIL_SHEET_NAME,
      headers: detailHeaders,
      topRows: [
        {
          cells: dates.map((date, index) => ({
            column: 2 + index * 2,
            text: String(dayNumber(date)),
            style: STYLES.dateBand
          }))
        }
      ],
      merges: dates.map((_, index) => {
        const first = columnLetter(2 + index * 2);
        const last = columnLetter(3 + index * 2);
        return `${first}1:${last}1`;
      }),
      rows: detailRows,
      rowStyles: zebraRows(detailRows.length),
      moneyColumns: dates.flatMap((_, index) => [2 + index * 2, 3 + index * 2])
    }
  ];

  if (!isSingleDate) {
    sheets.push({
      name: GROSS_PROFIT_TOTAL_SHEET_NAME,
      headers: ['No', 'cabang', 'gross', 'profit'],
      topRows: [{ cells: [{ column: 0, text: range, style: STYLES.dateBand }] }],
      merges: ['A1:D1'],
      rows: totalRows,
      rowStyles: zebraRows(totalRows.length),
      moneyColumns: [2, 3]
    });
  }

  return buildXlsxCompressed(sheets);
}

export function grossProfitFileName({ branches, from, to }) {
  const slug =
    branches.length === 1
      ? branches[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
      : 'semua-cabang';
  const range = from === to ? from : `${from}_${to}`;
  return `gross-profit-${slug}-${range}.xlsx`;
}
