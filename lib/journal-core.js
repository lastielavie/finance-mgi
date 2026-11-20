// Logika jurnal umum BSI.
//
// Murni hitungan: tidak tahu HTTP, tidak tahu DOM, tidak menyimpan apa pun.
// Dipakai halaman Jurnal di browser dan tes Node dengan modul yang sama,
// supaya angka di layar dan angka di file XLSX tidak mungkin berbeda.

export const SETTLEMENT_RULES = Object.freeze({
  edc: { netRate: 0.99, tolerance: 0.01, round: Math.round },
  qris: { netRate: 0.993, tolerance: 0.01, round: Math.round },
  belanja: { netRate: 1, tolerance: 0, round: (value) => value },
  setoranTunai: { netRate: 1, tolerance: 0, round: (value) => value },
  biayaAdmin: { netRate: 1, tolerance: 0, round: (value) => value }
});

export const SETTLEMENT_ORDER = ['qris', 'edc', 'belanja', 'setoranTunai', 'biayaAdmin'];

export const SETTLEMENT_LABELS = Object.freeze({
  qris: 'SETORAN QRIS',
  edc: 'SETORAN EDC',
  belanja: 'CASH FLOW BELANJA',
  setoranTunai: 'SETORAN TUNAI',
  biayaAdmin: 'BIAYA ADMIN'
});

// Peran akun dipakai bersama halaman Jurnal dan laporan Daily kas & bank.
// BSI_OPS wajib: itu akun bank yang menjadi lawan semua transaksi.
// KAS dipakai dua-duanya: "Kas di Kasir" untuk setoran tunai jurnal dan kolom kas daily.
export const JOURNAL_ROLES = ['BSI_OPS', 'EDC', 'QRIS', 'BELANJA', 'KAS', 'ADMIN_BANK'];
export const REQUIRED_ROLES = ['BSI_OPS'];

export function amountsEqual(left, right) {
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  return Math.abs(left - right) <= Number.EPSILON * scale * 4;
}

export function datePart(value) {
  return /^(\d{4}-\d{2}-\d{2})/.exec(String(value || ''))?.[1] || null;
}

export function formatDisplayDate(date) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
  if (!match) throw new Error('Tanggal jurnal tidak valid.');
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function normalizeDescription(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toUpperCase();
}

function assertPositiveAmount(value, label = 'Nominal') {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${label} harus berupa angka lebih dari nol.`);
  }
}

// ---------- kelompok tanggal ----------

// Mutasi BSI dari DOCX biasanya memuat beberapa hari sekaligus. Seperti
// Pandora, unggahan DOCX hanya diambil hari pertama (tanggal paling awal);
// hari lain diabaikan supaya satu file = satu jurnal.
export function selectFirstDate(rows) {
  const dated = rows
    .map(row => ({ ...row, date: datePart(row.dateTime) }))
    .filter(row => row.date);
  if (!dated.length) throw new Error('Mutasi tidak memuat tanggal transaksi yang valid.');
  const date = dated.reduce(
    (earliest, row) => (row.date < earliest ? row.date : earliest),
    dated[0].date
  );
  return { date, rows: dated.filter(row => row.date === date) };
}

export function groupTransactionsByDate(rows) {
  const groups = new Map();
  for (const row of rows) {
    const date = datePart(row.dateTime);
    if (!date) continue;
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push({ ...row, date });
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, dateRows]) => ({ date, rows: dateRows }));
}

// ---------- klasifikasi ----------

export function classifyTransactions(rows) {
  const result = { edc: [], qris: [], belanja: [], setoranTunai: [], biayaAdmin: [], ignored: [] };

  for (const row of rows) {
    const type = String(row.type || '').toUpperCase();
    const description = normalizeDescription(row.description);

    if (type === 'DB' && description.includes('BELANJA')) {
      result.belanja.push(row);
      continue;
    }

    const isBiayaAdmin =
      description.includes('BIAYA PEMINDAHBUKUAN') ||
      description.includes('BIAYA ADMINISTRASI') ||
      (type === 'DB' && (row.amount === 2500 || row.amount === 6500));
    if (type === 'DB' && isBiayaAdmin) {
      result.biayaAdmin.push(row);
      continue;
    }

    if (type === 'CR') {
      // NETZME adalah acquirer QRIS. Transfer "TRF Dari - 886 - MFlash" juga
      // setoran QRIS cabang MFlash. Nomor terminal EDC di statement BSI berupa
      // deretan angka panjang ("71813163..."), sedangkan referensi transfer
      // selalu diawali tanggal 8 angka lalu huruf ("20261117W2U5MA2NA - TRF ...").
      // Tanpa pemisahan itu, transfer masuk ikut dibaca sebagai setoran EDC.
      const isQris =
        description.includes('NETZME') ||
        /\b(?:QRIS|QR)\b/.test(description) ||
        /TRF DARI\s*-\s*886\s*-\s*MFLASH/.test(description);
      const isTransferReference = /^\d{8}[A-Za-z]/.test(description);
      const isEdc = (!isTransferReference && /^\d{16,}/.test(description))
        || /^ADMIN EDC\b/.test(description)
        || /\bEDC\b/.test(description);
      if (isQris) {
        result.qris.push(row);
        continue;
      }
      if (isEdc) {
        result.edc.push(row);
        continue;
      }
      if (description.startsWith('SETOR TUNAI') || description.includes('SETORAN TUNAI')) {
        result.setoranTunai.push(row);
        continue;
      }
    }

    result.ignored.push(row);
  }

  return result;
}

// ---------- settlement ----------

export function calculateSettlement(kind, transactions, manualGross) {
  const rule = SETTLEMENT_RULES[kind];
  if (!rule) throw new Error(`Kategori settlement tidak dikenal: ${kind}.`);
  if (!transactions.length) return null;

  let net = 0;
  for (const transaction of transactions) {
    assertPositiveAmount(transaction.amount);
    net += transaction.amount;
  }

  const rawGross = net / rule.netRate;
  const expectedGross = rule.round(rawGross);
  const rateMatches = Math.abs(rawGross - expectedGross) <= rule.tolerance;

  // Gross manual yang salah tidak dilempar sebagai error: kartu koreksinya
  // harus tetap tampil supaya bisa diperbaiki tanpa mengosongkan form.
  const waiting = (error, invalidGross) => ({
    kind,
    net,
    gross: null,
    admin: null,
    expectedGross,
    needsManualGross: true,
    invalidGross: invalidGross ?? null,
    error: error ?? null
  });

  if (rateMatches) {
    return {
      kind,
      net,
      gross: expectedGross,
      admin: expectedGross - net,
      needsManualGross: false,
      invalidGross: null,
      error: null
    };
  }

  if (manualGross === undefined || manualGross === null || manualGross === '') return waiting(null);

  const gross = Number(manualGross);
  if (!Number.isFinite(gross) || gross <= 0) return waiting('Gross manual harus angka lebih dari nol.', manualGross);
  if (gross < net) return waiting('Gross manual tidak boleh lebih kecil dari nominal masuk.', gross);

  return {
    kind,
    net,
    gross,
    admin: gross - net,
    needsManualGross: false,
    invalidGross: null,
    error: null
  };
}

export function settlementSummary(classified, manualGross = {}) {
  return SETTLEMENT_ORDER
    .map((kind) => {
      const transactions = classified[kind] ?? [];
      if (!transactions.length) return null;
      const settlement = calculateSettlement(kind, transactions, manualGross[kind]);
      return {
        ...settlement,
        label: SETTLEMENT_LABELS[kind],
        count: transactions.length,
        transactions
      };
    })
    .filter(Boolean);
}

// ---------- akun ----------

export function resolveAccounts({ branch, accounts, roles }) {
  if (!String(branch || '').trim()) throw new Error('Cabang belum dipilih.');
  if (!Array.isArray(accounts) || !accounts.length) {
    throw new Error('COA cabang belum termuat. Muat ulang COA lalu coba lagi.');
  }

  const byCode = new Map();
  for (const account of accounts) {
    const code = String(account.code ?? '').trim();
    const name = String(account.name ?? '').trim();
    if (!code || !name) throw new Error('Ada akun tanpa kode atau nama di COA.');
    if (byCode.has(code)) throw new Error(`Kode akun ganda di COA: ${code}.`);
    byCode.set(code, { code, name, isParent: Boolean(account.isParent) });
  }

  const resolved = { branch: String(branch).trim(), accounts: [...byCode.values()], missing: [] };

  for (const role of JOURNAL_ROLES) {
    const code = String(roles?.[role] ?? '').trim();
    const account = code ? byCode.get(code) : null;
    if (!account) {
      resolved[role] = null;
      resolved.missing.push(role);
      continue;
    }
    if (account.isParent) {
      throw new Error(`Peran ${role} memakai akun induk (${account.code} ${account.name}). Pilih akun detail.`);
    }
    resolved[role] = { code: account.code, name: account.name };
  }

  for (const role of REQUIRED_ROLES) {
    if (!resolved[role]) throw new Error(`Akun ${role} belum dipilih untuk cabang ini.`);
  }

  return resolved;
}

// ---------- jurnal ----------

export function buildJournalRows({ date, accounts, settlements = [], manualEntries = [] }) {
  const journalDate = formatDisplayDate(date);
  const rows = [];

  for (const settlement of settlements.filter(Boolean)) {
    const label = SETTLEMENT_LABELS[settlement.kind];
    if (!label) throw new Error(`Kategori settlement tidak dikenal: ${settlement.kind}.`);

    if (settlement.needsManualGross || settlement.gross === null || settlement.admin === null) {
      throw new Error(settlement.error ?? `${label} belum punya nominal gross.`);
    }
    assertPositiveAmount(settlement.net, 'Nominal masuk');
    assertPositiveAmount(settlement.gross, 'Gross');
    if (!Number.isFinite(settlement.admin) || settlement.admin < 0) {
      throw new Error('Biaya admin harus angka dan tidak boleh negatif.');
    }
    if (!amountsEqual(settlement.net + settlement.admin, settlement.gross)) {
      throw new Error(`Jurnal ${label} tidak balance.`);
    }

    const creditByKind = {
      edc: 'EDC',
      qris: 'QRIS',
      belanja: 'BSI_OPS',
      setoranTunai: 'KAS',
      biayaAdmin: 'BSI_OPS'
    };
    const debitByKind = {
      edc: 'BSI_OPS',
      qris: 'BSI_OPS',
      belanja: 'BELANJA',
      setoranTunai: 'BSI_OPS',
      biayaAdmin: 'ADMIN_BANK'
    };

    const debit = accounts[debitByKind[settlement.kind]];
    const credit = accounts[creditByKind[settlement.kind]];
    if (!debit || !credit) {
      throw new Error(`Akun peran ${settlement.kind.toUpperCase()} belum diatur.`);
    }

    const usesGross = settlement.kind === 'edc' || settlement.kind === 'qris';
    rows.push(['HEADER', '', journalDate, '', `${label} - ${journalDate}`]);
    rows.push(['ACCOUNT', debit.code, '', 'DEBIT', settlement.net, '', '', '', '', '', label]);
    if (usesGross && settlement.admin > 0) {
      if (!accounts.ADMIN_BANK) throw new Error('Akun ADMIN_BANK belum diatur, padahal ada biaya admin.');
      rows.push(['ACCOUNT', accounts.ADMIN_BANK.code, '', 'DEBIT', settlement.admin, '', '', '', '', '', 'BIAYA ADMIN']);
    }
    rows.push([
      'ACCOUNT', credit.code, '', 'CREDIT', usesGross ? settlement.gross : settlement.net,
      '', '', '', '', '', label
    ]);
  }

  for (const entry of manualEntries) {
    const type = String(entry.type || '').toUpperCase();
    if (type !== 'CR' && type !== 'DB') throw new Error('Tipe transaksi manual harus CR atau DB.');
    const isCredit = type === 'CR';
    assertPositiveAmount(entry.amount);

    const known = new Set(accounts.accounts.map((account) => account.code));
    const parents = new Set(accounts.accounts.filter((account) => account.isParent).map((account) => account.code));
    const code = String(entry.accountCode || '').trim();
    const splits = Array.isArray(entry.splits) ? entry.splits : [];

    const assertAccount = (candidate, label) => {
      if (!candidate) throw new Error(`${label} belum dipilih.`);
      if (!known.has(candidate)) throw new Error(`${label} (${candidate}) tidak ada di COA cabang ini.`);
      if (parents.has(candidate)) throw new Error(`${label} (${candidate}) akun induk. Pilih akun detail.`);
    };

    const memo = String(entry.memo || entry.description || 'JURNAL MANUAL').trim();
    rows.push(['HEADER', '', journalDate, '', memo]);

    if (splits.length) {
      const normalized = splits.map((split) => ({
        accountCode: String(split.accountCode || '').trim(),
        amount: Number(split.amount)
      }));
      for (const split of normalized) {
        assertPositiveAmount(split.amount, 'Nominal split');
        assertAccount(split.accountCode, 'Akun split');
      }
      const total = normalized.reduce((sum, split) => sum + split.amount, 0);
      if (!amountsEqual(total, entry.amount)) {
        throw new Error(`Total split ${total} tidak sama dengan nominal transaksi ${entry.amount}.`);
      }
      const bankRow = ['ACCOUNT', accounts.BSI_OPS.code, '', isCredit ? 'DEBIT' : 'CREDIT', entry.amount, '', '', '', '', '', memo];
      const splitRows = normalized.map((split) => [
        'ACCOUNT', split.accountCode, '', isCredit ? 'CREDIT' : 'DEBIT', split.amount, '', '', '', '', '', ''
      ]);
      rows.push(...(isCredit ? [bankRow, ...splitRows] : [...splitRows, bankRow]));
      continue;
    }

    assertAccount(code, 'Akun');
    rows.push(['ACCOUNT', isCredit ? accounts.BSI_OPS.code : code, '', 'DEBIT', entry.amount, '', '', '', '', '', memo]);
    rows.push(['ACCOUNT', isCredit ? code : accounts.BSI_OPS.code, '', 'CREDIT', entry.amount, '', '', '', '', '', memo]);
  }

  return rows;
}

// Jurnal manual: baris bebas yang tidak berasal dari mutasi bank. Dipakai
// untuk penyesuaian atau akrual yang tetap ikut template impor Accurate.
export function manualJournalTotals(lines = []) {
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    const amount = Number(line?.amount);
    if (!Number.isFinite(amount)) continue;
    const side = String(line?.side || '').toUpperCase();
    if (side === 'DB') debit += amount;
    if (side === 'CR') credit += amount;
  }
  return { debit, credit, balanced: debit > 0 && amountsEqual(debit, credit) };
}

export function manualJournalToRows(entry, accounts) {
  if (!accounts?.accounts?.length) {
    throw new Error('COA cabang belum siap, jurnal manual belum bisa disusun.');
  }

  const journalDate = formatDisplayDate(entry?.date);
  const memo = String(entry?.memo ?? '').trim() || 'JURNAL MANUAL';
  const lines = Array.isArray(entry?.lines) ? entry.lines : [];
  if (lines.length < 2) throw new Error('Jurnal manual butuh minimal dua baris.');

  const byCode = new Map(accounts.accounts.map((account) => [String(account.code), account]));
  const normalized = lines.map((line, index) => {
    const label = `Baris ${index + 1}`;
    const code = String(line?.accountCode ?? '').trim();
    if (!code) throw new Error(`${label}: akun belum dipilih.`);

    const account = byCode.get(code);
    if (!account) throw new Error(`${label}: akun ${code} tidak ada di COA cabang ini.`);
    if (account.isParent) throw new Error(`${label}: akun ${code} adalah akun induk. Pilih akun detail.`);

    const side = String(line?.side ?? '').toUpperCase();
    if (side !== 'DB' && side !== 'CR') throw new Error(`${label}: tipe harus Debit atau Kredit.`);

    const amount = Number(line?.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error(`${label}: nominal harus lebih dari nol.`);

    return { code, side, amount };
  });

  const { debit, credit, balanced } = manualJournalTotals(normalized);
  if (!balanced) {
    throw new Error(`Jurnal manual tidak balance: debit ${debit}, kredit ${credit}.`);
  }

  const rows = [['HEADER', '', journalDate, '', memo]];
  for (const line of normalized) {
    rows.push([
      'ACCOUNT',
      line.code,
      '',
      line.side === 'DB' ? 'DEBIT' : 'CREDIT',
      line.amount,
      '', '', '', '', '',
      memo
    ]);
  }
  return rows;
}

export function journalTotals(rows) {
  let debit = 0;
  let credit = 0;
  for (const row of rows) {
    if (row[0] !== 'ACCOUNT') continue;
    const amount = Number(row[4]) || 0;
    if (row[3] === 'DEBIT') debit += amount;
    if (row[3] === 'CREDIT') credit += amount;
  }
  return { debit, credit, balanced: amountsEqual(debit, credit) };
}

// Perubahan bersih akun bank di jurnal: masuk dikurangi keluar.
// Dipakai untuk mencocokkan dengan mutasi: selisih 0 berarti semua baris
// statement sudah terwakili di jurnal.
export function bankNetMovement(rows, bankCode) {
  let net = 0;
  for (const row of rows) {
    if (row[0] !== 'ACCOUNT' || row[1] !== bankCode) continue;
    const amount = Number(row[4]) || 0;
    if (row[3] === 'DEBIT') net += amount;
    if (row[3] === 'CREDIT') net -= amount;
  }
  return net;
}

export function statementNet(rows) {
  return rows.reduce((sum, row) => {
    const amount = Number(row.amount) || 0;
    return sum + (String(row.type).toUpperCase() === 'CR' ? amount : -amount);
  }, 0);
}

// ---------- siapkan baris ekspor ----------

function memoForHeader(memo) {
  const roles = [
    [/^(?:SETTLEMENT|SETORAN) EDC\b/i, 'SETORAN EDC'],
    [/^(?:SETTLEMENT|SETORAN) QRIS\b/i, 'SETORAN QRIS'],
    [/^CASH FLOW BELANJA\b/i, 'CASH FLOW BELANJA'],
    [/^SETORAN TUNAI\b/i, 'SETORAN TUNAI'],
    [/^BIAYA ADMIN\b/i, 'BIAYA ADMIN']
  ];
  return roles.find(([pattern]) => pattern.test(memo))?.[1] || memo;
}

// mode 'multi'  : satu HEADER per kategori (default, sama seperti tool lama)
// mode 'single' : satu HEADER per tanggal, semua baris akun di bawahnya
export function prepareExportRows(rows, mode = 'multi', date = '') {
  if (!Array.isArray(rows) || !rows.length) throw new Error('Belum ada jurnal untuk diekspor.');

  let currentMemo = '';
  const accountRows = [];
  const output = [];

  for (const row of rows) {
    if (row[0] === 'HEADER') {
      currentMemo = memoForHeader(String(row[4] || '').trim());
      output.push([...row]);
      continue;
    }
    if (row[0] !== 'ACCOUNT') continue;
    const accountRow = [...row];
    while (accountRow.length < 11) accountRow.push('');
    accountRow[10] = accountRow[10] || currentMemo;
    accountRows.push(accountRow);
    output.push(accountRow);
  }

  if (mode !== 'single') return output;
  if (!accountRows.length) throw new Error('Belum ada baris akun untuk diekspor.');
  return [['HEADER', '', formatDisplayDate(date), '', `JURNAL ${formatDisplayDate(date)}`], ...accountRows];
}

// ---------- kalkulator proporsi ----------
//
// Alat terpisah di Pandora ("Calculator"): biaya bersama dibagi ke beberapa
// cabang. Tempelannya bebas format; angka terakhir di tiap baris dianggap
// nominal, sedangkan baris judul dan baris "Total" dilewati. Pembagiannya
// mengikuti alat aslinya: tiap baris dibulatkan, baris terakhir menyerap sisa
// supaya jumlah semua bagian sama dengan biaya per cabang.

function lastAmountInLine(line) {
  const pattern = /(?:Rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d+)(?=\D|$)/gi;
  const matches = [...line.matchAll(pattern)];
  const last = matches[matches.length - 1];
  return last ? { index: last.index, amount: last[1] } : null;
}

export function parseProportionInput(text) {
  const source = String(text ?? '');
  const branchMatch = source.match(/(\d+)\s*(?:cabang|branches?)/i);
  const branches = Math.max(1, Number.parseInt(branchMatch?.[1] ?? '1', 10) || 1);
  const items = [];
  let total = 0;

  for (const raw of source.split('\n')) {
    const line = raw.replace(/\*/g, '').trim();
    if (!line) continue;
    if (/\b(?:cabang|branches?)\b/i.test(line) || /^total\b/i.test(line)) continue;

    const match = lastAmountInLine(line);
    if (!match) continue;
    const amount = Number.parseInt(match.amount.replace(/[.,]/g, ''), 10);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const name = line
      .slice(0, match.index)
      .replace(/(?:Rp\.?\s*)?$/i, '')
      .trim()
      .replace(/[:\-\u2013\u2014]+$/g, '')
      .trim() || 'Transaksi';
    items.push({ name, amount });
    total += amount;
  }

  return { branches, items, total };
}

export function proportionShares(items, total, branches) {
  const divisor = Math.max(1, Math.trunc(Number(branches) || 1));
  const perBranch = Math.ceil(total / divisor);
  let accumulated = 0;
  const shares = items.map((item, index) => {
    const share = index === items.length - 1
      ? perBranch - accumulated
      : Math.round(item.amount / divisor);
    accumulated += share;
    return {
      ...item,
      share,
      proportion: total > 0 ? (item.amount / total) * 100 : 0
    };
  });
  return { perBranch, shares };
}
