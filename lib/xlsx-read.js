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
    for (const cellXml of rowXml.match(/<c\b[^>]*?\/?>(?:[\s\S]*?<\/c>)?/g) || []) {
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
