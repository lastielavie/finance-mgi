// Generator baris & file TXT untuk template Mflash Care.
// Dipakai oleh tool MFlash Care dan Bulk Transfer supaya formatnya tidak beda.

import { OPS_ACCOUNTS, CARE_ACCOUNTS } from '../js/bulk-data.js';

export const CARE_HEADER_COLS = [
  'PAYMENT SUBJECT (50)', 'TRANSFER TYPE', 'SOURCE ACCT (16)', 'SOURCE ACCT (CCY) ',
  'BENEFICIARY COUNTRY ', 'BENEFICIARY TYPE ', 'DESTINATION', 'BENEFICIARY ACCT NAME ',
  'BENEFICIARY NOTIF EMAIL(100)', 'CREDIT AMOUNT CCY', 'AMOUNT', 'USING SPECIAL RATE',
  'TREASURY NUMBER', 'TRANSACTION TYPE', 'TRANSACTION PURPOSE CODE',
  'UNDERLTYING DOC. TYPE CODE', 'DOC. UNDERLYING CODE', 'BANK NAME', 'BANK CODE',
  'BENEFICIARY CITIZENSHIP', 'BENEFICIARY NATIONALITY', 'BENEFICIARY CATEGORY',
  'BENEFICIARY IDENTIFICATION TYPE', 'BENEFICIARY IDENTIFICATION NUMBER',
  'CITY', 'CHARGE TYPE', 'MESSAGE (65)', 'ADDITIONAL MESSAGE (16)'
];

export function careTokens(value) {
  return new Set(
    String(value ?? '')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token && !['mflash', 'flash', 'pt', 'mgi', 'cabang'].includes(token))
  );
}

export function findOpsAccount(value) {
  const tokens = careTokens(value);
  if (!tokens.size) return null;
  return OPS_ACCOUNTS.find((item) => {
    const accountTokens = careTokens(item.name);
    return [...accountTokens].every((token) => tokens.has(token))
      || [...tokens].every((token) => accountTokens.has(token));
  }) ?? null;
}

// amounts boleh Map maupun objek, key-nya kode rekening OPS.
function amountFor(amounts, code) {
  const raw = amounts instanceof Map ? amounts.get(code) : amounts?.[code];
  const amount = Number(raw ?? 0);
  return Number.isFinite(amount) && amount > 0 ? amount : '';
}

// Tiga transaksi per cabang: cabang > Cadangan Garansi, cabang > MMT, MMT > cabang.
export function buildCareRows(branches, amounts = {}) {
  const rows = [];
  let rowCounter = 0;
  const cadangan = CARE_ACCOUNTS.cadangan;
  const mmt = CARE_ACCOUNTS.mmt;
  const mmtSource = `${mmt.code} - ${mmt.name}`;

  for (const branch of branches ?? []) {
    const ops = findOpsAccount(branch?.name ?? branch?.id ?? branch?.code ?? branch);
    if (!ops) continue;

    const cabangSource = `${ops.code} - ${ops.name}`;
    const add = (destination, beneficiary, amount = '') => {
      rowCounter += 1;
      rows.push({
        id: rowCounter,
        group: ops.code,
        subject: 'MFLASH CARE',
        type: 'PB',
        srcAcct: cabangSource,
        dest: destination,
        benefName: beneficiary,
        bankName: 'BANK BSI',
        bankCode: '451',
        amount
      });
    };

    add(cadangan.code, cadangan.name, amountFor(amounts, ops.code));
    add(mmt.code, mmt.name);
    add(ops.code, ops.name);
    rows[rows.length - 1].srcAcct = mmtSource;
  }

  return rows;
}

export function normalizeCareRow(row) {
  const srcAcct = String(row?.srcAcct ?? '').split(' - ')[0].trim();
  const rawAmount = String(row?.amount ?? '').replace(/\./g, '');
  if (!srcAcct && !rawAmount) return null;
  return {
    subject: String(row.subject ?? '').substring(0, 50),
    type: String(row.type ?? ''),
    srcAcct,
    dest: String(row.dest ?? ''),
    benefName: String(row.benefName ?? ''),
    amount: rawAmount,
    bankName: String(row.bankName ?? ''),
    bankCode: String(row.bankCode ?? '')
  };
}

export function buildBulkTxt({ fileId = '', date = '', rows = [] }) {
  const allRows = rows.map(normalizeCareRow).filter(Boolean);
  const numRecord = allRows.length;
  const totalAmt = allRows.reduce((sum, row) => sum + (parseFloat(row.amount) || 0), 0);

  const lines = [];
  lines.push(`0|${fileId}|${date}|${numRecord}|${totalAmt}|`);
  lines.push(`0|${CARE_HEADER_COLS.join('|')}|`);
  allRows.forEach((row, index) => {
    const cols = [
      row.subject, row.type, row.srcAcct, 'IDR', 'ID',
      'BENEFICIARY ACCOUNT', row.dest, row.benefName, '',
      'IDR', row.amount, '', '', '', '', '', '',
      row.bankName, row.bankCode, 'R', 'W',
      '', '', '', 'JAKARTA', 'OUR', '', ''
    ];
    lines.push(`${index + 1}|${cols.join('|')}|`);
  });

  return { lines, text: lines.join('\n'), numRecord, totalAmt };
}
