import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildPeriods,
    normalizeClipboardAmount,
    parseAuditText,
    periodLabel,
    processAuditLogic
} from '../lib/audit-core.js';
import { buildXlsx } from '../lib/xlsx.js';
import { buildAuditDocx } from '../lib/audit-export.js';
import { readZipText } from '../lib/docx.js';

const STATEMENT = [
    '2026-11-15 02:38:00 FT001 BAYAR QRIS MFLASH KLENDER IDR 993,000.00 CR 10,000,000.00',
    '2026-11-15 09:12:00 FT002 TRANSFER MASUK BSI OPS IDR 500,000.00 CR 10,500,000.00',
    '2026-11-15 10:00:00 FT003 BAYAR LISTRIK IDR 50,000.00 DB 10,450,000.00',
    '2026-11-16 03:01:00 FT004 1234567890 IDR 990,000.00 CR 11,440,000.00'
].join('\n');

const emptyStates = () => ({
    excYel: new Set(),
    excCyan: new Set(),
    incPink: new Set(),
    manualQrisNetzme: new Set(),
    qInp: NaN,
    eInp: NaN
});

test('parse dan periode', () => {
    const rows = parseAuditText(STATEMENT);
    assert.equal(rows.length, 4);
    assert.equal(rows[0].ft, 'FT001');
    assert.equal(rows[0].typ, 'CR');
    assert.equal(rows[2].typ, 'DB');

    const built = buildPeriods(rows);
    assert.equal(built.transactions.length, 4);
    assert.equal(built.periods.length, 1);
    assert.equal(periodLabel(built.periods[0]), '15–16 Nov');
});

test('tiga tanggal menghasilkan jendela d1-d2 dan d2-d3', () => {
    const text = [
        '2026-11-15 02:38:00 FT001 QRIS 15 IDR 993,000.00 CR 10,000,000.00',
        '2026-11-16 02:38:00 FT002 QRIS 16 IDR 993,000.00 CR 10,000,000.00',
        '2026-11-17 02:38:00 FT003 QRIS 17 IDR 993,000.00 CR 10,000,000.00'
    ].join('\n');
    const { periods } = buildPeriods(parseAuditText(text));
    assert.equal(periods.length, 2);
    assert.deepEqual(periods.map(periodLabel), ['15–16 Nov', '16–17 Nov']);
});

test('klasifikasi QRIS, EDC, dan BSI OPS', () => {
    const { periods } = buildPeriods(parseAuditText(STATEMENT));
    const { processed, summary } = processAuditLogic(periods[0].txs, emptyStates());

    assert.equal(summary.rQris, 993000);
    assert.equal(summary.rEdc, 990000);
    assert.equal(summary.tOps, 500000);
    assert.equal(summary.qAct, 1000000);
    assert.equal(summary.qErr, false);
    assert.equal(summary.eAct, 1000000);
    assert.equal(summary.eErr, false);

    assert.equal(processed[0].qris, true);
    assert.equal(processed[1].ops, true);
    assert.equal(processed[2].typ, 'DB');
    assert.equal(processed[3].edc, true);
    assert.match(processed[0].desc, /ADMIN QRIS 7\.000,00/);
    assert.match(processed[3].desc, /ADMIN EDC 10\.000,00/);
});

test('TRF Dari - 886 - MFlash ikut QRIS, dengan aturan d1/d2 seperti NETZME', () => {
    const text = [
        '2026-11-15 11:00:00 FT1 TRF Dari - 886 - MFlash IDR 993,000.00 CR 1,000,000.00',
        '2026-11-16 02:00:00 FT2 TRF Dari - 886 - MFlash IDR 993,000.00 CR 2,000,000.00',
        '2026-11-16 03:00:00 FT3 TRF Dari - 887 - MFlash IDR 100,000.00 CR 2,100,000.00'
    ].join('\n');
    const { periods } = buildPeriods(parseAuditText(text));
    const states = emptyStates();
    const { processed, summary } = processAuditLogic(periods[0].txs, states);

    assert.equal(processed[0].invalidQr, true);
    assert.equal(processed[0].ops, false);
    assert.equal(processed[1].qris, true);
    assert.equal(processed[2].qris, false);
    assert.equal(summary.rQris, 993000);

    states.manualQrisNetzme.add(processed[0].id);
    const manual = processAuditLogic(periods[0].txs, states);
    assert.equal(manual.summary.rQris, 1986000);
    assert.match(manual.processed[0].desc, /MANUAL QRIS MFLASH/);
});

test('tandai QRIS diabaikan mengubah total', () => {
    const { periods } = buildPeriods(parseAuditText(STATEMENT));
    const states = emptyStates();
    states.excYel.add(0);
    const { summary } = processAuditLogic(periods[0].txs, states);
    assert.equal(summary.rQris, 0);
});

test('nominal siap tempel ke Excel', () => {
    assert.equal(normalizeClipboardAmount('Rp 1.234,50'), '1234.5');
    assert.equal(normalizeClipboardAmount('Rp 0'), '0');
    assert.equal(normalizeClipboardAmount('495,000.00'), '495000');
});

test('ekspor XLSX dan DOCX berdiri sendiri', () => {
    const xlsx = buildXlsx([{ name: 'Mutasi', headers: ['Date', 'Amount'], rows: [['2026-11-15', 1000]] }]);
    assert.ok(xlsx instanceof Uint8Array);
    assert.equal(new TextDecoder().decode(xlsx.slice(0, 2)), 'PK');

    const docx = buildAuditDocx([
        ['Date', 'Amount'],
        ['2026-11-15', { text: '1.000', align: 'right' }]
    ]);
    assert.ok(docx instanceof Uint8Array);
    assert.equal(new TextDecoder().decode(docx.slice(0, 2)), 'PK');
});

test('DOCX memakai format tabel yang sama dengan Pandora', async () => {
    const docx = buildAuditDocx([
        ['Date', 'Amount'],
        [
            { text: '2026-11-15', highlight: 'yellow' },
            { text: '993.000', align: 'right', highlight: 'yellow' }
        ]
    ]);
    const xml = await readZipText(
        docx.buffer.slice(docx.byteOffset, docx.byteOffset + docx.byteLength),
        'word/document.xml'
    );

    assert.match(xml, /<w:tblHeader\/>/);
    assert.match(xml, /<w:vAlign w:val="center"\/>/);
    assert.match(xml, /<w:tcMar>/);
    assert.match(xml, /<w:spacing w:before="0" w:after="0"\/>/);
    assert.match(xml, /w:fill="00A09D"/);
    assert.match(xml, /<w:highlight w:val="yellow"\/>/);
    // Header Pandora tidak tebal.
    assert.doesNotMatch(xml, /<w:trPr><w:tblHeader\/><\/w:trPr><w:tc><w:tcPr>[\s\S]*?<w:b\/>/);

    const buffer = docx.buffer.slice(docx.byteOffset, docx.byteOffset + docx.byteLength);
    for (const part of [
        'docProps/core.xml',
        'docProps/app.xml',
        'word/settings.xml',
        'word/fontTable.xml',
        'word/theme/theme1.xml'
    ]) {
        const content = await readZipText(buffer, part);
        assert.ok(content?.startsWith('<?xml'), `Bagian ${part} harus ada dan berupa XML`);
    }
});
