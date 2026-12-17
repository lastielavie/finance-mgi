// Ekspor Excel Bagi Hasil Teknisi: port dari buat_excel() app.py Python.
// Workbook: Rincian Faktur Penjualan (baris mentah unggahan + rumus kata
// kunci), Pivot (salinan nilai dari template.xlsx), sheet RAW + per cabang
// (rekap kualifikasi + kolom gaji dengan rumus), dan sheet FINAL (daftar
// bagi hasil yang menunjuk ke RAW). Ditulis sebagai rawXml di atas
// buildXlsxCompressed dengan styles kustom sendiri.

import { buildXlsxCompressed, columnLetter, escapeXml } from './xlsx.js';
import {
  BULAN_NAMES,
  KATEGORI_ORDER,
  KOLOM_CADANGAN,
  KOLOM_GAJI,
  KOLOM_POTONGAN,
  NAMA_TARIF_FLAT_10,
  cocokkanTeknisi,
  namaRapi,
  parseAngka,
  petaTarifKhusus,
  rekapKualifikasi,
  tarif20,
  tarif355,
} from './bagi-hasil-core.js';
import { cariRekening } from './bagi-hasil-rekening.js';

export const BH_STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="4">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="_(* #,##0_);_(* (#,##0);_(* &quot;-&quot;_);_(@_)"/>
    <numFmt numFmtId="166" formatCode="0.0"/>
    <numFmt numFmtId="167" formatCode="dd/mm/yyyy"/>
  </numFmts>
  <fonts count="9">
    <font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="13"/><color rgb="FF1F3864"/><name val="Calibri"/><family val="2"/></font>
    <font><i/><sz val="9"/><color rgb="FF555555"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="36"/><name val="Cambria"/><family val="2"/></font>
    <font><b/><sz val="22"/><name val="Cambria"/><family val="2"/></font>
    <font><sz val="22"/><name val="Cambria"/><family val="2"/></font>
    <font><b/><sz val="24"/><name val="Cambria"/><family val="2"/></font>
  </fonts>
  <fills count="12">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F3864"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAB308"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFB45309"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF166534"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFE699"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFB4C6E7"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFFF8E1"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F1"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFD9EAD3"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF2DBDB"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="5">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FFD9D9D9"/></left><right style="thin"><color rgb="FFD9D9D9"/></right><top style="thin"><color rgb="FFD9D9D9"/></top><bottom style="thin"><color rgb="FFD9D9D9"/></bottom><diagonal/></border>
    <border><left/><right/><top/><bottom style="medium"><color rgb="FF1F3864"/></bottom><diagonal/></border>
    <border><left/><right/><top style="medium"><color rgb="FF1F3864"/></top><bottom/><diagonal/></border>
    <border><left/><right/><top/><bottom style="thin"><color rgb="FFD9D9D9"/></bottom><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="33">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="1" fillId="5" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="4" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="4" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="6" borderId="4" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="6" borderId="4" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="7" borderId="4" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="8" borderId="4" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="8" borderId="4" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="9" borderId="3" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="2" fillId="9" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="5" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="10" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="6" fillId="11" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="0" fontId="7" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="7" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="8" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
    <xf numFmtId="165" fontId="8" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="6" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="4" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="6" borderId="4" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="0" fillId="7" borderId="4" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="166" fontId="2" fillId="9" borderId="3" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  <dxfs count="12">${'<dxf/>'.repeat(12)}</dxfs>
</styleSheet>`;

const S = {
  hdrNavy: 1, hdrYellow: 2, hdrBrown: 3, hdrGreen: 4,
  text: 5, num: 6, textGold: 7, numGold: 8, textBlue: 9, numBlue: 10,
  textCream: 11, numCream: 12, totalText: 13, totalNum: 14,
  title: 15, catatan: 16,
  finalTitle: 17, finalHdrGreen: 18, finalHdrPink: 19,
  finalText: 20, finalCenter: 21, finalNum: 22, finalTotal: 23, finalTotalNum: 24,
  plainText: 25, plainNum: 26, plainDate: 27, finalHdrPlain: 28,
  plainPct: 29, goldPct: 30, bluePct: 31, totalPct: 32,
};

const cNum = (ref, s, v) => (v === null || v === undefined || v === ''
  ? `<c r="${ref}" s="${s}"/>`
  : `<c r="${ref}" s="${s}"><v>${Number(v)}</v></c>`);
const cStr = (ref, s, txt) => {
  const t = String(txt ?? '');
  return t === ''
    ? `<c r="${ref}" s="${s}"/>`
    : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(t)}</t></is></c>`;
};
const cFormula = (ref, s, formula, cached) => {
  const f = String(formula).replace(/^=/, '');
  if (typeof cached === 'string') {
    return `<c r="${ref}" s="${s}" t="str"><f>${escapeXml(f)}</f><v>${escapeXml(cached)}</v></c>`;
  }
  return `<c r="${ref}" s="${s}"><f>${escapeXml(f)}</f>${cached === null || cached === undefined ? '' : `<v>${Number(cached)}</v>`}</c>`;
};

function sheetRaw({ widths, freezeRow = 0, filterRef = '', merges = [], rows, pageSetup = null }) {
  const lastCol = columnLetter(Math.max(widths.length - 1, 0));
  const lastRow = rows.length ? Math.max(...rows.map((r) => r.r)) : 1;
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  const pane = freezeRow > 0
    ? `<pane ySplit="${freezeRow}" topLeftCell="A${freezeRow + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freezeRow + 1}" sqref="A${freezeRow + 1}"/>`
    : '<selection activeCell="A1" sqref="A1"/>';
  const sheetPr = pageSetup?.fitToPage ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '';
  const pageSet = pageSetup
    ? `<pageMargins left="${pageSetup.margins.left}" right="${pageSetup.margins.right}" top="${pageSetup.margins.top}" bottom="${pageSetup.margins.bottom}" header="${pageSetup.margins.header}" footer="${pageSetup.margins.footer}"/>`
      + `<pageSetup paperSize="${pageSetup.paperSize}" orientation="${pageSetup.orientation}" fitToWidth="${pageSetup.fitToWidth}" fitToHeight="${pageSetup.fitToHeight}"/>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${sheetPr}<dimension ref="A1:${lastCol}${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0">${pane}</sheetView></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  ${widths.length ? `<cols>${cols}</cols>` : ''}
  <sheetData>${rows.map((r) => `<row r="${r.r}">${r.cells.join('')}</row>`).join('')}</sheetData>
  ${filterRef ? `<autoFilter ref="${filterRef}"/>` : ''}
  ${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}
  ${pageSet}</worksheet>`;
}

// Pengaturan halaman sheet FINAL disalin dari master FINAL.xlsx
// (A4 portrait, margin kecil) ditambah fitToWidth/fitToHeight = 1 seperti
// yang dipasang salin_sheet() versi Python, supaya FINAL selalu tercetak
// tepat satu lembar.
const FINAL_PAGE_SETUP = {
  fitToPage: true,
  paperSize: 9,
  orientation: 'portrait',
  fitToWidth: 1,
  fitToHeight: 1,
  margins: { left: 0.25, right: 0.25, top: 0.75, bottom: 0.75, header: 0, footer: 0 },
};

function sheetNameKolom(nama, terpakai) {
  let s = String(nama ?? '').replace(/[\[\]:*?/\\]/g, '-').trim() || 'Cabang';
  s = s.slice(0, 31);
  const dasar = s;
  let n = 2;
  while (terpakai.has(s.toLowerCase())) {
    const akhiran = `_${n}`;
    s = dasar.slice(0, 31 - akhiran.length) + akhiran;
    n += 1;
  }
  terpakai.add(s.toLowerCase());
  return s;
}

const KOLOM_RUMUS = ['Total Potongan', 'Gaji Teknisi', 'Nett Bagi hasil', 'Total Cadangan 7 Tahun'];
const KOLOM_REKAP = [
  'Nama Teknisi', 'Cabang', 'Baris',
  ...KATEGORI_ORDER.map((k) => `Omzet ${k}`),
  'Omzet Jasa (Total)',
  ...KATEGORI_ORDER.map((k) => `Bagi Hasil ${k}`),
  'Bagi Hasil (Aturan)', 'Pembanding', 'Selisih', 'Efektif %',
  ...KOLOM_GAJI,
];

function headerStyleUntuk(kolom) {
  if (kolom.startsWith('Bagi Hasil')) return S.hdrYellow;
  if (KOLOM_POTONGAN.includes(kolom) || KOLOM_CADANGAN.includes(kolom) || kolom === 'Total Potongan') return S.hdrBrown;
  if (KOLOM_RUMUS.includes(kolom) || kolom === 'Gaji Teknisi') return S.hdrGreen;
  return S.hdrNavy;
}

function buildRekapSheet({ namaSheet, cabang, rekRows, settings, petaTarif, khususMap, petaNama, periodeTxt }) {
  const labelFlat = `Pembanding ${settings.tarifPembanding}%`;
  const cols = KOLOM_REKAP.map((c) => (c === 'Pembanding' ? labelFlat : c));
  const colIdx = Object.fromEntries(cols.map((c, i) => [c, i]));
  const L = (nama) => columnLetter(colIdx[nama]);
  const flatFrac = (Number(settings.tarifPembanding) || 0) / 100;

  const lebarDari = cols.map((kolom, ci) => {
    let mx = String(kolom).length + 2;
    for (const r of rekRows) {
      const v = r[ci === 15 ? labelFlat : kolom];
      mx = Math.max(mx, String(v ?? '').length + 2);
    }
    return Math.min(Math.max(mx, 10), 34);
  });

  const rowsXml = [];
  rowsXml.push({ r: 1, cells: [cStr('A1', S.title, `Bagi Hasil Teknisi — Cabang ${cabang}`)] });
  const tarifTxt = KATEGORI_ORDER.slice(0, 4).map((k) => `${k} ${Number(settings.tarif[k]) || 0}%`).join(', ');
  rowsXml.push({
    r: 2,
    cells: [cStr('A2', S.catatan, `Periode: ${periodeTxt} · Tarif: ${tarifTxt}, Lainnya ${settings.tarifLainnya}%, pembanding flat ${settings.tarifPembanding}%`)],
  });
  rowsXml.push({
    r: 4,
    cells: cols.map((kolom, ci) => cStr(`${columnLetter(ci)}4`, headerStyleUntuk(kolom === labelFlat ? 'Pembanding' : kolom), kolom)),
  });

  const totals = {};
  rekRows.forEach((r, i) => {
    const rn = 5 + i;
    const nama = r['Nama Teknisi'];
    const isFlat10 = NAMA_TARIF_FLAT_10.some((k) => namaRapi(nama) === k || namaRapi(nama).startsWith(`${k} `));
    const kunciKhusus = petaNama.get(nama) ?? null;
    const warnaDasar = tarif20(nama) ? 'gold' : tarif355(nama) ? 'blue' : null;
    const styleUntuk = (kolom, numerik) => {
      if (KOLOM_POTONGAN.includes(kolom) || KOLOM_CADANGAN.includes(kolom) || kolom === 'Total Potongan') {
        return numerik ? S.numCream : S.textCream;
      }
      if (warnaDasar === 'gold') return numerik ? S.numGold : S.textGold;
      if (warnaDasar === 'blue') return numerik ? S.numBlue : S.textBlue;
      return numerik ? S.num : S.text;
    };
    const cells = [];
    cols.forEach((kolom, ci) => {
      const ref = `${columnLetter(ci)}${rn}`;
      if (kolom === 'Nama Teknisi' || kolom === 'Cabang') {
        cells.push(cStr(ref, styleUntuk(kolom, false), r[kolom]));
      } else if (kolom === 'Baris') {
        cells.push(cNum(ref, styleUntuk(kolom, true), r.Baris));
        totals.Baris = (totals.Baris ?? 0) + r.Baris;
      } else if (kolom.startsWith('Omzet ') && kolom !== 'Omzet Jasa (Total)') {
        cells.push(cNum(ref, styleUntuk(kolom, true), r[kolom]));
        totals[kolom] = (totals[kolom] ?? 0) + r[kolom];
      } else if (kolom === 'Omzet Jasa (Total)') {
        const v = r[kolom];
        cells.push(cFormula(ref, styleUntuk(kolom, true), `SUM(D${rn}:H${rn})`, v));
        totals[kolom] = (totals[kolom] ?? 0) + v;
      } else if (kolom.startsWith('Bagi Hasil ') && kolom !== 'Bagi Hasil (Aturan)') {
        const kat = kolom.slice('Bagi Hasil '.length);
        if (isFlat10) {
          cells.push(`<c r="${ref}" s="${styleUntuk(kolom, true)}"/>`);
        } else {
          let frac = petaTarif[kat] ?? 0;
          if (kunciKhusus && khususMap.get(kunciKhusus)?.[kat] !== undefined) frac = khususMap.get(kunciKhusus)[kat];
          cells.push(cFormula(ref, styleUntuk(kolom, true), `${L(`Omzet ${kat}`)}${rn}*${frac}`, r[kolom]));
        }
        totals[kolom] = (totals[kolom] ?? 0) + (r[kolom] ?? 0);
      } else if (kolom === 'Bagi Hasil (Aturan)') {
        const formula = isFlat10 ? `I${rn}*10%` : `SUM(J${rn}:N${rn})`;
        cells.push(cFormula(ref, styleUntuk(kolom, true), formula, r[kolom]));
        totals[kolom] = (totals[kolom] ?? 0) + r[kolom];
      } else if (kolom === labelFlat) {
        cells.push(cFormula(ref, styleUntuk('Pembanding', true), `I${rn}*${flatFrac}`, r[kolom]));
        totals[kolom] = (totals[kolom] ?? 0) + r[kolom];
      } else if (kolom === 'Selisih') {
        cells.push(cFormula(ref, styleUntuk(kolom, true), `O${rn}-P${rn}`, r[kolom]));
        totals[kolom] = (totals[kolom] ?? 0) + r[kolom];
      } else if (kolom === 'Efektif %') {
        const stl = warnaDasar === 'gold' ? S.goldPct : warnaDasar === 'blue' ? S.bluePct : S.plainPct;
        cells.push(cFormula(ref, stl, `IF(I${rn}=0,0,O${rn}/I${rn}*100)`, r[kolom]));
      } else if (kolom === 'Total Potongan') {
        cells.push(cFormula(ref, styleUntuk(kolom, true), `SUM(S${rn}:AA${rn})`, 0));
      } else if (kolom === 'Nett Bagi hasil') {
        cells.push(cFormula(ref, styleUntuk(kolom, true), `AC${rn}+(O${rn}-AB${rn})`, r['Bagi Hasil (Aturan)']));
        totals[kolom] = (totals[kolom] ?? 0) + r['Bagi Hasil (Aturan)'];
      } else if (kolom === 'Total Cadangan 7 Tahun') {
        cells.push(cFormula(ref, styleUntuk(kolom, true), `AE${rn}+AF${rn}`, 0));
      } else {
        cells.push(cNum(ref, styleUntuk(kolom, true), r[kolom] ?? 0));
        if (KOLOM_GAJI.includes(kolom)) totals[kolom] = (totals[kolom] ?? 0) + (r[kolom] ?? 0);
      }
    });
    rowsXml.push({ r: rn, cells });
  });

  const rnTotal = 5 + rekRows.length;
  const cellsTotal = cols.map((kolom, ci) => {
    const ref = `${columnLetter(ci)}${rnTotal}`;
    if (ci === 0) return cStr(ref, S.totalText, 'TOTAL');
    if (kolom === 'Baris') return cFormula(ref, S.totalNum, `SUM(C5:C${rnTotal - 1})`, totals.Baris ?? 0);
    if (kolom === 'Efektif %') {
      const v = totals['Omzet Jasa (Total)'] ? (totals['Bagi Hasil (Aturan)'] / totals['Omzet Jasa (Total)']) * 100 : 0;
      return cFormula(ref, S.totalPct, `IF(I${rnTotal}=0,0,O${rnTotal}/I${rnTotal}*100)`, v);
    }
    if (kolom === 'Nama Teknisi' || kolom === 'Cabang') return `<c r="${ref}" s="${S.totalText}"/>`;
    const key = kolom;
    return cFormula(ref, S.totalNum, `SUM(${columnLetter(ci)}5:${columnLetter(ci)}${rnTotal - 1})`, totals[key] ?? 0);
  });
  rowsXml.push({ r: rnTotal, cells: cellsTotal });

  return {
    name: namaSheet,
    rawXml: sheetRaw({
      widths: lebarDari,
      freezeRow: 4,
      filterRef: rekRows.length ? `A4:${columnLetter(cols.length - 1)}${4 + rekRows.length}` : '',
      rows: rowsXml,
    }),
  };
}

const FINAL_HEADERS = [
  'NO', 'NIK', 'NAMA', 'JABATAN', 'LOKASI KERJA', 'Bank ', ' No. Rek. ', ' A/n ',
  'DATA REKENING', 'STATUS KARYAWAN', 'TOTAL LABA KOTOR JASA SERVICE HP',
  'PENERIMAAN BAGI HASIL', 'PENDAPATAN LAIN-LAIN', 'TOTAL PENDAPATAN',
  'Potongan Refund', 'Potongan AR', 'Potongan Kasbon', 'Keterlambatan',
  'Potongan Minus Audit', 'Potongan Audit Compliance', 'Biaya Pendaftaran Koperasi',
  'Simpanan Pokok', 'Simpanan Wajib', 'Total Potongan', 'BAGI HASIL NETT', 'INFORMASI',
];
const FINAL_WIDTHS = {
  // Lebar master FINAL.xlsx, dipangkas di kolom-kolom yang isinya pendek
  // supaya total lebar ~899 unit: dengan fitToPage 1x1 di A4 portrait,
  // skala print berada di atas batas minimum Excel (~10%) sehingga FINAL
  // benar-benar tercetak satu lembar (termasuk ekspor PDF).
  A: 1.43, B: 9, C: 26.86, D: 62.71, E: 36, F: 26.14, G: 24, H: 36,
  I: 46, J: 64, K: 22.86, L: 52, M: 34, N: 34, O: 40,
  P: 30, Q: 30, R: 30, S: 30, T: 30, U: 30, V: 30,
  W: 30, X: 30, Y: 30, Z: 32, AA: 52, AB: 13.14,
};

function buildFinalSheet({ rawRows, namaCabangFile, tglMax, rekeningList }) {
  const cabJudul = (!namaCabangFile || namaCabangFile === 'Semua Cabang')
    ? 'JATIMULYA' : String(namaCabangFile).toUpperCase();
  const widths = [];
  for (let i = 0; i < 27; i += 1) widths.push(FINAL_WIDTHS[columnLetter(i)] ?? 18);
  const rowsXml = [];
  rowsXml.push({ r: 2, cells: [cStr('B2', S.finalTitle, `DAFTAR BAGI HASIL MFLASH ${cabJudul} PT MADINAH MULTIMEDIA TELEKOMUNIKASI`)] });
  rowsXml.push({ r: 3, cells: [cStr('B3', S.finalTitle, 'TEKNISI HANDPHONE & LAPTOP')] });
  const cells4 = [cStr('B4', S.finalText, 'PERIODE: ')];
  if (tglMax) cells4.push(cStr('D4', S.finalText, `${BULAN_NAMES[tglMax.getMonth() + 1].toUpperCase()} ${tglMax.getFullYear()}`));
  rowsXml.push({ r: 4, cells: cells4 });

  const headerCells = FINAL_HEADERS.map((h, i) => {
    const col = columnLetter(i + 1);
    const style = i === 25 ? S.finalHdrPlain : (i >= 14 && i <= 24 ? S.finalHdrPink : S.finalHdrGreen);
    return cStr(`${col}7`, style, h);
  });
  rowsXml.push({ r: 7, cells: headerCells });

  const totals = { L: 0, M: 0, N: 0, O: 0, P: 0, Q: 0, R: 0, S: 0, T: 0, U: 0, V: 0, W: 0, X: 0, Y: 0, Z: 0 };
  rawRows.forEach((r, i) => {
    const rn = 8 + i;
    const rawR = 5 + i;
    const bh = r['Bagi Hasil (Aturan)'] ?? 0;
    const omzet = r['Omzet Jasa (Total)'] ?? 0;
    // No. Rek. & A/n terisi otomatis dari data rekening teknisi bila nama
    // cocok persis / awalan unik; bila tidak yakin tetap dikosongkan.
    const rekening = cariRekening(r['Nama Teknisi'], rekeningList);
    totals.L += omzet; totals.M += bh; totals.O += bh; totals.Z += bh;
    const cells = [
      cNum(`B${rn}`, S.finalCenter, i + 1),
      `<c r="C${rn}" s="${S.finalCenter}"/>`,
      cFormula(`D${rn}`, S.finalText, `RAW!A${rawR}`, String(r['Nama Teknisi'] ?? '')),
      cStr(`E${rn}`, S.finalCenter, 'Teknisi'),
      cFormula(`F${rn}`, S.finalText, `RAW!B${rawR}`, String(r.Cabang ?? '')),
      cStr(`G${rn}`, S.finalCenter, 'BSI'),
      rekening ? cStr(`H${rn}`, S.finalText, rekening.norek) : `<c r="H${rn}" s="${S.finalText}"/>`,
      rekening ? cStr(`I${rn}`, S.finalText, rekening.nama) : `<c r="I${rn}" s="${S.finalText}"/>`,
      cFormula(`J${rn}`, S.finalText, `CONCATENATE($G$7,G${rn},$H$7,H${rn},$I$7,I${rn})`, ''),
      cStr(`K${rn}`, S.finalCenter, 'MITRA'),
      cFormula(`L${rn}`, S.finalNum, `RAW!I${rawR}`, omzet),
      cFormula(`M${rn}`, S.finalNum, `RAW!O${rawR}`, bh),
      cFormula(`N${rn}`, S.finalNum, `RAW!AC${rawR}`, 0),
      cFormula(`O${rn}`, S.finalNum, `SUM(M${rn}:N${rn})`, bh),
    ];
    for (let k = 0; k < 9; k += 1) {
      const colName = columnLetter(15 + k);
      const rawCol = columnLetter(18 + k);
      cells.push(cFormula(`${colName}${rn}`, S.finalNum, `RAW!${rawCol}${rawR}`, 0));
    }
    cells.push(cFormula(`Y${rn}`, S.finalNum, `RAW!AB${rawR}`, 0));
    cells.push(cFormula(`Z${rn}`, S.finalNum, `O${rn}-Y${rn}`, bh));
    cells.push(cFormula(`AA${rn}`, S.finalText,
      `_xlfn.TEXTJOIN(" | ",TRUE,IF(V${rn}>0,"Biaya Pendaftaran Koperasi: "&TEXT(V${rn},"#.##0"),""),IF(W${rn}>0,"Simpanan Pokok: "&TEXT(W${rn},"#.##0"),""),IF(X${rn}>0,"Simpanan Wajib: "&TEXT(X${rn},"#.##0"),""))`, ''));
    rowsXml.push({ r: rn, cells });
  });

  const tr = 8 + rawRows.length;
  const totalCells = [cStr(`B${tr}`, S.finalTotal, 'TOTAL')];
  for (let i = 2; i <= 25; i += 1) {
    const col = columnLetter(i);
    if (col === 'C') continue;
    totalCells.push(cFormula(`${col}${tr}`, S.finalTotalNum, `SUM(${col}8:${col}${tr - 1})`, totals[col] ?? 0));
  }
  rowsXml.push({ r: tr, cells: totalCells });
  rowsXml.push({ r: tr + 4, cells: [cStr(`D${tr + 4}`, S.finalText, 'Approved by')] });
  rowsXml.push({ r: tr + 11, cells: [cStr(`D${tr + 11}`, S.finalText, 'Deni Darmawan')] });
  rowsXml.push({ r: tr + 12, cells: [cStr(`D${tr + 12}`, S.finalText, 'Owner Madinah Group')] });

  return {
    name: 'FINAL',
    rawXml: sheetRaw({ widths, freezeRow: 0, merges: [`B${tr}:K${tr}`], rows: rowsXml, pageSetup: FINAL_PAGE_SETUP }),
  };
}

function labelKataKunci(namaBarang) {
  const b = String(namaBarang ?? '').toUpperCase();
  if (b.includes('INTERFACE')) return 'Omset Interface';
  if (b.includes('NORMAL')) return 'Omset Normal';
  if (b.includes('MATI TOTAL')) return 'Omset Mati Total';
  if (b.includes('PROMO')) return 'Omset Promo';
  return 'Omset lainnya';
}

function mapRincianRows(rincian, templateHeaders = null) {
  const mapped = Array.isArray(templateHeaders) && templateHeaders.length > 0;
  const headers = mapped ? templateHeaders.slice(0, 46) : rincian.headers.slice(0, 46);
  const colSource = headers.map((h, idx) => {
    if (!mapped) return idx < rincian.headers.length ? idx : -1;
    const name = String(h ?? '').trim();
    if (!name || headers.findIndex((x) => String(x ?? '').trim() === name) !== idx) return -1;
    return rincian.headers.findIndex((uh) => String(uh ?? '').trim() === name);
  });
  const rowsOut = (rincian.rows ?? []).map((row) => {
    const vals = colSource.map((srcIdx) => (srcIdx >= 0 ? (row[rincian.headers[srcIdx]] ?? null) : null));
    vals.push(labelKataKunci(row['NAMA BARANG']));
    return vals;
  });
  return { headers, rowsOut, mapped };
}

function buildRincianSheet(rincian, templateHeaders = null, mappedInfo = null) {
  // Bila ada header template, nilai dipetakan per NAMA kolom ke layout
  // 46 kolom template (kolom pengisi "i" dikosongkan) supaya PivotTable
  // native template tetap membaca kolom yang benar dari berkas apa pun.
  // Tanpa template, perilakunya posisional seperti sebelumnya.
  const mappedInfoPakai = mappedInfo ?? mapRincianRows(rincian, templateHeaders);
  const headers = mappedInfoPakai.headers;
  const idxBarang = headers.findIndex((h) => String(h ?? '').trim().toUpperCase() === 'NAMA BARANG');
  const colBarang = columnLetter(idxBarang >= 0 ? idxBarang : 35);
  const allHeaders = [...headers, templateHeaders?.[46] ? String(templateHeaders[46]) : 'Kata Kunci'];
  const widths = allHeaders.map((h, i) => {
    const up = String(h).toUpperCase();
    if (up.includes('BARANG') || up.includes('CUSTOMER') || up.includes('ALAMAT')) return 44;
    if (/TGL|TANGGAL|DATE/.test(up)) return 14;
    return Math.min(Math.max(String(h).length + 2, 10), 34);
  });
  const rowsXml = [{
    r: 1,
    cells: allHeaders.map((h, i) => cStr(`${columnLetter(i)}1`, S.hdrNavy, h)),
  }];
  (rincian.rows ?? []).forEach((row, ri) => {
    const rn = ri + 2;
    const vals = mappedInfoPakai.rowsOut[ri] ?? [];
    const cells = headers.map((h, ci) => {
      const ref = `${columnLetter(ci)}${rn}`;
      const v = vals[ci];
      if (typeof v === 'number' && Number.isFinite(v)) {
        const isTgl = /TGL|TANGGAL|DATE/.test(String(h).toUpperCase());
        return `<c r="${ref}" s="${isTgl ? S.plainDate : S.plainNum}"><v>${v}</v></c>`;
      }
      return cStr(ref, S.plainText, v);
    });
    const f = `_xlfn.IFS(ISNUMBER(SEARCH("Interface",${colBarang}${rn})),"Omset Interface",ISNUMBER(SEARCH("Normal",${colBarang}${rn})),"Omset Normal",ISNUMBER(SEARCH("Mati Total",${colBarang}${rn})),"Omset Mati Total",ISNUMBER(SEARCH("Promo",${colBarang}${rn})),"Omset Promo",TRUE,"Omset lainnya")`;
    const kat = labelKataKunci(row['NAMA BARANG']);
    cells.push(cFormula(`${columnLetter(headers.length)}${rn}`, S.plainText, f, kat));
    rowsXml.push({ r: rn, cells });
  });
  return {
    name: 'Rincian Faktur Penjualan',
    rawXml: sheetRaw({
      widths,
      freezeRow: 1,
      filterRef: rincian.rows?.length ? `A1:${columnLetter(allHeaders.length - 1)}${rincian.rows.length + 1}` : '',
      rows: rowsXml,
    }),
  };
}

function buildPivotSheet(uploadRows, { native = false } = {}) {
  // Nilai tampilan PivotTable dihitung dari data berjalan (filter halaman
  // = KATEGORI BARANG "JASA", baris = NAMA TEKNISI (FINAL), kolom = Kata
  // Kunci, nilai = Sum of TOTAL HARGA) dengan tata letak sama seperti
  // sheet Pivot template. Definisi pivot native-nya sendiri dipasang
  // terpisah oleh buildBagiHasilWorkbook bila template tersedia.
  const groups = new Map();
  const katSet = new Set();
  for (const row of uploadRows ?? []) {
    if (String(row['KATEGORI BARANG'] ?? '').trim().toUpperCase() !== 'JASA') continue;
    const tekRaw = String(row['NAMA TEKNISI (FINAL)'] ?? row['NAMA TEKNISI'] ?? '').trim();
    const tek = tekRaw || '(blank)';
    const kat = labelKataKunci(row['NAMA BARANG']);
    katSet.add(kat);
    if (!groups.has(tek)) groups.set(tek, new Map());
    const g = groups.get(tek);
    g.set(kat, (g.get(kat) ?? 0) + parseAngka(row['TOTAL HARGA']));
  }
  if (!groups.size) return null;
  const kats = [...katSet].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const teknisis = [...groups.keys()].sort((a, b) => {
    if (a === '(blank)') return 1;
    if (b === '(blank)') return -1;
    return a.toLowerCase().localeCompare(b.toLowerCase());
  });
  const nCol = 1 + kats.length + 1;
  const colLetterAt = (ci) => columnLetter(ci);
  const sumRow = (tek) => kats.reduce((a, k) => a + (groups.get(tek)?.get(k) ?? 0), 0);
  const grand = teknisis.reduce((a, t) => a + sumRow(t), 0);
  const grandKat = kats.map((k) => teknisis.reduce((a, t) => a + (groups.get(t)?.get(k) ?? 0), 0));

  const rSum = 3;
  const rHead = rSum + 1;
  const rData = rHead + 1;
  const rowsXml = [
    { r: 1, cells: [cStr('A1', S.plainText, 'KATEGORI BARANG'), cStr('B1', S.plainText, 'JASA')] },
    { r: rSum, cells: [cStr(`A${rSum}`, S.plainText, 'Sum of TOTAL HARGA'), cStr(`B${rSum}`, S.plainText, 'Column Labels')] },
    {
      r: rHead,
      cells: [
        cStr(`A${rHead}`, S.hdrNavy, 'Row Labels'),
        ...kats.map((k, ci) => cStr(`${colLetterAt(ci + 1)}${rHead}`, S.hdrNavy, k)),
        cStr(`${colLetterAt(kats.length + 1)}${rHead}`, S.hdrNavy, 'Grand Total'),
      ],
    },
    ...teknisis.map((tek, ri) => {
      const rn = rData + ri;
      const cells = [cStr(`A${rn}`, S.plainText, tek)];
      kats.forEach((k, ci) => {
        const v = groups.get(tek)?.get(k) ?? 0;
        cells.push(v ? cNum(`${colLetterAt(ci + 1)}${rn}`, S.plainNum, v) : `<c r="${colLetterAt(ci + 1)}${rn}" s="${S.plainNum}"/>`);
      });
      cells.push(cNum(`${colLetterAt(kats.length + 1)}${rn}`, S.plainNum, sumRow(tek)));
      return { r: rn, cells };
    }),
    {
      r: rData + teknisis.length,
      cells: [
        cStr(`A${rData + teknisis.length}`, S.totalText, 'Grand Total'),
        ...grandKat.map((v, ci) => cNum(`${colLetterAt(ci + 1)}${rData + teknisis.length}`, S.totalNum, v)),
        cNum(`${colLetterAt(kats.length + 1)}${rData + teknisis.length}`, S.totalNum, grand),
      ],
    },
  ];
  return { name: 'Pivot', rawXml: sheetRaw({ widths: Array(nCol).fill(18), rows: rowsXml }), info: { kats, teknisis } };
}

function bangunSharedItemsString(values) {
  const distinct = [];
  const indexBy = new Map();
  let adaBlank = false;
  for (const v of values) {
    if (v === null || v === undefined || v === '') { adaBlank = true; continue; }
    const s = String(v);
    if (!indexBy.has(s)) { indexBy.set(s, distinct.length); distinct.push(s); }
  }
  const count = distinct.length + (adaBlank ? 1 : 0);
  const inner = distinct.map((s) => `<s v="${escapeXml(s)}"/>`).join('') + (adaBlank ? '<m/>' : '');
  const xml = count
    ? `<sharedItems containsBlank="${adaBlank ? 1 : 0}" count="${count}">${inner}</sharedItems>`
    : '<sharedItems containsBlank="1"/>';
  return { xml, distinct, indexBy, missingIndex: adaBlank ? distinct.length : -1 };
}

function bangunSharedItemsNumber(values) {
  let min = Infinity;
  let max = -Infinity;
  let adaBlank = false;
  let allInt = true;
  for (const v of values) {
    if (v === null || v === undefined || v === '') { adaBlank = true; continue; }
    const n = typeof v === 'number' ? v : parseAngka(v);
    if (!Number.isFinite(n)) { adaBlank = true; continue; }
    if (n < min) min = n;
    if (n > max) max = n;
    if (!Number.isInteger(n)) allInt = false;
  }
  if (min === Infinity) return '<sharedItems containsBlank="1"/>';
  return `<sharedItems containsString="0" containsBlank="${adaBlank ? 1 : 0}" containsNumber="1"${allInt ? ' containsInteger="1"' : ''} minValue="${min}" maxValue="${max}"/>`;
}

function urutanTampil(shared) {
  const sorted = [...shared.distinct].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
  const xs = sorted.map((s) => shared.indexBy.get(s));
  if (shared.missingIndex >= 0) xs.push(shared.missingIndex);
  return { sorted, xs };
}

function gantiSegmen(xml, re, fn) {
  let out = '';
  let last = 0;
  let idx = 0;
  for (const m of xml.matchAll(re)) {
    out += xml.slice(last, m.index) + fn(idx, m[0]);
    last = m.index + m[0].length;
    idx += 1;
  }
  return out + xml.slice(last);
}

// Bangun ulang bagian dinamis definisi pivot template (location, items
// field pivot, rowItems/colItems, sharedItems cache untuk 4 field pivot,
// dan recordCount) dari data berjalan. Sisanya — format, styleInfo,
// definisi field lain — verbatim template. Excel tetap me-refresh dari
// Rincian saat dibuka (refreshOnLoad), tetapi definisi yang konsisten
// dengan isi sheet membuat pivot valid juga di aplikasi lain.
function rebuildPivotParts({ templateLayout, rowsOut, pivotInfo }) {
  const kolom = (idx) => rowsOut.map((r) => r[idx] ?? null);
  const sh18 = bangunSharedItemsString(kolom(19));
  const sh22 = bangunSharedItemsString(kolom(23));
  const sh45 = bangunSharedItemsString(kolom(46));
  const sh42 = bangunSharedItemsNumber(kolom(43));
  const sharedByField = { 18: sh18, 22: sh22, 45: sh45 };

  let cacheDef = templateLayout.cacheDefinitionXml.replace(/recordCount="\d+"/, `recordCount="${rowsOut.length}"`);
  cacheDef = gantiSegmen(cacheDef, /<cacheField\b[^>]*>(?:[\s\S]*?<\/cacheField>|\/>)/g, (idx, seg) => {
    if (!(idx in sharedByField) && idx !== 42) return seg;
    const nameMatch = /name="([^"]*)"/.exec(seg);
    const nama = nameMatch ? nameMatch[1] : '';
    const sharedXml = idx === 42 ? sh42 : sharedByField[idx].xml;
    return `<cacheField name="${escapeXml(nama)}" numFmtId="0">${sharedXml}</cacheField>`;
  });

  const tampil18 = urutanTampil(sh18);
  const tampil22 = urutanTampil(sh22);
  const tampil45 = urutanTampil(sh45);
  const itemsXml = (xs) => `<items count="${xs.length + 1}">${xs.map((x) => `<item x="${x}"/>`).join('')}<item t="default"/></items>`;
  const xsByField = { 18: tampil18.xs, 22: tampil22.xs, 45: tampil45.xs };

  // Filter halaman memakai page field dengan sortType ascending: Excel
  // menyusun ulang items menurut urutan itu saat refresh, dan item=
  // adalah POSISI JASA dalam urutan ascending tersebut (terverifikasi
  // lewat COM Excel). Field tersembunyi terbukti tidak memfilter data.
  let tableXml = gantiSegmen(templateLayout.tableXml, /<pivotField\b(?:[^>]*?\/>|[^>]*>[\s\S]*?<\/pivotField>)/g, (idx, seg) => {
    if (!(idx in xsByField)) return seg;
    let open = seg.slice(0, seg.indexOf('>') + 1).replace(/\/>$/, '>');
    if (idx === 18) open = open.replace('axis="axisPage"', 'axis="axisPage" sortType="ascending"');
    if (idx === 22) open = open.replace('axis="axisRow"', 'axis="axisRow" sortType="ascending"');
    if (idx === 45) open = open.replace('axis="axisCol"', 'axis="axisCol" sortType="ascending"');
    return `${open}${itemsXml(xsByField[idx])}</pivotField>`;
  });
  const posJasa = tampil18.sorted.findIndex((s) => String(s).trim().toUpperCase() === 'JASA');
  tableXml = tableXml.replace(/<pageField fld="18" item="\d+" hier="-1"\/>/,
    `<pageField fld="18" item="${posJasa >= 0 ? posJasa : 0}" hier="-1"/>`)
    .replace(/<pageFields count="0"\/>|<pageFields count="1">[\s\S]*?<\/pageFields>/,
      `<pageFields count="1"><pageField fld="18" item="${posJasa >= 0 ? posJasa : 0}" hier="-1"/></pageFields>`);

  const posisiDiItems = (tampil, sharedIdx) => tampil.xs.indexOf(sharedIdx);
  const rowItems = pivotInfo.teknisis.map((t) => posisiDiItems(
    tampil22, t === '(blank)' ? sh22.missingIndex : sh22.indexBy.get(t) ?? -1,
  ));
  const colItems = pivotInfo.kats.map((k) => posisiDiItems(tampil45, sh45.indexBy.get(k) ?? -1));
  const lastCol = columnLetter(pivotInfo.kats.length + 1);
  const grandRow = 5 + pivotInfo.teknisis.length;
  tableXml = tableXml.replace(/<location ref="[^"]*"[^/]*\/>/,
    `<location ref="A3:${lastCol}${grandRow}" firstHeaderRow="1" firstDataRow="2" firstDataCol="1" rowPageCount="1" colPageCount="1"/>`);
  tableXml = tableXml.replace(/<rowItems count="\d+">[\s\S]*?<\/rowItems>/,
    `<rowItems count="${rowItems.length + 1}">${rowItems.map((x) => `<i><x v="${x}"/></i>`).join('')}<i t="grand"><x/></i></rowItems>`);
  tableXml = tableXml.replace(/<colItems count="\d+">[\s\S]*?<\/colItems>/,
    `<colItems count="${colItems.length + 1}">${colItems.map((x) => `<i><x v="${x}"/></i>`).join('')}<i t="grand"><x/></i></colItems>`);

  return { cacheDefinitionXml: cacheDef, tableXml };
}

export async function buildBagiHasilWorkbook({ jasaTampil, settings, periodeTxt, namaCabangFile, rincian = null, templateLayout = null, rekeningList = null }) {
  const khususMap = petaTarifKhusus(settings.tabelKhusus);
  const petaTarif = {};
  for (const k of KATEGORI_ORDER.slice(0, 4)) petaTarif[k] = (Number(settings.tarif?.[k]) || 0) / 100;
  petaTarif.Lainnya = (Number(settings.tarifLainnya) || 0) / 100;

  const cabangList = [...new Set((jasaTampil ?? []).map((r) => r.CABANG))].sort();
  const terpakai = new Set(['rincian faktur penjualan', 'pivot', 'final']);
  const sheets = [];

  const mappedInfo = rincian ? mapRincianRows(rincian, templateLayout?.headers ?? null) : null;
  if (rincian) sheets.push(buildRincianSheet(rincian, templateLayout?.headers ?? null, mappedInfo));
  const pakaiNativePivot = Boolean(templateLayout?.cacheDefinitionXml && templateLayout?.tableXml && mappedInfo);
  const pivot = rincian ? buildPivotSheet(rincian.rows, { native: pakaiNativePivot }) : null;
  if (pivot) sheets.push(pivot);
  const pivotIndex = pivot ? sheets.indexOf(pivot) : -1;

  let rawRows = null;
  cabangList.forEach((cab, idx) => {
    const namaSheet = idx === 0 ? 'RAW' : sheetNameKolom(cab, terpakai);
    if (idx === 0) terpakai.add('raw');
    const sub = (jasaTampil ?? []).filter((r) => r.CABANG === cab);
    const rek = rekapKualifikasi(sub, ['TEKNISI'], `Pembanding ${settings.tarifPembanding}%`)
      .map((r) => ({ ...r, Cabang: cab }));
    const petaNama = cocokkanTeknisi(rek.map((r) => r['Nama Teknisi']), khususMap.keys());
    if (idx === 0) rawRows = rek;
    sheets.push(buildRekapSheet({
      namaSheet, cabang: cab, rekRows: rek, settings, petaTarif, khususMap, petaNama, periodeTxt,
    }));
  });

  const tgls = (jasaTampil ?? []).map((r) => r.TGL).filter(Boolean);
  const tglMax = tgls.length ? tgls.reduce((a, b) => (b > a ? b : a)) : null;
  sheets.push(buildFinalSheet({ rawRows: rawRows ?? [], namaCabangFile, tglMax, rekeningList }));

  const dxfsKosong = `<dxfs count="12">${'<dxf/>'.repeat(12)}</dxfs>`;
  const opsi = { stylesXml: templateLayout?.dxfsXml ? BH_STYLES_XML.replace(dxfsKosong, templateLayout.dxfsXml) : BH_STYLES_XML };
  if (pivot && templateLayout?.cacheDefinitionXml && templateLayout?.tableXml && mappedInfo) {
    const rebuilt = rebuildPivotParts({
      templateLayout, rowsOut: mappedInfo.rowsOut, pivotInfo: pivot.info,
    });
    opsi.pivotCache = {
      cacheDefinitionXml: rebuilt.cacheDefinitionXml,
      tableXml: rebuilt.tableXml,
      sheetIndex: pivotIndex,
      cacheId: 5,
    };
  }
  return buildXlsxCompressed(sheets, opsi);
}
