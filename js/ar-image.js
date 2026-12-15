// Merender halaman JPG per cabang untuk laporan faktur penjualan belum lunas.
// Isi halaman disiapkan lib/ar-image.js; di sini hanya menggambar ke canvas 2D
// lalu mengubahnya menjadi JPEG. Latar selalu putih supaya gambar tetap enak
// dibaca di chat/HP, terlepas dari tema terang atau gelap dashboard.

import { isAgeHeader, isMoneyHeader, prepareArBranchPages } from '../lib/ar-image.js';

const WIDTH = 1000;
const PADDING = 40;
const TOP = 32;
const BANNER_H = 58;
const GAP_TITLE = 18;
const SUBTITLE_H = 26;
const GAP_SUBTITLE = 12;
const META_H = 44;
const GAP_META = 18;
const HEADER_H = 32;
const ROW_H = 30;
const GAP_TABLE = 20;
const FOOTER_H = 16;
const BOTTOM = 26;
// Skala 2× supaya teks tetap tajam waktu gambar dibuka di HP.
const SCALE = 2;
const FONT = 'Inrond, "Segoe UI", system-ui, sans-serif';

const TABLE_TOP = TOP + BANNER_H + GAP_TITLE + SUBTITLE_H + GAP_SUBTITLE + META_H + GAP_META;
const ROWS_TOP = TABLE_TOP + HEADER_H;
const CONTENT_WIDTH = WIDTH - PADDING * 2;

// Putih-hitam flat: hanya garis tipis dan blok hitam, tanpa kartu berwarna.
// Merah dipakai khusus untuk umur tagihan > 30 hari agar tetap menonjol.
const INK = '#0a0a0a';
const MUTED = '#737373';
const LINE = '#ebebeb';
const HEADER_BG = '#f5f5f5';
const HEADER_INK = '#525252';
const BANNER = '#0a0a0a';
const WARNING = '#b42318';
const WARNING_BG = '#fff1ef';

const pageHeight = (rowCount) =>
  ROWS_TOP + rowCount * ROW_H + GAP_TABLE + FOOTER_H + BOTTOM;

function fitText(ctx, text, maxWidth) {
  const value = String(text ?? '');
  if (!value || ctx.measureText(value).width <= maxWidth) return value;
  let cut = value;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return `${cut}…`;
}

function drawPage(canvas, page) {
  const height = pageHeight(page.rows.length);
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);

  // Banner judul.
  ctx.fillStyle = BANNER;
  ctx.fillRect(0, TOP, WIDTH, BANNER_H);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.font = `600 22px ${FONT}`;
  ctx.fillText(fitText(ctx, page.title, CONTENT_WIDTH - 120), PADDING, TOP + BANNER_H / 2);
  ctx.fillStyle = 'rgba(255,255,255,.72)';
  ctx.textAlign = 'right';
  ctx.font = `500 13px ${FONT}`;
  ctx.fillText('Finance MGI', WIDTH - PADDING, TOP + BANNER_H / 2);

  // Nama cabang.
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.font = `700 21px ${FONT}`;
  ctx.fillText(
    fitText(ctx, page.subtitle, CONTENT_WIDTH),
    PADDING,
    TOP + BANNER_H + GAP_TITLE + SUBTITLE_H / 2
  );

  // Ringkasan flat: garis tipis di atas, label kecil, nilai tebal. Tanpa
  // kotak berwarna supaya tetap netral hitam-putih.
  const metaTop = TOP + BANNER_H + GAP_TITLE + SUBTITLE_H + GAP_SUBTITLE;
  const cardWidth = (CONTENT_WIDTH - 24) / 2;
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(PADDING, metaTop + 0.5);
  ctx.lineTo(WIDTH - PADDING, metaTop + 0.5);
  ctx.stroke();

  page.meta.forEach((item, index) => {
    const x = PADDING + index * (cardWidth + 24);
    if (index > 0) {
      ctx.beginPath();
      ctx.moveTo(x - 12.5, metaTop + 8);
      ctx.lineTo(x - 12.5, metaTop + META_H - 4);
      ctx.stroke();
    }
    ctx.textAlign = 'left';
    ctx.font = `600 10px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.fillText(item.label.toUpperCase(), x, metaTop + 16);
    ctx.font = `700 18px ${FONT}`;
    ctx.fillStyle = item.tone === 'warning' ? WARNING : INK;
    ctx.fillText(fitText(ctx, item.value, cardWidth - 12), x, metaTop + 34);
  });

  // Header tabel.
  ctx.fillStyle = HEADER_BG;
  ctx.fillRect(PADDING, TABLE_TOP, CONTENT_WIDTH, HEADER_H);
  ctx.fillStyle = HEADER_INK;
  ctx.font = `700 10px ${FONT}`;

  const offsets = [];
  let cursor = 0;
  page.widths.forEach((fraction) => {
    offsets.push(cursor);
    cursor += fraction * CONTENT_WIDTH;
  });

  page.headers.forEach((header, index) => {
    const columnWidth = page.widths[index] * CONTENT_WIDTH;
    const right = isMoneyHeader(header) || isAgeHeader(header);
    ctx.textAlign = right ? 'right' : 'left';
    const x = right
      ? PADDING + offsets[index] + columnWidth - 10
      : PADDING + offsets[index] + 10;
    ctx.fillText(
      fitText(ctx, header.toUpperCase(), columnWidth - 20),
      x,
      TABLE_TOP + HEADER_H / 2
    );
  });

  // Baris faktur.
  let y = ROWS_TOP;
  for (const row of page.rows) {
    // Faktur lewat 30 hari disorot satu baris penuh supaya langsung terlihat.
    if (row.over30) {
      ctx.fillStyle = WARNING_BG;
      ctx.fillRect(PADDING, y, CONTENT_WIDTH, ROW_H);
    }

    row.cells.forEach((value, index) => {
      const header = page.headers[index];
      const columnWidth = page.widths[index] * CONTENT_WIDTH;
      const right = isMoneyHeader(header) || isAgeHeader(header);
      const warn = row.over30 && isAgeHeader(header);
      ctx.textAlign = right ? 'right' : 'left';
      ctx.font = `${warn ? 700 : 500} 12.5px ${FONT}`;
      ctx.fillStyle = warn ? WARNING : INK;
      const x = right
        ? PADDING + offsets[index] + columnWidth - 10
        : PADDING + offsets[index] + 10;
      ctx.fillText(fitText(ctx, value, columnWidth - 20), x, y + ROW_H / 2);
    });

    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PADDING, y + ROW_H + 0.5);
    ctx.lineTo(WIDTH - PADDING, y + ROW_H + 0.5);
    ctx.stroke();
    y += ROW_H;
  }

  // Footer halaman.
  const footerY = ROWS_TOP + page.rows.length * ROW_H + GAP_TABLE;
  ctx.font = `500 11px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.fillText(`Halaman ${page.pageNumber} dari ${page.pageCount}`, PADDING, footerY);
  ctx.textAlign = 'right';
  ctx.fillText(`${page.totalRows} faktur · Finance MGI`, WIDTH - PADDING, footerY);
}

const canvasToBlob = (canvas, type, quality) =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Canvas gagal membuat JPEG.'))),
      type,
      quality
    );
  });

async function ensureFonts() {
  if (!document.fonts) return;
  try {
    await document.fonts.load('600 22px Inrond');
    await document.fonts.load('700 12.5px Inrond');
    await document.fonts.ready;
  } catch {
    // Font gagal dimuat bukan alasan membatalkan unduhan; pakai fallback.
  }
}

// Mengembalikan [{ name: 'mflash-ceger.jpg', data: Uint8Array }] siap di-ZIP.
export async function buildArBranchImages(columns, groups, options = {}) {
  const pages = prepareArBranchPages(columns, groups, options);
  if (!pages.length || typeof document === 'undefined') return [];

  await ensureFonts();

  const files = [];
  for (let index = 0; index < pages.length; index += 1) {
    const canvas = document.createElement('canvas');
    drawPage(canvas, pages[index]);
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.86);
    files.push({
      name: pages[index].fileName,
      branch: pages[index].branch,
      branchId: pages[index].branchId,
      branchOrder: pages[index].branchOrder,
      summary: pages[index].summary,
      pageNumber: pages[index].pageNumber,
      pageCount: pages[index].pageCount,
      data: new Uint8Array(await blob.arrayBuffer())
    });
    canvas.width = 0;
    canvas.height = 0;
    options.onProgress?.(index + 1, pages.length);
  }

  return files;
}
