import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { bersihkanBaris, dedupMentah, filterJasa, hitungTarif, pengaturanBawaan } from '../lib/bagi-hasil-core.js';
import { bacaBerkasPenjualan } from '../lib/bagi-hasil-parse.js';
import { buildBagiHasilWorkbook } from '../lib/bagi-hasil-export.js';
import { readXlsxWorkbook } from '../lib/xlsx-read.js';
import { readZipText } from '../lib/docx.js';

async function bangunWorkbook(opsi = {}) {
  const bytes = readFileSync(new URL('./fixtures/bagi-hasil-contoh.xlsx', import.meta.url));
  const hasil = await bacaBerkasPenjualan('penjualan-contoh.xlsx', bytes);
  const { rows: deduped } = dedupMentah(hasil.mentah);
  const cleaned = bersihkanBaris(deduped);
  const settings = pengaturanBawaan();
  const { rows } = hitungTarif(cleaned, settings);
  const { jasaTampil, periodeTxt } = filterJasa(rows, { periode: { bulan: 4, tahun: 2026 } });

  const pivotBytes = readFileSync(new URL('../assets/bagi-hasil-template.xlsx', import.meta.url));
  const pivotBuf = pivotBytes.buffer.slice(pivotBytes.byteOffset, pivotBytes.byteOffset + pivotBytes.byteLength);
  const pivotWb = await readXlsxWorkbook(pivotBuf);
  const stylesXml = await readZipText(pivotBuf, 'xl/styles.xml');
  const templateLayout = {
    headers: (pivotWb.sheets['Rincian Faktur Penjualan']?.[0] ?? []).map((c) => c?.v ?? null),
    cacheDefinitionXml: await readZipText(pivotBuf, 'xl/pivotCache/pivotCacheDefinition1.xml'),
    tableXml: await readZipText(pivotBuf, 'xl/pivotTables/pivotTable1.xml'),
    dxfsXml: /<dxfs[\s\S]*?<\/dxfs>/.exec(stylesXml ?? '')?.[0],
  };

  const out = await buildBagiHasilWorkbook({
    jasaTampil,
    settings,
    periodeTxt,
    namaCabangFile: 'Semua Cabang',
    rincian: { headers: hasil.bagian[0].headers, rows: hasil.bagian[0].rows },
    templateLayout,
    rekeningList: opsi.rekeningList,
  });
  const back = await readXlsxWorkbook(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
  return { back, sheetNames: back.sheetNames, out };
}

const val = (sheet, r, c) => sheet[r]?.[c]?.v ?? null;
const formula = (sheet, r, c) => sheet[r]?.[c]?.f ?? null;

test('workbook berisi Rincian, Pivot, RAW, per-cabang, FINAL secara berurutan', async () => {
  const { sheetNames } = await bangunWorkbook();
  assert.deepEqual(sheetNames, ['Rincian Faktur Penjualan', 'Pivot', 'RAW', 'CONDET', 'FINAL']);
});

test('sheet RAW: header baris 4, rumus BH per kategori, dan baris TOTAL', async () => {
  const { back } = await bangunWorkbook();
  const raw = back.sheets.RAW;
  assert.equal(val(raw, 3, 0), 'Nama Teknisi');
  assert.equal(val(raw, 3, 8), 'Omzet Jasa (Total)');
  assert.equal(val(raw, 3, 15), 'Pembanding 30%');
  assert.equal(val(raw, 3, 32), 'Total Cadangan 7 Tahun');

  const barisBudi = raw.findIndex((r) => r?.[0]?.v === 'BUDI');
  assert.ok(barisBudi >= 4);
  assert.match(formula(raw, barisBudi, 8), /^SUM\(D\d+:H\d+\)$/);
  assert.equal(val(raw, barisBudi, 8), 100000);
  assert.match(formula(raw, barisBudi, 10), /^E\d+\*0\.3$/);
  assert.equal(val(raw, barisBudi, 10), 30000);

  const total = raw[raw.length - 1];
  assert.equal(total[0].v, 'TOTAL');
  assert.equal(total[8].v, 300000);
});

test('sheet FINAL memakai page setup fit satu lembar seperti master', async () => {
  const { out } = await bangunWorkbook();
  const buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  const finalXml = await readZipText(buf, 'xl/worksheets/sheet5.xml');
  assert.match(finalXml, /<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(finalXml, /<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"\/>/);
  assert.match(finalXml, /<pageMargins left="0\.25" right="0\.25" top="0\.75" bottom="0\.75" header="0" footer="0"\/>/);
});

test('sheet FINAL menunjuk ke RAW dan menjumlahkan total', async () => {
  const { back } = await bangunWorkbook();
  const fin = back.sheets.FINAL;
  assert.equal(val(fin, 6, 3), 'NAMA');
  assert.equal(formula(fin, 7, 3), 'RAW!A5');
  assert.equal(val(fin, 7, 3), 'M IBNU SIDIK');
  assert.match(formula(fin, 7, 11), /^RAW!I5$/);
  assert.equal(val(fin, 7, 11), 200000);
  const totalIdx = fin.findIndex((r) => r?.[1]?.v === 'TOTAL');
  assert.ok(totalIdx > 7);
  assert.equal(val(fin, totalIdx, 11), 300000);
});

test('FINAL: teknisi tanpa padanan rekening tetap kosong (tidak ditebak)', async () => {
  const { back } = await bangunWorkbook();
  const fin = back.sheets.FINAL;
  // Fixture memakai "M IBNU SIDIK" yang tidak persis cocok dengan daftar
  // rekening, jadi kolom H (No. Rek.) dan I (A/n) harus tetap kosong.
  assert.equal(val(fin, 7, 7) ?? null, null);
  assert.equal(val(fin, 7, 8) ?? null, null);
});

test('FINAL: daftar rekening kustom mengisi No. Rek. dan A/n', async () => {
  const { back } = await bangunWorkbook({
    rekeningList: [{ nama: 'M IBNU SIDIK', norek: '1234567890' }]
  });
  const fin = back.sheets.FINAL;
  assert.equal(val(fin, 7, 7), '1234567890');
  assert.equal(val(fin, 7, 8), 'M IBNU SIDIK');
});

test('sheet Rincian membawa rumus Kata Kunci di kolom terakhir', async () => {
  const { back } = await bangunWorkbook();
  const rin = back.sheets['Rincian Faktur Penjualan'];
  const header = rin[0].map((c) => c?.v);
  assert.equal(header[header.length - 1], 'Kata Kunci');
  const f = formula(rin, 1, header.length - 1);
  assert.match(f, /^_xlfn\.IFS\(ISNUMBER\(SEARCH\("Interface",AJ\d+\)\)/);
  assert.equal(val(rin, 1, header.length - 1), 'Omset Normal');
});

test('sheet Pivot terhitung dari rincian berjalan dan punya definisi native', async () => {
  const { back } = await bangunWorkbook();
  const pv = back.sheets.Pivot;
  assert.equal(val(pv, 0, 0), 'KATEGORI BARANG');
  assert.equal(val(pv, 0, 1), 'JASA');
  assert.equal(val(pv, 3, 0), 'Row Labels');
  assert.equal(val(pv, 3, 1), 'Omset lainnya');
  assert.equal(val(pv, 3, 2), 'Omset Normal');
  assert.equal(val(pv, 6, 0), 'M IBNU SIDIK');
  assert.equal(val(pv, 6, 1), 200000);
  assert.equal(val(pv, 7, 0), 'Grand Total');
  assert.equal(val(pv, 7, 3), 350000);
});

test('part pivot native terbawa: definisi, cache refreshOnLoad, relasi sheet', async () => {
  const bytes = readFileSync(new URL('./fixtures/bagi-hasil-contoh.xlsx', import.meta.url));
  const { mentah, bagian } = await (await import('../lib/bagi-hasil-parse.js')).bacaBerkasPenjualan('penjualan-contoh.xlsx', bytes);
  const { rows: deduped } = dedupMentah(mentah);
  const cleaned = bersihkanBaris(deduped);
  const settings = pengaturanBawaan();
  const { rows } = hitungTarif(cleaned, settings);
  const { jasaTampil, periodeTxt } = filterJasa(rows, { periode: { bulan: 4, tahun: 2026 } });
  const pivotBytes = readFileSync(new URL('../assets/bagi-hasil-template.xlsx', import.meta.url));
  const pivotBuf = pivotBytes.buffer.slice(pivotBytes.byteOffset, pivotBytes.byteOffset + pivotBytes.byteLength);
  const pivotWb = await readXlsxWorkbook(pivotBuf);
  const out = await buildBagiHasilWorkbook({
    jasaTampil, settings, periodeTxt, namaCabangFile: 'Semua Cabang',
    rincian: { headers: bagian[0].headers, rows: bagian[0].rows },
    templateLayout: {
      headers: (pivotWb.sheets['Rincian Faktur Penjualan']?.[0] ?? []).map((c) => c?.v ?? null),
      cacheDefinitionXml: await readZipText(pivotBuf, 'xl/pivotCache/pivotCacheDefinition1.xml'),
      tableXml: await readZipText(pivotBuf, 'xl/pivotTables/pivotTable1.xml'),
      dxfsXml: /<dxfs[\s\S]*?<\/dxfs>/.exec(await readZipText(pivotBuf, 'xl/styles.xml') ?? '')?.[0],
    },
  });
  const buf = out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength);
  const tableXml = await readZipText(buf, 'xl/pivotTables/pivotTable1.xml');
  assert.match(tableXml, /<pivotTableDefinition/);
  assert.match(tableXml, /cacheId="5"/);
  const cacheXml = await readZipText(buf, 'xl/pivotCache/pivotCacheDefinition1.xml');
  assert.match(cacheXml, /refreshOnLoad="1"/);
  assert.match(cacheXml, /saveData="0"/);
  const wbXml = await readZipText(buf, 'xl/workbook.xml');
  assert.match(wbXml, /<pivotCaches><pivotCache cacheId="5"/);
  const sheetRels = await readZipText(buf, 'xl/worksheets/_rels/sheet2.xml.rels');
  assert.match(sheetRels, /pivotTable/);

  // Bagian dinamis dibangun ulang dari data fixture: location A3:D8 dengan
  // page field ascending (JASA di posisi 0), rowItems sesuai urutan tampil.
  assert.match(tableXml, /<location ref="A3:D8" firstHeaderRow="1" firstDataRow="2" firstDataCol="1" rowPageCount="1" colPageCount="1"\/>/);
  assert.match(tableXml, /<rowItems count="4"><i><x v="0"\/><\/i><i><x v="1"\/><\/i><i><x v="2"\/><\/i><i t="grand">/);
  assert.match(tableXml, /<colItems count="3"><i><x v="0"\/><\/i><i><x v="1"\/><\/i><i t="grand">/);
  assert.match(tableXml, /axis="axisPage" sortType="ascending"/);
  assert.match(tableXml, /<pageField fld="18" item="0" hier="-1"\/>/);
  assert.match(cacheXml, /<s v="ANDI"\/>/);
  assert.match(cacheXml, /<s v="Omset lainnya"\/>/);
  assert.match(cacheXml, /recordCount="4"/);
});
