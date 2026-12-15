import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatWaPhone,
  isValidWaPhone,
  matchVcfContacts,
  normalizeWaPhone,
  parseVcf,
  waBranchTitle,
  waLink,
  waReminderText,
  waTextFileName
} from '../lib/ar-wa.js';
import { arTextFileName, prepareArBranchPages } from '../lib/ar-image.js';
import { validateStoreLeaderRows } from '../lib/store-leader-wa.js';

test('normalisasi nomor Indonesia ke format 62', () => {
  assert.equal(normalizeWaPhone('0812-3456-7890'), '6281234567890');
  assert.equal(normalizeWaPhone('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizeWaPhone('81234567890'), '6281234567890');
  assert.equal(normalizeWaPhone('0062 812-3456-7890'), '6281234567890');
  assert.equal(normalizeWaPhone('62081234567890'), '6281234567890');
  assert.equal(normalizeWaPhone(''), '');
  assert.equal(normalizeWaPhone('---'), '');
});

test('validasi nomor seluler dan tampilan ramah', () => {
  assert.equal(isValidWaPhone('6285111031776'), true);
  assert.equal(isValidWaPhone('0851-1103-1776'), true);
  assert.equal(isValidWaPhone('12345'), false);
  assert.equal(isValidWaPhone('628123'), false);
  assert.equal(formatWaPhone('6285111031776'), '+62 8511-1031-776');
  assert.equal(formatWaPhone(''), '');
});

test('teks reminder memakai sapaan Afwan, prefix MFlash, dan penutup Syukron', () => {
  const text = waReminderText({
    branch: 'Klender',
    asOf: '15/12/2026',
    owing: 2285000,
    owing30: 0,
    agedCount: 0
  });

  assert.equal(
    text,
    [
      'Assalamualaikum, Afwan pak',
      'berikut daftar piutang MFlash Klender per tanggal 15/12/2026 (gambar terlampir).',
      '',
      'Total Piutang: Rp 2.285.000',
      'Total Piutang > 30 hari: Rp 0',
      '',
      'Mohon ditindaklanjuti hari ini. Syukron Pak.',
      '— Finance MGI'
    ].join('\n')
  );
});

test('nama cabang tidak diberi prefix MFlash dua kali', () => {
  assert.equal(waBranchTitle('Klender'), 'MFlash Klender');
  assert.equal(waBranchTitle('MFlash Klender'), 'MFlash Klender');
  assert.equal(waBranchTitle('mflash Ceger'), 'mflash Ceger');
  assert.equal(waBranchTitle(''), 'MFlash cabang');
  assert.match(waReminderText({ branch: 'MFlash Ceger', asOf: '15/12/2026' }), /piutang MFlash Ceger per/);
});

test('teks reminder tidak menulis jumlah faktur saat tidak ada yang lewat 30 hari', () => {
  const text = waReminderText({ branch: 'Ceger', asOf: '14/12/2026', owing: 100000, owing30: 0 });
  assert.match(text, /Total Piutang > 30 hari: Rp 0\n/);
});

test('tautan wa.me membawa nomor dan teks yang ter-encode', () => {
  const text = waReminderText({ branch: 'Klender', asOf: '14/12/2026', owing: 1 });
  const link = waLink('0812-3456-7890', text);

  assert.ok(link.startsWith('https://wa.me/6281234567890?text='));
  assert.equal(decodeURIComponent(link.split('?text=')[1]), text);
  assert.equal(waLink('', text), '');
});

test('parser vCard membaca nama, baris lanjutan, dan beberapa nomor', () => {
  const contacts = parseVcf(
    [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:SL MFlash Cimang',
      ' gis',
      'TEL;TYPE=CELL:+62 851-1103-1776',
      'TEL;TYPE=PREF:+62 851-1103-1776',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:SL Ceger',
      'TEL;TYPE=CELL:0812-3456-7890',
      'END:VCARD'
    ].join('\r\n')
  );

  assert.deepEqual(contacts, [
    { name: 'SL MFlash Cimanggis', phones: ['6285111031776'] },
    { name: 'SL Ceger', phones: ['6281234567890'] }
  ]);
});

test('pencocokan kontak SL ke cabang: persis, sebagian, dan kosong', () => {
  const branches = [
    { id: 'klender', name: 'MFlash Klender' },
    { id: 'ceger', name: 'MFlash Ceger' },
    { id: 'bintara', name: 'MFlash Bintara' },
    { id: 'karawang', name: 'MFlash Teluk Jambe Karawang' },
    { id: 'sawangan', name: 'MFlash Sawangan Depok' },
    { id: 'cibubur', name: 'MFlash Cibubur' }
  ];

  const { rows, notes } = matchVcfContacts(
    [
      { name: 'SL Klender', phones: ['628111111111'] },
      { name: 'SL CEGER', phones: ['628222222222'] },
      { name: 'SL KARAWANG', phones: ['628333333333'] },
      { name: 'SL Sawangan', phones: ['628444444444'] },
      { name: 'SL Cabang Antah', phones: ['628555555555'] },
      { name: 'Andi', phones: ['628666666666'] }
    ],
    branches
  );

  assert.deepEqual(
    rows.map((row) => [row.branch, row.status, row.phone]),
    [
      ['klender', 'cocok', '628111111111'],
      ['ceger', 'cocok', '628222222222'],
      ['bintara', 'kosong', ''],
      ['karawang', 'sebagian', '628333333333'],
      ['sawangan', 'sebagian', '628444444444'],
      ['cibubur', 'kosong', '']
    ]
  );
  assert.ok(notes.some((note) => note.includes('tidak cocok')));
});

test('kontak yang cocok ke beberapa cabang tidak dipilih otomatis', () => {
  const { rows, notes } = matchVcfContacts(
    [{ name: 'SL Depok', phones: ['628111111111'] }],
    [
      { id: 'sawangan', name: 'MFlash Sawangan Depok' },
      { id: 'cinere', name: 'MFlash Cinere Depok' }
    ]
  );

  assert.deepEqual(rows.map((row) => row.phone), ['', '']);
  assert.ok(notes.some((note) => note.includes('lebih dari satu cabang')));
});

test('nama berkas teks berpasangan dengan nama JPG', () => {
  assert.equal(waTextFileName('Klender', 1, 2), '01-klender.txt');
  assert.equal(arTextFileName('Klender', 10, 2), '10-klender.txt');
  assert.equal(waTextFileName('', 0, 2), 'cabang.txt');
});

test('ringkasan halaman membawa angka yang dipakai teks reminder', () => {
  const columns = ['Pelanggan', 'Nomor faktur', 'Tanggal', 'Total', 'Piutang', 'Pembayaran', 'Umur tagihan'];
  const rows = [
    ['ANDI', 'MF-FP.1', '01/12/2026', 500000, 200000, 300000, 45],
    ['BUDI', 'MF-FP.2', '02/12/2026', 250000, 250000, 0, 12]
  ];
  const [page] = prepareArBranchPages(columns, [{ id: 'klender', name: 'Klender', rows }], {
    asOf: '14/12/2026'
  });

  assert.equal(page.branchId, 'klender');
  assert.deepEqual(page.summary, {
    branch: 'Klender',
    branchId: 'klender',
    order: 1,
    asOf: '14/12/2026',
    invoiceCount: 2,
    owing: 450000,
    owing30: 200000,
    agedCount: 1,
    padWidth: 2
  });

  const text = waReminderText(page.summary);
  assert.match(text, /Total Piutang > 30 hari: Rp 200\.000 \(1 faktur\)/);
});

test('validasi nomor Store Leader menormalkan, melewati kosong, dan menolak yang salah', () => {
  const good = validateStoreLeaderRows([
    { branch: 'klender', name: 'Klender', phone: '0812-3456-7890' },
    { branch: 'ceger', name: 'Ceger', phone: '' },
    { branch: 'klender', name: 'Klender', phone: '+62 851-1103-1776' }
  ]);

  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.rows, [
    { branch: 'klender', name: 'Klender', phone: '6285111031776' }
  ]);

  const bad = validateStoreLeaderRows([{ branch: 'ceger', name: 'Ceger', phone: '12345' }]);
  assert.equal(bad.rows.length, 0);
  assert.equal(bad.problems.length, 1);
  assert.match(bad.problems[0], /Ceger/);
});
