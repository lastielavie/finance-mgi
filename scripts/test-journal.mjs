// Tes logika jurnal dengan fixture nyata.
//
// Jalankan: node --test scripts/test-journal.mjs
//
// Fixture paste diambil dari mutasi BSI Jatimulya 15-16 Nov 2026, dan file DOCX
// asli ada di folder MEGA. Kalau file DOCX tidak ada (mis. di mesin lain), tes
// DOCX dilewati, sisanya tetap jalan.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import {
  bankNetMovement,
  buildJournalRows,
  classifyTransactions,
  groupTransactionsByDate,
  journalTotals,
  manualJournalToRows,
  manualJournalTotals,
  parseProportionInput,
  prepareExportRows,
  proportionShares,
  resolveAccounts,
  selectFirstDate,
  settlementSummary,
  statementNet
} from '../lib/journal-core.js';
import { compactStatementText, parsePastedStatement, splitPastedBlocks } from '../lib/statement.js';
import { parseBsiDocx } from '../lib/docx.js';
import { buildJournalWorkbook, excelSerialFromDisplayDate, journalFileName } from '../lib/journal-export.js';
import { readZipText } from '../lib/docx.js';
import { detectRoles, findBranch, markParents } from '../lib/coa.js';
import { journalOnlySlugs, listBranches } from '../lib/accurate.js';

const PASTE = `2026-11-15 02:38:00\tFT2631910FTB\\BNK\t71813163232263183813046\tIDR\t495,000.00\t\tCR\t71,168,443.71
2026-11-15 11:00:00\tFT263196MPY9\\BNK\tTRF Dari - 009 - - NETZME KREASI INDONESIA TBK\tIDR\t6,387,606.00\t\tCR\t77,556,049.71
2026-11-16 02:37:00\tFT26320881WW\\BNK\t71813163232263193982124\tIDR\t1,057,550.00\t\tCR\t78,613,599.71
2026-11-16 02:37:00\tFT26320G8258\\BNK\t71813163232263193982123\tIDR\t269,595.00\t\tCR\t78,883,194.71
2026-11-16 11:24:00\tFT26320VD19H\\BNK\t202611165OLT4FNQM - TRF Ke - CADANGAN GARANSI\tIDR\t200,000.00\tDB\t\t78,683,194.71
2026-11-16 11:53:00\tFT2632051FJ5\\BNK\tTRF Dari - 009 - - NETZME KREASI INDONESIA TBK\tIDR\t5,779,610.00\t\tCR\t84,462,804.71
2026-11-16 12:15:00\tFT26320CYLXD\tBIFAST - TRF Ke - Bank BCA - FATIKHAH WIDYA RAHMADANI 202611169N0QBEVSO\tIDR\t2,075,000.00\tDB\t\t82,387,804.71
2026-11-16 12:15:00\tFT26320CYLXD\tBIFAST - TRF Ke - Bank BCA - FATIKHAH WIDYA RAHMADANI 202611169N0QBEVSO\tIDR\t2,500.00\tDB\t\t82,385,304.71
2026-11-16 13:46:00\tFT263204GRF8\\S79\tSETOR TUNAI 16112026\tIDR\t4,550,000.00\t\tCR\t86,935,304.71
2026-11-16 16:02:00\tFT26320KB3CN\\BNK\t20261116VU0AIRBSI - TRF Ke - ACHMAD INDRAWANTO\tIDR\t1,000,000.00\tDB\t\t85,935,304.71
2026-11-16 16:02:00\tFT263209V15H\\BNK\t202611162FOPO5KYR - TRF Ke - BELANJA MFLASH JATIMULYA\tIDR\t3,300,000.00\tDB\t\t82,635,304.71
2026-11-16 16:35:00\tFT263202589L\\BNK\tP2611161616070236486DBAD0781-gather ing n training sales - TRF Ke - MADINAH MULTIMEDIA TELEKOMUNIKASI\tIDR\t157,895.00\tDB\t\t82,477,409.71
2026-11-16 17:00:00\tFT26320H39J9\\BNK\t20261116H8L6IWQM7 - TRF Ke - BELANJA MFLASH JATIMULYA\tIDR\t3,966,500.00\tDB\t\t78,510,909.71
2026-11-16 20:28:00\tFT26320GLVDZ\tBIFAST - TRF Dari - Bank Mandiri - BARATA SAKTI UTAMA\tIDR\t377,500.00\t\tCR\t78,888,409.71`;

const DOCX_PATH =
  'C:/Users/Lenovo/Documents/MEGA/1. ARSIP AUDIT UANG MASUK & KELUAR/BSI/11. NOVEMBER/5. JATIMULYA/MUTASI BSI JATIMULYA 15-16 Nov 2026.docx';

const ACCOUNTS = [
  { code: '11010101', name: 'Kas Di Kasir', isParent: false },
  { code: '110102', name: 'Bank', isParent: true },
  { code: '11010202', name: 'QRIS', isParent: false },
  { code: '11010203', name: 'BSI Ops an MFlash Jatimulya', isParent: false },
  { code: '11010204', name: 'BSI Belanja Sparepart', isParent: false },
  { code: '11010212', name: 'EDC BSI Bank Syariah Indonesia', isParent: false },
  { code: '601401', name: 'Bank Charges (Beban Admin Bank)', isParent: false }
];

const ROLES = {
  BSI_OPS: '11010203',
  EDC: '11010212',
  QRIS: '11010202',
  BELANJA: '11010204',
  KAS: '11010101',
  ADMIN_BANK: '601401'
};

test('paste mutasi BSI terbaca 14 baris', () => {
  const rows = parsePastedStatement(PASTE);
  assert.equal(rows.length, 14);
  assert.equal(rows[0].amount, 495000);
  assert.equal(rows[0].balance, 71168443.71);
  assert.equal(rows[0].type, 'CR');
  assert.equal(rows[7].type, 'DB');
});

test('baris dikelompokkan per tanggal', () => {
  const groups = groupTransactionsByDate(parsePastedStatement(PASTE));
  assert.deepEqual(groups.map((group) => group.date), ['2026-11-15', '2026-11-16']);
  assert.equal(groups[0].rows.length, 2);
  assert.equal(groups[1].rows.length, 12);
});

test('teks tempelan bisa dipotong per tanggal', () => {
  const blocks = splitPastedBlocks(PASTE);
  assert.deepEqual(blocks.map((block) => block.date), ['2026-11-15', '2026-11-16']);
  assert.match(blocks[0].text, /^2026-11-15 02:38:00/);
  assert.equal(blocks.map((block) => block.text.trim()).join('\n'), PASTE.trim());
});

test('teks yang bukan mutasi dibiarkan apa adanya di editor', () => {
  assert.equal(compactStatementText('catatan bebas'), 'catatan bebas');
});

test('editor layar penuh memakai satu baris per transaksi', () => {
  const compact = compactStatementText(PASTE);
  const lines = compact.split('\n');
  assert.equal(lines.length, 14);
  assert.ok(lines.every((line) => line.split('\t').length === 7));
  assert.match(lines[0], /^2026-11-15 02:38:00\t/);

  const original = parsePastedStatement(PASTE);
  const roundTrip = parsePastedStatement(compact);
  assert.equal(roundTrip.length, original.length);
  assert.deepEqual(
    roundTrip.map((row) => [row.dateTime, row.ftNumber, row.description, row.amount, row.type, row.balance]),
    original.map((row) => [row.dateTime, row.ftNumber, row.description, row.amount, row.type, row.balance])
  );
});

test('cabang khusus jurnal disembunyikan dari daftar umum', () => {
  const before = {
    branches: process.env.ACCURATE_BRANCHES,
    journal: process.env.ACCURATE_JOURNAL_ONLY_BRANCHES
  };
  process.env.ACCURATE_BRANCHES =
    'cimanggis:MFlash Cimanggis,mgi-lima:MGI LIMA,mflash-care:MFLASH CARE,mflash-scrap:MFLASH SCRAP';
  // Campur format: koma, titik koma, spasi, dan bagian ":Nama".
  process.env.ACCURATE_JOURNAL_ONLY_BRANCHES = 'MGI-LIMA, mflash-care;mflash-scrap:MFLASH SCRAP';
  try {
    assert.deepEqual([...journalOnlySlugs()], ['mgi-lima', 'mflash-care', 'mflash-scrap']);
    assert.deepEqual(listBranches().map((branch) => branch.id), ['cimanggis']);

    const all = listBranches({ includeJournalOnly: true });
    assert.deepEqual(all.map((branch) => branch.id), ['cimanggis', 'mgi-lima', 'mflash-care', 'mflash-scrap']);
    assert.equal(all[0].journalOnly, false);
    assert.equal(all[0].panelRoles, null);
    assert.equal(all[1].journalOnly, true);
    assert.deepEqual(all[1].panelRoles, ['BSI_OPS', 'ADMIN_BANK']);
    assert.equal(all[1].name, 'MGI LIMA');
    assert.equal(findBranch('mgi-lima')?.id, 'mgi-lima');
    assert.equal(findBranch('tidak-ada'), null);
  } finally {
    if (before.branches === undefined) delete process.env.ACCURATE_BRANCHES;
    else process.env.ACCURATE_BRANCHES = before.branches;
    if (before.journal === undefined) delete process.env.ACCURATE_JOURNAL_ONLY_BRANCHES;
    else process.env.ACCURATE_JOURNAL_ONLY_BRANCHES = before.journal;
  }
});

test('journal-only cocok lewat nama cabang juga', () => {
  const before = {
    branches: process.env.ACCURATE_BRANCHES,
    journal: process.env.ACCURATE_JOURNAL_ONLY_BRANCHES
  };
  process.env.ACCURATE_BRANCHES = 'cimanggis:MFlash Cimanggis,mgi-lima:MGI LIMA';
  process.env.ACCURATE_JOURNAL_ONLY_BRANCHES = 'MGI LIMA';
  try {
    const branches = listBranches({ includeJournalOnly: true });
    assert.equal(branches.find((branch) => branch.id === 'mgi-lima').journalOnly, true);
    assert.equal(branches.find((branch) => branch.id === 'cimanggis').journalOnly, false);
  } finally {
    if (before.branches === undefined) delete process.env.ACCURATE_BRANCHES;
    else process.env.ACCURATE_BRANCHES = before.branches;
    if (before.journal === undefined) delete process.env.ACCURATE_JOURNAL_ONLY_BRANCHES;
    else process.env.ACCURATE_JOURNAL_ONLY_BRANCHES = before.journal;
  }
});

test('DOCX hanya memakai tanggal pertama yang muncul', () => {
  const rows = parsePastedStatement(PASTE);
  const first = selectFirstDate(rows);
  assert.equal(first.date, '2026-11-15');
  assert.equal(first.rows.length, 2);
  assert.ok(first.rows.every((row) => row.dateTime.startsWith('2026-11-15')));
});

test('tanggal pertama diambil dari urutan tanggal, bukan urutan baris', () => {
  const rows = [
    { dateTime: '2026-11-16 08:00:00', amount: 2 },
    { dateTime: '2026-11-15 09:00:00', amount: 1 },
    { dateTime: '2026-11-16 10:00:00', amount: 3 }
  ];
  const first = selectFirstDate(rows);
  assert.equal(first.date, '2026-11-15');
  assert.deepEqual(first.rows.map((row) => row.amount), [1]);
  assert.throws(() => selectFirstDate([{ dateTime: 'tanpa tanggal' }]), /tanggal transaksi/);
});

test('klasifikasi 16 Nov memisahkan QRIS, EDC, belanja, setoran, admin', () => {
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  assert.equal(classified.qris.length, 1);
  assert.equal(classified.edc.length, 2);
  assert.equal(classified.belanja.length, 2);
  assert.equal(classified.setoranTunai.length, 1);
  assert.equal(classified.biayaAdmin.length, 1);
  assert.equal(classified.belanja.reduce((sum, row) => sum + row.amount, 0), 7266500);
});

test('transfer masuk bertanggal tidak terbaca sebagai setoran EDC', () => {
  const rows = parsePastedStatement([
    '2026-11-17 02:21:00\tFT26321AAAA\t71702380614263204141310\tIDR\t356,400.00\t\tCR\t71,000,000.00',
    '2026-11-17 15:40:00\tFT26321BBBB\t20261117W2U5MA2NA - TRF Dari - MFLASH BINTARA\tIDR\t2,160,000.00\t\tCR\t73,160,000.00'
  ].join('\n'));
  const classified = classifyTransactions(rows);
  assert.equal(classified.edc.length, 1);
  assert.equal(classified.edc[0].description, '71702380614263204141310');
  assert.equal(classified.ignored.length, 1);
  assert.equal(classified.ignored[0].description, '20261117W2U5MA2NA - TRF Dari - MFLASH BINTARA');
});

test('transfer 886 MFlash terbaca sebagai QRIS', () => {
  const rows = parsePastedStatement([
    '2026-11-17 10:00:00\tFT26321CCCC\tTRF Dari - 886 - MFlash\tIDR\t993,000.00\t\tCR\t71,993,000.00',
    '2026-11-17 10:05:00\tFT26321DDDD\tTRF Dari - 887 - MFlash\tIDR\t500,000.00\t\tCR\t72,493,000.00'
  ].join('\n'));
  const classified = classifyTransactions(rows);
  assert.equal(classified.qris.length, 1);
  assert.equal(classified.qris[0].description, 'TRF Dari - 886 - MFlash');
  assert.equal(classified.ignored.length, 1);
  assert.equal(classified.ignored[0].description, 'TRF Dari - 887 - MFlash');
});

test('nominal gross dari statement BSI: EDC 1.345.000, QRIS 5.820.000', () => {
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const summary = settlementSummary(classified, { edc: 1345000, qris: 5820000 });
  const edc = summary.find((item) => item.kind === 'edc');
  const qris = summary.find((item) => item.kind === 'qris');
  assert.equal(edc.net, 1327145);
  assert.equal(edc.gross, 1345000);
  assert.equal(edc.admin, 17855);
  assert.equal(qris.net, 5779610);
  assert.equal(qris.admin, 40390);
  assert.equal(edc.needsManualGross, false);
});

test('tanpa gross manual, EDC/QRIS menunggu koreksi', () => {
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const summary = settlementSummary(classified);
  assert.equal(summary.find((item) => item.kind === 'edc').needsManualGross, true);
  assert.equal(summary.find((item) => item.kind === 'qris').needsManualGross, true);
  assert.equal(summary.find((item) => item.kind === 'belanja').needsManualGross, false);
});

test('jurnal 16 Nov balance dan memakai akun peran', () => {
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const settlements = settlementSummary(classified, { edc: 1345000, qris: 5820000 });

  const rows = buildJournalRows({ date: second.date, accounts, settlements });
  const totals = journalTotals(rows);
  assert.equal(totals.balanced, true);
  assert.equal(totals.debit, 18984000);
  assert.equal(totals.credit, 18984000);

  const headerLabels = rows.filter((row) => row[0] === 'HEADER').map((row) => row[4]);
  assert.equal(headerLabels.length, 5);
  assert.ok(headerLabels.includes('SETORAN EDC - 16/11/2026'));

  const creditQris = rows.find((row) => row[0] === 'ACCOUNT' && row[1] === '11010202');
  assert.equal(creditQris[3], 'CREDIT');
  assert.equal(creditQris[4], 5820000);
});

test('akun induk ditolak saat jadi peran', () => {
  assert.throws(
    () => resolveAccounts({
      branch: 'jatimulya',
      accounts: ACCOUNTS,
      roles: { ...ROLES, BSI_OPS: '110102' }
    }),
    /akun induk/i
  );
});

test('akun detail berkode 4 digit diterima', () => {
  const accounts = [...ACCOUNTS, { code: '2110', name: 'Hutang Garansi', isParent: false }];
  const resolved = resolveAccounts({
    branch: 'jatimulya',
    accounts,
    roles: { ...ROLES, BSI_OPS: '2110' }
  });
  assert.equal(resolved.BSI_OPS.code, '2110');
  assert.equal(resolved.BSI_OPS.name, 'Hutang Garansi');
});

test('gross manual yang salah tidak menghapus kartu koreksi', () => {
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });

  const summary = settlementSummary(classified, { edc: 1000, qris: 5820000 });
  const edc = summary.find((item) => item.kind === 'edc');
  assert.equal(edc.needsManualGross, true);
  assert.equal(edc.gross, null);
  assert.equal(edc.invalidGross, 1000);
  assert.match(edc.error, /tidak boleh lebih kecil/i);

  // Jurnal tetap menolak, tapi pesannya dari koreksi gross, bukan pesan umum.
  assert.throws(
    () => buildJournalRows({ date: second.date, accounts, settlements: summary }),
    /tidak boleh lebih kecil/i
  );
});

test('gross manual bukan angka juga ditandai, bukan dilempar', () => {
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const summary = settlementSummary(classified, { qris: 'abc', edc: 1345000 });
  const qris = summary.find((item) => item.kind === 'qris');
  assert.equal(qris.needsManualGross, true);
  assert.match(qris.error, /angka lebih dari nol/i);
});

test('semua baris dijurnal manual -> perubahan bank sama dengan mutasi', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const settlements = settlementSummary(classified, { edc: 1345000, qris: 5820000 });

  // Lima baris yang tidak dikenali otomatis: empat keluar, satu masuk.
  const manualEntries = [
    { key: 'a', type: 'DB', amount: 200000, accountCode: '11010101', memo: 'CADANGAN GARANSI' },
    { key: 'b', type: 'DB', amount: 2075000, accountCode: '11010101', memo: 'BIFAST BCA' },
    { key: 'c', type: 'DB', amount: 1000000, accountCode: '11010101', memo: 'TRF ACHMAD' },
    { key: 'd', type: 'DB', amount: 157895, accountCode: '11010101', memo: 'GATHERING' },
    { key: 'e', type: 'CR', amount: 377500, accountCode: '11010101', memo: 'BARATA SAKTI' }
  ];

  const rows = buildJournalRows({ date: second.date, accounts, settlements, manualEntries });
  assert.equal(journalTotals(rows).balanced, true);
  assert.equal(bankNetMovement(rows, accounts.BSI_OPS.code), statementNet(second.rows));
  assert.equal(statementNet(second.rows), 1332360);
});

test('jurnal manual DB: debit akun tujuan, kredit BSI Ops', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const rows = buildJournalRows({
    date: '2026-11-16',
    accounts,
    settlements: [],
    manualEntries: [
      { type: 'DB', amount: 200000, accountCode: '11010101', memo: 'CADANGAN GARANSI' }
    ]
  });
  assert.deepEqual(rows[1].slice(0, 5), ['ACCOUNT', '11010101', '', 'DEBIT', 200000]);
  assert.deepEqual(rows[2].slice(0, 5), ['ACCOUNT', '11010203', '', 'CREDIT', 200000]);
  assert.equal(journalTotals(rows).balanced, true);
});

test('split manual harus sama totalnya', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  assert.throws(
    () => buildJournalRows({
      date: '2026-11-16',
      accounts,
      manualEntries: [{
        type: 'DB', amount: 300000, memo: 'SPLIT',
        splits: [{ accountCode: '11010204', amount: 100000 }, { accountCode: '11010101', amount: 100000 }]
      }]
    }),
    /Total split/i
  );
});

test('jurnal manual bebas: baris debit dan kredit dari akun mana pun', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const rows = manualJournalToRows({
    date: '2026-11-16',
    memo: 'Penyesuaian listrik',
    lines: [
      { accountCode: '11010101', side: 'DB', amount: 250000 },
      { accountCode: '11010203', side: 'CR', amount: 250000 }
    ]
  }, accounts);

  assert.equal(rows[0][0], 'HEADER');
  assert.equal(rows[0][2], '16/11/2026');
  assert.equal(rows[0][4], 'Penyesuaian listrik');
  assert.deepEqual(
    rows.slice(1).map((row) => [row[1], row[3], row[4]]),
    [['11010101', 'DEBIT', 250000], ['11010203', 'CREDIT', 250000]]
  );
  assert.equal(journalTotals(rows).balanced, true);
});

test('jurnal manual tanpa keterangan memakai memo bawaan', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const rows = manualJournalToRows({
    date: '2026-11-16',
    lines: [
      { accountCode: '11010204', side: 'DB', amount: 1000 },
      { accountCode: '11010203', side: 'CR', amount: 1000 }
    ]
  }, accounts);
  assert.equal(rows[0][4], 'JURNAL MANUAL');
});

test('jurnal manual wajib seimbang', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  assert.throws(
    () => manualJournalToRows({
      date: '2026-11-16',
      lines: [
        { accountCode: '11010101', side: 'DB', amount: 300000 },
        { accountCode: '11010203', side: 'CR', amount: 200000 }
      ]
    }, accounts),
    /tidak balance/i
  );

  const totals = manualJournalTotals([
    { side: 'DB', amount: 300000 },
    { side: 'CR', amount: 200000 }
  ]);
  assert.equal(totals.balanced, false);
  assert.equal(totals.debit, 300000);
  assert.equal(totals.credit, 200000);
});

test('jurnal manual menolak akun induk dan akun di luar COA', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  assert.throws(
    () => manualJournalToRows({
      date: '2026-11-16',
      lines: [
        { accountCode: '110102', side: 'DB', amount: 1000 },
        { accountCode: '11010203', side: 'CR', amount: 1000 }
      ]
    }, accounts),
    /akun induk/i
  );
  assert.throws(
    () => manualJournalToRows({
      date: '2026-11-16',
      lines: [
        { accountCode: '999999', side: 'DB', amount: 1000 },
        { accountCode: '11010203', side: 'CR', amount: 1000 }
      ]
    }, accounts),
    /tidak ada di COA/i
  );
});

test('ekspor mode gabung hanya satu HEADER per tanggal', () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const settlements = settlementSummary(classified, { edc: 1345000, qris: 5820000 });
  const rows = buildJournalRows({ date: second.date, accounts, settlements });

  const multi = prepareExportRows(rows, 'multi');
  const single = prepareExportRows(rows, 'single', second.date);
  assert.equal(multi.filter((row) => row[0] === 'HEADER').length, 5);
  assert.equal(single.filter((row) => row[0] === 'HEADER').length, 1);
  assert.equal(single[0][4], 'JURNAL 16/11/2026');
  assert.equal(single.filter((row) => row[0] === 'ACCOUNT').length, multi.filter((row) => row[0] === 'ACCOUNT').length);
});

test('serial tanggal Excel: 16/11/2026', () => {
  assert.equal(excelSerialFromDisplayDate('16/11/2026'), 46342);
  assert.equal(excelSerialFromDisplayDate('bukan tanggal'), null);
});

test('workbook berisi dua baris header dan tanggal numerik', async () => {
  const accounts = resolveAccounts({ branch: 'jatimulya', accounts: ACCOUNTS, roles: ROLES });
  const [, second] = groupTransactionsByDate(parsePastedStatement(PASTE));
  const classified = classifyTransactions(second.rows);
  const settlements = settlementSummary(classified, { edc: 1345000, qris: 5820000 });
  const rows = buildJournalRows({ date: second.date, accounts, settlements });
  const bytes = buildJournalWorkbook(prepareExportRows(rows, 'multi'));

  const sheetXml = await readZipText(bytes, 'xl/worksheets/sheet1.xml');
  assert.ok(sheetXml.includes('>HEADER<'));
  assert.ok(sheetXml.includes('>ACCOUNT<'));
  assert.ok(sheetXml.includes('<v>46342</v>'));
  // 5 header + 12 baris akun = 17 baris data, ditambah 2 baris judul.
  assert.equal((sheetXml.match(/<row r="/g) || []).length, 19);
  assert.ok(sheetXml.includes('s="31"'));
  assert.ok(sheetXml.includes('s="32"'));
});

test('nama file ekspor mengikuti tanggal', () => {
  assert.equal(
    journalFileName({ branch: 'jatimulya', dates: ['2026-11-16'], mode: 'multi' }),
    'journal-accurate-jatimulya-2026-11-16.xlsx'
  );
  assert.equal(
    journalFileName({ branch: 'jatimulya', dates: ['2026-11-15', '2026-11-16'], mode: 'single' }),
    'journal-accurate-jatimulya-2026-11-15_2026-11-16_gabung.xlsx'
  );
});

test('DOCX asli BSI Jatimulya terbaca', { skip: !existsSync(DOCX_PATH) }, async () => {
  const buffer = await readFile(DOCX_PATH);
  const { rows } = await parseBsiDocx(new Uint8Array(buffer));
  assert.equal(rows.length, 6);
  assert.equal(rows[2].amount, 1057550);
  // Mutasi 15-16 Nov: unggahan DOCX hanya memakai 15 Nov.
  const first = selectFirstDate(rows);
  assert.equal(first.date, '2026-11-15');
  assert.equal(first.rows.length, 2);
  // Deskripsi EDC di DOCX membawa "ADMIN EDC 17.855,00" di sel yang sama.
  const classified = classifyTransactions(rows);
  assert.equal(classified.edc.length, 3);
  assert.equal(classified.qris.length, 2);
  assert.equal(classified.belanja.length, 0);
});

// ---------- COA: induk/detail dan tebakan peran ----------

test('akun induk ditandai dari awalan kode, termasuk kode ber-dash', () => {
  const accounts = markParents([
    { code: '1101', name: 'Kas & Bank' },
    { code: '1101-102', name: 'Kas di Kasir' },
    { code: '1102-016', name: 'BSI Ops 6000006527 an MFlash Bintara' },
    { code: '1102-018', name: 'EDC BSI' }
  ]);
  const byCode = Object.fromEntries(accounts.map((account) => [account.code, account]));
  assert.equal(byCode['1101'].isParent, true);
  assert.equal(byCode['1101-102'].isParent, false);
  assert.equal(byCode['1102-016'].isParent, false);
});

test('deteksi peran: BSI Ops pilih yang menyebut cabang', () => {
  const accounts = markParents([
    { code: '11010203', name: 'BSI Ops an MFlash Cimanggis 9000003414' },
    { code: '11010209', name: 'BSI PT MGI Satu' },
    { code: '11010212', name: 'EDC BSI Bank Syariah Indonesia' },
    { code: '11010202', name: 'QRIS' },
    { code: '11010201', name: 'EDC BCA' },
    { code: '11010101', name: 'Kas Di Kasir' },
    { code: '601401', name: 'Bank Charges (Beban Admin Bank)' }
  ]);
  const detected = detectRoles(accounts, 'MFlash Cimanggis');
  assert.equal(detected.BSI_OPS.code, '11010203');
  assert.equal(detected.BSI_OPS.confidence, 'high');
  assert.equal(detected.EDC.code, '11010212');
  assert.equal(detected.QRIS.code, '11010202');
  assert.equal(detected.KAS.code, '11010101');
  assert.equal(detected.ADMIN_BANK.code, '601401');
});

test('deteksi peran: QRIS bank lain tidak ditebak untuk statement BSI', () => {
  const accounts = markParents([
    { code: '11010205', name: 'QRIS BRI' },
    { code: '11010206', name: 'QRIS BCA' }
  ]);
  const detected = detectRoles(accounts, 'Ceger');
  assert.equal(detected.QRIS.code, null);
  assert.equal(detected.QRIS.confidence, 'none');
});

test('deteksi peran: dua QRIS setara jadi ambigu', () => {
  const accounts = markParents([
    { code: '11010207', name: 'QRIS Toko 1' },
    { code: '11010208', name: 'QRIS Toko 2' }
  ]);
  const detected = detectRoles(accounts, 'Cinere');
  assert.equal(detected.QRIS.code, null);
  assert.equal(detected.QRIS.confidence, 'low');
  assert.equal(detected.QRIS.candidates.length, 2);
});

// ---------- kalkulator proporsi (alat Calculator Pandora) ----------

test('proporsi: baca tempelan bebas dan lewati judul serta total', () => {
  const parsed = parseProportionInput(`*2 cabang >> mmt bsi*
*xxxxx* per cabang

Sewa tempat 1.000.000
Listrik: 250.000
Total 1.250.000`);
  assert.equal(parsed.branches, 2);
  assert.deepEqual(parsed.items.map((item) => item.name), ['Sewa tempat', 'Listrik']);
  assert.equal(parsed.total, 1_250_000);
});

test('proporsi: baris terakhir menyerap pembulatan', () => {
  const parsed = parseProportionInput(`3 cabang
A 100.000
B 100.000
C 100.001`);
  const { perBranch, shares } = proportionShares(parsed.items, parsed.total, parsed.branches);
  assert.equal(perBranch, 100_001);
  assert.deepEqual(shares.map((share) => share.share), [33_333, 33_333, 33_335]);
  assert.equal(shares.reduce((sum, share) => sum + share.share, 0), perBranch);
  assert.equal(shares[0].proportion.toFixed(2), '33.33');
});

test('proporsi: tanpa angka cabang dibagi satu', () => {
  const parsed = parseProportionInput('Iklan 500.000');
  assert.equal(parsed.branches, 1);
  const { perBranch, shares } = proportionShares(parsed.items, parsed.total, parsed.branches);
  assert.equal(perBranch, 500_000);
  assert.equal(shares[0].share, 500_000);
});
