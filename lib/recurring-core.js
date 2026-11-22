// Logika murni Recurring Journal, disalin apa adanya dari
// Tools/Recurring-Journal/scripts/core.mjs Pandora Stack.

const MAX_MONTHS = 240;

function parseMonth(value, label) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(value || ''));
  if (!match) throw new Error(`${label} belum diisi.`);
  return Number(match[1]) * 12 + Number(match[2]) - 1;
}

export function monthEndDates(startMonth, untilMonth) {
  const start = parseMonth(startMonth, 'Bulan mulai');
  const count = parseMonth(untilMonth, 'Bulan akhir') - start + 1;
  if (count < 1) throw new Error('Bulan akhir lebih awal dari bulan mulai.');
  if (count > MAX_MONTHS) throw new Error(`Maksimal ${MAX_MONTHS} bulan per transaksi.`);

  const dates = [];
  for (let index = 0; index < count; index += 1) {
    const monthIndex = start + index;
    dates.push(new Date(Date.UTC(
      Math.floor(monthIndex / 12),
      (monthIndex % 12) + 1,
      0
    )).toISOString().slice(0, 10));
  }
  return dates;
}

export function validateTransaction(tx, accounts) {
  const codes = new Set(accounts.accounts.map((account) => account.code));
  if (!String(tx.memo || '').trim()) throw new Error('Keterangan wajib diisi.');
  if (!codes.has(tx.debit)) throw new Error(`COA debit ${tx.debit || '-'} tidak ada di cabang ini.`);
  if (!codes.has(tx.credit)) throw new Error(`COA kredit ${tx.credit || '-'} tidak ada di cabang ini.`);
  if (tx.debit === tx.credit) throw new Error('COA debit dan kredit tidak boleh sama.');
  if (!Number.isFinite(tx.amount) || tx.amount <= 0) throw new Error('Nominal harus lebih dari 0.');
}

export function displayDate(iso) {
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

export function buildRows(entries) {
  const groupKey = ({ tx }) => `${tx.memo}||${tx.debit}||${tx.credit}||${tx.amount}`;
  const groupCount = new Map();
  const groupIndex = new Map();
  for (const entry of entries) {
    const key = groupKey(entry);
    groupCount.set(key, (groupCount.get(key) || 0) + 1);
    groupIndex.set(key, 0);
  }

  const rows = [];
  for (const { date, tx } of entries) {
    const key = groupKey({ tx });
    const total = groupCount.get(key);
    const number = (groupIndex.get(key) || 0) + 1;
    groupIndex.set(key, number);
    const label = total > 1 ? `${tx.memo} - ${number}/${total}` : tx.memo;

    rows.push(['HEADER', '', displayDate(date), '', label]);
    rows.push(['ACCOUNT', tx.debit, '', 'DEBIT', tx.amount, '', '', '', '', '', label]);
    rows.push(['ACCOUNT', tx.credit, '', 'CREDIT', tx.amount, '', '', '', '', '', label]);
  }
  return rows;
}
