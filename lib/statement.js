// Parser mutasi bank BSI.
//
// Dipakai dua tempat: halaman Jurnal di browser (paste, CSV, DOCX) dan tes Node.
// Tidak menyentuh DOM, tidak mengirim apa pun ke server.

const REQUIRED_HEADERS = ['date', 'description', 'amount', 'db', 'cr'];

export function normalizeSpaces(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// "1.234.567,89" -> "1.234.567,89", "495,000.00" -> "495.000,00".
// BSI menulis angka dengan titik ribuan gaya Inggris, tapi paste dari mobile
// kadang gaya Indonesia. Format akhirnya selalu gaya Indonesia.
export function formatStatementAmount(value) {
  if (value === null || value === undefined || value === '') return '';
  const source = normalizeSpaces(value).replace(/[^\d,.-]/g, '');
  const unsigned = source.replaceAll('-', '');
  const lastComma = unsigned.lastIndexOf(',');
  const lastDot = unsigned.lastIndexOf('.');
  const lastSeparator = Math.max(lastComma, lastDot);
  const hasBothSeparators = lastComma >= 0 && lastDot >= 0;
  const separatorCount = (unsigned.match(/[.,]/g) || []).length;
  const trailingLength = lastSeparator < 0 ? 0 : unsigned.length - lastSeparator - 1;
  const decimalIndex = lastSeparator >= 0
    && (hasBothSeparators || trailingLength !== 3 || (separatorCount === 1 && unsigned.startsWith('0')))
    ? lastSeparator
    : -1;
  const fractionLength = decimalIndex < 0 ? 0 : trailingLength;
  const digits = unsigned.replace(/[.,]/g, '');
  if (!digits || !/^\d+$/.test(digits)) return normalizeSpaces(value);
  const whole = (digits.slice(0, digits.length - fractionLength) || '0').replace(/^0+(?=\d)/, '');
  const fraction = fractionLength ? `,${digits.slice(-fractionLength)}` : '';
  return `${source.includes('-') ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${fraction}`;
}

export function parseStatementAmount(value) {
  const formatted = formatStatementAmount(value);
  const amount = Number(formatted.replaceAll('.', '').replace(',', '.'));
  if (!formatted || !Number.isFinite(amount)) throw new Error(`Nominal tidak terbaca: ${value}`);
  return amount;
}

export function statementHeaderIndexes(headerRow) {
  const headers = headerRow.map((value) => normalizeSpaces(value).toLowerCase());
  const indexes = {};
  for (const name of REQUIRED_HEADERS) {
    const index = headers.indexOf(name);
    if (index === -1) return null;
    indexes[name] = index;
  }
  indexes.ftNumber = headers.indexOf('ft number');
  indexes.currency = headers.indexOf('currency');
  indexes.balance = headers.indexOf('balance');
  if (indexes.balance === -1) indexes.balance = headers.indexOf('saldo');
  return indexes;
}

export function readStatementRows(matrix, indexes, parseAmount, emptyMessage) {
  const rows = [];
  for (const sourceRow of matrix.slice(1)) {
    const dateTime = normalizeSpaces(sourceRow[indexes.date]);
    const description = normalizeSpaces(sourceRow[indexes.description]);
    const amountText = sourceRow[indexes.amount];
    const isDebit = Boolean(normalizeSpaces(sourceRow[indexes.db]));
    const isCredit = Boolean(normalizeSpaces(sourceRow[indexes.cr]));
    if (!dateTime && !description && !amountText) continue;
    if (!dateTime || !description || !amountText || (!isDebit && !isCredit)) continue;
    rows.push({
      dateTime,
      ftNumber: indexes.ftNumber === -1 ? '' : normalizeSpaces(sourceRow[indexes.ftNumber]),
      description,
      currency: indexes.currency === -1 ? '' : normalizeSpaces(sourceRow[indexes.currency]),
      amountText: normalizeSpaces(amountText),
      amount: parseAmount(amountText),
      type: isCredit ? 'CR' : 'DB',
      balanceText: indexes.balance === -1 ? '' : normalizeSpaces(sourceRow[indexes.balance]),
      balance: indexes.balance === -1 ? null : parseAmount(sourceRow[indexes.balance])
    });
  }
  if (!rows.length) throw new Error(emptyMessage);
  return { rows };
}

// ---------- paste dari internet banking ----------

// Satu baris mutasi BSI yang di-copy dari web:
// 2026-11-15 02:38:00<TAB>FT2631910FTB\BNK<TAB>7181...<TAB>IDR<TAB>495,000.00<TAB><TAB>CR<TAB>71.168.443,71
export const pastedStatementRegex = /(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2})[\s\n]+(\S+)[\s\n]+([\s\S]+?)(IDR)[\s\n]+([\d,.]+)[\s\n]+(DB|CR)[\s\n]+([\d,.]+)/g;

export function parsePastedStatement(text) {
  const rows = [];
  const cleanText = String(text || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  for (const match of cleanText.matchAll(pastedStatementRegex)) {
    const [, dateTime, ftNumber, description, currency, amount, type, balance] = match;
    rows.push({
      dateTime,
      ftNumber,
      description: normalizeSpaces(description),
      currency,
      amountText: String(amount).trim(),
      amount: parseStatementAmount(amount),
      type: type.toUpperCase(),
      balanceText: String(balance).trim(),
      balance: parseStatementAmount(balance)
    });
  }
  return rows;
}

// Satu transaksi jadi satu baris bertab, dipakai editor layar penuh supaya
// daftar mutasi terbaca per transaksi, bukan per kolom.
export function statementRowToLine(row) {
  return [
    String(row.dateTime || '').trim(),
    String(row.ftNumber || '-').trim(),
    normalizeSpaces(row.description),
    String(row.currency || 'IDR').trim(),
    String(row.amountText || formatStatementAmount(row.amount)).trim(),
    String(row.type || '').toUpperCase(),
    String(row.balanceText || formatStatementAmount(row.balance)).trim()
  ].join('\t');
}

export function statementRowsToLines(rows) {
  return (rows || []).map(statementRowToLine).join('\n');
}

// Kalau teks tidak bisa dipotong jadi baris mutasi (mis. sedang diketik
// setengah jalan), teks aslinya dikembalikan apa adanya.
export function compactStatementText(text) {
  const source = String(text || '');
  const rows = parsePastedStatement(source);
  return rows.length ? statementRowsToLines(rows) : source;
}

// Potong teks tempelan per tanggal. Editor layar penuh memakai ini supaya tab
// aktif hanya menampilkan barisnya sendiri, tanpa kehilangan tanggal lain.
export function splitPastedBlocks(text) {
  const cleanText = String(text || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  const matches = Array.from(cleanText.matchAll(pastedStatementRegex), (match) => ({
    index: match.index,
    date: match[1].split(/\s+/)[0]
  }));

  const blocks = [];
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    const chunk = cleanText.slice(
      match.index,
      index + 1 < matches.length ? matches[index + 1].index : cleanText.length
    );
    const last = blocks[blocks.length - 1];
    if (last && last.date === match.date) {
      last.text += chunk;
    } else {
      blocks.push({ date: match.date, text: chunk });
    }
  }
  return blocks;
}

// ---------- CSV ekspor internet banking ----------

function parseCsvMatrix(text) {
  const rows = [];
  let field = '';
  let row = [];
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (char !== '\r') {
      field += char;
    }
  }
  row.push(field);
  if (row.some((value) => normalizeSpaces(value))) rows.push(row);
  return rows;
}

export function parseCsvStatement(text) {
  const matrix = parseCsvMatrix(String(text || ''));
  const headerIndex = matrix.findIndex((row) => statementHeaderIndexes(row));
  if (headerIndex === -1) {
    throw new Error('Header CSV tidak dikenali. Butuh kolom date, description, amount, db, cr.');
  }
  const indexes = statementHeaderIndexes(matrix[headerIndex]);
  return readStatementRows(
    matrix.slice(headerIndex),
    indexes,
    parseStatementAmount,
    'CSV tidak berisi baris transaksi yang bisa dibaca.'
  );
}

// ---------- DOCX (tabel Word) ----------

export function extractBsiRowsFromDocumentXml(documentXml) {
  const tables = extractTables(documentXml);
  for (const matrix of tables) {
    if (!matrix.length) continue;
    const indexes = statementHeaderIndexes(matrix[0]);
    if (!indexes) continue;
    return readStatementRows(
      matrix,
      indexes,
      parseStatementAmount,
      'Tabel mutasi BSI tidak berisi baris transaksi yang bisa dibaca.'
    );
  }
  throw new Error('Tabel mutasi BSI tidak ditemukan di DOCX.');
}

const ENTITY_MAP = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(value) {
  return String(value).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, entity) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X'
        ? Number.parseInt(entity.slice(2), 16)
        : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITY_MAP[entity.toLowerCase()] ?? whole;
  });
}

function localTag(name) {
  const raw = name.split(':').pop() ?? name;
  return raw.toLowerCase();
}

// Ambil seluruh <w:tbl> dari word/document.xml. Regex dipakai supaya modul ini
// jalan di browser tanpa DOMParser dan bisa diuji apa adanya di Node.
export function extractTables(documentXml) {
  const tables = [];
  let cursor = 0;
  const xml = String(documentXml ?? '');
  while (cursor < xml.length) {
    const open = xml.indexOf('<w:tbl', cursor);
    if (open === -1) break;
    const openEnd = xml.indexOf('>', open);
    if (openEnd === -1) break;
    if (xml[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const close = xml.indexOf('</w:tbl>', openEnd);
    if (close === -1) break;
    tables.push(tableMatrix(xml.slice(openEnd + 1, close)));
    cursor = close + '</w:tbl>'.length;
  }
  return tables;
}

function tableMatrix(tableXml) {
  const matrix = [];
  let cursor = 0;
  while (cursor < tableXml.length) {
    const open = tableXml.indexOf('<w:tr', cursor);
    if (open === -1) break;
    const openEnd = tableXml.indexOf('>', open);
    if (openEnd === -1) break;
    if (tableXml[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    const close = tableXml.indexOf('</w:tr>', openEnd);
    if (close === -1) break;
    const row = rowCells(tableXml.slice(openEnd + 1, close));
    cursor = close + '</w:tr>'.length;
    if (row.some(Boolean)) matrix.push(row);
  }
  return matrix;
}

function rowCells(rowXml) {
  const cells = [];
  let cursor = 0;
  while (cursor < rowXml.length) {
    const open = rowXml.indexOf('<w:tc', cursor);
    if (open === -1) break;
    const openEnd = rowXml.indexOf('>', open);
    if (openEnd === -1) break;
    if (rowXml[openEnd - 1] === '/') {
      cells.push('');
      cursor = openEnd + 1;
      continue;
    }
    const close = rowXml.indexOf('</w:tc>', openEnd);
    if (close === -1) break;
    cells.push(cellText(rowXml.slice(openEnd + 1, close)));
    cursor = close + '</w:tc>'.length;
  }
  return cells;
}

// Satu sel bisa berisi beberapa paragraf; <w:t> memotong teks di dalam paragraf.
function cellText(cellXml) {
  const paragraphs = cellXml
    .split('</w:p>')
    .map(paragraphText)
    .filter(Boolean);
  return normalizeSpaces(paragraphs.join(' '));
}

function paragraphText(paragraphXml) {
  const parts = [];
  let cursor = 0;
  while (cursor < paragraphXml.length) {
    const open = paragraphXml.indexOf('<w:t', cursor);
    if (open === -1) break;
    const openEnd = paragraphXml.indexOf('>', open);
    if (openEnd === -1) break;
    if (paragraphXml[openEnd - 1] === '/') {
      cursor = openEnd + 1;
      continue;
    }
    if (localTag(paragraphXml.slice(open + 1, openEnd).split(/\s/)[0]) !== 't') {
      cursor = openEnd + 1;
      continue;
    }
    const close = paragraphXml.indexOf('</w:t>', openEnd);
    if (close === -1) break;
    parts.push(decodeEntities(paragraphXml.slice(openEnd + 1, close)));
    cursor = close + '</w:t>'.length;
  }
  return normalizeSpaces(parts.join(''));
}
