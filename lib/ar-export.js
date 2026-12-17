// Menyusun workbook AR: sheet dashboard, sheet All Data gabungan semua
// cabang (opsional, untuk AR penjualan), dan satu sheet per cabang.
//
// columns mengikuti report.columns (Pelanggan, Nomor faktur, Tanggal, Total,
// Piutang, Pembayaran, Umur tagihan). Nilai uang diubah menjadi angka agar bisa
// dijumlahkan di Excel.

import { buildXlsx, columnLetter } from './xlsx.js';

export const parseIdNumber = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value ?? '').trim();
  if (!text) return 0;
  const number = Number(text.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(number) ? number : 0;
};

export const parseAge = (value) => {
  const match = /(\d+)/.exec(String(value ?? ''));
  return match ? Number(match[1]) : 0;
};

export const summarize = (rows, totalIndex, owingIndex, paymentIndex) => {
  let total = 0;
  let owing = 0;
  let payment = 0;

  for (const row of rows) {
    if (totalIndex >= 0) total += parseIdNumber(row[totalIndex]);
    if (owingIndex >= 0) owing += parseIdNumber(row[owingIndex]);
    if (paymentIndex >= 0) payment += parseIdNumber(row[paymentIndex]);
  }

  return { count: rows.length, total, owing, payment };
};

const addStats = (sum, item) => ({
  count: sum.count + item.count,
  total: sum.total + item.total,
  owing: sum.owing + item.owing,
  payment: sum.payment + item.payment
});

// AR ditarik H+1: tanggal di form adalah posisi data, tetapi label yang
// ditulis di Excel memakai tanggal tarik (tanggal form + 1 hari).
export function arDateLabel(iso, dayOffset = 1) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!match) return '';

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day + dayOffset));

  const dd = String(date.getUTCDate()).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${date.getUTCFullYear()}`;
}

// OOXML menyimpan rumus tanpa tanda "=" di depan.
const formulaCell = (value, expression) => ({ formula: String(expression).replace(/^=/, ''), value });

export function buildArWorkbook(columns, groups, options = {}) {
  const kind = options.kind === 'AP' ? 'AP' : 'AR';
  const useFormulas = options.formulas === true;
  const owingLabel = options.owingLabel || 'Piutang';
  const title = options.asOf ? `${kind} per tanggal ${options.asOf}` : kind;
  const totalIndex = columns.findIndex((column) => column.toLowerCase() === 'total');
  const owingIndex = columns.findIndex((column) => /piutang|utang/i.test(String(column)));
  const paymentIndex = columns.findIndex((column) => column.toLowerCase().includes('pembayaran'));
  const ageIndex = columns.findIndex((column) => column.toLowerCase().includes('umur'));
  const invoiceIndex = columns.findIndex((column) => /nomor|number/i.test(String(column)));
  const moneyColumns = new Set([totalIndex, owingIndex, paymentIndex].filter((index) => index >= 0));

  const totalCol = columnLetter(Math.max(totalIndex, 0));
  const owingCol = columnLetter(Math.max(owingIndex, 0));
  const paymentCol = columnLetter(Math.max(paymentIndex, 0));
  const ageCol = columnLetter(Math.max(ageIndex, 0));
  const invoiceCol = columnLetter(Math.max(invoiceIndex, 0));
  const quoted = (name) => `'${String(name).replace(/'/g, "''")}'`;
  const range = (name, col, first, last) => `${quoted(name)}!${col}${first}:${col}${last}`;
  const cell = (value, expression) => (useFormulas ? formulaCell(value, expression) : value);

  // Dashboard: 1 baris judul → header di baris 2 → data mulai baris 3.
  // Sheet cabang: 5 baris info → header di baris 6 → data mulai baris 7.
  const dashboardDataStart = 3;
  const branchDataStart = 7;
  const metas = groups.map((group) => ({
    first: branchDataStart,
    last: branchDataStart + Math.max(group.rows.length - 1, 0)
  }));

  const isOver30 = (row) => ageIndex >= 0 && parseAge(row[ageIndex]) > 30;

  const stats = groups.map((group) => ({
    name: group.name,
    ...summarize(group.rows, totalIndex, owingIndex, paymentIndex)
  }));
  const agedStats = groups.map((group) => {
    const rows = group.rows.filter(isOver30);
    return { name: group.name, ...summarize(rows, totalIndex, owingIndex, paymentIndex) };
  });

  // Kalau Pembayaran ditulis sebagai rumus Total − Piutang, nilai cache dan
  // ringkasan harus memakai hasil yang sama.
  if (useFormulas) {
    for (const item of [...stats, ...agedStats]) item.payment = item.total - item.owing;
  }

  const overall = stats.reduce(addStats, { count: 0, total: 0, owing: 0, payment: 0 });
  const agedOverall = agedStats.reduce(addStats, { count: 0, total: 0, owing: 0, payment: 0 });

  const mapRow = (row, rowIndex, meta) =>
    columns.map((_, index) => {
      if (index === paymentIndex && useFormulas) {
        const r = meta.first + rowIndex;
        return formulaCell(
          parseIdNumber(row[totalIndex]) - parseIdNumber(row[owingIndex]),
          `${totalCol}${r}-${owingCol}${r}`
        );
      }
      if (index === ageIndex && useFormulas) return parseAge(row[ageIndex]);
      if (moneyColumns.has(index)) return parseIdNumber(row[index]);
      return String(row[index] ?? '');
    });

  const headers = ['Cabang', 'Jumlah Faktur', 'Total', owingLabel, 'Pembayaran'];
  const toDashboardRows = (total, items, aged) => {
    const first = dashboardDataStart + 1;
    const last = first + items.length - 1;
    const sumAll = (value, col) => (items.length ? cell(value, `=SUM(${col}${first}:${col}${last})`) : value);

    const all = [
      'Semua Cabang',
      sumAll(total.count, 'B'),
      sumAll(total.total, 'C'),
      sumAll(total.owing, 'D'),
      sumAll(total.payment, 'E')
    ];

    const rows = items.map((item, index) => {
      const meta = metas[index];
      const name = groups[index].name;
      const ageRange = range(name, ageCol, meta.first, meta.last);
      const countExpr = aged
        ? `=COUNTIF(${ageRange},">30")`
        : `=COUNTA(${range(name, invoiceCol, meta.first, meta.last)})`;
      const sumExpr = (col) =>
        aged
          ? `=SUMIF(${ageRange},">30",${range(name, col, meta.first, meta.last)})`
          : `=SUM(${range(name, col, meta.first, meta.last)})`;

      return [
        item.name,
        cell(item.count, countExpr),
        cell(item.total, sumExpr(totalCol)),
        cell(item.owing, sumExpr(owingCol)),
        cell(item.payment, sumExpr(paymentCol))
      ];
    });

    return [all, ...rows];
  };

  // Sheet All Data: gabungan semua cabang dalam satu tabel. Kolom Cabang di
  // depan menggeser kolom data satu huruf dibanding sheet cabang; baris
  // mengikuti urutan cabang lalu urutan baris di sheet cabangnya.
  const allEntries = groups.flatMap((group) => group.rows.map((row) => ({ group, row })));
  const allFirst = branchDataStart;
  const allLast = branchDataStart + Math.max(allEntries.length - 1, 0);
  const allTotalCol = columnLetter(Math.max(totalIndex, 0) + 1);
  const allOwingCol = columnLetter(Math.max(owingIndex, 0) + 1);
  const allAgeCol = columnLetter(Math.max(ageIndex, 0) + 1);
  const allRows = allEntries.map((entry, rowIndex) => {
    const r = allFirst + rowIndex;
    const cells = columns.map((_, index) => {
      if (index === paymentIndex && useFormulas) {
        return formulaCell(
          parseIdNumber(entry.row[totalIndex]) - parseIdNumber(entry.row[owingIndex]),
          `${allTotalCol}${r}-${allOwingCol}${r}`
        );
      }
      if (index === ageIndex && useFormulas) return parseAge(entry.row[ageIndex]);
      if (moneyColumns.has(index)) return parseIdNumber(entry.row[index]);
      return String(entry.row[index] ?? '');
    });
    return [entry.group.name, ...cells];
  });
  const allHighlightRows = [];
  allEntries.forEach((entry, rowIndex) => {
    if (isOver30(entry.row)) allHighlightRows.push(rowIndex);
  });
  const allTotalMeta = allEntries.length
    ? cell(overall.owing, `=SUM(${allOwingCol}${allFirst}:${allOwingCol}${allLast})`)
    : overall.owing;
  const allAgedMeta = allEntries.length
    ? cell(
        agedOverall.owing,
        `=SUMIF(${allAgeCol}${allFirst}:${allAgeCol}${allLast},">30",${allOwingCol}${allFirst}:${allOwingCol}${allLast})`
      )
    : agedOverall.owing;
  const allDataSheet = {
    name: 'All Data',
    headers: ['Cabang', ...columns],
    topRows: [
      { text: title, style: 'title' },
      { text: 'Semua Cabang — Gabungan', style: 'subtitle' },
      { text: `Total ${kind}`, value: allTotalMeta, style: 'meta' },
      { text: `Total ${kind} > 30 hari`, value: allAgedMeta, style: 'meta' },
      { style: 'spacer' }
    ],
    rows: allRows,
    highlightRows: allHighlightRows
  };

  return buildXlsx([
    {
      name: `Dashboard ${kind}`,
      headers,
      topRows: [{ text: title, style: 'title' }],
      rows: toDashboardRows(overall, stats, false),
      totalRows: [0]
    },
    {
      name: `Dashboard ${kind} > 30 Hari`,
      headers,
      topRows: [
        { text: title, style: 'title' },
        { text: 'Ringkasan faktur umur > 30 hari', style: 'subtitle' }
      ],
      rows: toDashboardRows(agedOverall, agedStats, true),
      totalRows: [0]
    },
    ...(options.allData ? [allDataSheet] : []),
    ...groups.map((group, index) => {
      const highlightRows = [];
      group.rows.forEach((row, rowIndex) => {
        if (isOver30(row)) highlightRows.push(rowIndex);
      });

      const meta = metas[index];
      const name = group.name;
      const ageRange = range(name, ageCol, meta.first, meta.last);
      const totalMeta = cell(
        stats[index].owing,
        `=SUM(${range(name, owingCol, meta.first, meta.last)})`
      );
      const agedMeta = cell(
        agedStats[index].owing,
        `=SUMIF(${ageRange},">30",${range(name, owingCol, meta.first, meta.last)})`
      );

      return {
        name: group.name,
        headers: columns,
        topRows: [
          { text: title, style: 'title' },
          { text: group.name, style: 'subtitle' },
          { text: `Total ${kind}`, value: totalMeta, style: 'meta' },
          { text: `Total ${kind} > 30 hari`, value: agedMeta, style: 'meta' },
          { style: 'spacer' }
        ],
        rows: group.rows.map((row, rowIndex) => mapRow(row, rowIndex, meta)),
        highlightRows
      };
    })
  ]);
}
