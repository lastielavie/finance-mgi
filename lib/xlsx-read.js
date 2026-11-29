// Pembaca XLSX minimal untuk tool yang dipindah dari Pandora.
// Memakai readZipText() yang sudah ada di lib/docx.js, jadi tidak perlu CDC
// atau pustaka SheetJS. Keluarannya adalah matrix baris seperti
// XLSX.utils.sheet_to_json({ header: 1, raw: true, defval: null, blankrows: false }).

import { readZipText } from './docx.js';

function decodeXml(value) {
  return String(value)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&');
}

function columnIndex(letters) {
  return [...letters].reduce((sum, char) => sum * 26 + (char.charCodeAt(0) - 64), 0) - 1;
}

function textFromTags(xml) {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
    .map((match) => decodeXml(match[1]))
    .join('');
}

// Satu `<c>` per iterasi. Tag `<c ... />` tidak boleh digabung dengan `</c>`
// milik sel berikutnya: regex lama `(?:[\s\S]*?<\/c>)?` menyedot sel kosong
// sampai ke sel berisi, sehingga nilai sel akhir terbaca di kolom sel kosong.
function* cellsInRow(rowXml) {
  for (const tag of rowXml.matchAll(/<c\b([^>]*)>/g)) {
    const selfClosing = tag[1].trimEnd().endsWith('/');
    if (selfClosing) {
      yield tag[0];
      continue;
    }
    const closeIdx = rowXml.indexOf('</c>', tag.index + tag[0].length);
    yield closeIdx === -1 ? tag[0] : rowXml.slice(tag.index, closeIdx + 4);
  }
}

export async function readXlsxRows(arrayBuffer) {
  const sharedXml = await readZipText(arrayBuffer, 'xl/sharedStrings.xml');
  const shared = [];
  if (sharedXml) {
    for (const item of sharedXml.match(/<si[\s\S]*?<\/si>/g) || []) shared.push(textFromTags(item));
  }

  let sheetPath = 'xl/worksheets/sheet1.xml';
  const workbookRels = await readZipText(arrayBuffer, 'xl/_rels/workbook.xml.rels');
  if (workbookRels) {
    const relation = /<Relationship\b[^>]*Type="[^"]*\/worksheet"[^>]*Target="([^"]+)"/.exec(workbookRels)
      || /<Relationship\b[^>]*Target="([^"]+)"[^>]*Type="[^"]*\/worksheet"/.exec(workbookRels);
    if (relation?.[1]) {
      const target = relation[1].replace(/^\.?\//, '');
      sheetPath = target.startsWith('xl/') ? target : `xl/${target}`;
    }
  }

  const sheetXml = await readZipText(arrayBuffer, sheetPath);
  if (!sheetXml) throw new Error('XLSX tidak berisi sheet yang bisa dibaca.');

  const rows = [];
  for (const rowXml of sheetXml.match(/<row[\s\S]*?<\/row>/g) || []) {
    const cells = [];
    for (const cellXml of cellsInRow(rowXml)) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(cellXml);
      const index = ref ? columnIndex(ref[1]) : cells.length;
      const type = /\bt="([^"]+)"/.exec(cellXml)?.[1];
      let value = null;

      if (type === 'inlineStr') {
        value = textFromTags(cellXml);
      } else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(cellXml);
        if (raw) {
          if (type === 's') value = shared[Number(raw[1])] ?? null;
          else if (type === 'str' || type === 'e' || type === 'b') value = decodeXml(raw[1]);
          else {
            const number = Number(raw[1]);
            value = Number.isFinite(number) ? number : decodeXml(raw[1]);
          }
        }
      }

      while (cells.length < index) cells.push(null);
      cells[index] = value;
    }
    if (cells.some((value) => value !== null && value !== '')) rows.push(cells);
  }

  return rows;
}

// ---------------------------------------------------------------------------
// Pembaca sel untuk slip-gaji. Beda dengan readXlsxRows di atas:
//   - kembalikan objek sel { v, f, t } (f = rumus tanpa tanda "="), bukan nilai
//   - semua sheet dibaca, bukan cuma sheet pertama
// Slip-gaji butuh rumus sel untuk parseSplitRates(), jadi jalur ini terpisah
// supaya readXlsxRows() yang dipakai Netzme tetap tidak berubah.
// ---------------------------------------------------------------------------

function normalizeSheetPath(target) {
  let path = String(target || '').replace(/^\.?\//, '').replace(/^\//, '');
  return path.startsWith('xl/') ? path : `xl/${path}`;
}

// Daftar sheet sesuai urutan workbook, bukan urutan entri ZIP.
export async function readXlsxSheetList(arrayBuffer) {
  const workbookXml = await readZipText(arrayBuffer, 'xl/workbook.xml');
  const relsXml = await readZipText(arrayBuffer, 'xl/_rels/workbook.xml.rels');
  const rels = new Map();

  for (const match of relsXml?.matchAll(/<Relationship\b([^>]*)\/?>/g) || []) {
    const attrs = match[1];
    const id = /\bId="([^"]+)"/.exec(attrs)?.[1];
    const type = /\bType="([^"]+)"/.exec(attrs)?.[1] || '';
    const target = /\bTarget="([^"]+)"/.exec(attrs)?.[1];
    if (id && target && type.endsWith('/worksheet')) rels.set(id, normalizeSheetPath(target));
  }

  const sheets = [];
  for (const match of workbookXml?.matchAll(/<sheet\b([^>]*)\/?>/g) || []) {
    const attrs = match[1];
    const name = decodeXml(/\bname="([^"]+)"/.exec(attrs)?.[1] || '');
    const rid = /\br:id="([^"]+)"/.exec(attrs)?.[1];
    if (!name) continue;
    sheets.push({
      name,
      path: rels.get(rid) || `xl/worksheets/sheet${sheets.length + 1}.xml`
    });
  }

  if (!sheets.length) sheets.push({ name: 'Sheet1', path: 'xl/worksheets/sheet1.xml' });
  return sheets;
}

// Matrix baris -> sel { v, f, t }. Baris kosong tetap disimpan sebagai array
// kosong supaya nomor baris Excel (untuk lookup rumus) tidak bergeser.
export async function readXlsxCells(arrayBuffer, sheetRef = null) {
  const sheets = await readXlsxSheetList(arrayBuffer);
  const sheet = (sheetRef && sheets.find((item) => item.name === sheetRef || item.path === sheetRef))
    || sheets[0];

  const sharedXml = await readZipText(arrayBuffer, 'xl/sharedStrings.xml');
  const shared = [];
  if (sharedXml) {
    for (const item of sharedXml.match(/<si[\s\S]*?<\/si>/g) || []) shared.push(textFromTags(item));
  }

  const sheetXml = await readZipText(arrayBuffer, sheet.path);
  if (!sheetXml) throw new Error('XLSX tidak berisi sheet yang bisa dibaca.');

  const rows = [];
  let fallbackRow = 0;

  for (const rowXml of sheetXml.match(/<row\b[^>]*\/>|<row[\s\S]*?<\/row>/g) || []) {
    const rowAttr = /^<row\b([^>]*)>/.exec(rowXml)?.[1] || '';
    const rowNumber = Number(/\br="(\d+)"/.exec(rowAttr)?.[1]) || ++fallbackRow;
    const rowIndex = rowNumber - 1;
    while (rows.length <= rowIndex) rows.push([]);
    const cells = rows[rowIndex];

    for (const cellXml of cellsInRow(rowXml)) {
      const ref = /\br="([A-Z]+)(\d+)"/.exec(cellXml);
      const index = ref ? columnIndex(ref[1]) : cells.length;
      const type = /\bt="([^"]+)"/.exec(cellXml)?.[1] || 'n';
      const formula = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.exec(cellXml)?.[1];
      let value = null;

      if (type === 'inlineStr') {
        value = textFromTags(cellXml);
      } else {
        const raw = /<v>([\s\S]*?)<\/v>/.exec(cellXml);
        if (raw) {
          if (type === 's') value = shared[Number(raw[1])] ?? null;
          else if (type === 'str' || type === 'e' || type === 'b') value = decodeXml(raw[1]);
          else {
            const number = Number(raw[1]);
            value = Number.isFinite(number) ? number : decodeXml(raw[1]);
          }
        }
      }

      while (cells.length < index) cells.push({ v: null, f: null, t: null });
      cells[index] = { v: value, f: formula == null ? null : decodeXml(formula), t: type };
    }
  }

  return rows;
}

export async function readXlsxWorkbook(arrayBuffer) {
  const sheets = await readXlsxSheetList(arrayBuffer);
  const result = { sheetNames: [], sheets: {} };
  for (const sheet of sheets) {
    result.sheetNames.push(sheet.name);
    result.sheets[sheet.name] = await readXlsxCells(arrayBuffer, sheet.name);
  }
  return result;
}
