// Baca DOCX di browser tanpa library.
//
// DOCX adalah arsip ZIP. Kita hanya butuh word/document.xml, jadi cukup baca
// central directory ZIP, ambil satu entri, lalu buka dengan DecompressionStream
// bawaan browser (Chrome/Edge 103+, Safari 16.4+, Firefox 113+).
// Tidak ada file yang dikirim ke server.

import { extractBsiRowsFromDocumentXml } from './statement.js';

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

function viewOf(input) {
  if (input instanceof Uint8Array) {
    return new DataView(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) return new DataView(input);
  throw new Error('Isi DOCX tidak dikenali.');
}

function findEndOfCentralDirectory(view) {
  const limit = Math.max(0, view.byteLength - 66000);
  for (let offset = view.byteLength - 22; offset >= limit; offset -= 1) {
    if (view.getUint32(offset, true) === EOCD_SIGNATURE) return offset;
  }
  return -1;
}

function findEntry(view, entryName) {
  const eocd = findEndOfCentralDirectory(view);
  if (eocd === -1) throw new Error('File DOCX rusak: ZIP directory tidak ditemukan.');

  const total = view.getUint16(eocd + 10, true);
  let cursor = view.getUint32(eocd + 16, true);
  const decoder = new TextDecoder('utf-8');

  for (let index = 0; index < total; index += 1) {
    if (view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) break;
    const method = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);
    const name = decoder.decode(
      new Uint8Array(view.buffer, view.byteOffset + cursor + 46, nameLength)
    );

    if (name === entryName) {
      if (view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
        throw new Error('File DOCX rusak: local header tidak cocok.');
      }
      const localNameLength = view.getUint16(localOffset + 26, true);
      const localExtraLength = view.getUint16(localOffset + 28, true);
      const dataStart = localOffset + 30 + localNameLength + localExtraLength;
      return {
        method,
        compressedSize,
        uncompressedSize,
        bytes: new Uint8Array(view.buffer, view.byteOffset + dataStart, compressedSize)
      };
    }

    cursor += 46 + nameLength + extraLength + commentLength;
  }

  return null;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Browser ini belum mendukung DecompressionStream. Pakai Chrome/Edge terbaru, atau tempel teks mutasi / unggah CSV.'
    );
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readZipText(arrayBuffer, entryName) {
  const view = viewOf(arrayBuffer);
  const entry = findEntry(view, entryName);
  if (!entry) return null;

  let bytes;
  if (entry.method === 0) {
    bytes = entry.bytes;
  } else if (entry.method === 8) {
    bytes = await inflateRaw(entry.bytes);
  } else {
    throw new Error(`Kompresi ZIP metode ${entry.method} belum didukung.`);
  }

  return new TextDecoder('utf-8').decode(bytes);
}

export async function parseBsiDocx(arrayBuffer) {
  const documentXml = await readZipText(arrayBuffer, 'word/document.xml');
  if (!documentXml) throw new Error('File DOCX tidak berisi word/document.xml.');
  return extractBsiRowsFromDocumentXml(documentXml);
}
